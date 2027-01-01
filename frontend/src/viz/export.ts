// Files made of a plot. Pictures are compiled for the light theme by the caller: they go on paper.
import type { Compiled } from "./compile";
import { fitPanels } from "./fit";
import type { Table } from "./table";

export function toCsv(table: Table): string {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const names = table.columns.map((c) => c.name);
  return [names, ...table.rows.map((row) => names.map((name) => row[name]))].map((line) => `${line.map(cell).join(",")}\r\n`).join("");
}

async function drawn<T>(compiled: Compiled, write: (view: import("./vega").View) => Promise<T>): Promise<T> {
  const { viewOf } = await import("./vega");
  const view = viewOf(compiled);
  try {
    await view.runAsync();
    await fitPanels(view, compiled);
    return await write(view);
  } finally {
    view.finalize();
  }
}

export const toSvg = (compiled: Compiled): Promise<string> => drawn(compiled, (view) => view.toSVG());

/** A picture with `scale` times the pixels of the plot on the screen. */
export const toPng = (compiled: Compiled, scale = 3): Promise<Blob> =>
  drawn(compiled, async (view) => {
    const canvas = (await view.toCanvas(scale)) as unknown as HTMLCanvasElement;
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("the picture is too large to make"))), "image/png"),
    );
  });

/** The plot's specification with its data in it, for the Vega editor, a notebook or a paper. */
export function toVegaLite({ spec, rows }: Compiled): string {
  return JSON.stringify({ ...spec, data: { name: "rows", values: rows } }, null, 1);
}

export function fileName(title: string, extension: string): string {
  const name = title.replace(/[^\p{L}\p{N}._]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "");
  return `${name || "plot"}.${extension}`;
}
