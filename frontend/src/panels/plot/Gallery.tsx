import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ApiError } from "../../api/client";
import { useStore } from "../../state/store";
import { leading, type PlotDoc } from "../../viz/doc";
import { awaited, lacking, reused, type Way } from "../../viz/reuse";
import { useRunMessages, useSamples } from "../../viz/runMessages";
import { useSavedViews, type SavedView } from "../../viz/savedViews";
import type { StreamIndex } from "../../viz/table";
import { GROUPS, offers, plotOf, sampleIdx, type Offer, type StreamSample, type ViewSpec } from "../../viz/views";
import { sourceOf } from "../edgeEntries";
import { MOST_LEFT, type Shown } from "./history";
import { Root } from "./Root";
import { Start, type StartState } from "./Start";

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

/** What cannot be taken back asks first; the keyboard goes to the answer that changes nothing, and back. */
function useAsking() {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (asked.current && !asking) button.current?.focus();
    asked.current = asking;
  }, [asking]);
  return { asking, button, ask: () => setAsking(true), keep: <button autoFocus onClick={() => setAsking(false)}>Keep it</button> };
}

function SavedCard({ view, ways, lacks, onOpen }: {
  view: SavedView;
  ways: Way[];
  /** Why there is no way. */
  lacks: string | undefined;
  onOpen: (plot: PlotDoc) => void;
}) {
  const { asking, button, ask, keep } = useAsking();
  const [changed, setChanged] = useState(false);
  const remove = useSavedViews((s) => s.remove);
  const setError = useStore((s) => s.setError);
  const { id, name, about, updated_at } = view;
  // One that was changed since it was read is there again as it is now: it asks once more.
  const removed = () => void remove(id, updated_at).catch((e) => (e instanceof ApiError && e.status === 409 ? setChanged(true) : setError(e)));
  return (
    <section className="card">
      <div className="plot-card-head">
        <b>{name}</b>
        {!asking && <button className="plot-remove" aria-label={`Delete ${name}`} title="Delete the saved view" ref={button} onClick={ask}>✕</button>}
      </div>
      {about && <div className="muted small">{about}</div>}
      {lacks && <div className="muted small">{lacks}</div>}
      {asking && changed && <div className="errors small" role="alert">It was changed meanwhile. Delete it as it is now?</div>}
      <div className="chips">
        {asking ? (
          <>
            <button onClick={removed}>Delete it for everyone</button>
            {keep}
          </>
        ) : ways.map((way) => <button key={way.name} aria-label={`${name}: ${way.name}`} onClick={() => onOpen({ ...way.plot, title: name })}>{way.name}</button>)}
      </div>
    </section>
  );
}

/** The views saved on the server, each with the ways to use it in this run. */
function SavedViews({ streams, samples, unread, visible, focus, onOpen }: {
  streams: StreamIndex[];
  samples: StreamSample[];
  /** The sources whose messages could not be read. */
  unread: string[];
  visible: boolean;
  focus: string | undefined;
  onOpen: (plot: PlotDoc) => void;
}) {
  const { views, error, load } = useSavedViews();
  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);
  const known = useMemo(() => (views ?? []).map((view) => ({ view, all: view.plot ? reused(view.plot, samples) : [], needs: view.plot && lacking(view.plot, samples) })), [views, samples]);
  const cards = known.flatMap(({ view, all, needs }) => {
    // While the messages of a stream that it could take are not known, it could take the wrong one.
    const unknown = view.plot ? awaited(view.plot, streams, samples) : [];
    const ways = unknown.length > 0 ? [] : all.filter((way) => !focus || leading(way.plot)?.source === focus);
    if (focus && ways.length === 0) return [];
    const lacks = !view.plot ? "It was saved by a later version of the dashboard."
      : unknown.some((source) => !unread.includes(source)) ? "loading…"
        : unknown.length > 0 ? `The messages of ${unknown.join(", ")} could not be read.`
          : all.length === 0 ? `It ${needs}.` : undefined;
    return [{ view, ways, lacks }];
  });
  if (cards.length === 0 && !error) return null;
  return (
    <>
      <h4>Saved views</h4>
      {error && <div className="errors small">The saved views could not be read: {error} <button onClick={() => void load()}>Try again</button></div>}
      <div className="plot-cards">{cards.map((card) => <SavedCard key={card.view.id} {...card} onOpen={onOpen} />)}</div>
    </>
  );
}

function LeftPlot({ shown, nth, onBack, onForget }: { shown: Shown; nth: number; onBack: () => void; onForget: () => void }) {
  const { asking, button, ask, keep } = useAsking();
  const title = shown.plot.title || "a plot";
  const source = leading(shown.plot)?.source;
  const number = nth > 1 ? ` (${nth})` : "";
  const words = `${title}${source ? `: ${source}` : ""}${number}`;
  if (asking) return <span className="plot-left"><span className="small">{words}</span><button onClick={onForget}>Forget it</button>{keep}</span>;
  return (
    <span className="plot-left">
      <button aria-label={`Go on with ${words}`} onClick={onBack}>{title}<span className="muted">{source && ` · ${source}`}{number}</span></button>
      <button ref={button} className="plot-remove" aria-label={`Forget ${words}`} title="Forget these changes" onClick={ask}>✕</button>
    </span>
  );
}

/** The changed plots that the panel was left with, the latest first. */
function Left({ left, onBack, onForget }: { left: Shown[]; onBack: (shown: Shown) => void; onForget: (shown: Shown) => void }) {
  if (left.length === 0) return null;
  // Those of one name are numbered from the oldest, which keeps its name as others come.
  const name = ({ plot }: Shown) => JSON.stringify([plot.title, leading(plot)?.source]);
  const nth = (shown: Shown, i: number) => left.slice(i).filter((older) => name(older) === name(shown)).length;
  return (
    <>
      <h4>Changed and not saved <span className="muted">the latest {MOST_LEFT} are kept</span></h4>
      <div className="chips">
        {left.map((shown, i) => <LeftPlot key={JSON.stringify(shown.plot)} shown={shown} nth={nth(shown, i)} onBack={() => onBack(shown)} onForget={() => onForget(shown)} />)}
      </div>
    </>
  );
}

/** The plots that the run's messages can be shown in, by the question they answer. */
export function Gallery({ runId, owner, visible, focused, focus, left, smaller, start, onStart, onFocus, onOpen, onBack, onForget }: {
  runId: string;
  owner: string;
  /** Whether it can be seen: it loads messages only then. */
  visible: boolean;
  /** Whether the panel has the focus (Root.tsx). */
  focused: RefObject<boolean>;
  /** Only the views of this source. */
  focus: string | undefined;
  left: Shown[];
  /** The way back, where the panel has the whole window. */
  smaller: ReactNode;
  /** What the start from a question was left with. */
  start: StartState;
  onStart: (start: StartState) => void;
  onFocus: (source: string | undefined) => void;
  onOpen: (plot: PlotDoc) => void;
  onBack: (shown: Shown) => void;
  onForget: (shown: Shown) => void;
}) {
  const run = useRunMessages(runId);
  const samples = useSamples(run, owner, visible);
  const selected = useSelected();
  const all = useMemo(() => offers(samples), [samples]);
  const { listed, loading, error, streams } = run.messages;
  const changed = <Left left={left} onBack={onBack} onForget={onForget} />;
  const nothing = error && samples.length === 0 ? <div className="report bad">{error}</div>
    : streams.length === 0 ? <div className="muted">{listed ? "This run has no messages to plot (launch with “Trace messages”; an attached run gives none)." : "loading…"}</div>
      : undefined;
  if (nothing) return <Root focused={focused} className="panel scroll plot-gallery">{smaller && <div className="panel-toolbar">{smaller}</div>}{changed}{nothing}</Root>;
  const offered = all.filter((o) => !focus || o.source === focus);
  const first = selected && !focus ? offered.filter((o) => selected.gives(o.source)) : [];
  return (
    <Root focused={focused} className="panel scroll plot-gallery">
      <div className="panel-toolbar">
        <span>{focus ? <>Views of <b>{focus}</b></> : "Choose a view; each can be changed afterwards."}</span>
        {focus && <button onClick={() => onFocus(undefined)}>all streams</button>}
        {smaller}
        {loading && <span className="muted">loading…</span>}
      </div>
      {changed}
      <Start samples={samples} focus={focus} state={start} onState={onStart} onOpen={onOpen} />
      <SavedViews streams={streams} samples={samples} unread={streams.filter((s) => s.idx.length > 0 && sampleIdx(s).every(run.messages.isLost)).map((s) => s.source)} visible={visible} focus={focus} onOpen={onOpen} />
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
    </Root>
  );
}
