// A fake server folder tree for the folder-picker tests: answers `api.dirs` like the server.
import { vi } from "vitest";
import { api } from "../../api/client";
import type { DirListing } from "../../api/types";

export const HOME = "/home/u";

const TREE: Record<string, string[]> = {
  "/": ["home", "srv"],
  "/home": ["u"],
  "/home/u": ["lib", "proj"],
  "/home/u/lib": [],
  "/home/u/proj": ["build"],
  "/home/u/proj/build": [],
  "/srv": [],
};

const parentOf = (p: string) => (p === "/" ? null : p.slice(0, p.lastIndexOf("/")) || "/");
const join = (a: string, b: string) => (a === "/" ? `/${b}` : `${a}/${b}`);

export function listing(path: string, base?: string): DirListing {
  const relative = !base ? null : path === base ? "." : path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null;
  return {
    path,
    parent: parentOf(path),
    dirs: TREE[path].map((name) => ({ name, path: join(path, name) })),
    relative,
  };
}

/** Spy on `api.dirs`; paths in `fail` reject with "cannot read <path>". */
export function fakeDirs(fail: string[] = []) {
  return vi.spyOn(api, "dirs").mockImplementation(async (path?: string, base?: string) => {
    let p = path || HOME;
    if (!p.startsWith("/")) p = join(base || HOME, p);
    p = p.replace(/\/(\.\/)+/g, "/").replace(/(.)\/$/, "$1"); // resolved, as the server does
    if (fail.includes(p) || !(p in TREE)) throw new Error(`cannot read ${p}`);
    return listing(p, base);
  });
}
