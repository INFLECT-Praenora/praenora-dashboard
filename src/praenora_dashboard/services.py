"""Everything the API handlers share, built once per application."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from praenora_dashboard.config import Settings
from praenora_dashboard.db import Database
from praenora_dashboard.layouts import LayoutStore
from praenora_dashboard.paths import confine
from praenora_dashboard.runs.driver_attach import AttachmentRegistry
from praenora_dashboard.runs.hub import EventHub
from praenora_dashboard.runs.manager import RunManager
from praenora_dashboard.runs.store import RunStore
from praenora_dashboard.runs.timeline import FINISHED
from praenora_dashboard.runtimes.compat import Compat
from praenora_dashboard.runtimes.registry import RuntimeRegistry
from praenora_dashboard.runtimes.releases import ReleaseClient
from praenora_dashboard.views import ViewStore
from praenora_dashboard.workspaces.models import Workspace, WorkspaceBody
from praenora_dashboard.workspaces.registry import WorkspaceRegistry


@dataclass
class Services:
    settings: Settings
    db: Database
    compat: Compat
    runtimes: RuntimeRegistry
    workspaces: WorkspaceRegistry
    runs: RunStore
    hub: EventHub
    manager: RunManager
    attachments: AttachmentRegistry
    layouts: LayoutStore
    views: ViewStore
    releases: ReleaseClient
    cache: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def build(cls, settings: Settings) -> Services:
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        db = Database(settings.db_path)
        db.migrate()
        compat = Compat.load()
        runtimes = RuntimeRegistry(db, compat)
        workspaces = WorkspaceRegistry(db)
        runs = RunStore(db, settings.runs_dir)
        for record in runs.list():  # whatever was followed when a previous server stopped
            if record.state not in FINISHED:
                record.state = "stopped"
                record.error = {
                    "name": "LOST",
                    "message": "the dashboard server stopped while following this run",
                }
                runs.save(record)
        hub = EventHub()
        manager = RunManager(runs, runtimes, workspaces, hub, max_live=settings.max_live_runs)
        return cls(
            settings=settings,
            db=db,
            compat=compat,
            runtimes=runtimes,
            workspaces=workspaces,
            runs=runs,
            hub=hub,
            manager=manager,
            attachments=AttachmentRegistry(runs, manager),
            layouts=LayoutStore(db),
            views=ViewStore(db),
            releases=ReleaseClient(settings.github_repo, settings.github_token),
        )

    def check_registrable(self, path: Path) -> Path:
        """A path an operator registers (runtime, workspace, import) must lie under the
        allowed roots, when the server has any, or under the runtimes the dashboard installed
        (whose example workflows can be registered as a workspace)."""
        if not self.settings.allowed_roots:
            return path.expanduser().resolve()
        return confine(path, [*self.settings.allowed_roots, self.settings.runtimes_dir])

    def check_workspace(self, body: WorkspaceBody, id: str = "") -> Workspace:
        """The workspace `body` describes, with its root resolved, once that root is a
        registrable directory and its search paths are registrable."""
        root = self.check_registrable(Path(body.root))
        if not root.is_dir():
            raise FileNotFoundError(f"{root} is not a directory")
        for path in (*body.module_paths, *body.provider_paths, *body.catalog_paths):
            self.check_registrable(root / Path(path).expanduser())  # as Workspace.resolved does
        return Workspace(id=id, **{**body.model_dump(), "root": str(root)})

    async def close(self) -> None:
        await self.attachments.close()
        await self.manager.shutdown()
        self.db.close()
