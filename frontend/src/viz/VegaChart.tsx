import { useEffect, useRef, useState } from "react";
import { Drawing, type Drawn, type Picked, type Tooltip } from "./drawing";

interface Props extends Drawn {
  /** What it shows, for those who cannot see it. */
  label: string;
  onPick: (picked: Picked | null) => void;
  /** After a drawing: how many milliseconds it took. */
  onDrawn?: (ms: number) => void;
}

/** A plot drawn by Vega (drawing.ts), and what its marks say when pointed at. */
export function VegaChart(props: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drawing = useRef<Drawing | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const made = new Drawing(box.current!, () => latest.current, {
      onDrawn: (ms) => latest.current.onDrawn?.(ms),
      onError: setError,
      onTip: setTooltip,
      onPick: (picked) => latest.current.onPick(picked),
    });
    drawing.current = made;
    return () => made.close();
  }, []);
  const { compiled, cursorTick, highlight, label } = props;
  useEffect(() => drawing.current?.update(), [compiled, cursorTick, highlight]);

  return (
    <div className="vega-chart">
      {error && <div className="report bad">This plot cannot be drawn: {error}</div>}
      <div className="vega-box" ref={box} role="img" aria-label={label} />
      {tooltip && (
        <table className={`vega-tip ${tooltip.side}`} style={{ left: tooltip.x, top: tooltip.y }}>
          <tbody>
            {tooltip.rows.map(([name, value], i) => <tr key={i}><th>{name}</th><td>{value}</td></tr>)}
          </tbody>
        </table>
      )}
    </div>
  );
}
