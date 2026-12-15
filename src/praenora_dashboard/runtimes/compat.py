"""What the dashboard knows about runtime versions and formats (`compat/runtimes.toml`)."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass, field
from pathlib import Path

from praenora_dashboard.runtimes.models import RuntimeInfo, SupportLevel

PACKAGED_FILE = Path(__file__).resolve().parents[1] / "compat" / "runtimes.toml"  # installed
SOURCE_FILE = Path(__file__).resolve().parents[3] / "compat" / "runtimes.toml"  # in a checkout
COMPAT_FILE = PACKAGED_FILE if PACKAGED_FILE.is_file() else SOURCE_FILE
RELEASE_BRANCHES = {"main", "master", "HEAD"}


@dataclass
class Compat:
    formats: dict[str, list[str]] = field(default_factory=dict)
    runtimes: dict[str, dict] = field(default_factory=dict)

    @classmethod
    def load(cls, path: Path = COMPAT_FILE) -> Compat:
        if not path.is_file():
            return cls()
        doc = tomllib.loads(path.read_text())
        return cls(
            formats={k: list(v) for k, v in doc.get("formats", {}).items()},
            runtimes={r["version"]: r for r in doc.get("runtime", [])},
        )

    def unknown_formats(self, info: RuntimeInfo) -> dict[str, str]:
        return {
            kind: version
            for kind, version in info.formats.items()
            if kind in self.formats and version not in self.formats[kind]
        }

    def key(self, info: RuntimeInfo, branch: str | None = None) -> str:
        if branch and branch not in RELEASE_BRANCHES:
            return f"{info.version}+{branch}"
        return info.version

    def support_level(self, info: RuntimeInfo, branch: str | None = None) -> SupportLevel:
        if self.unknown_formats(info):
            return "unknown-format"
        entry = self.runtimes.get(self.key(info, branch))
        if entry and entry.get("status") == "supported":
            return "supported"
        return "experimental"

    def to_dict(self) -> dict:
        return {"formats": self.formats, "runtimes": list(self.runtimes.values())}
