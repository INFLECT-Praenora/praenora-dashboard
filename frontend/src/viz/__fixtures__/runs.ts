// Messages of a real run (the runtime's example, v0.4.0) and of a synthetic one, as the API answers
// them; written by `python -m scripts.export_frontend_fixture`.
import type { Message, StreamIndex } from "../table";
import estimatePredict from "./estimate-predict.json";
import synthetic from "./synthetic.json";

export interface FixtureRun {
  streams: { next: number; streams: StreamIndex[] };
  messages: Message[];
}

export const RUNS = {
  estimatePredict: estimatePredict as unknown as FixtureRun,
  synthetic: synthetic as unknown as FixtureRun,
};

export function messagesOf(run: FixtureRun, source: string): Message[] {
  return run.messages.filter((m) => m.source === source);
}

export function message(data: unknown, fields: Partial<Message> = {}): Message {
  return {
    idx: 0,
    tick: 0,
    logical_time: 1,
    source: "step.port",
    type: "my.type",
    type_version: "0.1.0",
    data,
    diagnostics: null,
    cut: false,
    bytes: 100,
    ...fields,
  };
}

/** A run of a few candidates with several draws each, of two variables: every ensemble that there can be. */
export const DRAWS: FixtureRun = (() => {
  const ticks = [0, 1, 2, 3];
  const rowsAt = (tick: number) => ["x", "y"].flatMap((variable_id, v) => ["a", "b"].flatMap((name, c) => [0, 1, 2, 3].flatMap((draw) =>
    [0, 1, 2, 3].map((h) => ({ time: tick + h, value: 100 * v + 10 * c + draw + tick / 10 + h, variable_id, "x-candidate": name, draw, prediction_kind: "observation" })))));
  const observedAt = (tick: number) => ["x", "y"].map((variable_id, v) => ({ time: tick + 1, value: 100 * v + 5 + tick, variable_id }));
  const streams: StreamIndex[] = [
    { source: "predict.predictions", type: "pmp.prediction-set", type_version: "1", idx: ticks, ticks, logical_times: ticks, bytes: ticks.map(() => 10) },
    { source: "inputs.observations", type: "pmp.observation-batch", type_version: "1", idx: ticks.map((t) => t + 10), ticks, logical_times: ticks, bytes: ticks.map(() => 10) },
  ];
  const messages = ticks.flatMap((tick) => [
    message({ issued_at: tick, predictions: rowsAt(tick) }, { idx: tick, tick, source: "predict.predictions", type: "pmp.prediction-set" }),
    message({ observations: observedAt(tick) }, { idx: tick + 10, tick, source: "inputs.observations", type: "pmp.observation-batch" }),
  ]);
  return { streams: { next: 20, streams }, messages };
})();
