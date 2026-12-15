"""Refuse requests addressed to another host name (DNS rebinding) when no token protects the API.

A page on `attacker.example` whose name the attacker re-points at 127.0.0.1 would otherwise reach
a token-less dashboard as a same-origin page. Its requests carry `Host: attacker.example`.
"""

from __future__ import annotations

from starlette.responses import PlainTextResponse
from starlette.types import ASGIApp, Receive, Scope, Send
from starlette.websockets import WebSocketClose

LOOPBACK = frozenset({"localhost", "127.0.0.1", "::1"})
WILDCARD = frozenset({"", "0.0.0.0", "::"})


def host_name(header: str) -> str:
    """The name in a Host header, without its port (`[::1]:8765` → `::1`)."""
    header = header.strip().lower()
    if header.startswith("["):
        close = header.find("]")
        return header[1:close] if close > 0 else header
    return header.rsplit(":", 1)[0] if header.count(":") == 1 else header


def allowed_hosts(bind: str, extra: list[str]) -> frozenset[str]:
    names = set(LOOPBACK) | {host_name(h) for h in extra}
    if bind not in WILDCARD:
        names.add(host_name(bind))
    return frozenset(names)


class HostCheck:
    def __init__(self, app: ASGIApp, allowed: frozenset[str]) -> None:
        self.app, self.allowed = app, allowed

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            headers = dict(scope.get("headers") or [])
            name = host_name(headers.get(b"host", b"").decode("latin-1"))
            if name not in self.allowed:
                if scope["type"] == "http":
                    response = PlainTextResponse(
                        f"host {name!r} not allowed (serve --allow-host adds names)",
                        status_code=400,
                    )
                    await response(scope, receive, send)
                else:
                    await WebSocketClose(code=1008)(scope, receive, send)
                return
        await self.app(scope, receive, send)
