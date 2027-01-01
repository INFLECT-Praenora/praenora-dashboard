// Draws a plot in an element with Vega, one drawing at a time: what changes meanwhile is drawn
// after it, once, however often it changed. The view is kept while only its data, the cursor or
// the highlight change.
import type { Compiled } from "./compile";
import { fitPanels } from "./fit";
import type { PlotRow } from "./rows";
import { nearest, tipRows } from "./tooltip";
import type { Item, View } from "./vega";

/** What is to be seen. */
export interface Drawn {
  compiled: Compiled;
  cursorTick: number | null;
  highlight: { kind: string; id: string } | null;
}

export interface Picked {
  row: PlotRow;
  shift: boolean;
}

export interface Tooltip {
  x: number;
  y: number;
  /** Which side of the pointer has room. */
  side: string;
  rows: Array<[string, string]>;
}

interface Listeners {
  /** After its data were drawn: how many milliseconds it took. */
  onDrawn: (ms: number) => void;
  /** Why it cannot be drawn; null once it is. */
  onError: (error: string | null) => void;
  onTip: (tooltip: Tooltip | null) => void;
  /** A click on a mark, or beside any (null). */
  onPick: (picked: Picked | null) => void;
}

/** The row of the mark at the pointer; a line's is its point nearest to it. */
export function rowAt(item: Item | null | undefined, view: View, event: MouseEvent): PlotRow | undefined {
  if (!item?.mark) return undefined;
  let found = item;
  if (["line", "area"].includes(item.mark.marktype)) {
    // Items are placed within their panel: shift the pointer to its axes.
    let left = view.origin()[0];
    for (let group = (item.mark as unknown as { group?: { x?: number; mark?: { group?: unknown } } }).group; group; group = group.mark?.group as typeof group) left += group.x ?? 0;
    found = nearest(item.mark.items, event.offsetX - left) ?? item;
  }
  const row = found.datum as PlotRow | undefined;
  return row && typeof row.L === "number" && row.L >= 0 ? row : undefined;
}

export class Drawing {
  /** Whether it is drawing. */
  busy = false;
  private changed = false;
  private closed = false;
  private view: View | null = null;
  private spec = "";
  private compiled: Compiled | null = null;

  constructor(
    private readonly box: HTMLElement,
    private readonly wanted: () => Drawn,
    private readonly heard: Listeners,
  ) {}

  /** Draws what is wanted now, unless it is what is seen. */
  update(): void {
    this.changed = true;
    if (!this.busy && !this.closed) void this.run();
  }

  /** Leaves the element; a drawing under way is dropped when it is done. */
  close(): void {
    this.closed = true;
    if (!this.busy) this.drop();
  }

  private drop(): void {
    this.view?.finalize();
    this.view = null;
  }

  private async run(): Promise<void> {
    this.busy = true;
    while (this.changed && !this.closed) {
      this.changed = false;
      try {
        await this.draw(this.wanted());
      } catch (e) {
        this.drop();
        if (!this.closed) this.heard.onError(e instanceof Error ? e.message : String(e));
      }
    }
    if (this.closed) this.drop();
    this.busy = false;
  }

  private async draw({ compiled, cursorTick, highlight }: Drawn): Promise<void> {
    const signals = (view: View) => view.signal("cursorTick", cursorTick).signal("highlight", highlight?.id ?? null).signal("highlightKind", highlight?.kind ?? null);
    if (compiled === this.compiled) {
      if (this.view) await signals(this.view).runAsync();
      return;
    }
    this.compiled = compiled;
    const { viewOf } = await import("./vega");
    if (this.closed) return;
    const started = performance.now();
    const spec = JSON.stringify(compiled.spec);
    if (this.view && this.spec === spec) this.view.data("rows", compiled.rows);
    else {
      this.drop();
      this.box.replaceChildren();
      this.view = viewOf(compiled, this.box);
      this.spec = spec;
      this.listen(this.view);
    }
    const { view } = this;
    await signals(view).runAsync();
    if (this.closed) return;
    await fitPanels(view, compiled);
    if (this.closed) return;
    this.heard.onError(null);
    this.heard.onTip(null); // its mark may be gone
    this.heard.onDrawn(performance.now() - started);
  }

  private listen(view: View): void {
    const row = (event: unknown, item: unknown) => rowAt(item as Item, view, event as MouseEvent);
    view.addEventListener("mousemove", (event, item) => {
      const { offsetX: x, offsetY: y } = event as unknown as MouseEvent;
      const at = row(event, item);
      const rows = at ? tipRows(this.compiled?.tips[at.L] ?? [], at) : [];
      const { clientWidth, clientHeight } = this.box;
      const side = `${x > clientWidth / 2 ? "left" : "right"} ${y > clientHeight / 2 ? "above" : "below"}`;
      this.heard.onTip(rows.length > 0 ? { x, y, side, rows } : null);
    });
    view.addEventListener("mouseout", () => this.heard.onTip(null));
    view.addEventListener("click", (event, item) => {
      const at = row(event, item);
      this.heard.onPick(at ? { row: at, shift: (event as unknown as MouseEvent).shiftKey } : null);
    });
  }
}
