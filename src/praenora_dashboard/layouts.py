"""Saved GUI layouts: named JSON documents (dockview state plus panel settings)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from praenora_dashboard.db import Database

COLLECTION = "layouts"


class LayoutStore:
    def __init__(self, db: Database) -> None:
        self.db = db

    def list(self) -> list[dict[str, Any]]:
        return [{"name": d["name"], "updated_at": d["updated_at"]} for d in self.db.all(COLLECTION)]

    def get(self, name: str) -> dict[str, Any] | None:
        return self.db.get(COLLECTION, name)

    def put(self, name: str, layout: dict[str, Any]) -> dict[str, Any]:
        doc = {"name": name, "updated_at": datetime.now(UTC).isoformat(), "layout": layout}
        self.db.put(COLLECTION, name, doc, doc["updated_at"])
        return doc

    def delete(self, name: str) -> bool:
        return self.db.delete(COLLECTION, name)
