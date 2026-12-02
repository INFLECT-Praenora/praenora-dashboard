import hashlib
import io
import tarfile
from pathlib import Path

import httpx
import pytest

from praenora_dashboard.runtimes.releases import (
    ReleaseClient,
    ReleaseError,
    host_platform,
    install_release,
)

ARCHIVE = "praenora-runtime-0.2.0-macos-arm64-appleclang21-release.tar.xz"
BASE = "https://github.com/o/r/releases/download/v0.2.0/"


def tar_xz(members: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:xz") as tar:
        for name, data in members.items():
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(data), 0o755
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def releases_json() -> list[dict]:
    names = [
        ARCHIVE,
        ARCHIVE + ".sha256",
        "praenora-runtime-0.2.0-linux-x86_64-gcc13-release.tar.xz",
        "praenora-runtime-0.2.0-linux-x86_64-gcc13-release.tar.xz.sha256",
        "notes.txt",
    ]
    return [
        {
            "tag_name": "v0.2.0",
            "published_at": "2026-11-22T16:00:00Z",
            "prerelease": False,
            "assets": [{"name": n, "browser_download_url": BASE + n, "size": 10} for n in names],
        }
    ]


def client(files: dict[str, bytes]) -> ReleaseClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.github.com":
            return httpx.Response(200, json=releases_json())
        name = request.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, content=files[name]) if name in files else httpx.Response(404)

    return ReleaseClient("o/r", transport=httpx.MockTransport(handler))


async def test_list_and_pick() -> None:
    releases = await client({}).list_releases()
    assert [r.version for r in releases] == ["0.2.0"]
    assert {a.platform for a in releases[0].assets} == {"macos-arm64", "linux-x86_64"}
    asset = releases[0].pick("macos-arm64")
    assert asset is not None and asset.name == ARCHIVE
    assert asset.sha256_url == BASE + ARCHIVE + ".sha256"
    assert releases[0].pick("windows-x86_64") is None


def test_host_platform_names() -> None:
    assert host_platform("Darwin", "arm64") == "macos-arm64"
    assert host_platform("Linux", "x86_64") == "linux-x86_64"


async def test_install_release_verifies_and_extracts(tmp_path: Path) -> None:
    data = tar_xz({"praenora-runtime-0.2.0-macos-arm64/bin/praenora": b"#!/bin/sh\n"})
    sha = hashlib.sha256(data).hexdigest()
    c = client({ARCHIVE: data, ARCHIVE + ".sha256": f"{sha}  {ARCHIVE}\n".encode()})
    asset = (await c.list_releases())[0].pick("macos-arm64")
    assert asset is not None
    root = await install_release(c, asset, tmp_path / "runtimes")
    assert (root / "bin" / "praenora").is_file()
    assert root.is_relative_to(tmp_path / "runtimes")


async def test_install_release_rejects_bad_checksum(tmp_path: Path) -> None:
    data = tar_xz({"x/bin/praenora": b"x"})
    c = client({ARCHIVE: data, ARCHIVE + ".sha256": b"0" * 64 + b"  " + ARCHIVE.encode()})
    asset = (await c.list_releases())[0].pick("macos-arm64")
    assert asset is not None
    with pytest.raises(ReleaseError, match="sha256"):
        await install_release(c, asset, tmp_path / "runtimes")
    assert not any((tmp_path / "runtimes").rglob("praenora"))


async def test_install_release_refuses_unsafe_members(tmp_path: Path) -> None:
    data = tar_xz({"../evil": b"x", "x/bin/praenora": b"x"})
    sha = hashlib.sha256(data).hexdigest()
    c = client({ARCHIVE: data, ARCHIVE + ".sha256": sha.encode()})
    asset = (await c.list_releases())[0].pick("macos-arm64")
    assert asset is not None
    with pytest.raises(ReleaseError):
        await install_release(c, asset, tmp_path / "runtimes")
    assert not (tmp_path / "evil").exists()
