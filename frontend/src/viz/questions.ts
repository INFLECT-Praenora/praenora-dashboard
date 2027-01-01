// Plots that answer a question about a number of a table: a start for those who have no view to
// change. Which questions make sense follows from the table's columns and their roles.
import { kindsOf, usualKind } from "./compare";
import { newLayer, newPlot, type Filter, type Layer, type PlotDoc } from "./doc";
import { MOST_COLORS } from "./colors";
import { refOf, resolve } from "./rows";
import { columnWith, fixedBy, mostAlike, TICK, valuesIn, type Column, type Table } from "./table";
import type { Role } from "./types/spec";
import { columnWords } from "./words";
import { goesOn, layerFor, linesOver, type StreamSample } from "./views";

export interface Question {
  id: "time" | "ticks" | "spread" | "rank" | "relation" | "count" | "plain";
  ask: string;
  /** What is drawn. */
  about: string;
  plot: PlotDoc;
}

/** Roles of columns that tell rows apart or qualify a value: no quantities to ask about. */
const TELLING: Role[] = ["time", "issued", "draw", "quantile", "candidate", "series", "variable", "observation", "missing", "lower", "upper"];
const MAIN: Role[] = ["shown", "value", "score"];
/** Categories worth counting, and those to rank by, best first. */
const COUNTED: Role[] = ["status", "basis", "kind", "censoring"];
const RANKED: Role[] = ["candidate", "series", "variable"];
/** Categories that say nothing of a value, or are another one for each. */
const ASIDE: Role[] = ["unit", "timeUnit", "observation"];
/** Fewer rows than this in a message's panel say little by themselves. */
const FEW = 5;

/** The column that tells the members apart, and whether they have several rows of a message each: what is said of a member then repeats. */
function memberOf(table: Table): { member?: string; repeats: boolean } {
  const member = columnWith(table, "candidate") ?? columnWith(table, "draw");
  return { member, repeats: member !== undefined && mostAlike(table, [TICK, member]) > 1 };
}

/** The columns of numbers that say something of each row. */
function quantities(table: Table): Column[] {
  const shown = columnWith(table, "shown") !== undefined;
  const several = mostAlike(table, [TICK]) > 1;
  const isMain = ({ role }: Column) => role !== undefined && MAIN.includes(role);
  const found = table.columns.filter((column) => {
    if (column.type !== "number" || column.name === TICK || (column.role && TELLING.includes(column.role))) return false;
    if (shown && column.role === "value") return false;
    if (!table.rows.some((row) => typeof row[column.name] === "number")) return false;
    // What a message says once is no property of its rows.
    return isMain(column) || !several || !fixedBy(table, [TICK], column.name);
  });
  const place = ({ role }: Column) => (role && MAIN.includes(role) ? MAIN.indexOf(role) : MAIN.length);
  return found.sort((a, b) => place(a) - place(b));
}

/** The numbers of a table to ask about: values and scores first. */
export function numbersOf(table: Table): Column[] {
  const { member, repeats } = memberOf(table);
  // A candidate's score, repeated in each of its rows, would count as many times.
  return quantities(table).filter((c) => !repeats || c.role === "value" || c.role === "shown" || !fixedBy(table, [TICK, member!], c.name));
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What to call a number in a question: the values of a described table are what its rows are. */
function namesOf(table: Table, column: Column): { it: string; title: string; several: boolean } {
  const rows = table.holds !== undefined && (column.role === "value" || column.role === "shown" || (table.holds === "numbers" && column.name === "value"));
  if (rows) return { it: `the ${table.label}`, title: capital(table.label), several: true };
  const words = columnWords(table, column);
  return { it: words, title: words, several: false };
}

/** The questions that a table can answer about one of its numbers. */
export function questionsFor(sample: StreamSample, table: Table, number?: string): Question[] {
  const { stream } = sample;
  const having = (role: Role) => table.columns.find((c) => c.name === columnWith(table, role));
  const numbers = numbersOf(table);
  const n = numbers.find((c) => c.name === number) ?? numbers[0];
  const panel = having("metric") ?? having("variable") ?? having("parameter") ?? table.columns.find((c) => c.name === "field");
  const facet = panel ? { wrap: refOf(table, panel) } : {};
  const parts = [TICK, ...(panel ? [panel.name] : [])];
  const colorable = (column: Column | undefined) => (column && column !== panel && valuesIn(table, column.name).size <= MOST_COLORS ? column : undefined);
  const colored = colorable(panel?.role === "metric" ? having("variable") : having("series"));
  const color = colored && refOf(table, colored);

  const kinds = having("kind") ? kindsOf(table) : [];
  const all: Filter[] = having("kind") ? [{ column: "@kind", notIn: ["residual"] }] : [];
  const kind = kinds.length > 1 ? usualKind(table, "residuals") : undefined;
  const one: Filter[] = kind === undefined ? all : [{ column: "@kind", in: [kind] }];
  const quantile = having("quantile");
  const quantiles = quantile !== undefined && table.rows.some((row) => (kind === undefined || row[columnWith(table, "kind")!] === kind) && typeof row[quantile.name] === "number");

  const plotted = (title: string, layers: Array<Partial<Layer> & Pick<Layer, "mark">>, rest: Partial<PlotDoc> = {}): PlotDoc =>
    newPlot({
      title, facet, ...rest,
      layers: layers.map((layer, i) => newLayer({ source: stream.source, ...(stream.type === null ? {} : { type: stream.type }), table: table.name, ...layer, id: `layer-${i + 1}` })),
    });
  const UPTO = { kind: "upto" } as const;
  const few = mostAlike(table, parts) < FEW;
  const questions: Question[] = [];
  const AT = { over: "of the message at the cursor", ticks: {} };
  /** Observations that later messages give again are drawn as often. */
  const told = ["time", "series", "variable", "observation", "shown"].flatMap((role) => columnWith(table, role as Role) ?? []);
  const again = table.holds === "observations" && mostAlike(table, told) > mostAlike(table, [TICK, ...told]);
  const ALL = { over: `of all up to the cursor${again ? "; an observation given again counts each time" : ""}`, ticks: { ticks: UPTO } };

  if (n) {
    const y = refOf(table, n);
    const { it, title, several } = namesOf(table, n);
    const [does, is] = several ? ["do", "are"] : ["does", "is"];
    const time = having("time");
    if (time) {
      const { lines, parted } = linesOver(table, time.name);
      // Messages that go on where the last one ended make one line together; forecasts never do.
      const on = goesOn(table, [...(panel ? [panel.name] : []), ...lines.flatMap((ref) => (ref === TICK ? [] : (resolve(table, ref)?.name ?? [])))]);
      const layer = { x: "@time", y, filters: all, ...(kinds.length > 1 ? { color: "@kind" } : color ? { color } : {}), ...(on ? { ticks: UPTO } : {}) };
      const line = { mark: "line" as const, ...layer, lines: on ? lines.filter((ref) => ref !== TICK) : lines };
      const point = { mark: "point" as const, ...layer, style: { size: 20 } };
      questions.push({
        id: "time", ask: `How ${does} ${it} change over time?`,
        about: `${parted ? "A line for each series and member" : "A point for each value"}, ${(on ? ALL : AT).over}.`,
        plot: plotted(`${title} over time`, [...(parted ? [line] : []), ...(on || !parted ? [point] : [])], { freeY: true }),
      });
    }
    // Of quantiles, the middle one stands for the forecast: the others are no further values.
    const middle = quantiles && table.rows.some((row) => row[quantile.name] === 0.5);
    if (stream.idx.length > 1 && (!quantiles || middle)) {
      const layer = { ticks: UPTO, x: TICK, y, filters: middle ? [...one, { column: "@quantile", in: [0.5] }] : one, ...(color ? { color } : {}) };
      questions.push({
        id: "ticks", ask: `How ${does} ${it} change from tick to tick?`,
        about: `The values at each tick, and their median, ${ALL.over}.`,
        plot: plotted(`${title} over ticks`,
          [{ mark: "point", ...layer, style: { size: 16, opacity: 0.5 } }, { mark: "line", name: "median", ...layer, stat: "median", ...(color ? {} : { style: { color: "ink" } }) }],
          { freeY: true }),
      });
    }
    if (!quantiles) {
      const from = few || table.holds === "observations" ? ALL : AT;
      questions.push({
        id: "spread", ask: `How ${is} ${it} distributed?`, about: `A histogram ${from.over}.`,
        plot: plotted(`Distribution of ${it}`, [{ mark: "histogram", x: y, filters: one, ...from.ticks }], { freeX: true }),
      });
      const ranked = [...RANKED.map(having), ...table.columns.filter((c) => c.role === undefined || !ASIDE.includes(c.role))]
        .find((c) => c !== undefined && c !== panel && c.type === "category" && valuesIn(table, c.name).size > 1);
      if (ranked) {
        // Of one message; of all, when each brings one of them.
        const from = mostAlike(table, parts) > 1 && table.holds !== "observations" ? AT : ALL;
        const repeats = from === ALL || mostAlike(table, [...parts, ranked.name]) > 1;
        questions.push({
          id: "rank", ask: `Which ${columnWords(table, ranked)} has the ${n.better ? "best" : "highest"} ${several ? table.label : it}?`,
          about: `The first 30, in order${repeats ? ", by their mean" : ""}, ${from.over}.`,
          plot: plotted(`${title} by ${columnWords(table, ranked)}`, [{ mark: "bar", x: y, y: refOf(table, ranked), filters: one, ...(repeats ? { stat: "mean" as const } : {}), ...from.ticks }],
            { y: { byValue: true, limit: 30 }, ...(panel ? { freeX: true, freeY: true } : {}) }),
        });
      }
    }
    const others = quantities(table).filter((c) => c !== n && c.name !== n.name);
    const other = others.find((c) => c.role === "score") ?? others[0];
    if (other) {
      const from = few ? ALL : AT;
      const to = namesOf(table, other).it;
      questions.push({
        id: "relation", ask: `How ${does} ${it} relate to ${to}?`, about: `A point for each record that has both, ${from.over}.`,
        plot: plotted(`${title} against ${to}`, [{ mark: "point", x: refOf(table, other), y, filters: one, ...(color ? { color } : {}), ...from.ticks }], { freeX: true, freeY: true }),
      });
    }
  }
  const { member, repeats } = memberOf(table);
  // What a candidate has once would count for each of its rows.
  const countable = (c: Column | undefined) => c !== undefined && table.holds !== "numbers" && c.type === "category" && c.role !== "parameter" && !(repeats && fixedBy(table, [TICK, member!], c.name)) && valuesIn(table, c.name).size > 1 && valuesIn(table, c.name).size <= MOST_COLORS;
  const counted = [...COUNTED.map(having), ...table.columns.filter((c) => c.role === undefined), ...table.columns.filter((c) => c.role && !ASIDE.includes(c.role))].find(countable);
  if (counted) {
    const each = counted.role === "kind" ? "kind" : columnWords(table, counted);
    questions.push({
      id: "count", ask: `How many ${table.label} are there of each ${each}?`, about: "Their number at each tick, up to the cursor.",
      plot: plotted(`Number of ${table.label} of each ${each}`, [{ mark: "bar", ticks: UPTO, x: TICK, stat: "count", color: refOf(table, counted) }], { facet: {} }),
    });
  }
  questions.push({
    id: "plain", ask: "None of these: just draw it", about: "A first drawing, to be changed.",
    plot: newPlot({ title: `${stream.source} · ${table.label}`, layers: [{ ...layerFor(sample, table), id: "layer-1" }] }),
  });
  return questions;
}
