"""Release consistency: one version everywhere, and a release workflow with pinned actions."""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

import yaml

from praenora_dashboard import __version__

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
SEMVER = re.compile(r"\d+\.\d+\.\d+")


def project_version() -> str:
    return tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]


def test_project_version_is_plain_semver() -> None:
    assert SEMVER.fullmatch(project_version())


def test_every_file_names_the_project_version() -> None:
    version = project_version()
    package = json.loads((ROOT / "frontend" / "package.json").read_text())
    lock = json.loads((ROOT / "frontend" / "package-lock.json").read_text())
    uv_lock = tomllib.loads((ROOT / "uv.lock").read_text())
    (locked,) = [p for p in uv_lock["package"] if p["name"] == "praenora-dashboard"]
    assert {
        "src/praenora_dashboard/__init__.py": __version__,
        "frontend/package.json": package["version"],
        "frontend/package-lock.json": lock["version"],
        "frontend/package-lock.json packages['']": lock["packages"][""]["version"],
        "uv.lock": locked["version"],
    } == dict.fromkeys(
        [
            "src/praenora_dashboard/__init__.py",
            "frontend/package.json",
            "frontend/package-lock.json",
            "frontend/package-lock.json packages['']",
            "uv.lock",
        ],
        version,
    )


def test_packages_carry_the_built_client() -> None:
    # The client is git-ignored, so hatch takes it only as an artifact; `uv build` builds the
    # wheel from the sdist, so both targets need it.
    hatch = tomllib.loads((ROOT / "pyproject.toml").read_text())["tool"]["hatch"]["build"]
    assert "src/praenora_dashboard/static/**" in hatch.get("artifacts", [])


def test_build_workflow_exists() -> None:
    assert (WORKFLOWS / "build.yml").is_file()


def test_actions_are_pinned_to_commits() -> None:
    pinned = re.compile(r"uses: [\w.-]+/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$")
    lines = [
        (path.name, n, line.strip())
        for path in sorted(WORKFLOWS.glob("*.yml"))
        for n, line in enumerate(path.read_text().splitlines(), 1)
        if re.match(r"\s*(- )?uses:", line)
    ]
    assert lines
    assert [entry for entry in lines if not pinned.fullmatch(entry[2].removeprefix("- "))] == []


def test_runners_are_fixed_images() -> None:
    fixed = re.compile(r"ubuntu-\d+\.\d+|macos-\d+|windows-\d+")
    labels: list[str] = []
    for path in WORKFLOWS.glob("*.yml"):
        for job in yaml.safe_load(path.read_text())["jobs"].values():
            runs_on = job["runs-on"]
            if runs_on == "${{ matrix.runner }}":
                labels += job["strategy"]["matrix"]["runner"]
            else:
                labels.append(runs_on)
    assert labels
    assert [label for label in labels if not fixed.fullmatch(label)] == []
