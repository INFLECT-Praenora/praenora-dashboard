"""A small sqlite document store: one table per collection, JSON documents keyed by id."""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
COLLECTIONS = ("runtimes", "workspaces", "runs", "layouts", "attachments", "views")


class Database:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._conn.execute("PRAGMA journal_mode=WAL")

    def migrate(self) -> None:
        with self._lock:
            self._conn.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
            for name in COLLECTIONS:
                self._conn.execute(
                    f"CREATE TABLE IF NOT EXISTS {name} ("
                    "id TEXT PRIMARY KEY, seq INTEGER, updated_at TEXT, doc TEXT NOT NULL)"
                )
            self._conn.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)",
                (str(SCHEMA_VERSION),),
            )

    def _table(self, collection: str) -> str:
        if collection not in COLLECTIONS:
            raise ValueError(f"unknown collection {collection!r}")
        return collection

    def put(self, collection: str, id: str, doc: dict[str, Any], updated_at: str = "") -> None:
        table = self._table(collection)
        with self._lock:
            row = self._conn.execute(f"SELECT seq FROM {table} WHERE id = ?", (id,)).fetchone()
            if row is None:
                seq = self._conn.execute(
                    f"SELECT COALESCE(MAX(seq), 0) + 1 FROM {table}"
                ).fetchone()[0]
            else:
                seq = row[0]
            self._conn.execute(
                f"INSERT OR REPLACE INTO {table} (id, seq, updated_at, doc) VALUES (?, ?, ?, ?)",
                (id, seq, updated_at, json.dumps(doc)),
            )

    def get(self, collection: str, id: str) -> dict[str, Any] | None:
        table = self._table(collection)
        with self._lock:
            row = self._conn.execute(f"SELECT doc FROM {table} WHERE id = ?", (id,)).fetchone()
        return None if row is None else json.loads(row[0])

    def all(self, collection: str) -> list[dict[str, Any]]:
        table = self._table(collection)
        with self._lock:
            rows = self._conn.execute(f"SELECT doc FROM {table} ORDER BY seq").fetchall()
        return [json.loads(r[0]) for r in rows]

    def delete(self, collection: str, id: str) -> bool:
        table = self._table(collection)
        with self._lock:
            cur = self._conn.execute(f"DELETE FROM {table} WHERE id = ?", (id,))
        return cur.rowcount > 0

    def close(self) -> None:
        with self._lock:
            self._conn.close()
