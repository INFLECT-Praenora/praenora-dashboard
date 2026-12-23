import { useStore } from "../../state/store";
import { newPlot, type PlotDoc } from "../../viz/doc";
import { useRunMessages, useSamples } from "../../viz/runMessages";
import { GROUPS, layerFor, offers, plotOf, type Offer, type ViewSpec } from "../../viz/views";
import { sourceOf } from "../edgeEntries";
import { Choice } from "./fields";

interface Card {
  view: ViewSpec;
  offers: Offer[];
}

function cardsOf(list: Offer[]): Card[] {
  const cards = new Map<string, Card>();
  for (const offer of list) {
    const card = cards.get(offer.view.id) ?? { view: offer.view, offers: [] };
    card.offers.push(offer);
    cards.set(offer.view.id, card);
  }
  return [...cards.values()];
}

/** Whether the Workflow panel's selection gives messages of a source. */
function useSelected(): { name: string; gives: (source: string) => boolean } | null {
  const selection = useStore((s) => s.selection);
  const graph = useStore((s) => s.graph);
  if (!selection) return null;
  if (selection.kind === "step") return { name: selection.id, gives: (source) => source.startsWith(`${selection.id}.`) };
  const edge = graph?.edges.find((e) => (selection.kind === "edge" ? e.id === selection.id : e.target === selection.id));
  const wanted = edge ? sourceOf(edge) : selection.id;
  return { name: wanted, gives: (source) => source === wanted };
}

function Cards({ cards, onOpen }: { cards: Card[]; onOpen: (plot: PlotDoc) => void }) {
  return (
    <div className="plot-cards">
      {cards.map(({ view, offers: list }) => (
        <section key={view.id} className="card">
          <b>{view.title}</b>
          <div className="muted small">{view.about}</div>
          <div className="chips">
            {list.map((offer) => {
              const several = list.filter((o) => o.source === offer.source).length > 1;
              return (
                <button key={`${offer.source} ${offer.table}`} aria-label={`${view.title}: ${offer.source}${several ? ` · ${offer.table}` : ""}`} onClick={() => onOpen(plotOf(offer))}>
                  {several ? `${offer.source} · ${offer.table}` : offer.source}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The plots that the run's messages can be shown in, by the question they answer. */
export function Gallery({ runId, owner, visible, focus, onFocus, onOpen }: {
  runId: string;
  owner: string;
  /** Whether it can be seen: it loads messages only then. */
  visible: boolean;
  /** Only the views of this source. */
  focus: string | undefined;
  onFocus: (source: string | undefined) => void;
  onOpen: (plot: PlotDoc, editing?: boolean) => void;
}) {
  const run = useRunMessages(runId);
  const samples = useSamples(run, owner, visible);
  const selected = useSelected();
  const { listed, loading, error, streams } = run.messages;
  if (error && samples.length === 0) return <div className="panel"><div className="report bad">{error}</div></div>;
  if (streams.length === 0) {
    return (
      <div className="panel muted">
        {listed ? "This run has no messages to plot (launch with “Trace messages”; an attached run gives none)." : "loading…"}
      </div>
    );
  }
  const offered = offers(samples).filter((o) => !focus || o.source === focus);
  const first = selected && !focus ? offered.filter((o) => selected.gives(o.source)) : [];
  const starts = samples.flatMap((sample) => sample.tables.filter((t) => t.columns.length > 0).map((table) => ({ sample, table, id: `${sample.stream.source} ${table.name}` })));
  const start = (id: string | undefined) => {
    const found = starts.find((s) => s.id === id);
    if (found) onOpen(newPlot({ title: `${found.sample.stream.source} · ${found.table.label}`, layers: [layerFor(found.sample, found.table)] }), true);
  };
  return (
    <div className="panel scroll plot-gallery">
      <div className="panel-toolbar">
        <span>{focus ? <>Views of <b>{focus}</b></> : "Choose a view; each can be changed afterwards."}</span>
        {focus && <button onClick={() => onFocus(undefined)}>all streams</button>}
        {loading && <span className="muted">loading…</span>}
      </div>
      {first.length > 0 && (
        <>
          <h4>Selected: {selected!.name}</h4>
          <Cards cards={cardsOf(first)} onOpen={onOpen} />
        </>
      )}
      {GROUPS.map((group) => {
        const cards = cardsOf(offered.filter((o) => o.view.group === group && !first.includes(o)));
        return cards.length === 0 ? null : (
          <div key={group}>
            <h4>{group}</h4>
            <Cards cards={cards} onOpen={onOpen} />
          </div>
        );
      })}
      <h4>Your own</h4>
      <Choice label="Table to start from" value={undefined} none="choose a table…" options={starts.filter((s) => !focus || s.sample.stream.source === focus).map((s) => ({ value: s.id, label: s.id.replace(" ", " · ") }))} onChange={start} />
    </div>
  );
}
