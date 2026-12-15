import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/client";
import type { DirListing } from "../api/types";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const FOCUSABLE = "input, button, select, textarea, [tabindex]:not([tabindex='-1'])";

function keepTabInside(e: KeyboardEvent, root: HTMLElement) {
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.matches(":disabled"));
  if (!items.length) return;
  const [first, last] = [items[0], items[items.length - 1]];
  const active = document.activeElement;
  const next = !root.contains(active)
    ? e.shiftKey ? last : first
    : !e.shiftKey && active === last
      ? first
      : e.shiftKey && active === first
        ? last
        : null;
  if (next) {
    e.preventDefault();
    next.focus();
  }
}

/** A dialog for choosing a folder on the server's machine. */
export function FolderPicker({
  start,
  base,
  onPick,
  onClose,
}: {
  /** Where to open: a path, absolute or relative to `base`; the server's default when absent. */
  start?: string;
  /** The folder relative paths are taken from; `onPick` gets the choice relative to it too. */
  base?: string;
  onPick: (path: string, relative: string | null) => void;
  onClose: () => void;
}) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [typed, setTyped] = useState(start ?? "");
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const dialog = useRef<HTMLDivElement>(null);

  // Only the latest request's answer is shown: a slow answer never replaces a newer one.
  const go = (path: string | undefined, showHidden = hidden) => {
    const id = ++request.current;
    return api.dirs(path, base, showHidden).then(
      (result) => {
        if (id !== request.current) return;
        setListing(result);
        setTyped(result.path);
        setError(null);
      },
      (e) => {
        if (id === request.current) setError(message(e));
      },
    );
  };

  useEffect(() => {
    let open = true;
    const id = ++request.current;
    const latest = () => open && id === request.current;
    api.dirs(start, base, false).then(
      (result) => {
        if (!latest()) return;
        setListing(result);
        setTyped(result.path);
      },
      async (e) => {
        const fallback = await api.dirs(undefined, base, false).catch(() => null);
        if (!latest()) return;
        if (fallback) {
          setListing(fallback);
          setTyped(fallback.path);
        }
        setError(message(e));
      },
    );
    return () => {
      open = false;
    };
  }, [start, base]);

  // While open, keys stay with the dialog: Escape closes it, Tab cycles through it, and the
  // page's window-level shortcuts (such as the playback keys) do not see them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") onClose();
      else if (e.key === "Tab" && dialog.current) keepTabInside(e, dialog.current);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const select = () => {
    if (!listing) return;
    onPick(listing.path, listing.relative);
    onClose();
  };

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="Choose a folder">
        <h4>Choose a folder</h4>
        <div className="form-row">
          <input
            aria-label="Folder"
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void go(typed);
            }}
          />
          <button onClick={() => void go(typed)}>Go</button>
          <button disabled={!listing?.parent} onClick={() => listing?.parent && void go(listing.parent)}>
            Up
          </button>
        </div>
        <ul className="dir-list">
          {listing?.dirs.map((d) => (
            <li key={d.path}>
              <button onClick={() => void go(d.path)}>{d.name}</button>
            </li>
          ))}
          {listing && listing.dirs.length === 0 && <li className="muted">no subfolders</li>}
        </ul>
        {error && <div className="small bad">{error}</div>}
        <div className="form-row">
          <label className="check">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(e) => {
                setHidden(e.target.checked);
                void go(listing?.path, e.target.checked);
              }}
            />
            show hidden
          </label>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!listing} onClick={select}>
            Select
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
