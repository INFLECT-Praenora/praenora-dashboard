import { useRef, useState } from "react";
import { FolderPicker } from "./FolderPicker";

const lastLine = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1);

/** A path as written, made comparable: `./a/`, `a/` and `a` are the same line. */
const spelled = (path: string) =>
  path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^(\.\/)+(?=.)/, "")
    .replace(/(?<=.)\/$/, "");

/**
 * A path field with a "…" button that browses the server's folders. With `multi`, a list of
 * paths one per line: a picked folder is added as a line, relative to `base` when under it.
 */
export function PathInput({
  value,
  onChange,
  multi = false,
  base,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  multi?: boolean;
  base?: string;
  placeholder?: string;
  className?: string;
}) {
  const [browsing, setBrowsing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const start = multi ? (lastLine(value) ?? base) : value.trim();

  const pick = (path: string, relative: string | null) => {
    if (!multi) return onChange(path);
    const line = relative ?? path;
    const same = new Set([line, path].map(spelled));
    if (value.split("\n").some((l) => l.trim() && same.has(spelled(l)))) return;
    const kept = value.trimEnd();
    onChange(kept ? `${kept}\n${line}` : line);
  };

  return (
    <div className={className ? `path-input ${className}` : "path-input"}>
      {multi ? (
        <textarea rows={2} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      <button ref={button} type="button" title="Browse…" aria-label="Browse for a folder" onClick={() => setBrowsing(true)}>
        …
      </button>
      {browsing && (
        <FolderPicker
          start={start || undefined}
          base={base || undefined}
          onPick={pick}
          onClose={() => {
            setBrowsing(false);
            button.current?.focus();
          }}
        />
      )}
    </div>
  );
}
