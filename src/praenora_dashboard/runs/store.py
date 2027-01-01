"""Runs on disk (one directory each) with their records in the database."""

from __future__ import annotations

import json
import secrets
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from praenora_dashboard.db import Database
from praenora_dashboard.paths import PathNotAllowed
from praenora_dashboard.runs.models import RunPaths, RunRecord

COLLECTION = "runs"


class RunNotFound(LookupError):
    pass


def now() -> str:
    return datetime.now(UTC).isoformat()


def new_run_id() -> str:
    return datetime.now(UTC).strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(2)


class RunStore:
    def __init__(self, db: Database, runs_root: Path) -> None:
        self.db = db
        self.runs_root = runs_root
        runs_root.mkdir(parents=True, exist_ok=True)

    def create(self, **fields: Any) -> RunRecord:
        run_id = new_run_id()
        root = self.runs_root / run_id
        root.mkdir(parents=True)
        record = RunRecord(id=run_id, created_at=now(), dir=str(root), **fields)
        return self.save(record)

    def save(self, record: RunRecord) -> RunRecord:
        self.db.put(COLLECTION, record.id, record.model_dump(mode="json"), now())
        return record

    def list(self) -> list[RunRecord]:
        records = [RunRecord.model_validate(d) for d in self.db.all(COLLECTION)]
        return sorted(records, key=lambda r: r.created_at, reverse=True)

    def get(self, run_id: str) -> RunRecord | None:
        doc = self.db.get(COLLECTION, run_id)
        return None if doc is None else RunRecord.model_validate(doc)

    def require(self, run_id: str) -> RunRecord:
        record = self.get(run_id)
        if record is None:
            raise RunNotFound(f"no run {run_id}")
        return record

    def delete(self, run_id: str) -> bool:
        record = self.get(run_id)
        if record is None:
            return False
        root = Path(record.dir).resolve()
        if root.is_relative_to(self.runs_root.resolve()) and root != self.runs_root.resolve():
            shutil.rmtree(root, ignore_errors=True)
        return self.db.delete(COLLECTION, run_id)

    def import_dir(self, path: Path, name: str | None = None) -> RunRecord:
        """Register a finished run made elsewhere: a dashboard-style run directory (`run.log`,
        `status.json`, `out/`) or a runtime output directory (holding `run-record.json`)."""
        path = path.expanduser().resolve()
        try:
            whole = (path / "out" / "run-record.json").is_file() or (path / "run.log").is_file()
            output = (path / "run-record.json").is_file()
        except PermissionError as exc:
            raise PathNotAllowed(f"{path} cannot be read by the server") from exc
        if whole:
            source = RunPaths.for_dir(path)
        elif output:
            source = RunPaths(
                root=path, log=path / "run.log", status=path / "status.json", out=path
            )
        else:
            raise RunNotFound(f"{path} holds no run (no run-record.json or run.log)")
        if linked := source.linked_outside():
            raise PathNotAllowed(
                f"{path} links to files outside it ({', '.join(linked)}), which the dashboard does "
                "not read: import a directory that holds the run's files themselves"
            )
        doc = _read_json(source.record) or {}
        execution, repro = doc.get("execution") or {}, doc.get("reproducibility") or {}
        workflow = repro.get("workflow") or {}
        record = self.create(
            name=name or path.name,
            source="imported",
            state=str(execution.get("status") or "completed"),
            fingerprint=doc.get("fingerprint"),
            workflow={"name": workflow.get("name"), "version": workflow.get("version")}
            if workflow
            else None,
            started_at=execution.get("started_at"),
            finished_at=execution.get("finished_at"),
            error=execution.get("error"),
            log_path=str(source.log),
            status_path=str(source.status),
            out_path=str(source.out),
        )
        if source.holds(source.graph):
            shutil.copy(source.graph, record.paths().graph)
        return record


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return doc if isinstance(doc, dict) else None
