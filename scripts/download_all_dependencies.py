#!/usr/bin/env python3
"""
Master Offline Dependency Pre-Downloader for Cyber Audit Platform.

This script manually pre-fetches all heavy components so that Docker builds
and container startups are instantaneous, lightweight, and completely offline-ready.

Components managed:
1. HuggingFace Models for ML Analytics & Forecasting:
   - facebook/bart-large-mnli (~1.63 GB)
   - sentence-transformers/all-mpnet-base-v2 (~438 MB)
   - google/timesfm-3.0-pytorch (~500 MB - 1 GB)
   Target location: backend/models_cache (mounted to /root/.cache/huggingface)

2. Large Vision-Language Models (VLM/LLM):
   - Qwen/Qwen3-VL-4B-Instruct-AWQ (4.14 GB) or
   - nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16 (~60 GB)
   Target location: document-standardization/models

3. Python Pip Wheels:
   - torch, transformers, prophet, timesfm, scikit-learn, etc.
   Target location: backend/backend/wheels

4. Core Docker Images:
   - postgres:16, seaweedfs, clamav, adminer, python, node, nginx, vllm

Usage:
    python scripts/download_all_dependencies.py --help
    python scripts/download_all_dependencies.py --all
    python scripts/download_all_dependencies.py --hf-models
    python scripts/download_all_dependencies.py --docker-images
    python scripts/download_all_dependencies.py --wheels
"""

import os
import sys
import argparse
import subprocess
import shutil
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
MODELS_CACHE_DIR = BACKEND_DIR / "models_cache"
DOC_STANDARDIZATION_DIR = REPO_ROOT / "document-standardization"
MODELS_DIR = DOC_STANDARDIZATION_DIR / "models"
WHEELS_DIR = BACKEND_DIR / "backend" / "wheels"
AI_PIPELINE_WHEELS_DIR = BACKEND_DIR / "ai_pipeline" / "wheels"

DOCKER_IMAGES = [
    "postgres:16",
    "chrislusf/seaweedfs:latest",
    "adminer:latest",
    "clamav/clamav:latest",
    "python:3.12-slim",
    "python:3.11-slim",
    "node:20-alpine",
    "nginx:alpine",
]

VLLM_IMAGE = "vllm/vllm-openai:latest"  # Note: ~15-20 GB

HF_MODELS = [
    ("facebook/bart-large-mnli", "Zero-shot severity classification"),
    ("sentence-transformers/all-mpnet-base-v2", "Semantic embedding & clustering"),
    ("google/timesfm-3.0-pytorch", "Multivariate foundation forecasting"),
]


def log_header(title: str):
    print("\n" + "=" * 70)
    print(f"  {title}")
    print("=" * 70)


def ensure_pip_pkg(pkg_name: str, import_name: str = None):
    import_name = import_name or pkg_name
    try:
        __import__(import_name)
    except ImportError:
        print(f"Installing required host helper: {pkg_name}...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", pkg_name])


def download_docker_images(include_vllm: bool = True):
    log_header("STEP 1: Pulling Core Docker Base Images")
    images = list(DOCKER_IMAGES)
    if include_vllm:
        images.append(VLLM_IMAGE)
    else:
        print("[Notice] Skipping vLLM large image (~15GB). Pull separately if running vLLM service.")

    for img in images:
        print(f"\n--> Pulling {img}...")
        try:
            subprocess.run(["docker", "pull", img], check=True)
            print(f" [OK] Pulled {img}")
        except subprocess.CalledProcessError as e:
            print(f" [ERROR] Failed to pull {img}: {e}")
        except FileNotFoundError:
            print(" [ERROR] Docker command not found. Ensure Docker is installed and in PATH.")
            break


def download_hf_models():
    log_header("STEP 2: Pre-fetching Hugging Face Models to backend/models_cache")
    MODELS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    os.environ["HF_HOME"] = str(MODELS_CACHE_DIR)
    print(f"HF_HOME set to local directory: {MODELS_CACHE_DIR}")

    ensure_pip_pkg("huggingface_hub")
    from huggingface_hub import snapshot_download

    for repo_id, desc in HF_MODELS:
        print(f"\n--> Downloading '{repo_id}' ({desc})...")
        try:
            snapshot_download(
                repo_id=repo_id,
                cache_dir=str(MODELS_CACHE_DIR),
                local_files_only=False,
                resume_download=True,
            )
            print(f" [OK] Successfully cached: {repo_id}")
        except Exception as ex:
            print(f" [WARNING] Could not download {repo_id}: {ex}")
            print(" Note: If this model is private or requires authentication, set HF_TOKEN environment variable.")


def download_vlm_model(model_key: str = "qwen3-vl-4b-instruct-awq"):
    log_header(f"STEP 3: Downloading VLM Model ({model_key}) to document-standardization/models")
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    download_script = DOC_STANDARDIZATION_DIR / "report_to_json" / "download.py"
    if not download_script.exists():
        print(f"Download script not found at {download_script}")
        return

    ensure_pip_pkg("huggingface_hub")
    cmd = [sys.executable, "-m", "report_to_json.download", "--model", model_key, "--dest", str(MODELS_DIR)]
    print(f"Executing: {' '.join(cmd)}")
    try:
        subprocess.run(cmd, cwd=str(DOC_STANDARDIZATION_DIR), check=True)
        print(f" [OK] VLM model {model_key} downloaded and verified.")
    except subprocess.CalledProcessError as e:
        print(f" [ERROR] VLM download failed: {e}")


def _docker_available() -> bool:
    """Return True when the Docker CLI and daemon are reachable."""
    if not shutil.which("docker"):
        return False
    res = subprocess.run(["docker", "info"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    return res.returncode == 0


def _download_wheels_for_target(
    label: str,
    image: str,
    py_version: str,
    req_files: list[Path],
    dest_dir: Path,
    use_docker: bool,
):
    """Download Linux-compatible pip wheels/packages for a containerized Python service."""
    missing = [str(p) for p in req_files if not p.exists()]
    if missing:
        print(f" [SKIP] Missing requirements file(s) for {label}: {', '.join(missing)}")
        return

    dest_dir.mkdir(parents=True, exist_ok=True)
    print(f"\n--> Downloading {label} packages into {dest_dir}...")

    if use_docker:
        docker_cmd = [
            "docker", "run", "--rm",
            "-v", f"{REPO_ROOT}:/workspace:ro",
            "-v", f"{dest_dir}:/wheels",
            image,
            "pip", "download",
            "--default-timeout", "300",
            "--retries", "15",
            "--prefer-binary",
            "-d", "/wheels",
        ]
        for req in req_files:
            rel = req.relative_to(REPO_ROOT).as_posix()
            docker_cmd.extend(["-r", f"/workspace/{rel}"])
        try:
            subprocess.run(docker_cmd, check=True)
            print(f" [OK] {label} wheels downloaded via {image}.")
            return
        except subprocess.CalledProcessError as e:
            print(f" [WARNING] Docker wheel download for {label} failed ({e}); trying host pip fallback...")

    base_cmd = [
        sys.executable, "-m", "pip", "download",
        "--default-timeout", "300",
        "--retries", "15",
        "--prefer-binary",
        "-d", str(dest_dir),
    ]
    for req in req_files:
        base_cmd.extend(["-r", str(req)])

    linux_cmd = [
        *base_cmd,
        "--python-version", py_version,
        "--platform", "manylinux2014_x86_64",
        "--platform", "manylinux_2_17_x86_64",
        "--platform", "manylinux_2_28_x86_64",
        "--only-binary=:all:",
    ]
    try:
        subprocess.run(linux_cmd, check=True)
        print(f" [OK] {label} binary wheels downloaded.")
    except subprocess.CalledProcessError:
        print(f" [Notice] Pure binary download for {label} hit a package without a wheel; retrying with sdist fallback...")
        subprocess.run(base_cmd, check=False)


def download_pip_wheels():
    log_header("STEP 4: Pre-downloading Python Wheels (backend & ai-pipeline)")
    use_docker = _docker_available()
    if use_docker:
        print("Using Docker containers so downloaded wheels match Linux container ABIs.")
    else:
        print("[Notice] Docker daemon unavailable; falling back to host pip download.")

    _download_wheels_for_target(
        label="backend (Python 3.12)",
        image="python:3.12-slim",
        py_version="3.12",
        req_files=[BACKEND_DIR / "backend" / "requirements.txt"],
        dest_dir=WHEELS_DIR,
        use_docker=use_docker,
    )
    _download_wheels_for_target(
        label="ai-pipeline (Python 3.11)",
        image="python:3.11-slim",
        py_version="3.11",
        req_files=[
            BACKEND_DIR / "ai_pipeline" / "requirements.txt",
            DOC_STANDARDIZATION_DIR / "requirements.txt",
        ],
        dest_dir=AI_PIPELINE_WHEELS_DIR,
        use_docker=use_docker,
    )


def get_dir_size_gb(directory: Path) -> float:
    total = 0
    if not directory.exists():
        return 0.0
    for root, _, files in os.walk(directory):
        for name in files:
            p = os.path.join(root, name)
            try:
                # Use os.lstat to avoid broken symlink errors on Windows
                total += os.lstat(p).st_size
            except (OSError, PermissionError):
                continue
    return total / (1024**3)


def main():
    parser = argparse.ArgumentParser(
        description="Master Offline Dependency Pre-Downloader for Cyber Audit Platform",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--all", action="store_true", help="Download all components (HF models, Docker images, wheels)")
    parser.add_argument("--hf-models", action="store_true", help="Download Hugging Face models into backend/models_cache")
    parser.add_argument("--docker-images", action="store_true", help="Pull all Docker base images")
    parser.add_argument("--skip-vllm-image", action="store_true", help="Skip pulling 15-20GB vLLM image")
    parser.add_argument("--vlm-model", choices=["qwen3-vl-4b-instruct-awq", "nemotron-3-nano-omni"], help="Download VLM pipeline model")
    parser.add_argument("--wheels", action="store_true", help="Download Python pip wheels for backend")
    parser.add_argument("--status", action="store_true", help="Check local cached sizes and staged components")

    args = parser.parse_args()

    if args.status:
        log_header("Current Cached Dependencies Status")
        print(f"backend/models_cache:            {get_dir_size_gb(MODELS_CACHE_DIR):.2f} GB")
        print(f"document-standardization/models: {get_dir_size_gb(MODELS_DIR):.2f} GB")
        for label, d in [("backend/backend/wheels", WHEELS_DIR), ("backend/ai_pipeline/wheels", AI_PIPELINE_WHEELS_DIR)]:
            if d.exists():
                count = len(list(d.glob("*.whl")))
                print(f"{label + ':':33s}{count} wheels ({get_dir_size_gb(d)*1024:.1f} MB)")
            else:
                print(f"{label + ':':33s}Not created yet")
        return

    run_any = False
    if args.all or args.hf_models:
        run_any = True
        download_hf_models()

    if args.all or args.docker_images:
        run_any = True
        download_docker_images(include_vllm=not args.skip_vllm_image)

    if args.vlm_model:
        run_any = True
        download_vlm_model(args.vlm_model)

    if args.wheels:
        run_any = True
        download_pip_wheels()

    if not run_any:
        parser.print_help()


if __name__ == "__main__":
    main()
