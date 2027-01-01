// The size of a plot's panels. Vega-Lite takes the size of a panel, not of the whole: what axes,
// legends and headers take is known once they are drawn.
import type { Compiled, Size } from "./compile";
import type { View } from "./vega";

/** The smallest panel that can be read; a plot of more is larger than its room, which scrolls. */
export const SMALLEST: Size = { width: 110, height: 80 };
/** Room left over, for each panel in a line, that is not worth moving the panels for. */
const SLACK = 24;

/** The size of all that a view has drawn, with its padding. */
export function drawnSize(view: View): Size {
  const { x1, y1, x2, y2 } = (view.scenegraph() as unknown as { root: { bounds: Record<"x1" | "y1" | "x2" | "y2", number> } }).root.bounds;
  const { left, right, top, bottom } = view.padding() as Record<"left" | "right" | "top" | "bottom", number>;
  const length = (low: number, high: number) => Math.max(0, Math.ceil(-low)) + Math.max(0, Math.ceil(high));
  return { width: length(x1, x2) + left + right, height: length(y1, y2) + top + bottom };
}

/** Sizes the panels of a view that has run, so that all of it fills its room. */
export async function fitPanels(view: View, { size, panels }: Compiled): Promise<void> {
  if (!panels) return;
  // New labels may need other room than the old: the second round corrects the first.
  for (let round = 0; round < 3; round++) {
    const drawn = drawnSize(view);
    const child = (side: keyof Size, among: number) => {
      const now = view.signal(`child_${side}`) as number;
      const left = size[side] - drawn[side];
      return left >= 0 && left <= SLACK * among ? now : Math.max(SMALLEST[side], now + Math.floor(left / among));
    };
    const [width, height] = [child("width", panels.columns), panels.height ?? child("height", panels.lines)];
    if (width === view.signal("child_width") && height === view.signal("child_height")) break;
    await view.signal("child_width", width).signal("child_height", height).runAsync();
  }
  await view.resize().runAsync();
}
