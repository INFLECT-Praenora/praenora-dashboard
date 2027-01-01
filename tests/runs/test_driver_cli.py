import json
import shutil
from pathlib import Path
from types import SimpleNamespace

from praenora_dashboard.db import Database
from praenora_dashboard.runs.driver_cli import LiveRun
from praenora_dashboard.runs.hub import EventHub
from praenora_dashboard.runs.models import RunPaths
from praenora_dashboard.runs.store import RunStore
from praenora_dashboard.runs.timeline import RunTimeline
from tests.conftest import FIXTURES


def test_malformed_records_are_skipped_not_fatal(tmp_path) -> None:
    db = Database(tmp_path / "db.sqlite")
    db.migrate()
    record = RunStore(db, tmp_path / "runs").create(name="r", config="c")
    fixture = RunPaths.for_dir(FIXTURES / "v0.2.0-estimate-predict")
    good = fixture.log.read_text().splitlines()[:6]
    bad = json.loads(good[0])
    bad["severity_number"] = "loud"
    paths = record.paths()
    paths.log.write_text("\n".join([json.dumps(bad), *good]) + "\n")
    paths.trace.parent.mkdir(parents=True, exist_ok=True)
    paths.trace.write_text("{not json\n")
    live = LiveRun(record, [], RunTimeline([]), EventHub(), lambda r: None)
    live._drain()
    assert len(live.timeline.records) == len(good)
    assert live.malformed == 2


def test_a_followed_run_is_read_only_within_its_directory(tmp_path: Path) -> None:
    db = Database(tmp_path / "db.sqlite")
    db.migrate()
    store = RunStore(db, tmp_path / "runs")
    fixture = FIXTURES / "v0.4.0-estimate-predict"

    def followed(linked: bool) -> LiveRun:
        record = store.create(name="r", config="c")
        for name in ("run.log", "status.json", "out/run-record.json", "out/trace"):
            path = Path(record.dir) / name
            path.parent.mkdir(exist_ok=True)
            if linked:
                path.symlink_to(fixture / name)
            elif name == "out/trace":
                shutil.copytree(fixture / name, path)
            else:
                shutil.copy(fixture / name, path)
        live = LiveRun(record, [], RunTimeline([]), EventHub(), lambda r: None)
        live.process = SimpleNamespace(returncode=0)  # pyright: ignore[reportAttributeAccessIssue]
        live._drain()
        live._finish()
        return live

    def read(live: LiveRun) -> list[bool]:
        timeline = live.timeline
        found = (timeline.records, timeline.entries, timeline.status, live.record.workflow)
        return [*map(bool, found), timeline.to_summary()["has_timings"]]

    assert read(followed(linked=False)) == [True] * 5
    assert read(followed(linked=True)) == [False] * 5
