"""FastAPI application factory."""

from __future__ import annotations

import os
import platform
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from praenora_dashboard import __version__
from praenora_dashboard.api import (
    attachments,
    fs,
    layouts,
    runs,
    runtimes,
    stream,
    views,
    workspaces,
)
from praenora_dashboard.api.auth import require_token
from praenora_dashboard.api.deps import install_error_handlers
from praenora_dashboard.api.hosts import HostCheck, allowed_hosts
from praenora_dashboard.config import SETTINGS_ENV, Settings
from praenora_dashboard.preload import preload
from praenora_dashboard.services import Services

STATIC_DIR = Path(__file__).parent / "static"


def create_app(settings: Settings) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.services = Services.build(settings)
        try:
            if settings.preload is not None:  # before the server takes requests
                await preload(app.state.services, settings.preload)
            yield
        finally:
            await app.state.services.close()

    app = FastAPI(title="Praenora Dashboard", version=__version__, lifespan=lifespan)
    app.state.settings = settings
    install_error_handlers(app)
    if settings.token is None:  # without a token, refuse other host names (DNS rebinding)
        app.add_middleware(HostCheck, allowed=allowed_hosts(settings.host, settings.allowed_hosts))

    public = APIRouter(prefix="/api")

    @public.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    api = APIRouter(prefix="/api", dependencies=[Depends(require_token)])

    @api.get("/info")
    def info() -> dict[str, object]:
        return {
            "version": __version__,
            "platform": f"{platform.system().lower()}-{platform.machine().lower()}",
            "data_dir": str(settings.data_dir),
            "auth_required": settings.token is not None,
        }

    for module in (runtimes, workspaces, runs, layouts, views, attachments, fs):
        api.include_router(module.router)
    app.include_router(public)
    app.include_router(api)
    app.include_router(stream.router, prefix="/api")
    _mount_static(app, settings.static_dir or STATIC_DIR)
    return app


def create_app_from_env() -> FastAPI:
    """The app of the settings `serve --reload` hands its worker process in `SETTINGS_ENV`.

    Takes them out of the environment, so that the runs the worker launches don't inherit them
    (they may hold the token)."""
    return create_app(Settings.model_validate_json(os.environ.pop(SETTINGS_ENV)))


def _mount_static(app: FastAPI, static_dir: Path) -> None:
    index = static_dir / "index.html"
    if not index.is_file():
        return
    if (static_dir / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(404, f"no API route /{path}")
        candidate = (static_dir / path).resolve()
        inside = candidate.is_relative_to(static_dir.resolve())
        if path and candidate != index.resolve() and candidate.is_file() and inside:
            return FileResponse(candidate)
        # Browsers ask for the page each time: it names the client's files of this version.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
