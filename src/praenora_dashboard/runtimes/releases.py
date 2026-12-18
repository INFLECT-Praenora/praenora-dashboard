"""Released runtime archives on GitHub: list, download, verify, unpack.

Since v0.3.0 each runtime archive has an examples archive beside it, of the same platform, compiler
and build type, holding the example modules and workflows below one directory named as the runtime
archive: unpacked over the runtime, it adds them to that installation.
"""

from __future__ import annotations

import asyncio
import hashlib
import platform as _platform
import re
import shutil
import tarfile
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

import httpx

from praenora_dashboard.paths import confine

ARCHIVE_RE = re.compile(
    r"^praenora-(?P<kind>runtime|examples)-(?P<version>\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?)"
    r"-(?P<platform>(?:macos|linux|windows)-[a-z0-9_]+)"
    r"-(?P<compiler>[a-z0-9]+)-(?P<build>release|debug)\.(?P<ext>tar\.xz|zip)$"
)


class ReleaseError(RuntimeError):
    pass


def host_platform(system: str | None = None, machine: str | None = None) -> str:
    system = (system or _platform.system()).lower()
    machine = (machine or _platform.machine()).lower()
    os_name = {"darwin": "macos", "linux": "linux", "windows": "windows"}.get(system, system)
    arch = {"aarch64": "arm64", "amd64": "x86_64", "x64": "x86_64"}.get(machine, machine)
    return f"{os_name}-{arch}"


@dataclass
class ReleaseAsset:
    version: str
    name: str
    platform: str
    compiler: str
    build_type: str
    url: str
    sha256_url: str | None
    size: int = 0
    kind: str = "runtime"  # or "examples"


@dataclass
class Release:
    version: str
    published_at: str | None
    prerelease: bool
    assets: list[ReleaseAsset] = field(default_factory=list)

    def pick(self, platform: str, build_type: str = "release") -> ReleaseAsset | None:
        """The runtime archive for `platform`."""
        for asset in self.assets:
            if (asset.kind, asset.platform, asset.build_type) == ("runtime", platform, build_type):
                return asset
        return None

    def examples_for(self, runtime: ReleaseAsset) -> ReleaseAsset | None:
        """The examples archive made with `runtime`, if the release has one."""
        build = ("examples", runtime.platform, runtime.compiler, runtime.build_type)
        for asset in self.assets:
            if (asset.kind, asset.platform, asset.compiler, asset.build_type) == build:
                return asset
        return None


class ReleaseClient:
    def __init__(
        self,
        repo: str,
        token: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.repo = repo
        headers = {"Accept": "application/vnd.github+json", "User-Agent": "praenora-dashboard"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        self._api_headers = headers
        self._transport = transport

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            transport=self._transport,
            follow_redirects=True,
            timeout=httpx.Timeout(30.0, read=300.0),
            headers={"User-Agent": "praenora-dashboard"},
        )

    async def list_releases(self) -> list[Release]:
        url = f"https://api.github.com/repos/{self.repo}/releases"
        async with self.client() as http:
            response = await http.get(url, headers=self._api_headers)
        if response.status_code != 200:
            raise ReleaseError(f"GitHub answered {response.status_code} for {url}")
        releases: list[Release] = []
        for doc in response.json():
            names = {a["name"]: a for a in doc.get("assets", [])}
            release = Release(
                version=str(doc.get("tag_name", "")).removeprefix("v"),
                published_at=doc.get("published_at"),
                prerelease=bool(doc.get("prerelease")),
            )
            for name, asset in names.items():
                match = ARCHIVE_RE.match(name)
                if not match:
                    continue
                sha = names.get(name + ".sha256")
                release.assets.append(
                    ReleaseAsset(
                        version=match["version"],
                        name=name,
                        platform=match["platform"],
                        compiler=match["compiler"],
                        build_type=match["build"],
                        url=asset["browser_download_url"],
                        sha256_url=sha["browser_download_url"] if sha else None,
                        size=int(asset.get("size", 0)),
                        kind=match["kind"],
                    )
                )
            releases.append(release)
        return releases


def _check_members(names: list[str]) -> None:
    for name in names:
        path = Path(name)
        if path.is_absolute() or ".." in path.parts or name.startswith(("/", "\\")):
            raise ReleaseError(f"the archive holds an unsafe path: {name}")


def _extract(archive: Path, dest: Path) -> None:
    if archive.name.endswith(".zip"):
        with zipfile.ZipFile(archive) as zf:
            _check_members(zf.namelist())
            zf.extractall(dest)
        return
    with tarfile.open(archive, "r:xz") as tar:
        _check_members(tar.getnames())
        try:
            tar.extractall(dest, filter="data")
        except tarfile.FilterError as exc:
            raise ReleaseError(f"the archive holds an unsafe member: {exc}") from exc


async def _download(http: httpx.AsyncClient, asset: ReleaseAsset, dest: Path) -> Path:
    """Download `asset` into `dest` and check it against its `.sha256` file."""
    if asset.sha256_url is None:
        raise ReleaseError(f"{asset.name} has no .sha256 file to verify it with")
    archive = dest / asset.name
    digest = hashlib.sha256()
    async with http.stream("GET", asset.url) as response:
        if response.status_code != 200:
            raise ReleaseError(f"download of {asset.name}: HTTP {response.status_code}")
        with archive.open("wb") as fh:
            async for chunk in response.aiter_bytes():
                digest.update(chunk)
                fh.write(chunk)
    sha_response = await http.get(asset.sha256_url)
    if sha_response.status_code != 200:
        raise ReleaseError(f"download of {asset.name}.sha256: HTTP {sha_response.status_code}")
    expected = sha_response.text.split()[0].lower() if sha_response.text.split() else ""
    if digest.hexdigest() != expected:
        raise ReleaseError(f"{asset.name}: sha256 mismatch (expected {expected[:16]}...)")
    return archive


def _merge_examples(archive: Path, top: Path, scratch: Path) -> None:
    """Unpack an examples archive over the unpacked runtime `top`, whose name it must hold."""
    _extract(archive, scratch)
    if [entry.name for entry in scratch.iterdir()] != [top.name]:
        raise ReleaseError(f"{archive.name} does not hold one directory {top.name}")
    shutil.copytree(scratch / top.name, top, symlinks=True, dirs_exist_ok=True)


async def install_release(
    client: ReleaseClient,
    asset: ReleaseAsset,
    dest_root: Path,
    examples: ReleaseAsset | None = None,
) -> Path:
    """Download, verify and unpack `asset` under `dest_root/<version>/<platform>/`, with
    `examples` (its examples archive) unpacked over it when given. Nothing is installed unless
    every archive is verified and unpacked."""
    dest_root.mkdir(parents=True, exist_ok=True)
    target = confine(dest_root / asset.version / asset.platform, [dest_root])  # it is replaced
    with tempfile.TemporaryDirectory(dir=dest_root) as tmp:
        async with client.client() as http:
            archive = await _download(http, asset, Path(tmp))
            extra = None if examples is None else await _download(http, examples, Path(tmp))
        unpacked = Path(tmp) / "unpacked"
        await asyncio.to_thread(_extract, archive, unpacked)
        entries = list(unpacked.iterdir())
        top = entries[0] if len(entries) == 1 and entries[0].is_dir() else unpacked
        if extra is not None:
            await asyncio.to_thread(_merge_examples, extra, top, Path(tmp) / "examples")
        if target.exists():
            shutil.rmtree(target)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(top), target)
    return target
