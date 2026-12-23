import { useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../api/client";
import { useStore } from "../../state/store";
import type { PlotDoc } from "../../viz/doc";
import { ofThisRun } from "../../viz/reuse";
import { useSavedViews, type SavedView } from "../../viz/savedViews";
import { Action } from "./fields";

const LONGEST_NAME = 120;
const LONGEST_ABOUT = 500;

/** The beginning of a text, by characters as the server counts them: never half of one. */
const cut = (text: string, most: number) => [...text].slice(0, most).join("");

/** What was typed, unless it is as proposed. */
export interface SaveForm {
  /** Tells it from one that is opened after it. */
  id: object;
  name?: string;
  about?: string;
  /** While the server is asked to save it. */
  sending?: boolean;
}

interface Failed {
  said: string;
  /** The view that was to be replaced, when it had been changed. */
  changed?: { id: string; name: string };
}

/** Saves a plot as a view for any run with the same types of messages. */
export function SaveView({ plot, original, form, onForm, onSaved }: {
  plot: PlotDoc;
  original: PlotDoc | undefined;
  form: SaveForm;
  /** Changes the form of that id, or closes it. */
  onForm: (id: object, next: Partial<SaveForm> | undefined) => void;
  /** Given the view, and the plot that was sent. */
  onSaved: (view: SavedView, sent: PlotDoc) => void;
}) {
  const { views, error, load, save } = useSavedViews();
  const setError = useStore((s) => s.setError);
  useEffect(() => void load(), [load]);
  const listed = views?.find((v) => v.id === plot.saved?.id);
  const [failed, setFailed] = useState<Failed | null>(null);
  const why = useId();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  const change = (next: Partial<SaveForm>) => onForm(form.id, next);
  const close = () => onForm(form.id, undefined);
  const text = form.name ?? cut(listed && plot.title === original?.title ? listed.name : plot.title, LONGEST_NAME);
  const name = text.trim();
  const about = form.about ?? listed?.about ?? "";
  const namesake = views?.find((v) => v.name === name && v.id !== listed?.id);
  const taken = name === "" ? "A view needs a name."
    : namesake ? "There is a saved view of that name. Choose another name, or replace it."
      : listed?.name === name ? "A new view needs a name of its own." : undefined;

  const send = async (over?: { id: string; name: string; at?: string }) => {
    setFailed(null);
    change({ sending: true });
    const sent = { ...plot, title: name };
    try {
      const view = await save({ name, about: about.trim(), plot: sent }, over);
      onSaved(view, sent);
      close();
    } catch (e) {
      change({ sending: false });
      const status = e instanceof ApiError ? e.status : undefined;
      const lost = over && (status === 409 ? "changed" : status === 404 ? "deleted" : undefined);
      const message = e instanceof Error ? e.message : String(e);
      if (!open.current) setError(`“${name}” could not be saved: ${lost ? `“${over!.name}” was ${lost} meanwhile` : message}`);
      else if (lost === "changed") setFailed({ said: `“${over!.name}” was changed since you opened it.`, changed: over });
      else if (lost) setFailed({ said: `“${over!.name}” was deleted. You can save the plot as a new view.` });
      else setFailed({ said: `It could not be saved: ${message}` });
    }
  };
  const ready = name !== "" && !form.sending;
  const create = ready && !taken ? () => void send() : undefined;
  const update = ready && listed && !namesake && !failed?.changed ? () => void send({ id: listed.id, name: listed.name, at: plot.saved!.at }) : undefined;
  const ofRun = ofThisRun(plot, original);
  const renames = listed !== undefined && name !== "" && name !== listed.name;
  const actions = [
    listed && !namesake && !failed?.changed && <Action key="update" does={update}>{renames ? `Update “${listed.name}” and name it “${name}”` : `Update “${listed.name}”`}</Action>,
    <Action key="create" does={create} why={taken && why}>Save as a new view</Action>,
  ];
  return (
    <form
      className="plot-save"
      onSubmit={(e) => {
        e.preventDefault();
        // Another name makes another view: the one it came from is everyone's.
        (listed && !renames ? update : create)?.();
      }}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <label className="field"><span>Name</span>
        <input autoFocus value={text} onChange={(e) => { setFailed(null); change({ name: cut(e.target.value, LONGEST_NAME) }); }} />
      </label>
      <label className="field"><span>Description</span>
        <textarea rows={2} value={about} onChange={(e) => change({ about: cut(e.target.value, LONGEST_ABOUT) })} />
      </label>
      <div className="muted small">It will be in the gallery for everyone who uses this server, in any run with the same types of messages.</div>
      {ofRun.length > 0 && <div className="muted small">It keeps what you chose in this run ({ofRun.join(", ")}), which may not suit another.</div>}
      {error && <div className="errors small">The saved views could not be read: {error}</div>}
      {taken && <div id={why} className={namesake ? "small" : "muted small"}>{taken}</div>}
      {failed && <div className="errors small" role="alert">{failed.said}</div>}
      <div className="form-row">
        {failed?.changed && <Action does={ready ? () => void send({ id: failed.changed!.id, name: failed.changed!.name }) : undefined}>Replace it anyway</Action>}
        {namesake && !failed?.changed && <Action does={ready ? () => void send({ id: namesake.id, name: namesake.name, at: namesake.updated_at }) : undefined}>Replace “{namesake.name}”</Action>}
        {renames ? actions.reverse() : actions}
        <button type="button" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}
