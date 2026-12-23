import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type ViewDoc } from "../api/client";
import { newPlot } from "./doc";
import { useSavedViews } from "./savedViews";

const doc = (id: string, more: Partial<ViewDoc> = {}): ViewDoc => ({ id, name: `view ${id}`, about: "", updated_at: "t1", plot: { ...newPlot({ title: id }) }, ...more });
const now = () => useSavedViews.getState();
const ids = () => now().views?.map((v) => v.id);

beforeEach(() => useSavedViews.setState({ views: null, error: null }));
afterEach(() => vi.restoreAllMocks());

describe("the saved views", () => {
  it("are read once for the panels that ask at the same time, and again later", async () => {
    const asked = vi.spyOn(api, "views").mockResolvedValue([doc("a")]);
    await Promise.all([now().load(), now().load()]);
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockResolvedValue([doc("a"), doc("b")]);
    await now().load();
    expect(ids()).toEqual(["a", "b"]);
  });

  it("keep what there is when they cannot be read, and say why", async () => {
    const asked = vi.spyOn(api, "views").mockResolvedValueOnce([doc("a")]).mockRejectedValueOnce(new Error("no server"));
    await now().load();
    await now().load();
    expect(ids()).toEqual(["a"]);
    expect(now().error).toBe("no server");
    asked.mockResolvedValue([]);
    await now().load();
    expect(now()).toMatchObject({ views: [], error: null });
  });

  it("know which view a plot is of and when it was read, and take no plot of a later version", async () => {
    vi.spyOn(api, "views").mockResolvedValue([
      doc("a", { plot: { layers: [{ source: "s", table: "t" }], saved: { id: "z", at: "old" } } }), doc("b", { plot: { version: 9, layers: [] } }), doc("c", { plot: { layers: "nonsense" } }),
    ]);
    await now().load();
    expect(now().views![0].plot).toMatchObject({ saved: { id: "a", at: "t1" }, title: "" });
    expect(now().views!.slice(1).map((v) => v.plot)).toEqual([null, null]);
  });

  it("are saved without the name of another view in them", async () => {
    const created = vi.spyOn(api, "createView").mockImplementation(async (body) => doc("n", body));
    const replaced = vi.spyOn(api, "replaceView").mockImplementation(async (id, body) => doc(id, { ...body, updated_at: "t2" }));
    vi.spyOn(api, "views").mockResolvedValue([doc("a"), doc("b")]);
    await now().load();
    const plot = newPlot({ title: "T", saved: { id: "a", at: "t1" } });
    const made = await now().save({ name: "N", about: "x", plot });
    expect(created.mock.calls[0][0]).toMatchObject({ name: "N", about: "x", plot: { title: "T" } });
    expect(created.mock.calls[0][0].plot).not.toHaveProperty("saved");
    expect(made.plot!.saved).toEqual({ id: "n", at: "t1" });
    expect(ids()).toEqual(["a", "b", "n"]);
    await now().save({ name: "A", about: "", plot }, { id: "a", at: "t1" });
    expect(replaced.mock.calls[0]).toMatchObject(["a", { name: "A", updated_at: "t1" }]);
    expect(now().views!.map((v) => v.name)).toEqual(["A", "view b", "N"]);
  });

  it("are read again when one could not be replaced, as another changed or deleted it", async () => {
    const asked = vi.spyOn(api, "views").mockResolvedValue([doc("a")]);
    await now().load();
    asked.mockResolvedValue([]);
    vi.spyOn(api, "replaceView").mockRejectedValue(new ApiError(404, "no view a"));
    await expect(now().save({ name: "A", about: "", plot: newPlot() }, { id: "a", at: "t1" })).rejects.toMatchObject({ status: 404 });
    expect(ids()).toEqual([]);
  });

  it("are gone when deleted, here or elsewhere", async () => {
    vi.spyOn(api, "views").mockResolvedValue([doc("a"), doc("b")]);
    await now().load();
    const deleting = vi.spyOn(api, "deleteView").mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError(404, "no view b"));
    await now().remove("a", "t1");
    await now().remove("b", "t1");
    expect(ids()).toEqual([]);
    deleting.mockRejectedValue(new ApiError(500, "broken"));
    await expect(now().remove("c", "t1")).rejects.toThrow("broken");
  });

  it("are read again after a refusal, also when a list was being read already", async () => {
    const asked = vi.spyOn(api, "views").mockResolvedValue([doc("a")]);
    await now().load();
    let answer: (views: ViewDoc[]) => void = () => {};
    asked.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))).mockResolvedValue([doc("a", { updated_at: "t2" })]);
    vi.spyOn(api, "replaceView").mockRejectedValue(new ApiError(409, "changed"));
    const loading = now().load();
    const saving = now().save({ name: "A", about: "", plot: newPlot() }, { id: "a", at: "t1" }).catch((e: ApiError) => e.status);
    await Promise.resolve();
    answer([doc("a")]); // as it was before the other's change
    expect(await saving).toBe(409);
    await loading;
    expect(now().views![0].updated_at).toBe("t2");
  });

  it("are not taken for the one just saved when the others could not be read", async () => {
    const asked = vi.spyOn(api, "views").mockRejectedValueOnce(new Error("no server")).mockResolvedValue([doc("a"), doc("n")]);
    vi.spyOn(api, "createView").mockImplementation(async (body) => doc("n", body));
    await now().load();
    await now().save({ name: "N", about: "", plot: newPlot() });
    await vi.waitFor(() => expect(ids()).toEqual(["a", "n"]));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("are deleted only as they were read; what another changed is read again", async () => {
    vi.spyOn(api, "views").mockResolvedValueOnce([doc("a")]).mockResolvedValue([doc("a", { updated_at: "t2" })]);
    await now().load();
    const deleting = vi.spyOn(api, "deleteView").mockRejectedValueOnce(new ApiError(409, "changed")).mockResolvedValue(undefined);
    await expect(now().remove("a", "t1")).rejects.toMatchObject({ status: 409 });
    expect(deleting).toHaveBeenLastCalledWith("a", "t1");
    expect(now().views![0].updated_at).toBe("t2");
    await now().remove("a", "t2");
    expect(ids()).toEqual([]);
  });

  it("do not come back by an answer older than what was done since", async () => {
    vi.spyOn(api, "views").mockResolvedValue([doc("a")]);
    await now().load();
    let answer: (views: ViewDoc[]) => void = () => {};
    vi.mocked(api.views).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))).mockResolvedValue([]);
    vi.spyOn(api, "deleteView").mockResolvedValue(undefined);
    const loading = now().load();
    await now().remove("a", "t1");
    answer([doc("a")]);
    await loading;
    expect(ids()).toEqual([]);
  });
});
