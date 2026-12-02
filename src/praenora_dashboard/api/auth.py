"""Bearer-token check for the API."""

from __future__ import annotations

import secrets

from fastapi import HTTPException, Request, WebSocket, status


def _expected(conn: Request | WebSocket) -> str | None:
    return conn.app.state.settings.token


def check_token(provided: str | None, expected: str | None) -> bool:
    if expected is None:
        return True
    return provided is not None and secrets.compare_digest(provided, expected)


def require_token(request: Request) -> None:
    header = request.headers.get("authorization", "")
    provided = header[7:] if header.lower().startswith("bearer ") else None
    if not check_token(provided, _expected(request)):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "a valid bearer token is required",
            headers={"WWW-Authenticate": "Bearer"},
        )


def websocket_token_ok(websocket: WebSocket) -> bool:
    return check_token(websocket.query_params.get("token"), _expected(websocket))
