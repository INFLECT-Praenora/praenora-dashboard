"""Fan run events out to subscribers (WebSocket clients) in batches."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import AsyncIterator
from typing import Any

from pydantic import BaseModel

QUEUE_BATCHES = 256


class Subscription:
    def __init__(self, hub: EventHub, run_id: str) -> None:
        self.hub, self.run_id = hub, run_id
        self.queue: asyncio.Queue[list[dict[str, Any]] | None] = asyncio.Queue(QUEUE_BATCHES)
        self.overflowed = False

    def put(self, batch: list[dict[str, Any]] | None) -> None:
        try:
            self.queue.put_nowait(batch)
        except asyncio.QueueFull:
            self.overflowed = True  # the client must resynchronize from a fresh summary
            self.close()

    def end(self) -> None:
        """The run is over: deliver what is queued, then stop."""
        self.hub._subs[self.run_id].discard(self)
        try:
            self.queue.put_nowait(None)
        except asyncio.QueueFull:
            self.overflowed = True
            self.close()

    def close(self) -> None:
        """Stop now, dropping anything queued."""
        self.hub._subs[self.run_id].discard(self)
        while not self.queue.empty():
            self.queue.get_nowait()
        self.queue.put_nowait(None)

    def __aiter__(self) -> AsyncIterator[list[dict[str, Any]]]:
        return self._iterate()

    async def _iterate(self) -> AsyncIterator[list[dict[str, Any]]]:
        while True:
            batch = await self.queue.get()
            if batch is None:
                return
            yield batch


class EventHub:
    def __init__(self) -> None:
        self._subs: dict[str, set[Subscription]] = defaultdict(set)

    def subscribe(self, run_id: str) -> Subscription:
        sub = Subscription(self, run_id)
        self._subs[run_id].add(sub)
        return sub

    def publish(self, run_id: str, events: list[Any]) -> None:
        if not events or not self._subs.get(run_id):
            return
        batch = [e.model_dump(mode="json") if isinstance(e, BaseModel) else e for e in events]
        for sub in list(self._subs[run_id]):
            sub.put(batch)

    def close_run(self, run_id: str) -> None:
        for sub in list(self._subs.get(run_id, ())):
            sub.end()
        self._subs.pop(run_id, None)
