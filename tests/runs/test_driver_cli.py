import json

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
