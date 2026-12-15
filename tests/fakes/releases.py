"""A fake GitHub serving runtime releases: archives built in memory, checksums beside them."""

from __future__ import annotations

import hashlib
import io
import tarfile

import httpx

from praenora_dashboard.runtimes.releases import ReleaseClient

BASE = "https://github.com/o/r/releases/download/"


def tar_xz(members: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:xz") as tar:
        for name, data in members.items():
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(data), 0o755
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def with_checksums(archives: dict[str, bytes]) -> dict[str, bytes]:
    """The archives and, for each, its `.sha256` file as `sha256sum` writes it."""
    files = dict(archives)
    for name, data in archives.items():
        files[name + ".sha256"] = f"{hashlib.sha256(data).hexdigest()}  {name}\n".encode()
    return files


def release_doc(version: str, names: list[str]) -> dict:
    return {
        "tag_name": f"v{version}",
        "published_at": "2026-12-15T14:23:15Z",
        "prerelease": False,
        "assets": [
            {"name": n, "browser_download_url": f"{BASE}v{version}/{n}", "size": 10} for n in names
        ],
    }


def fake_github(releases: list[dict], files: dict[str, bytes]) -> ReleaseClient:
    """A client whose API lists `releases` and whose downloads serve `files` by name."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.github.com":
            return httpx.Response(200, json=releases)
        name = request.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, content=files[name]) if name in files else httpx.Response(404)

    return ReleaseClient("o/r", transport=httpx.MockTransport(handler))
