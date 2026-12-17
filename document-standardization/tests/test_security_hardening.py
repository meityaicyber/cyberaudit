import io
import json
import zipfile

import pytest

from report_to_json import backends, download, storage
from report_to_json.security import ooxml


@pytest.mark.parametrize(
    "bad_url",
    [
        "file://localhost/etc/passwd",
        "file:///etc/passwd",
        "ftp://127.0.0.1:8000/v1",
        "http://admin:secret@127.0.0.1:8000/v1",
    ],
)
def test_require_local_rejects_non_http_schemes_and_userinfo(bad_url):
    with pytest.raises(backends.BackendError):
        backends.require_local(bad_url)


def test_opener_blocks_http_redirects():
    handler = backends._NoRedirectHandler()
    req = backends.urllib.request.Request("http://127.0.0.1:8000/v1/models")
    with pytest.raises(backends.BackendError, match="redirect"):
        handler.redirect_request(req, None, 302, "Found", {}, "http://169.254.169.254/latest")


def test_local_deep_storage_rejects_traversal_and_invalid_sha256(tmp_path):
    st = storage.LocalDeepStorage(tmp_path)
    with pytest.raises(ValueError):
        st.write_manifest("../outside", {"a": 1})
    with pytest.raises(ValueError):
        st.read_manifest("..\\outside")
    with pytest.raises(ValueError):
        st.get("*")
    with pytest.raises(ValueError):
        st.get("../etc/passwd")


def test_seaweedfs_deep_storage_validates_ids_and_digests():
    with pytest.raises(ValueError):
        storage.SeaweedFSDeepStorage("http://seaweedfs-filer:8888", "../evil")
    st = storage.SeaweedFSDeepStorage("http://seaweedfs-filer:8888", "report-123")
    with pytest.raises(ValueError):
        st.get("not-a-sha256")


def test_ooxml_rejects_symlink_entries(tmp_path):
    docx_path = tmp_path / "symlink.docx"
    with zipfile.ZipFile(docx_path, "w") as zf:
        info = zipfile.ZipInfo("word/document.xml")
        info.create_system = 3  # Unix
        info.external_attr = (0o120777 << 16)  # S_IFLNK
        zf.writestr(info, "/etc/passwd")
    report = ooxml.inspect_ooxml(str(docx_path))
    assert report["recommendation"] == "BLOCK"
    assert "Symlink" in report["reason"]


def test_ooxml_enforces_streaming_size_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(ooxml, "MAX_TOTAL_UNCOMPRESSED", 1024)
    docx_path = tmp_path / "large.docx"
    with zipfile.ZipFile(docx_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", b"A" * 4096)
    report = ooxml.inspect_ooxml(str(docx_path))
    assert report["recommendation"] == "BLOCK"


def test_download_rejects_non_hf_url_and_manifest_path_traversal(tmp_path):
    with pytest.raises(ValueError, match="non-HuggingFace"):
        download._api("file:///etc/passwd")

    manifest = {
        "models": {
            "nemotron-3-nano-omni": {
                "local_folder": "nemotron",
                "files": [
                    {"path": "../../escape.bin", "size": 10, "sha256": "0" * 64}
                ],
            }
        }
    }
    problems = download.verify("nemotron-3-nano-omni", folder=tmp_path, manifest=manifest)
    assert any("invalid path" in p for p in problems)
