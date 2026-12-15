import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("api.dirs", () => {
  it("asks for a folder's subfolders, leaving out an empty path and base", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ path: "/", parent: null, dirs: [], relative: null })));
    vi.stubGlobal("fetch", fetch);
    await api.dirs("/a b", "/root", true);
    await api.dirs("", "");
    expect(fetch.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      "/api/fs/dirs?path=%2Fa+b&base=%2Froot&hidden=true",
      "/api/fs/dirs?hidden=false",
    ]);
  });
});
