import { afterEach, describe, expect, it, vi } from "vitest";
import { api, openStream, token } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
  token.set(null);
});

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

describe("api.timingsFile", () => {
  it("fetches the timing profile with the bearer token", async () => {
    const fetch = vi.fn(async () => new Response('{"traceEvents":[]}'));
    vi.stubGlobal("fetch", fetch);
    token.set("s3cret");
    const file = await api.timingsFile("r1");
    expect(await file.text()).toBe('{"traceEvents":[]}');
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/runs/r1/files/timings.json");
    expect(init.headers).toEqual({ Authorization: "Bearer s3cret" });
  });

  it("throws the server's error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"detail":"run r1 has no timing profile"}', { status: 404 })));
    await expect(api.timingsFile("r1")).rejects.toMatchObject({ status: 404, message: "run r1 has no timing profile" });
  });

  it("says what the server found wrong with a request", async () => {
    const detail = [{ type: "value_error", loc: ["body", "plot"], msg: "Value error, the plot takes more than 1000000 bytes" }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail }), { status: 422 })));
    await expect(api.views()).rejects.toMatchObject({ status: 422, message: "Value error, the plot takes more than 1000000 bytes" });
  });

  it("deletes a view as it was read", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await api.deleteView("v/1", "2026-01-01T00:00:00+00:00");
    expect(fetch.mock.calls[0] as unknown[]).toMatchObject(["/api/views/v%2F1?updated_at=2026-01-01T00%3A00%3A00%2B00%3A00", { method: "DELETE" }]);
  });
});

describe("openStream", () => {
  const opened: Array<{ url: string; protocols?: string | string[] }> = [];

  class FakeSocket {
    onmessage: unknown = null;
    onclose: unknown = null;
    constructor(url: string, protocols?: string | string[]) {
      opened.push({ url, protocols });
    }
    close() {}
  }

  it("offers the token as a subprotocol, keeping it out of the URL", () => {
    opened.length = 0;
    vi.stubGlobal("WebSocket", FakeSocket);
    token.set("s3cret é");
    openStream("r1", () => {}, () => {})();
    token.set(null);
    openStream("r1", () => {}, () => {})();
    const url = `ws://${location.host}/api/runs/r1/stream`;
    expect(opened).toEqual([
      { url, protocols: ["praenora.stream", "praenora.token.czNjcmV0IMOp"] },
      { url, protocols: [] },
    ]);
  });
});
