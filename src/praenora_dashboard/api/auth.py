"""Bearer-token check for the API."""

from __future__ import annotations

import base64
import binascii
import secrets

from fastapi import HTTPException, Request, WebSocket, status

# The run stream takes its token as a WebSocket subprotocol, `praenora.token.<base64url>`, offered
# with STREAM_PROTOCOL: browsers cannot set headers on a WebSocket, and a URL query string would
# land in access logs. The server accepts STREAM_PROTOCOL, never the one carrying the token.
STREAM_PROTOCOL = "praenora.stream"
TOKEN_PROTOCOL_PREFIX = "praenora.token."


def _expected(conn: Request | WebSocket) -> str | None:
    return conn.app.state.settings.token


def check_token(provided: str | None, expected: str | None) -> bool:
    if expected is None:
        return True
    # compare bytes: compare_digest refuses str holding non-ASCII characters
    return provided is not None and secrets.compare_digest(provided.encode(), expected.encode())


def require_token(request: Request) -> None:
    header = request.headers.get("authorization", "")
    provided = header[7:] if header.lower().startswith("bearer ") else None
    if not check_token(provided, _expected(request)):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "a valid bearer token is required",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _protocol_token(protocols: list[str]) -> str | None:
    for protocol in protocols:
        if protocol.startswith(TOKEN_PROTOCOL_PREFIX):
            encoded = protocol.removeprefix(TOKEN_PROTOCOL_PREFIX)
            try:
                return base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)).decode()
            except (binascii.Error, UnicodeDecodeError):
                return None
    return None


def websocket_token_ok(websocket: WebSocket) -> bool:
    protocols: list[str] = websocket.scope.get("subprotocols", [])
    return check_token(_protocol_token(protocols), _expected(websocket))


def websocket_subprotocol(websocket: WebSocket) -> str | None:
    """The subprotocol to accept: STREAM_PROTOCOL when offered, as clients sending a token do."""
    return STREAM_PROTOCOL if STREAM_PROTOCOL in websocket.scope.get("subprotocols", []) else None
