// The views saved on the server, for all panels: whoever uses the server has them.
import { create } from "zustand";
import { api, ApiError, type ViewDoc } from "../api/client";
import { readPlot, type PlotDoc, type SavedAs } from "./doc";

export interface SavedView {
  id: string;
  name: string;
  about: string;
  updated_at: string;
  /** Its plot, unless it cannot be read: a later version may have written it. */
  plot: PlotDoc | null;
}

interface SavedViews {
  /** Null until they were read. */
  views: SavedView[] | null;
  /** Why they could not be read. */
  error: string | null;
  load: () => Promise<void>;
  /** Saves a new view or, when given `over`, replaces that one, unless it was changed since. */
  save: (view: { name: string; about: string; plot: PlotDoc }, over?: { id: string; at?: string }) => Promise<SavedView>;
  /** Deletes a view, unless it was changed since it was read, `at`. */
  remove: (id: string, at: string) => Promise<void>;
}

function read({ id, name, about, updated_at, plot }: ViewDoc): SavedView {
  const made = readPlot(plot);
  const saved: SavedAs = { id, at: updated_at };
  return { id, name, about, updated_at, plot: made && { ...made, saved } };
}

let reading: Promise<void> | null = null;
/** How many changes to the views are known here: a list read before the last of them is out of date. */
let changes = 0;

export const useSavedViews = create<SavedViews>((set, get) => {
  const fetchAll = async (): Promise<void> => {
    try {
      for (;;) {
        const before = changes;
        const views = (await api.views()).map(read);
        if (before !== changes) continue;
        set({ views, error: null });
        return;
      }
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  /** Reads the list as it is after a change that someone else made. */
  const again = () => {
    changes++;
    return get().load();
  };
  return {
    views: null,
    error: null,
    load: () => (reading ??= fetchAll().finally(() => (reading = null))),
    save: async ({ name, about, plot }, over) => {
      const body = { name, about, plot: { ...plot, saved: undefined } };
      delete body.plot.saved;
      try {
        const view = read(over ? await api.replaceView(over.id, { ...body, ...(over.at === undefined ? {} : { updated_at: over.at }) }) : await api.createView(body));
        changes++;
        const { views } = get();
        // One view is no list: where there was none, all are read.
        if (views === null) void get().load();
        else set({ views: views.some((v) => v.id === view.id) ? views.map((v) => (v.id === view.id ? view : v)) : [...views, view] });
        return view;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.status === 409)) await again();
        throw e;
      }
    },
    remove: async (id, at) => {
      try {
        await api.deleteView(id, at);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) await again();
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      }
      changes++;
      set({ views: get().views?.filter((v) => v.id !== id) ?? null });
    },
  };
});
