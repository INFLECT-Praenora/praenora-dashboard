"""Saved views: plots of the Plot panel, under a name, for any run with their message types."""

from __future__ import annotations

import threading
import uuid
from datetime import UTC, datetime
from typing import Any

from praenora_dashboard.db import Database

COLLECTION = "views"


class ViewNotFound(LookupError):
    pass


class ViewChanged(RuntimeError):
    """The view was changed after it was read."""


class ViewStore:
    def __init__(self, db: Database) -> None:
        self.db = db
        self._lock = threading.Lock()  # from reading a view to replacing or deleting it

    def list(self) -> list[dict[str, Any]]:
        return self.db.all(COLLECTION)

    def create(self, name: str, about: str, plot: dict[str, Any]) -> dict[str, Any]:
        return self._put(uuid.uuid4().hex[:12], name, about, plot)

    def replace(
        self, id: str, name: str, about: str, plot: dict[str, Any], read_at: str | None = None
    ) -> dict[str, Any]:
        """Replace a view; with `read_at`, only the one whose `updated_at` that is."""
        with self._lock:
            self._check(id, read_at)
            return self._put(id, name, about, plot)

    def delete(self, id: str, read_at: str | None = None) -> None:
        """Delete a view; with `read_at`, only the one whose `updated_at` that is."""
        with self._lock:
            self._check(id, read_at)
            self.db.delete(COLLECTION, id)

    def _check(self, id: str, read_at: str | None) -> None:
        now = self.db.get(COLLECTION, id)
        if now is None:
            raise ViewNotFound(id)
        if read_at is not None and read_at != now["updated_at"]:
            raise ViewChanged(id)

    def _put(self, id: str, name: str, about: str, plot: dict[str, Any]) -> dict[str, Any]:
        at = datetime.now(UTC).isoformat(timespec="microseconds")
        doc = {"id": id, "name": name, "about": about, "updated_at": at, "plot": plot}
        self.db.put(COLLECTION, id, doc, at)
        return doc
