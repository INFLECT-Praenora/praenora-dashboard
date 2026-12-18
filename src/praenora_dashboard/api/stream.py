"""WS /api/runs/{id}/stream: a run's summary, then its events as they happen."""

from __future__ import annotations

import asyncio
import contextlib

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from praenora_dashboard.api.auth import websocket_subprotocol, websocket_token_ok
from praenora_dashboard.runs.store import RunNotFound
from praenora_dashboard.services import Services

router = APIRouter()


@router.websocket("/runs/{run_id}/stream")
async def stream(websocket: WebSocket, run_id: str) -> None:
    if not websocket_token_ok(websocket):
        await websocket.close(code=4401)
        return
    services: Services = websocket.app.state.services
    try:
        subscription, summary = services.manager.subscribe(run_id)
    except RunNotFound:
        await websocket.close(code=4404)
        return
    await websocket.accept(subprotocol=websocket_subprotocol(websocket))
    live = run_id in services.manager.live

    async def watch_disconnect() -> None:
        with contextlib.suppress(WebSocketDisconnect):
            while True:
                await websocket.receive_text()
        subscription.close()

    watcher = asyncio.create_task(watch_disconnect())
    try:
        await websocket.send_json({"type": "hello", "live": live, "summary": summary})
        async for batch in subscription:
            await websocket.send_json({"type": "events", "events": batch})
        message = {"type": "resync"} if subscription.overflowed else {"type": "end"}
        await websocket.send_json(message)
        await websocket.close()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        subscription.close()
        watcher.cancel()
