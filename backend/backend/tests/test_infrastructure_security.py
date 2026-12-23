"""Static infrastructure, container, and Nginx configuration security tests (Module 1)."""
from pathlib import Path
import re
import yaml


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = REPO_ROOT / "backend"


def _load_compose(filename: str = "docker-compose.yml") -> dict:
    with open(BACKEND_DIR / filename, "r", encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def test_compose_has_no_unpinned_latest_images():
    compose = _load_compose("docker-compose.yml")
    for svc_name, svc in compose["services"].items():
        image = svc.get("image")
        if image:
            assert not image.endswith(":latest"), f"Service {svc_name} uses unpinned :latest image {image}"


def test_compose_internal_ports_bound_to_loopback_only():
    compose = _load_compose("docker-compose.yml")
    internal_services = {"postgres", "seaweedfs-master", "seaweedfs-volume", "seaweedfs-filer", "backend", "ai-pipeline", "vllm", "adminer", "clamav"}
    for svc_name in internal_services:
        ports = compose["services"][svc_name].get("ports", [])
        for port_mapping in ports:
            assert str(port_mapping).startswith("127.0.0.1:"), (
                f"Internal service {svc_name} port {port_mapping} is not bound to 127.0.0.1"
            )


def test_compose_services_apply_least_privilege_options():
    compose = _load_compose("docker-compose.yml")
    for svc_name, svc in compose["services"].items():
        sec_opts = svc.get("security_opt", [])
        assert "no-new-privileges:true" in sec_opts, f"Service {svc_name} missing no-new-privileges:true"
        if svc_name != "vllm":
            assert "ALL" in svc.get("cap_drop", []), f"Service {svc_name} missing cap_drop: [ALL]"

    for ro_svc in ("backend", "ai-pipeline", "frontend"):
        assert compose["services"][ro_svc].get("read_only") is True, f"Service {ro_svc} must set read_only: true"


def test_compose_prod_does_not_mount_mutable_source_code():
    compose = _load_compose("docker-compose.yml")
    backend_vols = compose["services"]["backend"].get("volumes", [])
    assert not any("./backend/app" in str(v) for v in backend_vols), (
        "Production docker-compose.yml must not mount ./backend/app directly"
    )
    dev_compose = _load_compose("docker-compose.dev.yml")
    assert dev_compose["services"]["backend"]["environment"]["APP_ENV"] == "development"


def test_dockerfiles_use_non_root_and_avoid_copying_host_certs():
    backend_df = (BACKEND_DIR / "backend" / "Dockerfile").read_text(encoding="utf-8")
    ai_df = (BACKEND_DIR / "ai_pipeline" / "Dockerfile").read_text(encoding="utf-8")
    frontend_df = (BACKEND_DIR / "frontend" / "Dockerfile").read_text(encoding="utf-8")

    assert re.search(r"^USER\s+(?!root)\S+", backend_df, re.MULTILINE), "Backend Dockerfile must switch to non-root USER"
    assert re.search(r"^USER\s+(?!root)\S+", ai_df, re.MULTILINE), "AI Pipeline Dockerfile must switch to non-root USER"
    assert "COPY certs" not in frontend_df, "Frontend Dockerfile must not COPY host certs/ into image layers"
    assert ":latest" not in frontend_df, "Frontend Dockerfile must pin nginx base image version"


def test_nginx_security_headers_tls_and_server_tokens():
    nginx_conf = (BACKEND_DIR / "frontend" / "nginx.conf").read_text(encoding="utf-8")
    assert "server_tokens off;" in nginx_conf
    assert "TLSv1.2 TLSv1.3;" in nginx_conf
    assert "Strict-Transport-Security" in nginx_conf
    assert "X-Content-Type-Options" in nginx_conf
    assert "X-Frame-Options" in nginx_conf
    assert "Referrer-Policy" in nginx_conf
    assert "Content-Security-Policy" in nginx_conf
    assert "client_max_body_size" in nginx_conf


def test_dockerignore_and_gitignore_exclude_secrets_and_certs():
    root_gitignore = (REPO_ROOT / ".gitignore").read_text(encoding="utf-8")
    backend_dockerignore = (BACKEND_DIR / ".dockerignore").read_text(encoding="utf-8")
    frontend_dockerignore = (BACKEND_DIR / "frontend" / ".dockerignore").read_text(encoding="utf-8")

    for pattern in (".env", "*.pem", "*.key"):
        assert pattern in root_gitignore, f".gitignore missing {pattern}"
        assert pattern in backend_dockerignore, f"backend/.dockerignore missing {pattern}"
    assert "certs" in frontend_dockerignore or "*.pem" in frontend_dockerignore


def test_api_routes_use_fixed_upstream_and_configured_host():
    conf = (BACKEND_DIR / "frontend/nginx.conf").read_text(encoding="utf-8")
    assert "server backend:8002 resolve;" in conf
    assert re.findall(r"proxy_pass\s+([^;]+);", conf) == ["http://audit_api"] * 2
    assert re.findall(r"proxy_set_header\s+Host\s+([^;]+);", conf) == ["$server_name"] * 2


def test_security_workflow_pins_external_actions():
    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/security.yml").read_text(encoding="utf-8"))
    actions = [step["uses"] for job in workflow["jobs"].values() for step in job["steps"] if "uses" in step]
    assert actions
    for action in actions:
        assert re.fullmatch(r"[^@]+@[0-9a-f]{40}", action), action


def test_python_runtimes_pin_base_and_remove_installer():
    for service in ("backend", "ai_pipeline"):
        recipe = (BACKEND_DIR / service / "Dockerfile").read_text(encoding="utf-8")
        assert re.search(r"^FROM ubuntu:24\.04@sha256:[a-f0-9]{64}$", recipe, re.MULTILINE)
        assert recipe.index("python -m pip check") < recipe.index("python -m pip uninstall -y pip")
    backend = (BACKEND_DIR / "backend/Dockerfile").read_text(encoding="utf-8")
    assert "dpkg --compare-versions" in backend and "2.9.14+dfsg-1.3ubuntu3.8" in backend


def test_converter_keeps_profiles_inside_temporary_directory(monkeypatch):
    from app.utils import pdf_converter

    profiles = []

    def run(args, **kwargs):
        root = Path(kwargs["env"]["HOME"])
        assert root.is_dir()
        assert kwargs["env"]["XDG_CACHE_HOME"] == str(root)
        assert f"-env:UserInstallation={(root / 'profile').as_uri()}" in args
        profiles.append(root)
        (root / "input.pdf").write_bytes(b"%PDF-test")
        return pdf_converter.subprocess.CompletedProcess(args, 0)

    monkeypatch.setattr(pdf_converter.subprocess, "run", run)
    for ext in (".txt", ".docx"):
        assert pdf_converter.convert_to_pdf(b"sample", ext, "sample" + ext) == b"%PDF-test"
    assert profiles[0] != profiles[1]
    assert all(not path.exists() for path in profiles)
