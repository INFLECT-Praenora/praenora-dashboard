import json
from pathlib import Path

import pytest

from praenora_dashboard.db import Database
from praenora_dashboard.runtimes.cli import CliError, RuntimeCli
from praenora_dashboard.workspaces.graph import assemble_graph, build_graph
from praenora_dashboard.workspaces.models import Workspace
from praenora_dashboard.workspaces.registry import WorkspaceRegistry, discover_configs
from tests.conftest import FIXTURES

WS = Path(__file__).parents[1] / "fixtures" / "workspaces" / "estimate-predict"


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def test_discover_configs(tmp_path: Path) -> None:
    cfg = 'kind: workflow-config\nformat_version: "0.1.0"\nworkflow: {name: w.%s, version: "1.0"}\n'
    write(tmp_path / "a.yaml", cfg % "a")
    write(tmp_path / "sub" / "b.yml", cfg % "b")
    write(tmp_path / "c.yaml", "kind: something-else\n")
    write(tmp_path / ".hidden" / "d.yaml", cfg % "d")
    write(tmp_path / "broken.yaml", "kind: [unclosed\n")
    found = discover_configs(tmp_path)
    assert [(c["path"], c["workflow"]["name"]) for c in found] == [
        ("a.yaml", "w.a"),
        ("sub/b.yml", "w.b"),
    ]


def test_workspace_registry_crud(tmp_path: Path) -> None:
    db = Database(tmp_path / "db.sqlite")
    db.migrate()
    reg = WorkspaceRegistry(db)
    ws = reg.create(Workspace(id="", name="Examples", root=str(WS), module_paths=["mods"]))
    assert ws.id and reg.get(ws.id) == ws
    assert ws.resolved(ws.module_paths) == [str((WS / "mods").resolve())]
    reg.update(ws.model_copy(update={"name": "Renamed"}))
    assert [w.name for w in reg.list()] == ["Renamed"]
    assert reg.delete(ws.id) and reg.list() == []


def test_workspaces_stored_before_run_cwd_start_runs_in_the_run_directory(tmp_path: Path) -> None:
    db = Database(tmp_path / "db.sqlite")
    db.migrate()
    old = {"id": "old", "name": "Old", "root": str(WS), "module_paths": [], "provider_paths": []}
    db.put("workspaces", "old", {**old, "catalog_paths": []})
    assert WorkspaceRegistry(db).require("old").run_cwd == "run"


def fixture_docs(name: str) -> tuple[dict, dict, dict[str, dict]]:
    root = FIXTURES / name
    raw = json.loads((root / "graph.json").read_text())
    docs = {p.stem: json.loads(p.read_text()) for p in (root / "catalog").glob("*.json")}
    definition = docs.pop("example.estimate-predict@0.1.0")
    return raw, definition, docs


def test_assemble_graph_fixture() -> None:
    raw, definition, caps = fixture_docs("v0.2.0-estimate-predict")
    config = {"steps": {"estimate": {"module": {"name": "example-estimator", "version": "0.1.0"}}}}
    graph = assemble_graph(raw, definition, caps, config)
    kinds = {n.id: n.kind for n in graph.nodes}
    assert kinds == {
        "inputs.observations": "input",
        "estimate": "step",
        "predict": "step",
        "outputs.predictions": "output",
        "outputs.state": "output",
    }
    estimate = next(n for n in graph.nodes if n.id == "estimate")
    assert {p.name for p in estimate.ports_in} == {"observations", "prior"}
    assert [p.name for p in estimate.ports_out] == ["state"]
    assert estimate.module == "example-estimator@0.1.0"
    assert len(graph.edges) == 5
    delayed = [e for e in graph.edges if e.delay > 0]
    assert [(e.source, e.source_port, e.target, e.target_port) for e in delayed] == [
        ("predict", "predictions", "estimate", "prior")
    ]
    assert graph.schedule == ["estimate", "predict"]


def test_assemble_graph_without_catalog() -> None:
    raw, _, _ = fixture_docs("v0.2.0-estimate-predict")
    graph = assemble_graph(raw, None, {}, None)
    assert len(graph.edges) == 5 and len(graph.nodes) == 5
    predict = next(n for n in graph.nodes if n.id == "predict")
    assert [p.name for p in predict.ports_in] == ["state"]


async def test_build_graph_with_runtime(fake_runtime) -> None:
    cli = RuntimeCli(fake_runtime("develop-estimate-predict"))
    ws = Workspace(id="w", name="w", root=str(WS))
    graph = await build_graph(cli, ws, "workflow.yaml")
    step = next(n for n in graph.nodes if n.id == "predict")
    assert step.module == "example-predictor@0.1.0"
    assert step.capability == "example.predict@0.1.0"


async def test_cli_error_carries_runtime_error(fake_runtime) -> None:
    cli = RuntimeCli(fake_runtime(exit_code=3))
    with pytest.raises(CliError) as info:
        await cli.run_json("validate", "workflow.yaml")
    assert info.value.name == "CONFIG_INVALID" and info.value.exit_code == 3
    assert info.value.diagnostics
