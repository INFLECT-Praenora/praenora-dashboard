import asyncio
import base64
import json
import os
import shutil
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from praenora_dashboard.app import create_app
from praenora_dashboard.config import Settings
from praenora_dashboard.runs import manager as run_manager
from praenora_dashboard.runs.models import RunRecord
from praenora_dashboard.runs.timeline import RunTimeline, load_run_timeline
from praenora_dashboard.runtimes.releases import host_platform
from tests.conftest import FIXTURES
from tests.fakes.releases import fake_github, release_doc, tar_xz, with_checksums

WS = Path(__file__).parents[1] / "fixtures" / "workspaces" / "estimate-predict"


@pytest.fixture
def client(tmp_path: Path):
    app = create_app(Settings(data_dir=tmp_path / "data"))
    with TestClient(app, base_url="http://127.0.0.1") as c:
        yield c


def setup_run_env(client: TestClient, binary: Path) -> tuple[str, str]:
    rt = client.post("/api/runtimes", json={"path": str(binary.parent.parent), "name": "fake"})
    assert rt.status_code == 201, rt.text
    ws = client.post("/api/workspaces", json={"name": "ep", "root": str(WS)})
    assert ws.status_code == 201, ws.text
    return rt.json()["id"], ws.json()["id"]


def wait_state(client: TestClient, run_id: str, states: set[str], timeout: float = 15) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        record = client.get(f"/api/runs/{run_id}").json()
        if record["state"] in states:
            return record
        time.sleep(0.05)
    raise AssertionError(f"run {run_id} never reached {states}")


def test_runtime_and_workspace_endpoints(client: TestClient, fake_runtime) -> None:
    rt_id, ws_id = setup_run_env(client, fake_runtime("develop-estimate-predict"))
    runtimes = client.get("/api/runtimes").json()
    assert runtimes[0]["id"] == rt_id and runtimes[0]["info"]["capabilities"]["trace_timings"]
    assert runtimes[0]["label"].startswith("0.2.0")
    configs = client.get(f"/api/workspaces/{ws_id}/configs").json()
    assert configs == [
        {
            "path": "workflow.yaml",
            "workflow": {"name": "example.estimate-predict", "version": "0.1.0"},
        }
    ]
    graph = client.get(
        f"/api/workspaces/{ws_id}/graph", params={"config": "workflow.yaml", "runtime_id": rt_id}
    )
    assert graph.status_code == 200 and len(graph.json()["nodes"]) == 5
    assert client.post(f"/api/runtimes/{rt_id}/refresh").status_code == 200
    assert client.get("/api/compat").json()["formats"]["status-snapshot"] == ["0.1.0"]


def test_a_workspace_chooses_where_its_runs_start(client: TestClient, fake_runtime) -> None:
    rt_id, ws_id = setup_run_env(client, fake_runtime())
    assert client.get("/api/workspaces").json()[0]["run_cwd"] == "run"  # posted without it
    body = {"name": "ep", "root": str(WS), "run_cwd": "config"}
    assert client.put(f"/api/workspaces/{ws_id}", json=body).json()["run_cwd"] == "config"
    assert client.get("/api/workspaces").json()[0]["run_cwd"] == "config"
    bad = client.put(f"/api/workspaces/{ws_id}", json={**body, "run_cwd": "elsewhere"})
    assert bad.status_code == 422
    run = client.post(
        "/api/runs", json={"runtime_id": rt_id, "workspace_id": ws_id, "config": "workflow.yaml"}
    )
    assert run.status_code == 201, run.text
    record = wait_state(client, run.json()["id"], {"completed", "failed"})
    assert (record["state"], record["cwd"]) == ("completed", str(WS.resolve()))


def test_config_outside_workspace_is_forbidden(client: TestClient, fake_runtime) -> None:
    rt_id, ws_id = setup_run_env(client, fake_runtime())
    outside = {"config": "../../conftest.py", "runtime_id": rt_id}
    graph = client.get(f"/api/workspaces/{ws_id}/graph", params=outside)
    assert graph.status_code == 403
    validate = client.post(f"/api/workspaces/{ws_id}/validate", json=outside)
    assert validate.status_code == 403
    run = client.post("/api/runs", json={**outside, "workspace_id": ws_id})
    assert run.status_code == 403, run.text
    assert client.get("/api/runs").json() == []


def test_validate_reports_diagnostics(client: TestClient, fake_runtime) -> None:
    rt_id, ws_id = setup_run_env(client, fake_runtime(exit_code=3))
    response = client.post(
        f"/api/workspaces/{ws_id}/validate", json={"config": "workflow.yaml", "runtime_id": rt_id}
    )
    assert response.status_code == 422
    assert response.json()["detail"]["name"] == "CONFIG_INVALID"
    assert response.json()["detail"]["diagnostics"]


def test_run_lifecycle(client: TestClient, fake_runtime) -> None:
    rt_id, ws_id = setup_run_env(client, fake_runtime("v0.2.0-estimate-predict"))
    created = client.post(
        "/api/runs", json={"runtime_id": rt_id, "workspace_id": ws_id, "config": "workflow.yaml"}
    )
    assert created.status_code == 201, created.text
    run_id = created.json()["id"]
    record = wait_state(client, run_id, {"completed", "failed"})
    assert record["state"] == "completed"
    summary = client.get(f"/api/runs/{run_id}/timeline").json()
    assert len(summary["ticks"]) == 12
    logs = client.get(f"/api/runs/{run_id}/logs", params={"tick": 3}).json()
    assert logs["total"] > 0 and all(r["attributes"]["tick"] == 3 for r in logs["records"])
    entries = client.get(
        f"/api/runs/{run_id}/messages", params={"tick": 0, "step": "estimate"}
    ).json()
    first_in = next(e for e in entries if e["direction"] == "in")
    full = client.get(f"/api/runs/{run_id}/messages/{first_in['idx']}").json()
    assert full["envelope"]["source"] == first_in["source"]
    assert client.get(f"/api/runs/{run_id}/graph").json()["schedule"] == ["estimate", "predict"]
    assert client.get(f"/api/runs/{run_id}/record").json()["kind"] == "run-record"
    assert len(client.get(f"/api/runs/{run_id}/status-history").json()) >= 1
    assert client.get(f"/api/runs/{run_id}/messages/99999").status_code == 404
    assert client.delete(f"/api/runs/{run_id}").status_code == 204
    assert client.get(f"/api/runs/{run_id}").status_code == 404


def test_message_data_answers_several_messages_at_once(client: TestClient) -> None:
    run_id = client.post(
        "/api/runs/import", json={"path": str(FIXTURES / "v0.4.0-estimate-predict")}
    ).json()["id"]
    base = f"/api/runs/{run_id}"
    streams = {s["source"]: s for s in client.get(f"{base}/streams").json()["streams"]}
    wanted = streams["predict.predictions"]["idx"][2:5]
    answer = client.post(f"{base}/message-data", json={"idx": wanted}).json()
    assert [m["idx"] for m in answer["messages"]] == wanted
    assert [m["tick"] for m in answer["messages"]] == [2, 3, 4]
    assert answer["messages"][0]["data"]["predictions"] and answer["left"] == []
    later = client.get(f"{base}/streams", params={"after": wanted[-1] + 1}).json()
    assert all(min(s["idx"]) > wanted[-1] for s in later["streams"])
    assert client.post(f"{base}/message-data", json={"idx": [99999]}).status_code == 404
    assert client.post(f"{base}/message-data", json={"idx": [-1]}).status_code == 404
    assert client.post(f"{base}/message-data", json={"idx": [0] * 5001}).status_code == 422


def test_stream(client: TestClient, fake_runtime) -> None:
    rt_id, ws_id = setup_run_env(client, fake_runtime("develop-estimate-predict", delay=0.05))
    run_id = client.post(
        "/api/runs", json={"runtime_id": rt_id, "workspace_id": ws_id, "config": "workflow.yaml"}
    ).json()["id"]
    with client.websocket_connect(f"ws://127.0.0.1/api/runs/{run_id}/stream") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello" and hello["live"] is True
        ticks = {t["tick"] for t in hello["summary"]["ticks"] if t["duration_ns"] is not None}
        while True:
            message = ws.receive_json()
            if message["type"] == "end":
                break
            ticks |= {e["tick"] for e in message["events"] if e["kind"] == "tick"}
    assert ticks == set(range(12))
    timings = client.get(f"/api/runs/{run_id}/timings").json()
    assert sum(s["name"] == "invoke" for s in timings["spans"]) == 24


def stream_protocols(token: str) -> list[str]:
    encoded = base64.urlsafe_b64encode(token.encode()).decode().rstrip("=")
    return ["praenora.stream", f"praenora.token.{encoded}"]


def test_stream_takes_the_token_in_a_subprotocol_not_the_url(tmp_path: Path) -> None:
    app = create_app(Settings(data_dir=tmp_path / "data", token="s3cret"))
    with TestClient(app, base_url="http://127.0.0.1") as c:
        run_id = c.post(
            "/api/runs/import",
            json={"path": str(FIXTURES / "v0.2.0-estimate-predict")},
            headers={"Authorization": "Bearer s3cret"},
        ).json()["id"]
        stream = f"ws://127.0.0.1/api/runs/{run_id}/stream"
        with c.websocket_connect(stream, subprotocols=stream_protocols("s3cret")) as ws:
            assert ws.accepted_subprotocol == "praenora.stream"  # never the one carrying the token
            assert ws.receive_json()["type"] == "hello"
        refused = [
            (f"{stream}?token=s3cret", None),  # the URL lands in access logs
            (stream, stream_protocols("wrong")),
            (stream, stream_protocols("sécret")),
            (stream, ["praenora.stream", "praenora.token.!!"]),
            (stream, ["praenora.stream"]),
        ]
        for url, protocols in refused:
            with (
                pytest.raises(WebSocketDisconnect) as closed,
                c.websocket_connect(url, subprotocols=protocols),
            ):
                pass
            assert closed.value.code == 4401, (url, protocols)


def test_import_and_layouts(client: TestClient) -> None:
    imported = client.post(
        "/api/runs/import", json={"path": str(FIXTURES / "v0.2.0-estimate-predict")}
    )
    assert imported.status_code == 201
    run_id = imported.json()["id"]
    assert len(client.get(f"/api/runs/{run_id}/graph").json()["edges"]) == 5
    with client.websocket_connect(f"ws://127.0.0.1/api/runs/{run_id}/stream") as ws:
        assert ws.receive_json()["live"] is False
        assert ws.receive_json()["type"] == "end"
    layout = {"grid": {"root": {}}, "panels": {}}
    assert client.put("/api/layouts/mine", json={"layout": layout}).status_code == 200
    assert client.get("/api/layouts/mine").json()["layout"] == layout
    assert [entry["name"] for entry in client.get("/api/layouts").json()] == ["mine"]
    assert client.delete("/api/layouts/mine").status_code == 204
    assert client.get("/api/layouts/mine").status_code == 404


def test_allowed_roots_confine_registration(tmp_path: Path, fake_runtime) -> None:
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    settings = Settings(data_dir=tmp_path / "data", allowed_roots=[allowed])
    with TestClient(create_app(settings), base_url="http://127.0.0.1") as c:
        binary = fake_runtime()
        assert c.post("/api/runtimes", json={"path": str(binary)}).status_code == 403
        assert c.post("/api/workspaces", json={"name": "x", "root": str(WS)}).status_code == 403
        assert c.post("/api/runs/import", json={"path": str(FIXTURES)}).status_code == 403


def test_allowed_roots_confine_search_paths(tmp_path: Path) -> None:
    allowed = tmp_path / "allowed"
    root = allowed / "ws"
    (root / "modules").mkdir(parents=True)
    (root / "out").symlink_to(tmp_path)
    settings = Settings(data_dir=tmp_path / "data", allowed_roots=[allowed])
    with TestClient(create_app(settings), base_url="http://127.0.0.1") as c:
        for field in ("module_paths", "provider_paths", "catalog_paths"):
            for path in ("../..", "out", str(tmp_path)):
                body = {"name": "x", "root": str(root), field: [path]}
                assert c.post("/api/workspaces", json=body).status_code == 403, (field, path)
        inside = ["modules", "..", str(allowed)]
        body = {"name": "x", "root": str(root), "module_paths": inside}
        made = c.post("/api/workspaces", json=body)
        assert made.status_code == 201, made.text
        assert made.json()["module_paths"] == inside  # kept as given
        body = {"name": "x", "root": str(root), "catalog_paths": ["../.."]}
        assert c.put(f"/api/workspaces/{made.json()['id']}", json=body).status_code == 403
        assert c.get("/api/workspaces").json()[0]["catalog_paths"] == []


def test_a_release_installed_with_its_examples_offers_them_as_a_workspace(tmp_path: Path) -> None:
    top = f"praenora-runtime-0.3.0-{host_platform()}-cc1-release"
    examples = f"praenora-examples-0.3.0-{host_platform()}-cc1-release.tar.xz"
    workflow = "estimate-predict/workflow.yaml"
    files = with_checksums({
        f"{top}.tar.xz": tar_xz({f"{top}/bin/praenora": b"#!/bin/sh\nexit 1\n"}),
        examples: tar_xz({
            f"{top}/share/praenora/examples/workflows/{workflow}": b"kind: workflow-config\n",
        }),
    })  # fmt: skip
    allowed = tmp_path / "workspaces"  # registration is confined, but not to the data directory
    allowed.mkdir()
    settings = Settings(data_dir=tmp_path / "data", allowed_roots=[allowed])
    with TestClient(create_app(settings), base_url="http://127.0.0.1") as c:
        c.app.state.services.releases = fake_github([release_doc("0.3.0", list(files))], files)  # pyright: ignore[reportAttributeAccessIssue]
        (listed,) = c.get("/api/releases").json()["releases"]
        assert listed["examples"] == {"name": examples, "size": 10}
        plain = c.post("/api/releases/0.3.0/install")
        assert plain.status_code == 201, plain.text
        assert plain.json()["examples"] is None
        installed = c.post("/api/releases/0.3.0/install", params={"examples": True})
        assert installed.status_code == 201, installed.text
        root = installed.json()["examples"]
        assert root.endswith("share/praenora/examples/workflows")
        ws = c.post("/api/workspaces", json={"name": "examples", "root": root})
        assert ws.status_code == 201, ws.text
        configs = c.get(f"/api/workspaces/{ws.json()['id']}/configs").json()
        assert [config["path"] for config in configs] == [workflow]
        assert c.post("/api/workspaces", json={"name": "x", "root": str(WS)}).status_code == 403


def test_attachments_validate_the_address_and_report_unreachable_servers(client):
    assert client.get("/api/attachments").json() == []
    bad = client.post("/api/attachments", json={"address": "ftp://example"})
    assert bad.status_code == 422
    assert client.delete("/api/attachments/attach-nope").status_code == 404
    # nothing listens on port 9 (discard): the attachment exists and says why it has no runs
    made = client.post("/api/attachments", json={"address": "http://127.0.0.1:9"})
    assert made.status_code == 201
    doc = made.json()
    assert doc["runs"] == [] and doc["error"]
    assert "token" not in doc
    assert client.delete(f"/api/attachments/{doc['id']}").status_code == 204


def test_files_linked_from_outside_a_run_are_not_served(tmp_path: Path) -> None:
    allowed = tmp_path / "allowed"
    run = allowed / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    settings = Settings(data_dir=tmp_path / "data", allowed_roots=[allowed])
    with TestClient(create_app(settings), base_url="http://127.0.0.1") as c:
        imported = c.post("/api/runs/import", json={"path": str(run)}).json()
        url = f"/api/runs/{imported['id']}"
        assert imported["linked_outside"] == []
        files = {
            "out/run-record.json": [f"{url}/record"],
            "out/trace/timings.json": [f"{url}/timings", f"{url}/files/timings.json"],
        }
        for name, urls in files.items():
            assert [c.get(u).status_code for u in urls] == [200] * len(urls)
            shutil.move(run / name, tmp_path / "elsewhere.json")
            (run / name).symlink_to(tmp_path / "elsewhere.json")
            for u in urls:
                refused = c.get(u)
                assert refused.status_code == 403, u
                assert "outside the run's directory" in refused.json()["detail"]
            assert c.get(url).json()["linked_outside"] == [name]
            (run / name).unlink()
            assert [c.get(u).status_code for u in urls] == [404] * len(urls)


def test_an_imported_run_says_which_of_its_files_are_not_read(tmp_path: Path) -> None:
    # Version 0.3.0 imported runs whose files were links to other directories, and read them.
    run = tmp_path / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    with TestClient(
        create_app(Settings(data_dir=tmp_path / "data")), base_url="http://127.0.0.1"
    ) as c:
        run_id = c.post("/api/runs/import", json={"path": str(run)}).json()["id"]
        shutil.move(run / "out", tmp_path / "elsewhere")
        (run / "out").symlink_to(tmp_path / "elsewhere")
        assert [r["linked_outside"] for r in c.get("/api/runs").json()] == [["out"]]
        assert c.get(f"/api/runs/{run_id}").json()["linked_outside"] == ["out"]
        again = c.post("/api/runs/import", json={"path": str(run)})
        assert again.status_code == 403
        assert f"{run.resolve()} links to files outside it (out)" in again.json()["detail"]


@pytest.mark.parametrize("closed", [".", "out", "out/outputs", "out/trace"])
def test_a_run_that_cannot_be_read_does_not_hide_the_others(
    client: TestClient, tmp_path: Path, closed: str
) -> None:
    run = tmp_path / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    if closed == "out/outputs":
        shutil.rmtree(run / "out" / "trace")  # its messages are the recorded outputs
    run_id = client.post("/api/runs/import", json={"path": str(run)}).json()["id"]
    (run / closed).chmod(0)
    try:
        if os.access(run / closed, os.R_OK):
            pytest.skip("this user can read every directory")
        listed = client.get("/api/runs")
        assert listed.status_code == 200
        assert [(r["id"], r["linked_outside"]) for r in listed.json()] == [(run_id, [])]
        url = f"/api/runs/{run_id}"
        assert client.get(f"{url}/timeline").status_code == 200
        assert client.get(f"{url}/streams").status_code == 200
        for path in ("timings", "files/timings.json"):
            assert client.get(f"{url}/{path}").status_code == 404, path
        found = 200 if closed.startswith("out/") else 404
        assert client.get(f"{url}/record").status_code == found
    finally:
        (run / closed).chmod(0o755)


@pytest.mark.parametrize("closed", [".", "out"])
def test_importing_a_directory_that_cannot_be_read_says_so(
    client: TestClient, tmp_path: Path, closed: str
) -> None:
    run = tmp_path / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    (run / closed).chmod(0)
    try:
        if os.access(run / closed, os.R_OK):
            pytest.skip("this user can read every directory")
        refused = client.post("/api/runs/import", json={"path": str(run)})
        assert refused.status_code == 403
        assert refused.json()["detail"] == f"{run.resolve()} cannot be read by the server"
    finally:
        (run / closed).chmod(0o755)


def test_a_directory_in_the_place_of_a_file_does_not_hide_the_run(
    client: TestClient, tmp_path: Path
) -> None:
    run = tmp_path / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    for name in ("run.log", "status.json", "out/trace/timings.json"):
        (run / name).unlink()
        (run / name).mkdir()
    url = f"/api/runs/{client.post('/api/runs/import', json={'path': str(run)}).json()['id']}"
    timeline = client.get(f"{url}/timeline")
    assert timeline.status_code == 200 and len(timeline.json()["ticks"]) == 12
    assert client.get(f"{url}/timings").status_code == 404


def test_a_message_without_a_finite_time_leaves_valid_json(client: TestClient, tmp_path) -> None:
    run = tmp_path / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    (run / "run.log").unlink()
    trace = run / "out" / "trace" / "messages.jsonl"
    envelope = '{"source": "a.b", "type": "t", "tick": 0, "logical_time": NaN, "data": 1}'
    trace.write_text(f'{{"tick": 0, "step": "a", "envelope": {envelope}}}\n')
    url = f"/api/runs/{client.post('/api/runs/import', json={'path': str(run)}).json()['id']}"

    def refuse(constant: str) -> None:
        raise AssertionError(f"{constant} is no JSON")

    streams = client.get(f"{url}/streams")
    assert json.loads(streams.text, parse_constant=refuse)["streams"][0]["logical_times"] == [None]
    data = client.post(f"{url}/message-data", json={"idx": [0]})
    assert json.loads(data.text, parse_constant=refuse)["messages"][0]["logical_time"] is None
    assert client.get(f"{url}/timeline").status_code == 200


def test_the_page_is_checked_for_a_new_version_at_each_visit(tmp_path: Path) -> None:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html></html>")
    (static / "assets" / "index-1.js").write_text("1")
    app = create_app(Settings(data_dir=tmp_path / "data", static_dir=static))
    with TestClient(app, base_url="http://127.0.0.1") as c:
        for path in ("/", "/index.html", "/runs/some-run"):
            assert c.get(path).headers["cache-control"] == "no-cache", path
        assert "cache-control" not in c.get("/assets/index-1.js").headers  # named by its contents


def test_unknown_api_paths_answer_json_404_not_the_app(tmp_path: Path):
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<html></html>")
    app = create_app(Settings(data_dir=tmp_path / "data", static_dir=static))
    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert (
            client.get("/runs/some-run").text == "<html></html>"
        )  # client-side routes get the app
        response = client.get("/api/no-such-route")
        assert response.status_code == 404
        assert response.headers["content-type"].startswith("application/json")


def test_logs_tail_returns_the_latest_records(client: TestClient) -> None:
    imported = client.post(
        "/api/runs/import", json={"path": str(FIXTURES / "v0.2.0-estimate-predict")}
    )
    run_id = imported.json()["id"]
    everything = client.get(f"/api/runs/{run_id}/logs", params={"limit": 5000}).json()
    tail = client.get(f"/api/runs/{run_id}/logs", params={"limit": 2, "tail": True}).json()
    assert tail["total"] == everything["total"] > 2
    assert tail["records"] == everything["records"][-2:]


class WatchedTimeline(RunTimeline):
    """A timeline that notes the threads reading what the event loop changes."""

    WATCHED = frozenset(
        {"to_summary", "logs", "messages", "message_streams", "ticks", "records", "entries"}
    )

    def __init__(self, loaded: RunTimeline) -> None:
        self.readers: set[int] = set()
        self.__dict__.update(loaded.__dict__)

    def __getattribute__(self, name: str):
        if name in WatchedTimeline.WATCHED:
            object.__getattribute__(self, "readers").add(threading.get_ident())
        return object.__getattribute__(self, name)


class Followed:
    owned = False

    def __init__(self, record: RunRecord, timeline: RunTimeline) -> None:
        self.record, self.timeline, self.done = record, timeline, asyncio.Event()

    async def stop(self) -> None:
        self.done.set()


def test_a_followed_runs_timeline_is_read_on_the_event_loop(client: TestClient) -> None:
    """The event loop changes a followed run's timeline: a worker thread reading it at the same
    time can fail (a dict changing size during iteration)."""
    imported = client.post(
        "/api/runs/import", json={"path": str(FIXTURES / "v0.2.0-estimate-predict")}
    ).json()
    services = client.app.state.services  # type: ignore[attr-defined]
    record = services.runs.require(imported["id"])
    timeline = WatchedTimeline(load_run_timeline(record.paths()))
    services.manager.live[record.id] = Followed(record, timeline)
    loop_thread = client.portal.call(threading.get_ident)  # type: ignore[union-attr]

    base = f"/api/runs/{record.id}"
    assert len(client.get(f"{base}/timeline").json()["ticks"]) == 12
    assert client.get(f"{base}/logs", params={"limit": 2}).json()["total"] > 2
    assert client.get(f"{base}/messages").json()
    assert client.get(f"{base}/messages/0").status_code == 200
    assert client.get(f"{base}/messages/100000").status_code == 404
    assert len(client.get(f"{base}/streams").json()["streams"]) == 3
    assert client.post(f"{base}/message-data", json={"idx": [0]}).status_code == 200
    assert timeline.readers == {loop_thread}


def test_a_finished_run_is_loaded_off_the_event_loop(client: TestClient, monkeypatch) -> None:
    loaders: set[int] = set()

    def load(*args, **kwargs):
        loaders.add(threading.get_ident())
        return load_run_timeline(*args, **kwargs)

    monkeypatch.setattr(run_manager, "load_run_timeline", load)
    imported = client.post(
        "/api/runs/import", json={"path": str(FIXTURES / "v0.2.0-estimate-predict")}
    ).json()
    loop_thread = client.portal.call(threading.get_ident)  # type: ignore[union-attr]
    assert len(client.get(f"/api/runs/{imported['id']}/timeline").json()["ticks"]) == 12
    assert loaders and loop_thread not in loaders
