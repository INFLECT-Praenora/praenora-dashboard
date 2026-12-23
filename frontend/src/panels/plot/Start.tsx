import { useMemo } from "react";
import type { PlotDoc } from "../../viz/doc";
import { numbersOf, questionsFor } from "../../viz/questions";
import { ofWholeMessages } from "../../viz/table";
import type { StreamSample } from "../../viz/views";
import { Choice, type Option } from "./fields";

/** What was chosen, for the next question. */
export interface StartState {
  data?: string;
  /** One of the numbers of that data. */
  number?: string;
}

/** From data to a question about it, to a plot that answers it. */
export function Start({ samples, focus, state, onState, onOpen }: {
  samples: StreamSample[];
  focus: string | undefined;
  state: StartState;
  onState: (state: StartState) => void;
  onOpen: (plot: PlotDoc) => void;
}) {
  const data = useMemo(() => {
    const all = samples.filter((sample) => !focus || sample.stream.source === focus).flatMap((sample) =>
      sample.tables.filter((t) => t.columns.length > 0 && t.rows.length > 0).map((table) => ({ sample, table, id: `${sample.stream.source} ${table.name}`, whole: ofWholeMessages(table) })));
    // What messages say once is rarely what one looks for.
    return [...all.filter((d) => !d.whole), ...all.filter((d) => d.whole)];
  }, [samples, focus]);
  const main = data.filter(({ whole }) => !whole);
  const likely = main.length > 0 ? main : data.filter(({ table }) => table.name !== "message");
  const start = data.find((d) => d.id === state.data) ?? (likely.length === 1 ? likely[0] : undefined);
  const numbers = useMemo(() => (start ? numbersOf(start.table) : []), [start]);
  const number = start?.id === state.data && numbers.some((c) => c.name === state.number) ? state.number : undefined;
  const questions = useMemo(() => (start ? questionsFor(start.sample, start.table, number) : []), [start, number]);
  if (data.length === 0) return null;
  // The closed list shows the choice without its group: of tables called the same, it says whose they are.
  const options = data.map(({ id, sample, table, whole }): Option => {
    const alone = !whole && main.filter((d) => d.table.label === table.label).length === 1;
    return { value: id, label: alone ? table.label : `${sample.stream.source} · ${table.label}`, group: whole ? "Of whole messages" : sample.stream.source };
  });
  return (
    <div className="plot-start">
      <h4>Start from a question</h4>
      <div className="form-row">
        <Choice label="Data" value={start?.id} none={start ? undefined : "choose the data…"} options={options} onChange={(id) => onState({ data: id })} />
        {numbers.length > 1 && (
          <Choice label="Number" value={number ?? numbers[0].name} options={numbers.map((c) => ({ value: c.name, label: c.label ?? c.name }))} onChange={(name) => onState({ data: start!.id, number: name })} />
        )}
      </div>
      {questions.length > 0 && (
        <div className="plot-questions">
          {questions.map(({ id, ask, about, plot }) => (
            <button key={id} aria-label={ask} onClick={() => onOpen(plot)}>{ask}<span className="muted small">{about}</span></button>
          ))}
        </div>
      )}
    </div>
  );
}
