"""
AI Pipeline Service
-------------------
Standalone FastAPI microservice that receives a report file,
runs the report_to_json standardisation pipeline, and streams its progress and JSON result.
"""

import asyncio
import hmac
import json
import logging
import os
import queue
import re
import sys
import tempfile
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    force=True,
)
logger = logging.getLogger("ai_pipeline")

_ENVIRONMENT = (os.environ.get("APP_ENV") or os.environ.get("ENVIRONMENT") or "development").strip().lower()
_ENABLE_DOCS = os.environ.get("ENABLE_API_DOCS", "false").lower() == "true"
_MAX_FILE_SIZE_MB = int(os.environ.get("MAX_FILE_SIZE_MB", "1000"))
_PIPELINE_TIMEOUT_SECONDS = int(os.environ.get("AI_PIPELINE_TIMEOUT_SECONDS", "900"))
_ALLOWED_EXTENSIONS = {".pdf", ".docx"}
_REPORT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SECRET_LOG_RE = re.compile(
    r"(?i)(Bearer\s+[A-Za-z0-9\-._~+/]+=*|X-API-Key['\"]?\s*[:=]\s*['\"]?[^\s'\"]+|"
    r"(?:AI_PIPELINE_API_KEY|SECRET_KEY|HF_TOKEN)\s*[:=]\s*[^\s'\"]+)"
)


def _redact_log_message(message: str) -> str:
    return _SECRET_LOG_RE.sub("[REDACTED]", str(message or ""))


def verify_model_integrity_on_startup() -> None:
    """Verify local model artifacts against manifest.json if verification is enabled."""
    manifest_path = Path(os.environ.get("R2J_MODEL_MANIFEST", "/document-standardization/models/manifest.json"))
    require_verify = os.environ.get("VERIFY_MODEL_MANIFEST", "false").lower() == "true"
    if not manifest_path.exists():
        if require_verify:
            raise RuntimeError(f"Required model manifest not found: {manifest_path}")
        return
    doc_std_path = Path(__file__).resolve().parent.parent.parent / "document-standardization"
    if str(doc_std_path) not in sys.path:
        sys.path.append(str(doc_std_path))
    from report_to_json import download

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for model_name in manifest.get("models", {}):
        problems = download.verify(model_name, folder=manifest_path.parent, manifest=manifest)
        if problems:
            raise RuntimeError(f"Model artifact integrity check failed for {model_name}: {problems[:3]}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    verify_model_integrity_on_startup()
    yield


_allowed_origins_raw = os.environ.get(
    "AI_PIPELINE_ALLOWED_ORIGINS", "http://backend:8002,http://localhost:8002"
)
_ALLOWED_ORIGINS = [o.strip() for o in _allowed_origins_raw.split(",") if o.strip()]

app = FastAPI(
    title="AI Pipeline Service",
    description="Report standardisation pipeline for cyber-audit reports",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _ENABLE_DOCS else None,
    redoc_url="/redoc" if _ENABLE_DOCS else None,
    openapi_url="/openapi.json" if _ENABLE_DOCS else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_methods=["POST", "GET"],
    allow_headers=["X-API-Key", "Content-Type"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Cache-Control", "no-store")
    return response


def verify_api_key(x_api_key: str | None = Header(default=None, alias="X-API-Key")) -> None:
    expected_key = os.environ.get("AI_PIPELINE_API_KEY", "").strip()
    if not expected_key:
        if _ENVIRONMENT == "production":
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Service authentication is not configured",
            )
        return

    if not x_api_key or not hmac.compare_digest(x_api_key.encode("utf-8"), expected_key.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing API key",
        )


def validate_report_id(report_id: str) -> str:
    cleaned = (report_id or "").strip()
    if not _REPORT_ID_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid report_id format",
        )
    return cleaned


async def _read_upload_with_limit(upload_file: UploadFile, max_bytes: int, chunk_size: int = 1024 * 1024) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload_file.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"File exceeds maximum allowed size of {_MAX_FILE_SIZE_MB}MB",
            )
        chunks.append(chunk)
    return b"".join(chunks)


@app.post("/run")
async def run_pipeline(
    request: Request,
    report_id: str = Form(...),
    file: UploadFile = File(...),
    _: None = Depends(verify_api_key),
):
    """
    Run the AI analysis pipeline on the uploaded report file.
    Streams logs as Server-Sent Events, ending with the final JSON result.
    """
    safe_report_id = validate_report_id(report_id)

    filename = Path(file.filename or "report.pdf").name
    ext = Path(filename).suffix.lower()
    if ext not in _ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported file type; only .pdf and .docx are allowed",
        )

    max_bytes = _MAX_FILE_SIZE_MB * 1024 * 1024
    file_bytes = await _read_upload_with_limit(file, max_bytes)
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty",
        )

    # Add the document-standardization folder to the path dynamically
    doc_standardization_path = Path(__file__).resolve().parent.parent.parent / "document-standardization"
    if str(doc_standardization_path) not in sys.path:
        sys.path.append(str(doc_standardization_path))

    from report_to_json.api import process_report

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=ext)
    try:
        tmp.write(file_bytes)
        tmp.close()
        tmp_path = tmp.name
    except Exception:
        tmp.close()
        if os.path.exists(tmp.name):
            os.remove(tmp.name)
        raise

    log_queue: queue.Queue = queue.Queue(maxsize=2000)
    thread_local = threading.local()
    cancel_event = threading.Event()

    class ReportFilter(logging.Filter):
        def filter(self, record):
            record.report_id = getattr(thread_local, "report_id", None)
            return True

    class QueueHandler(logging.Handler):
        def __init__(self, target_report_id: str, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.target_report_id = target_report_id

        def emit(self, record):
            if getattr(record, "report_id", None) == self.target_report_id:
                try:
                    log_queue.put_nowait({"type": "log", "message": _redact_log_message(self.format(record))})
                except queue.Full:
                    pass

    handler = QueueHandler(target_report_id=safe_report_id)
    handler.setFormatter(logging.Formatter("%(message)s"))
    r2j_logger = logging.getLogger("report_to_json")
    handler.addFilter(ReportFilter())
    r2j_logger.addHandler(handler)

    def worker():
        thread_local.report_id = safe_report_id
        storage = None
        try:
            from report_to_json.storage import SeaweedFSDeepStorage
            from report_to_json.pipeline import ModelPipelineFailed

            seaweedfs_url = os.environ.get("SEAWEEDFS_FILER_URL", "http://seaweedfs-filer:8888")
            storage = SeaweedFSDeepStorage(filer_url=seaweedfs_url, report_id=safe_report_id)
            result = process_report(tmp_path, save_to_disk=False, storage=storage)
            if cancel_event.is_set():
                return

            manifest_data = None
            if result.meta.get("image_manifest"):
                try:
                    manifest_data = storage.read_manifest(result.meta.get("document_id", ""))
                except Exception:
                    pass

            log_queue.put({
                "type": "result",
                "data": result.data,
                "manifest_data": manifest_data,
            })
        except ModelPipelineFailed as e:
            if cancel_event.is_set():
                return
            result = e.result
            manifest_data = None
            if storage:
                try:
                    manifest_data = storage.read_manifest(result.meta.get("document_id", ""))
                except Exception:
                    pass
            log_queue.put({
                "type": "result",
                "data": result.data,
                "manifest_data": manifest_data,
                "status": "fallback",
                "message": "Model pipeline fell back to rule-based extraction",
            })
        except Exception:
            logger.exception("AI pipeline worker failed for report_id=%s", safe_report_id)
            manifest_data = None
            if storage:
                try:
                    manifest_data = storage.read_manifest("")
                except Exception:
                    pass
            log_queue.put({
                "type": "error",
                "message": "Pipeline processing failed",
                "manifest_data": manifest_data,
            })
        finally:
            try:
                log_queue.put_nowait(None)
            except queue.Full:
                pass
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
            r2j_logger.removeHandler(handler)

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()

    async def event_generator():
        deadline = time.monotonic() + max(5, _PIPELINE_TIMEOUT_SECONDS)
        try:
            while True:
                if await request.is_disconnected():
                    cancel_event.set()
                    break
                if time.monotonic() > deadline:
                    cancel_event.set()
                    yield f"data: {json.dumps({'type': 'error', 'message': 'Pipeline execution timed out'})}\n\n"
                    break
                try:
                    item = await asyncio.to_thread(log_queue.get, True, 1.0)
                except queue.Empty:
                    continue
                if item is None:
                    break
                yield f"data: {json.dumps(item)}\n\n"
        finally:
            cancel_event.set()
            r2j_logger.removeHandler(handler)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.get("/health")
async def health_check():
    return {"status": "healthy", "service": "ai-pipeline"}
