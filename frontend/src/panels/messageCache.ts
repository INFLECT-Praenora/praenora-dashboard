import type { TraceRecord } from "../api/types";

/** Trace records fetched for the inspector: of the selected run only, the most recently used. */
export class MessageCache {
  private runId: string | null = null;
  // A Map iterates in insertion order: a record is moved to the end when used, so the first is
  // the least recently used.
  private readonly records = new Map<number, TraceRecord>();

  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.records.size;
  }

  /** Keeps the records of this run only. */
  select(runId: string | null): void {
    if (runId === this.runId) return;
    this.runId = runId;
    this.records.clear();
  }

  get(runId: string, idx: number): TraceRecord | undefined {
    const record = runId === this.runId ? this.records.get(idx) : undefined;
    if (record) {
      this.records.delete(idx);
      this.records.set(idx, record);
    }
    return record;
  }

  set(runId: string, idx: number, record: TraceRecord): void {
    if (runId !== this.runId) return;
    this.records.delete(idx);
    this.records.set(idx, record);
    for (const oldest of this.records.keys()) {
      if (this.records.size <= this.capacity) break;
      this.records.delete(oldest);
    }
  }
}
