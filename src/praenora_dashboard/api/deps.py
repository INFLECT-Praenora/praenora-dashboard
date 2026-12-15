"""Shared API plumbing: the services and the mapping of errors to HTTP statuses."""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from praenora_dashboard.paths import PathNotAllowed
from praenora_dashboard.runs.driver_attach import AttachError
from praenora_dashboard.runs.manager import RunError
from praenora_dashboard.runs.store import RunNotFound
from praenora_dashboard.runtimes.cli import CliError
from praenora_dashboard.runtimes.probe import ProbeError
from praenora_dashboard.runtimes.registry import RuntimeNotFound
from praenora_dashboard.runtimes.releases import ReleaseError
from praenora_dashboard.services import Services
from praenora_dashboard.workspaces.registry import WorkspaceNotFound


def get_services(request: Request) -> Services:
    return request.app.state.services


def install_error_handlers(app: FastAPI) -> None:
    def handler(status: int):
        async def handle(_request: Request, exc: Exception) -> JSONResponse:
            return JSONResponse({"detail": str(exc)}, status_code=status)

        return handle

    for exc_type, status in (
        (RuntimeNotFound, 404),
        (WorkspaceNotFound, 404),
        (RunNotFound, 404),
        (PathNotAllowed, 403),
        (RunError, 409),
        (AttachError, 422),
        (ProbeError, 422),
        (ReleaseError, 502),
        (FileNotFoundError, 400),
    ):
        app.add_exception_handler(exc_type, handler(status))

    async def cli_error(_request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, CliError)
        return JSONResponse({"detail": exc.to_dict()}, status_code=422)

    app.add_exception_handler(CliError, cli_error)
