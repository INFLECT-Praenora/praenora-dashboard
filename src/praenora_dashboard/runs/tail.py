"""Follow files that a run writes: appended lines and atomically replaced documents."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


class LineTailer:
    """Complete lines appended to a file since the last call; a partial line waits."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.offset = 0
        self.count = 0

    def read_lines(self) -> list[str]:
        try:
            with self.path.open("rb") as fh:
                fh.seek(self.offset)
                data = fh.read()
        except FileNotFoundError:
            return []
        end = data.rfind(b"\n")
        if end < 0:
            return []
        self.offset += end + 1
        # bytes split on b"\n" only: str.splitlines() would also split on U+2028/2029/0085
        lines = [raw.decode("utf-8", errors="replace") for raw in data[:end].split(b"\n")]
        self.count += len(lines)
        return lines


class DocumentWatcher:
    """A JSON document replaced by rename (the status file): the new content, once per change."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._stamp: tuple[int, int, int] | None = None

    def poll(self) -> dict[str, Any] | None:
        try:
            st = self.path.stat()
        except FileNotFoundError:
            return None
        stamp = (st.st_ino, st.st_mtime_ns, st.st_size)
        if stamp == self._stamp:
            return None
        try:
            doc = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        self._stamp = stamp
        return doc if isinstance(doc, dict) else None
