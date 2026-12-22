import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { GraphNode, StepStatus, Summary, WorkflowGraph } from "../api/types";
import { fmtNs, INK, STATE_COLOR, stepColor } from "../components/theme";
import { useFocus, useStore } from "../state/store";
import { layoutGraph, NODE_WIDTH, nodeHeight, portY } from "./graphLayout";
import { applyMoves, keepMoved, movesOf, settled, withMoves, workflowKey, type Positions } from "./nodeMoves";
import { usePanelParams } from "./params";

interface Params {
  showTypes: boolean;
  /** Moved positions by workflow (`WorkflowMoves`); layouts and files may carry anything here. */
  positions: unknown;
}

interface NodeData extends Record<string, unknown> {
  node: GraphNode;
  color: string;
  executing: boolean;
  doneThisTick: boolean;
  duration: number | null;
  status: StepStatus | undefined;
  selected: boolean;
  showTypes: boolean;
}

function WorkflowNode({ data }: NodeProps<Node<NodeData>>) {
  const { node, color, executing, doneThisTick, duration, status, selected, showTypes } = data;
  const classes = ["wf-node", node.kind, executing && "executing", doneThisTick && "done", selected && "selected"];
  return (
    <div
      className={classes.filter(Boolean).join(" ")}
      style={{ width: NODE_WIDTH, height: nodeHeight(node.ports_in.length, node.ports_out.length), borderColor: node.kind === "step" ? color : undefined }}
    >
      <div className="wf-head">
        <div className="wf-title">
          {node.kind !== "step" && <span className="wf-kind">{node.kind}</span>}
          {node.label}
          {status?.state && (
            <span className="wf-state" style={{ color: STATE_COLOR[status.state] ?? INK.secondary }}> {status.state}</span>
          )}
        </div>
        <div className="wf-sub">
          {node.module ?? node.capability ?? ""}
          {duration !== null && <span className="wf-dur"> · {fmtNs(duration)}</span>}
        </div>
      </div>
      {node.ports_in.map((p, i) => (
        <div key={`in-${p.name}`} className="wf-port in" style={{ top: portY(i) - 9 }} title={`${p.type ?? ""}@${p.type_version ?? ""}`}>
          <Handle type="target" position={Position.Left} id={`in:${p.name}`} style={{ top: 9 }} />
          {p.name}
          {showTypes && p.type && <span className="wf-type"> {p.type}</span>}
        </div>
      ))}
      {node.ports_out.map((p, i) => (
        <div key={`out-${p.name}`} className="wf-port out" style={{ top: portY(i) - 9 }} title={`${p.type ?? ""}@${p.type_version ?? ""}`}>
          {showTypes && p.type && <span className="wf-type">{p.type} </span>}
          {p.name}
          <Handle type="source" position={Position.Right} id={`out:${p.name}`} style={{ top: 9 }} />
        </div>
      ))}
    </div>
  );
}

const nodeTypes = { workflow: WorkflowNode };

function durationsAt(summary: Summary | null, tick: number | null): Map<string, number> {
  const t = summary?.ticks.find((x) => x.tick === tick);
  return new Map((t?.invocations ?? []).map((i) => [i.step, i.duration_ns]));
}

export function GraphPanel(props: IDockviewPanelProps<Params>) {
  const [params, update] = usePanelParams<Params>(props, { showTypes: false, positions: {} });
  const graph = useStore((s) => s.graph);
  const summary = useStore((s) => s.summary);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const live = useStore((s) => s.live);
  const focus = useFocus();
  const [layout, setLayout] = useState<{ graph: WorkflowGraph; positions: Positions } | null>(null);
  // A drag in progress, written to the panel's parameters when it ends (each write saves the
  // layout). Tied to the graph object, so it never shows on another graph: a drag still in progress
  // when the graph changes is lost, since its React Flow is unmounted before the drop.
  const [drag, setDrag] = useState<{ graph: WorkflowGraph; positions: Positions } | null>(null);
  // Counts resets: remounting React Flow fits the view to the reset boxes.
  const [resets, setResets] = useState(0);
  const key = graph ? workflowKey(graph) : null;
  const auto = layout && layout.graph === graph ? layout.positions : null;
  const saved = useMemo(() => (key ? movesOf(params.positions, key) : {}), [key, params.positions]);
  const moved = drag && drag.graph === graph ? drag.positions : saved;
  const positions = useMemo(() => (auto ? { ...auto, ...moved } : null), [auto, moved]);
  // Only saved moves offer the reset: a button that came mid-drag could wrap the toolbar and shift
  // the boxes under the pointer.
  const resettable = useMemo(() => auto !== null && Object.keys(keepMoved(saved, auto)).length > 0, [auto, saved]);
  const onNodesChange = useCallback(
    (changes: NodeChangeset<Node<NodeData>>) => {
      if (!graph || !key || !auto) return;
      const next = applyMoves(moved, changes);
      if (settled(changes)) {
        setDrag(null);
        update((p) => ({ positions: withMoves(p.positions, key, keepMoved(next, auto)) }));
      } else if (next !== moved) {
        setDrag({ graph, positions: next });
      }
    },
    [graph, key, auto, moved, update],
  );
  const reset = () => {
    if (!key) return;
    setDrag(null);
    update((p) => ({ positions: withMoves(p.positions, key, {}) }));
    setResets((n) => n + 1);
  };

  useEffect(() => {
    if (!graph) return;
    let cancelled = false;
    layoutGraph(graph).then((p) => !cancelled && setLayout({ graph, positions: p }));
    return () => {
      cancelled = true;
    };
  }, [graph]);

  const durations = useMemo(() => durationsAt(summary, focus.tick), [summary, focus.tick]);
  const statusByStep = useMemo(
    () => new Map((summary?.status?.steps ?? []).map((s) => [s.step, s])),
    [summary?.status],
  );

  const nodes = useMemo<Node<NodeData>[]>(() => {
    if (!graph || !positions) return [];
    const schedule = graph.schedule;
    const focusIndex = focus.step ? schedule.indexOf(focus.step) : -1;
    return graph.nodes.map((n) => {
      const stepIndex = schedule.indexOf(n.id);
      const executing = n.kind === "step" && n.id === focus.step;
      return {
        id: n.id,
        type: "workflow",
        position: positions[n.id] ?? { x: 0, y: 0 },
        data: {
          node: n,
          color: stepColor(n.id, schedule),
          executing,
          doneThisTick: stepIndex >= 0 && stepIndex < focusIndex,
          duration: n.kind === "step" && (!focus.executing || stepIndex < focusIndex) ? durations.get(n.id) ?? null : null,
          // The status file is the run's latest state: meaningful live, or when a step failed.
          status: live || statusByStep.get(n.id)?.state === "failed" ? statusByStep.get(n.id) : undefined,
          selected: selection?.id === n.id,
          showTypes: params.showTypes,
        },
      };
    });
  }, [graph, positions, focus, durations, statusByStep, selection, params.showTypes, live]);

  const edges = useMemo<Edge[]>(() => {
    if (!graph) return [];
    return graph.edges.map((e) => {
      const into = e.target === focus.step;
      const selected = selection?.kind === "edge" && selection.id === e.id;
      const color = selected ? "#efefef" : into ? stepColor(e.target, graph.schedule) : "#5a5a5a";
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: `out:${e.source_port}`,
        targetHandle: `in:${e.target_port}`,
        type: e.delay > 0 ? "smoothstep" : "default",
        animated: into && focus.executing,
        label: e.delay > 0 ? `delay ${e.delay}` : params.showTypes ? e.type ?? undefined : undefined,
        labelStyle: { fill: "#9c9c9c", fontSize: 10 },
        labelBgStyle: { fill: "#191919" },
        style: { stroke: color, strokeWidth: selected || into ? 2.5 : 1.5, strokeDasharray: e.delay > 0 ? "6 4" : undefined },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      };
    });
  }, [graph, focus, selection, params.showTypes]);

  if (!graph) return <div className="panel muted">Select a run to see its workflow.</div>;
  return (
    <div className="panel graph-panel">
      <div className="panel-toolbar">
        <span className="muted">
          {graph.workflow.name}@{graph.workflow.version}
          {focus.tick !== null && ` · tick ${focus.tick}`}
          {focus.step && ` · ${focus.executing ? "executing" : "at"} ${focus.step}`}
        </span>
        <label className="check">
          <input type="checkbox" checked={params.showTypes} onChange={(e) => update({ showTypes: e.target.checked })} /> message types
        </label>
        {resettable && (
          <button className="small" title="Return the boxes to the automatic layout" onClick={reset}>
            reset positions
          </button>
        )}
      </div>
      {!positions ? (
        <div className="muted pad">laying out…</div>
      ) : (
      <ReactFlow
        key={`${key}#${resets}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        forceColorMode="dark"
        fitView
        minZoom={0.2}
        nodesConnectable={false}
        nodesDraggable
        // React Flow's own selection is not used (a click selects in the store), so its keyboard
        // control and selection box would do nothing: neither offer them nor announce them.
        disableKeyboardA11y
        nodesFocusable={false}
        edgesFocusable={false}
        selectionKeyCode={null}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => select({ kind: graph.schedule.includes(n.id) ? "step" : "node", id: n.id })}
        onEdgeClick={(_, e) => select({ kind: "edge", id: e.id })}
        onPaneClick={() => select(null)}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="#2a2a2a" />
        <Controls showInteractive={false} />
      </ReactFlow>
      )}
    </div>
  );
}
