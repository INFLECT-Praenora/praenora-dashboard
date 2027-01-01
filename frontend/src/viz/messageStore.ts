// The messages of one run that its plots draw: the index of its streams, and the messages loaded so
// far. Plots say what they want; what is missing is loaded once, newest first, one request at a time.
import type { Message, StreamIndex } from "./table";

export interface StreamsAnswer {
  next: number;
  streams: StreamIndex[];
}

export interface Source {
  /** The index entries from number `after` on. */
  streams: (after: number) => Promise<StreamsAnswer>;
  /** The messages that fit in an answer; `left` are the others. */
  messageData: (idx: number[]) => Promise<{ messages: Message[]; left: number[] }>;
}

/** Messages kept in memory, by their size in the trace. */
export const KEPT_BYTES = 256 * 1024 * 1024;
const PER_REQUEST = 500;

export class MessageStore {
  streams: StreamIndex[] = [];
  /** Why the last request failed. */
  error: string | null = null;
  loading = false;
  /** Whether the streams were listed once. */
  listed = false;

  private next = 0;
  private changes = 0;
  private arrivals = 0;
  private bytes = 0;
  private refreshing: Promise<void> | null = null;
  /** The index was asked for while it was read: what came meanwhile may not be in the answer. */
  private again = false;
  // A Map iterates in insertion order: a message is moved to the end when wanted, so the first is
  // the least recently wanted.
  private messages = new Map<number, Message>();
  private readonly sizes = new Map<number, number>();
  private readonly wanted = new Map<unknown, number[]>();
  /** Messages the server failed to give, not asked for again before the next refresh or another wish. */
  private readonly failed = new Set<number>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly source: Source,
    private readonly limit = KEPT_BYTES,
  ) {}

  /** A message, when it is loaded. Another function once the store started over. */
  message: (idx: number) => Message | undefined = (idx) => this.messages.get(idx);

  /** A number that is another one after every change. */
  readonly version = (): number => this.changes;

  /** A number that is another one when there are other messages or streams. */
  readonly contents = (): number => this.arrivals;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Reads what is new in the index. Calls made meanwhile share one further reading. */
  refresh(): Promise<void> {
    if (this.refreshing) this.again = true;
    else this.refreshing = this.readAll().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async readAll(): Promise<void> {
    do {
      this.again = false;
      await this.readIndex();
    } while (this.again);
  }

  /** Says which messages `owner` draws, in place of those it drew. */
  want(owner: unknown, idx: number[]): void {
    const before = this.wanted.get(owner);
    if (before?.length !== idx.length || idx.some((i, at) => before[at] !== i)) for (const i of idx) this.failed.delete(i);
    this.wanted.set(owner, idx);
    for (const i of idx) {
      const message = this.messages.get(i);
      if (!message) continue;
      this.messages.delete(i);
      this.messages.set(i, message);
    }
    void this.load();
  }

  release(owner: unknown): void {
    this.wanted.delete(owner);
  }

  private changed(contents: boolean): void {
    this.changes += 1;
    if (contents) this.arrivals += 1;
    for (const listener of this.listeners) listener();
  }

  private async readIndex(): Promise<void> {
    let fresh = !this.listed;
    try {
      let answer = await this.source.streams(this.next);
      if (answer.next < this.next) {
        // The server read the run again and has fewer messages: what is known here is outdated.
        this.streams = [];
        this.next = 0;
        const messages = (this.messages = new Map());
        this.message = (idx) => messages.get(idx);
        this.sizes.clear();
        this.bytes = 0;
        fresh = true;
        answer = await this.source.streams(0);
      }
      this.next = answer.next;
      this.add(answer.streams);
      fresh ||= answer.streams.length > 0;
      this.listed = true;
      this.error = null;
      this.failed.clear();
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.changed(fresh);
    void this.load();
  }

  private add(fresh: StreamIndex[]): void {
    if (fresh.length === 0) return;
    const streams = new Map(this.streams.map((s) => [s.source, s]));
    for (const s of fresh) {
      s.idx.forEach((idx, i) => this.sizes.set(idx, s.bytes[i]));
      const known = streams.get(s.source);
      const joined = known && {
        ...known,
        idx: known.idx.concat(s.idx),
        ticks: known.ticks.concat(s.ticks),
        logical_times: known.logical_times.concat(s.logical_times),
        bytes: known.bytes.concat(s.bytes),
      };
      streams.set(s.source, joined ?? s);
    }
    this.streams = [...streams.values()];
  }

  /** Whether a message was asked for in vain; it is asked for again when the streams are read again. */
  isLost = (idx: number): boolean => this.failed.has(idx);

  private missing(): number[] {
    const idx = new Set<number>();
    for (const list of this.wanted.values()) {
      for (const i of list) if (!this.messages.has(i) && !this.failed.has(i)) idx.add(i);
    }
    return [...idx].sort((a, b) => b - a).slice(0, PER_REQUEST);
  }

  private async load(): Promise<void> {
    if (this.loading) return;
    for (let idx = this.missing(); idx.length > 0; idx = this.missing()) {
      this.loading = true;
      this.changed(false);
      try {
        const { messages, left } = await this.source.messageData(idx);
        // The oldest first, to be dropped first.
        for (const message of messages.toReversed()) this.keep(message);
        const later = new Set(messages.length > 0 ? left : []);
        const absent = idx.filter((i) => !this.messages.has(i) && !later.has(i));
        for (const i of absent) this.failed.add(i);
        this.error = absent.length > 0 ? `The server did not give ${absent.length} messages.` : null;
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        for (const i of idx) this.failed.add(i);
      }
      this.loading = false;
      this.drop();
      this.changed(true);
    }
  }

  private size(idx: number): number {
    return this.sizes.get(idx) ?? this.messages.get(idx)?.bytes ?? 0;
  }

  private keep(message: Message): void {
    if (!this.messages.has(message.idx)) this.bytes += this.size(message.idx) || message.bytes;
    this.messages.set(message.idx, message);
  }

  private drop(): void {
    if (this.bytes <= this.limit) return;
    const shown = new Set([...this.wanted.values()].flat());
    for (const idx of [...this.messages.keys()]) {
      if (this.bytes <= this.limit) return;
      if (shown.has(idx)) continue;
      this.bytes -= this.size(idx);
      this.messages.delete(idx);
    }
  }
}
