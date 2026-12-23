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
