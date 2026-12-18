"""Runtime descriptions."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

SupportLevel = Literal["supported", "experimental", "unknown-format"]


class LocalRuntime(BaseModel):
    """A local build or installation to register: the binary, its build directory or its
    installation prefix."""

    path: str
    name: str | None = None


class Capabilities(BaseModel):
    trace_messages: bool = False
    status_file: bool = False
    json_logs: bool = False
    trace_timings: bool = False
    control_api: bool = False
    serve: bool = False


class RuntimeInfo(BaseModel):
    version: str
    sdk: str | None = None
    pmp: str | None = None
    platform: str | None = None
    compiler: str | None = None
    build_type: str | None = None
    formats: dict[str, str] = Field(default_factory=dict)
    capabilities: Capabilities = Field(default_factory=Capabilities)


class GitInfo(BaseModel):
    source_dir: str
    commit: str | None = None
    branch: str | None = None
    describe: str | None = None
    dirty: bool = False


class RuntimeEntry(BaseModel):
    id: str
    name: str
    kind: Literal["release", "local"]
    binary: str
    root: str
    info: RuntimeInfo | None = None
    git: GitInfo | None = None
    support: SupportLevel | None = None
    status: Literal["ok", "missing", "error"] = "ok"
    error: str | None = None
    probed_at: str | None = None
    binary_mtime: float | None = None
    examples: str | None = None
    """The example workflows installed with the runtime (its examples archive), if any."""

    @property
    def label(self) -> str:
        parts = [self.info.version if self.info else "?"]
        if self.git:
            if self.git.branch:
                parts.append(self.git.branch)
            if self.git.commit:
                parts.append(self.git.commit[:7] + ("+dirty" if self.git.dirty else ""))
        elif self.kind == "release":
            parts.append("release")
        return " · ".join(parts)
