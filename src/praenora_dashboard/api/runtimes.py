"""Runtimes: local builds, release installs, compatibility."""

from __future__ import annotations

import shutil
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.runtimes.models import RuntimeEntry
from praenora_dashboard.runtimes.releases import host_platform, install_release
from praenora_dashboard.services import Services

router = APIRouter()
RELEASES_TTL_S = 300.0


class LocalRuntime(BaseModel):
    path: str
    name: str | None = None


def view(entry: RuntimeEntry) -> dict[str, Any]:
    return {**entry.model_dump(mode="json"), "label": entry.label}


@router.get("/runtimes")
def list_runtimes(s: Services = Depends(get_services)) -> list[dict[str, Any]]:
    return [view(e) for e in s.runtimes.list()]


@router.post("/runtimes", status_code=201)
async def add_runtime(body: LocalRuntime, s: Services = Depends(get_services)) -> dict[str, Any]:
    path = s.check_registrable(Path(body.path))
    return view(await s.runtimes.add_local(path, body.name))


@router.post("/runtimes/{runtime_id}/refresh")
async def refresh_runtime(runtime_id: str, s: Services = Depends(get_services)) -> dict[str, Any]:
    return view(await s.runtimes.refresh(runtime_id))


@router.delete("/runtimes/{runtime_id}", status_code=204)
def remove_runtime(runtime_id: str, s: Services = Depends(get_services)) -> Response:
    entry = s.runtimes.require(runtime_id)
    root = Path(entry.root).resolve()
    managed = s.settings.runtimes_dir.resolve()
    if entry.kind == "release" and root.is_relative_to(managed) and root != managed:
        shutil.rmtree(root, ignore_errors=True)
    s.runtimes.remove(runtime_id)
    return Response(status_code=204)


@router.get("/compat")
def compat(s: Services = Depends(get_services)) -> dict[str, Any]:
    return s.compat.to_dict()


async def _releases(s: Services, refresh: bool = False) -> list[Any]:
    cached = s.cache.get("releases")
    if cached and not refresh and time.monotonic() - cached[0] < RELEASES_TTL_S:
        return cached[1]
    releases = await s.releases.list_releases()
    s.cache["releases"] = (time.monotonic(), releases)
    return releases


@router.get("/releases")
async def list_releases(
    refresh: bool = False, s: Services = Depends(get_services)
) -> dict[str, Any]:
    platform = host_platform()
    installed = {e.info.version for e in s.runtimes.list() if e.kind == "release" and e.info}
    out = []
    for release in await _releases(s, refresh):
        asset = release.pick(platform)
        examples = release.examples_for(asset) if asset else None
        out.append(
            {
                "version": release.version,
                "published_at": release.published_at,
                "prerelease": release.prerelease,
                "asset": None if asset is None else {"name": asset.name, "size": asset.size},
                "examples": None
                if examples is None
                else {"name": examples.name, "size": examples.size},
                "installed": release.version in installed,
            }
        )
    return {"platform": platform, "releases": out}


@router.post("/releases/{version}/install", status_code=201)
async def install(
    version: str, examples: bool = False, s: Services = Depends(get_services)
) -> dict[str, Any]:
    """Install a release's runtime archive for this host, and with `examples` its examples
    archive too (installing again replaces the installation)."""
    platform = host_platform()
    release = next((r for r in await _releases(s) if r.version == version), None)
    asset = release.pick(platform) if release else None
    if release is None or asset is None:
        raise HTTPException(404, f"no release {version} for {platform}")
    extra = release.examples_for(asset) if examples else None
    if examples and extra is None:
        raise HTTPException(404, f"release {version} has no examples archive for {platform}")
    dest = s.settings.runtimes_dir / "releases"
    root = await install_release(s.releases, asset, dest, extra)
    return view(await s.runtimes.add_release(version, root, platform))
