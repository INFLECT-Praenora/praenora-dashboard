import { describe, expect, it } from "vitest";
import { message, messagesOf, RUNS } from "./__fixtures__/runs";
import { labelOf } from "./compile";
import { newLayer, newPlot } from "./doc";
import { LAYER_BYTES, layerTables, needsOf, streamsOf } from "./layers";
import type { StreamIndex } from "./table";

const stream = (fields: Partial<StreamIndex> = {}): StreamIndex => ({
  source: "s.p", type: "t", type_version: "1", idx: [0, 1, 2], ticks: [0, 1, 2], logical_times: [0, 1, 2], bytes: [10, 10, 10], ...fields,
});
const layer = (fields = {}) => newLayer({ source: "s.p", type: "t", table: "rows", mark: "line", ...fields });

describe("a layer's messages", () => {
  const found = (layers: ReturnType<typeof layer>[], streams: StreamIndex[]) => {
    const of = streamsOf({ layers }, streams);
    return layers.flatMap((l) => [of(l.source, l.type), ...(l.against ? [of(l.against, l.againstType)] : [])]).map((of) => of?.source);
  };

  it("come from its source or, in another run, from the only stream of its type", () => {
    const [a, b] = [stream({ source: "x.a" }), stream({ source: "x.b" })];
    expect(found([layer()], [stream(), a])).toEqual(["s.p"]);
    expect(found([layer()], [a])).toEqual(["x.a"]);
    expect(found([layer()], [a, b])).toEqual([undefined]);
  });

  it("never come from a stream of another type, nor from one that another source has", () => {
    expect(found([layer()], [stream({ type: "other" })])).toEqual([undefined]);
    expect(found([layer({ type: undefined })], [stream({ type: "other" })])).toEqual(["s.p"]);
    const second = layer({ source: "q.p" });
    expect(found([layer(), second], [stream()])).toEqual(["s.p", undefined]);
    expect(found([second, layer()], [stream()])).toEqual([undefined, "s.p"]);
    expect(found([second, layer()], [stream(), stream({ source: "x.a" })])).toEqual(["x.a", "s.p"]);
    expect(found([layer({ hidden: true, source: "q.p" }), layer({ source: "r.p" })], [stream({ source: "x.a" })])).toEqual([undefined, "x.a"]);
    const compares = layer({ against: "s.o", againstType: "o" });
    expect(found([compares], [stream(), stream({ source: "x.o", type: "o" })])).toEqual(["s.p", "x.o"]);
  });

  it("are of their own type also when another run gives both sources one name", () => {
    // A saved plot of a.x (type t) and b.y (type u), in a run whose b.y is of type t.
    const layers = [layer({ source: "b.y" }), layer({ source: "b.y", type: "u" })];
    const run = [stream({ source: "b.y" })];
    expect(found(layers, run)).toEqual(["b.y", undefined]);
    expect(found([...layers].reverse(), run)).toEqual([undefined, "b.y"]);
    const [, second] = layerTables(newPlot({ layers }), { streams: run, message: () => undefined }, 0);
    expect(second.notes).toEqual(["The messages of b.y are not of the type u."]);
  });

  it("are the latest that fit in the limit for a layer, which it says", () => {
    const big = stream({ bytes: [LAYER_BYTES / 2, LAYER_BYTES / 2, LAYER_BYTES / 2] });
    const needs = needsOf(layer({ ticks: { kind: "all" } }), () => big, 2);
    expect(needs.at).toEqual([1, 2]);
    expect(needs.left).toBe(1);
    const data = { streams: [big], message: (idx: number) => message({ rows: [{ value: idx }] }, { idx, tick: idx }) };
    const [made] = layerTables(newPlot({ layers: [layer({ ticks: { kind: "all" } })] }), data, 2);
    expect(made.table.rows.map((r) => r.value)).toEqual([1, 2]);
    expect(made.notes.join()).toContain("latest 2 of 3 messages");
  });

  it("are limited for the observations they are compared with, too", () => {
    const observed = stream({ source: "s.o", idx: [7, 8, 9], bytes: [LAYER_BYTES / 2, LAYER_BYTES / 2, LAYER_BYTES / 2] });
    const compares = layer({ derive: "residuals", against: "s.o" });
    expect(needsOf(compares, (source) => (source === "s.o" ? observed : stream()), 2).against).toMatchObject({ idx: [8, 9], left: 1 });
    const data = { streams: [stream(), observed], message: (idx: number) => message({ rows: [{ time: 1, value: idx }] }, { idx, tick: 0 }) };
    expect(layerTables(newPlot({ layers: [compares] }), data, 2)[0].notes.join()).toContain("Compares with the latest 2 of 3 messages of s.o");
  });

  it("are none for ticks that cannot be read, or that have none, which it says", () => {
    const data = { streams: [stream()], message: (idx: number) => message({ rows: [{ value: idx }] }, { idx, tick: idx }) };
    const notes = (expr: string) => layerTables(newPlot({ layers: [layer({ ticks: { kind: "ticks", expr } })] }), data, 2)[0].notes;
    expect(notes("1; 2")).toEqual(['cannot read the ticks "1; 2"']);
    expect(notes("7-9")).toEqual(["s.p has no message at the ticks 7-9."]);
    expect(notes("1")).toEqual([]);
  });

  it("include one message however large it is", () => {
    expect(needsOf(layer(), () => stream({ bytes: [1, 1, 2 * LAYER_BYTES] }), 2).at).toEqual([2]);
  });

  it("are those loaded so far, and it counts the others", () => {
    const data = { streams: [stream()], message: (idx: number) => (idx === 1 ? undefined : message({ rows: [{ value: idx }] }, { idx, tick: idx })) };
    const [made] = layerTables(newPlot({ layers: [layer({ ticks: { kind: "all" } })] }), data, 2);
    expect(made.table.rows).toHaveLength(2);
    expect(made).toMatchObject({ missing: 1, ticks: [0, 2] });
  });

  it("says when a message could not be read", () => {
    const data = { streams: [stream()], message: (idx: number) => message(idx === 1 ? null : { rows: [{ value: idx }] }, { idx, tick: idx, ...(idx === 1 ? { error: "it cannot be read" } : {}) }) };
    const [made] = layerTables(newPlot({ layers: [layer({ ticks: { kind: "all" } })] }), data, 2);
    expect(made.table.rows).toHaveLength(2);
    expect(made.notes.join()).toContain("1 message of s.p could not be read");
  });

  it("are computed anew when the store starts over", () => {
    const of = (value: number) => ({ streams: [stream()], message: (idx: number) => message({ rows: [{ value }] }, { idx, tick: idx }) });
    const drawn = (value: number) => layerTables(newPlot({ layers: [layer()] }), of(value), 2)[0].table.rows[0].value;
    expect([drawn(1), drawn(99)]).toEqual([1, 99]);
  });

  it("are not all kept in memory once computed", () => {
    const rows = Array.from({ length: 60_000 }, (_, i) => ({ value: i }));
    const data = { streams: [stream({ idx: [...Array(12).keys()], ticks: [...Array(12).keys()], bytes: Array(12).fill(10) })], message: (idx: number) => message({ rows }, { idx, tick: idx }) };
    const plot = newPlot({ layers: [layer()] });
    const at = (tick: number) => layerTables(plot, data, tick)[0].table;
    const first = at(0);
    expect(at(0)).toBe(first);
    for (let tick = 1; tick < 12; tick++) at(tick);
    expect(at(0)).not.toBe(first);
    expect(at(11)).toBe(at(11));
  });

  it("are compared with the only observations of the type, in another run", () => {
    const run = RUNS.synthetic;
    const by = new Map(run.messages.map((m) => [m.idx, m]));
    const streams = run.streams.streams.map((s) => (s.source === "inputs.observations" ? { ...s, source: "in.data" } : s));
    const compares = layer({ source: "predict.predictions", type: undefined, table: "predictions", derive: "residuals", against: "inputs.observations", againstType: "pmp.observation-batch" });
    expect(layerTables(newPlot({ layers: [compares] }), { streams, message: (idx) => by.get(idx) }, 3)[0].table.rows.length).toBeGreaterThan(0);
  });

  it("give computed tables the units of what they are made of", () => {
    const predictions = message({ time_unit: "d", issued_at: 0, predictions: [1, 2, 3].map((value) => ({ time: 0, value, unit: "mg", draw: value, prediction_kind: "observation" })) }, { type: "pmp.prediction-set" });
    const s = stream({ type: "pmp.prediction-set", idx: [0], ticks: [0], bytes: [1] });
    const plot = newPlot({ layers: [layer({ type: "pmp.prediction-set", table: "predictions", derive: "intervals" })] });
    const { table } = layerTables(plot, { streams: [s], message: () => predictions }, 0)[0];
    const label = (name: string) => labelOf(table.columns.find((c) => c.name === name)!, table);
    expect([label("time"), label("lower"), label("upper")]).toEqual(["time (d)", "value (mg)", "upper (mg)"]);
  });

  it("says when the cursor's tick had none, and shows the one before", () => {
    const data = { streams: [stream({ idx: [0], ticks: [3], bytes: [1] })], message: () => message({ rows: [{ value: 1 }] }, { tick: 3 }) };
    const [made] = layerTables(newPlot({ layers: [layer()] }), data, 7);
    expect(made.table.rows).toHaveLength(1);
    expect(made.notes.join()).toContain("no message at tick 7: shows that of tick 3");
  });

  it("says when the run has no such stream, table or observations", () => {
    const run = RUNS.synthetic;
    const by = new Map(run.messages.map((m) => [m.idx, m]));
    const data = { streams: run.streams.streams, message: (idx: number) => by.get(idx) };
    const notes = (fields: object) => layerTables(newPlot({ layers: [layer(fields)] }), data, 4)[0].notes.join();
    expect(notes({ source: "no.such", type: undefined })).toContain("no messages of no.such");
    expect(notes({ source: "predict.predictions", type: undefined, table: "gone" })).toContain("no table gone");
    expect(notes({ source: "predict.predictions", type: undefined, table: "predictions", derive: "residuals" })).toContain("no observations");
    expect(messagesOf(run, "predict.predictions").length).toBeGreaterThan(0);
  });

  it("compares with the observations known at the cursor only, when told to", () => {
    const run = RUNS.synthetic;
    const by = new Map(run.messages.map((m) => [m.idx, m]));
    const data = { streams: run.streams.streams, message: (idx: number) => by.get(idx) };
    const rows = (knownOnly: boolean) =>
      layerTables(
        newPlot({ layers: [layer({ source: "predict.predictions", type: undefined, table: "predictions", derive: "residuals", against: "inputs.observations", options: { knownOnly } })] }),
        data, 2,
      )[0].table.rows.map((r) => r.phase);
    expect(new Set(rows(true))).toEqual(new Set(["fit"]));
    expect(new Set(rows(false))).toEqual(new Set(["fit", "forecast"]));
  });
});
