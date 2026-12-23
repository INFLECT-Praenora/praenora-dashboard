import type { Compiled } from "../../../viz/compile";
import type { Picked } from "../../../viz/drawing";

interface ChartProps {
  compiled: Compiled;
  cursorTick: number | null;
  highlight: unknown;
  onPick: (picked: Picked | null) => void;
  onDrawn: (ms: number) => void;
  label: string;
}

/** What the last chart was given. */
export const chart: { props: ChartProps | null } = { props: null };

/** Vega draws on a canvas, which jsdom has not: a stand-in that keeps what it is given. */
export function VegaChart(props: ChartProps) {
  chart.props = props;
  return <div data-testid="chart">{props.compiled.rows.length} rows</div>;
}
