"""Server settings."""

from __future__ import annotations

import os
from pathlib import Path

import platformdirs
from pydantic import BaseModel, Field

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
TOKEN_ENV = "PRAENORA_DASHBOARD_TOKEN"
GITHUB_TOKEN_ENV = "GITHUB_TOKEN"


def default_data_dir() -> Path:
    return Path(platformdirs.user_data_dir("praenora-dashboard"))


class Settings(BaseModel):
    """Everything the server needs to know at startup."""

    host: str = DEFAULT_HOST
    port: int = DEFAULT_PORT
    data_dir: Path = Field(default_factory=default_data_dir)
    token: str | None = None
    github_repo: str = "INFLECT-Praenora/praenora-runtime"
    github_token: str | None = None
    static_dir: Path | None = None
    allowed_roots: list[Path] = Field(default_factory=list)
    """When set, runtimes, workspaces and imports may only be registered under these."""
    max_live_runs: int = 4
    allowed_hosts: list[str] = Field(default_factory=list)  # Host names beyond loopback

    @classmethod
    def from_env(cls, **overrides: object) -> Settings:
        values: dict[str, object] = {
            "token": os.environ.get(TOKEN_ENV) or None,
            "github_token": os.environ.get(GITHUB_TOKEN_ENV) or None,
        }
        values.update({k: v for k, v in overrides.items() if v is not None})
        return cls.model_validate(values)

    @property
    def db_path(self) -> Path:
        return self.data_dir / "dashboard.db"

    @property
    def runs_dir(self) -> Path:
        return self.data_dir / "runs"

    @property
    def runtimes_dir(self) -> Path:
        return self.data_dir / "runtimes"
