"""Assemble a workflow's graph (nodes with ports, typed edges) from the runtime's documents."""

from __future__ import annotations

import asyncio
from typing import Any

from praenora_dashboard.runtimes.cli import RuntimeCli, search_args
from praenora_dashboard.workspaces.models import (
    GraphEdge,
    GraphNode,
    Port,
    WorkflowGraph,
    Workspace,
)
from praenora_dashboard.workspaces.registry import read_config


def _endpoint(ref: str) -> tuple[str, str]:
    """`inputs.x` → node `inputs.x` port `x`; `step.port` → node `step` port `port`."""
    head, _, port = ref.partition(".")
    if head in ("inputs", "outputs"):
        return ref, port
    return head, port


def _ports(doc: dict[str, Any] | None) -> list[Port]:
    return [
        Port(name=name, **{k: v for k, v in spec.items() if k in Port.model_fields})
        for name, spec in (doc or {}).items()
    ]


def _module_label(config: dict[str, Any] | None, step: str) -> str | None:
    module = ((config or {}).get("steps") or {}).get(step, {}).get("module")
    if isinstance(module, dict) and module.get("name"):
        return f"{module['name']}@{module.get('version', '?')}"
    return None


def assemble_graph(
    raw: dict[str, Any],
    definition: dict[str, Any] | None,
    capabilities: dict[str, dict[str, Any]],
    config: dict[str, Any] | None,
) -> WorkflowGraph:
    nodes: dict[str, GraphNode] = {}

    def node(node_id: str, kind: str, label: str) -> GraphNode:
        if node_id not in nodes:
            nodes[node_id] = GraphNode(id=node_id, kind=kind, label=label)  # type: ignore[arg-type]
        return nodes[node_id]

    definition = definition or {}
    for name, spec in (definition.get("inputs") or {}).items():
        node(f"inputs.{name}", "input", name).ports_out = _ports({name: spec})
    for step in raw.get("schedule", []):
        n = node(step, "step", step)
        bound = (definition.get("steps") or {}).get(step) or {}
        if bound.get("capability"):
            cap_id = f"{bound['capability']}@{bound.get('capability_version', '?')}"
            n.capability = cap_id
            cap = capabilities.get(cap_id) or {}
            n.ports_in, n.ports_out = _ports(cap.get("inputs")), _ports(cap.get("outputs"))
        n.module = _module_label(config, step)
    for name, spec in (definition.get("outputs") or {}).items():
        node(f"outputs.{name}", "output", name).ports_in = _ports({name: spec})

    edges: list[GraphEdge] = []
    for i, conn in enumerate(raw.get("connections", [])):
        source, source_port = _endpoint(conn["from"])
        target, target_port = _endpoint(conn["to"])
        for node_id, port, side in ((source, source_port, "out"), (target, target_port, "in")):
            kind = (
                "input"
                if node_id.startswith("inputs.")
                else ("output" if node_id.startswith("outputs.") else "step")
            )
            n = node(node_id, kind, port if kind != "step" else node_id)
            ports = n.ports_out if side == "out" else n.ports_in
            if all(p.name != port for p in ports):
                ports.append(
                    Port(name=port, type=conn.get("type"), type_version=conn.get("type_version"))
                )
        edges.append(
            GraphEdge(
                id=f"e{i}:{conn['from']}->{conn['to']}",
                source=source,
                source_port=source_port,
                target=target,
                target_port=target_port,
                type=conn.get("type"),
                type_version=conn.get("type_version"),
                delay=int(conn.get("delay", 0)),
            )
        )
    order = {"input": 0, "step": 1, "output": 2}
    return WorkflowGraph(
        workflow=dict(raw.get("workflow") or {}),
        summary=definition.get("summary"),
        schedule=list(raw.get("schedule", [])),
        nodes=sorted(nodes.values(), key=lambda n: order[n.kind]),
        edges=edges,
    )


def workspace_search_args(ws: Workspace) -> list[str]:
    return search_args(
        ws.resolved(ws.module_paths), ws.resolved(ws.provider_paths), ws.resolved(ws.catalog_paths)
    )


async def build_graph(cli: RuntimeCli, ws: Workspace, config: str) -> WorkflowGraph:
    path = ws.config_path(config)
    search = workspace_search_args(ws)
    raw = await cli.run_json("graph", str(path), "--format", "json", *search)
    wf = raw.get("workflow") or {}
    definition = await cli.run_json("catalog", "show", f"{wf['name']}@{wf['version']}", *search)
    cap_ids = sorted(
        {
            f"{s['capability']}@{s.get('capability_version', '?')}"
            for s in (definition.get("steps") or {}).values()
            if s.get("capability")
        }
    )
    docs = await asyncio.gather(*(cli.run_json("catalog", "show", c, *search) for c in cap_ids))
    config_doc = await asyncio.to_thread(read_config, path)
    return assemble_graph(raw, definition, dict(zip(cap_ids, docs, strict=True)), config_doc)
