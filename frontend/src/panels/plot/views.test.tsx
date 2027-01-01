import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api, ApiError, type ViewDoc } from "../../api/client";
import type { PlotDoc } from "../../viz/doc";
import { PlotPanel } from "../PlotPanel";
import { useStore } from "../../state/store";
import { button, change, choose, describedBy, field, off, open, panelProps, params, press, run, saved, server, setUp, type Props } from "./__fixtures__/panel";

vi.mock("../../viz/VegaChart", () => import("./__fixtures__/chart"));

setUp();

const hide = (value: string) => fireEvent.click(within(screen.getByRole("group", { name: "Variables" })).getByLabelText(value));
/** The card of a saved view. */
const card = async (name: string) => (await screen.findByText(name)).closest("section")!;

/** A server that keeps views, in `server.views`. */
function keeping() {
  let n = 0;
  const create = vi.spyOn(api, "createView").mockImplementation(async (body) => {
    const view: ViewDoc = { id: `v${++n}`, updated_at: `t${n}`, ...structuredClone(body) };
    server.views = [...server.views, view];
    return view;
  });
  const replace = vi.spyOn(api, "replaceView").mockImplementation(async (id, { updated_at, ...body }) => {
    const now = server.views.find((v) => v.id === id);
    if (!now) throw new ApiError(404, `no view ${id}`);
    if (updated_at !== undefined && updated_at !== now.updated_at) throw new ApiError(409, "the view was changed since it was read");
    const view: ViewDoc = { id, updated_at: `t${++n}`, ...structuredClone(body) };
    server.views = server.views.map((v) => (v.id === id ? view : v));
    return view;
  });
  const remove = vi.spyOn(api, "deleteView").mockImplementation(async (id, updated_at) => {
    if (server.views.some((v) => v.id === id && v.updated_at !== updated_at)) throw new ApiError(409, "the view was changed since it was read");
    server.views = server.views.filter((v) => v.id !== id);
  });
  return { create, replace, remove };
}

/** Opens a view, hides a variable and saves that under a name. */
async function made(name = "Without x"): Promise<Props> {
  const props = await open("Forecast intervals");
  hide("x");
  press("Save as a view…");
  change("Name", name);
  press("Save as a new view");
  await screen.findByText(`Saved as “${name}”.`);
  return props;
}

describe("saving a view", () => {
  it("keeps the plot under a name; the panel then starts from it", async () => {
    const { create } = keeping();
    const props = await open("Forecast intervals");
    hide("x");
    const changed = saved(props);
    press("Save as a view…");
    expect(field("Name").value).toBe("Forecast intervals");
    expect(screen.getByText(/values left out/)).toBeTruthy();
    change("Name", "  Without x ");
    change("Description", "The others");
    press("Save as a new view");
    await screen.findByText("Saved as “Without x”.");
    expect(create.mock.calls[0][0]).toMatchObject({ name: "Without x", about: "The others", plot: { title: "Without x", layers: changed.layers } });
    expect(saved(props)).toEqual({ ...changed, title: "Without x", saved: { id: "v1", at: "t1" } });
    expect(params(props).original).toEqual(saved(props));
    expect(off("Reset view")).toBe(true);
    // Saving is no step: undo takes back the last change, and does not forget the view.
    press("Undo");
    expect(saved(props).layers[0].filters).toEqual([]);
    expect(saved(props)).toMatchObject({ saved: { id: "v1", at: "t1" }, title: "Without x" });
    press("Reset view");
    expect(saved(props).title).toBe("Without x");
  });

  it("shows it in the gallery of every panel, for this run's streams", async () => {
    keeping();
    await made();
    press("◂ Views");
    const other = panelProps();
    render(<PlotPanel {...other} />);
    const cards = await screen.findAllByText("Without x");
    expect(cards).toHaveLength(2);
    fireEvent.click(within(cards[1].closest("section")!).getByRole("button", { name: "Without x: predict.predictions" }));
    expect(saved(other)).toMatchObject({ saved: { id: "v1" }, title: "Without x" });
    expect(params(other).original).toEqual(saved(other));
  });

  it("updates the view it came from, and can rename it", async () => {
    const { replace } = keeping();
    const props = await made();
    hide("x");
    press("Save as a view…");
    expect(field("Description").value).toBe("");
    press("Update “Without x”");
    await screen.findByText("Saved as “Without x”.");
    expect(replace.mock.calls[0]).toMatchObject(["v1", { updated_at: "t1", name: "Without x" }]);
    expect((server.views[0].plot as PlotDoc).layers[0].filters).toEqual([]);
    expect(saved(props).saved).toEqual({ id: "v1", at: "t2" });
    press("Save as a view…");
    change("Name", "All");
    press("Update “Without x” and name it “All”");
    await screen.findByText("Saved as “All”.");
    expect(server.views.map((v) => v.name)).toEqual(["All"]);
  });

  it("saves a name of its own as a new view, also with Enter", async () => {
    const { create, replace } = keeping();
    await made();
    hide("y");
    press("Save as a view…");
    const names = () => within(field("Name").closest("form")!).getAllByRole("button").map((b) => b.textContent);
    expect(names()).toEqual(["Update “Without x”", "Save as a new view", "Cancel"]);
    expect(off("Save as a new view")).toBe(true);
    expect(describedBy(button("Save as a new view"))).toBe("A new view needs a name of its own.");
    change("Name", "Without any");
    expect(names()).toEqual(["Save as a new view", "Update “Without x” and name it “Without any”", "Cancel"]);
    fireEvent.submit(field("Name").closest("form")!);
    await screen.findByText("Saved as “Without any”.");
    expect(replace).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);
    expect(server.views.map((v) => v.name)).toEqual(["Without x", "Without any"]);
    // With the name it has, Enter updates it.
    press("Save as a view…");
    fireEvent.submit(field("Name").closest("form")!);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace.mock.calls[0][0]).toBe("v2");
  });

  it("says that a view was saved only of that view", async () => {
    keeping();
    await open("Forecast trajectories");
    press("◂ Views");
    await choose("Forecast intervals");
    press("Save as a view…");
    change("Name", "B2");
    press("Save as a new view");
    await screen.findByText("Saved as “B2”.");
    expect(screen.getByRole("status").textContent).toBe("Saved as “B2”.");
    press("Undo");
    expect(screen.getByRole("status").textContent).toBe("");
    press("Redo");
    expect(screen.getByRole("status").textContent).toBe("Saved as “B2”.");
  });

  it("says at the top that it failed when the form is no longer there", async () => {
    const { create } = keeping();
    for (const leave of ["Adjust", "◂ Views"]) {
      let fail = () => {};
      create.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no server")))));
      useStore.setState({ error: null });
      await open("Forecast intervals");
      press("Save as a view…");
      press("Save as a new view");
      press(leave);
      await act(async () => fail());
      expect(useStore.getState().error, leave).toContain("Forecast intervals” could not be saved: no server");
      cleanup();
    }
  });

  it("goes on with a form that was closed while it was being saved", async () => {
    const { create } = keeping();
    let answer = () => {};
    create.mockImplementationOnce((body) => new Promise((resolve) => (answer = () => resolve({ id: "v1", updated_at: "t1", ...body }))));
    await open("Forecast intervals");
    press("Save as a view…");
    change("Name", "N");
    press("Save as a new view");
    press("Adjust");
    press("Adjust");
    expect(off("Save as a new view")).toBe(true); // it is being saved still
    await act(async () => answer());
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Saved as “N”.");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("takes the keyboard back from the form only if that has it", async () => {
    const { create } = keeping();
    for (const elsewhere of [true, false]) {
      let answer = () => {};
      create.mockImplementationOnce((body) => new Promise((resolve) => (answer = () => resolve({ id: `v${elsewhere}`, updated_at: "t1", ...body }))));
      await open("Forecast intervals");
      press("Save as a view…");
      change("Name", `N ${elsewhere}`);
      press("Save as a new view");
      if (elsewhere) button("Export ▾").focus();
      await act(async () => answer());
      expect(document.activeElement).toBe(button(elsewhere ? "Export ▾" : "Save as a view…"));
      cleanup();
    }
  });

  it("replaces another view of the same name only when told to, by name", async () => {
    const { create, replace } = keeping();
    await made();
    press("◂ Views");
    await choose("Forecast trajectories");
    press("Save as a view…");
    change("Name", "Without x");
    expect(off("Save as a new view")).toBe(true);
    press("Save as a new view");
    fireEvent.submit(field("Name").closest("form")!);
    expect(create).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/There is a saved view of that name/)).toBeTruthy();
    press("Replace “Without x”");
    await screen.findByText("Saved as “Without x”.");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(server.views).toHaveLength(1);
  });

  it("does not write over what another changed since it was opened, unless told to", async () => {
    keeping();
    await made();
    server.views = [{ ...server.views[0], updated_at: "later", about: "Mine now" }];
    hide("x");
    press("Save as a view…");
    press("Update “Without x”");
    expect(await screen.findByText(/changed since you opened it/)).toBeTruthy();
    expect(server.views[0].about).toBe("Mine now");
    press("Replace it anyway");
    await screen.findByText("Saved as “Without x”.");
    expect((server.views[0].plot as PlotDoc).layers[0].filters).toEqual([]);
  });

  it("saves as new what another deleted, and loses nothing", async () => {
    keeping();
    const props = await made();
    hide("x");
    const changed = saved(props);
    press("Save as a view…");
    await act(async () => {});
    server.views = [];
    press("Update “Without x”");
    expect(await screen.findByText(/was deleted/)).toBeTruthy();
    expect(saved(props)).toEqual(changed);
    expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
    press("Save as a new view");
    await screen.findByText("Saved as “Without x”.");
    expect(server.views.map((v) => v.id)).toEqual(["v2"]);
    expect(saved(props).saved).toEqual({ id: "v2", at: "t2" });
  });

  it("keeps the form when it fails, and says why", async () => {
    keeping().create.mockRejectedValueOnce(new Error("no server"));
    await open("Forecast intervals");
    press("Save as a view…");
    change("Name", "N");
    press("Save as a new view");
    expect(await screen.findByText(/no server/)).toBeTruthy();
    expect(field("Name").value).toBe("N");
    press("Save as a new view");
    await screen.findByText("Saved as “N”.");
    press("Save as a view…");
    press("Cancel");
    expect(screen.queryByLabelText("Description")).toBeNull();
  });

  it("needs a name, and cuts long ones", async () => {
    keeping();
    await open("Forecast intervals");
    press("Save as a view…");
    change("Name", "  ");
    expect(off("Save as a new view")).toBe(true);
    expect(describedBy(button("Save as a new view"))).toBe("A view needs a name.");
    change("Name", "x".repeat(130));
    expect(field("Name").value).toHaveLength(120);
    // As the server counts them, and never through the middle of one.
    change("Name", `${"x".repeat(119)}🧬🧬`);
    expect(field("Name").value).toBe(`${"x".repeat(119)}🧬`);
  });

  it("keeps the changes made while it was being saved", async () => {
    const { create } = keeping();
    let answer = () => {};
    create.mockImplementationOnce((body) => new Promise((resolve) => (answer = () => resolve({ id: "v1", updated_at: "t1", ...body }))));
    const props = await open("Forecast intervals");
    press("Save as a view…");
    change("Name", "N");
    press("Save as a new view");
    hide("x");
    await act(async () => answer());
    expect(saved(props)).toMatchObject({ title: "N", saved: { id: "v1" } });
    expect(saved(props).layers[0].filters).toEqual([{ column: "@variable", notIn: ["x"] }]);
    expect(off("Reset view")).toBe(false);
  });

  it("changes nothing in a view opened while it was being saved", async () => {
    const { create } = keeping();
    let answer = () => {};
    create.mockImplementationOnce((body) => new Promise((resolve) => (answer = () => resolve({ id: "v1", updated_at: "t1", ...body }))));
    const props = await open("Forecast intervals");
    press("Save as a view…");
    press("Save as a new view");
    press("◂ Views");
    await choose("Forecast trajectories");
    await act(async () => answer());
    expect(saved(props)).toMatchObject({ view: "trajectories", title: "Forecast trajectories" });
    expect(saved(props).saved).toBeUndefined();
  });
});

describe("saving while going back to the views", () => {
  it("stays in the gallery, where the plot is no longer unsaved", async () => {
    const { create } = keeping();
    let answer = () => {};
    create.mockImplementationOnce((body) => new Promise((resolve) => (answer = () => resolve({ id: "v1", updated_at: "t1", ...body }))));
    const props = await open("Forecast intervals");
    hide("x");
    press("Save as a view…");
    change("Name", "N");
    press("Save as a new view");
    press("◂ Views");
    expect(screen.getByText("Changed and not saved")).toBeTruthy();
    await act(async () => answer());
    expect(params(props).plot).toBeUndefined();
    expect(screen.queryByText("Changed and not saved")).toBeNull();
    expect(await screen.findByRole("button", { name: "N: predict.predictions" })).toBeTruthy();
  });
});

describe("saved views in the gallery", () => {
  const plot = (source: string, type: string): object => ({ version: 1, title: "S", layers: [{ id: "a", source, type, table: "predictions", mark: "point", x: "@time", y: "@value" }] });
  const doc = (id: string, of: object): ViewDoc => ({ id, name: `View ${id}`, about: `About ${id}`, updated_at: "t", plot: of });

  it("are used with the streams of this run, or say what they lack", async () => {
    server.views = [doc("a", plot("other.name", "pmp.prediction-set")), doc("b", plot("x.y", "no.such-type")), doc("c", { version: 9, layers: [] })];
    const props = panelProps();
    render(<PlotPanel {...props} />);
    const first = await card("View a");
    expect(within(first).getByText("About a")).toBeTruthy();
    await within(first).findByRole("button", { name: "View a: predict.predictions" });
    expect(within(first).getByRole("button", { name: "View a: predict.summary" })).toBeTruthy();
    expect(within(await card("View b")).getByText(/needs messages of no\.such-type/)).toBeTruthy();
    expect(within(await card("View c")).getByText(/a later version/)).toBeTruthy();
    fireEvent.click(within(first).getByRole("button", { name: "View a: predict.predictions" }));
    await waitFor(() => expect(saved(props).layers[0].source).toBe("predict.predictions"));
  });

  it("are not used before every stream is known", async () => {
    server.views = [doc("a", plot("other.name", "pmp.prediction-set"))];
    let answer = () => {};
    vi.mocked(api.messageData).mockImplementation((_, idx) => new Promise((resolve) => {
      answer = () => resolve({ messages: run.messages.filter((m) => idx.includes(m.idx)), left: [] });
    }));
    render(<PlotPanel {...panelProps()} />);
    expect(within(await card("View a")).getByText("loading…")).toBeTruthy();
    await act(async () => answer());
    expect(within(await card("View a")).getByRole("button", { name: "View a: predict.predictions" })).toBeTruthy();
  });

  it("are deleted after asking once more", async () => {
    const { remove } = keeping();
    server.views = [doc("a", plot("p.q", "pmp.prediction-set"))];
    render(<PlotPanel {...panelProps()} />);
    await card("View a");
    press("Delete View a");
    expect(remove).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button("Keep it"));
    press("Keep it");
    expect(document.activeElement).toBe(button("Delete View a"));
    press("Delete View a");
    press("Delete it for everyone");
    await waitFor(() => expect(screen.queryByText("View a")).toBeNull());
    expect(remove).toHaveBeenCalledExactlyOnceWith("a", "t");
    await act(async () => {});
    expect(document.activeElement).toBe(document.querySelector(".plot-gallery"));
  });

  it("are not deleted as another changed them, unless told to again", async () => {
    keeping();
    server.views = [doc("a", plot("p.q", "pmp.prediction-set"))];
    render(<PlotPanel {...panelProps()} />);
    await card("View a");
    server.views = [{ ...server.views[0], updated_at: "later", about: "Another says" }];
    press("Delete View a");
    press("Delete it for everyone");
    expect((await screen.findByRole("alert")).textContent).toBe("It was changed meanwhile. Delete it as it is now?");
    expect(within(await card("View a")).getByText("Another says")).toBeTruthy();
    expect(server.views).toHaveLength(1);
    press("Delete it for everyone");
    await waitFor(() => expect(screen.queryByText("View a")).toBeNull());
    expect(server.views).toEqual([]);
  });

  it("say what could not be read of the streams that they may need", async () => {
    vi.mocked(api.messageData).mockImplementation(async (_, idx) => ({ messages: run.messages.filter((m) => idx.includes(m.idx) && m.source !== "predict.predictions"), left: [] }));
    server.views = [doc("a", plot("p.q", "pmp.prediction-set")), doc("b", { ...plot("p.q", "pmp.observation-batch"), layers: [{ id: "a", source: "p.q", type: "pmp.observation-batch", table: "observations", mark: "point", x: "@time", y: "@value" }] })];
    render(<PlotPanel {...panelProps()} />);
    expect(await within(await card("View a")).findByText("The messages of predict.predictions could not be read.")).toBeTruthy();
    // One that needs none of these is offered all the same.
    expect(within(await card("View b")).getByRole("button", { name: "View b: inputs.observations" })).toBeTruthy();
  });

  it("say when they cannot be read", async () => {
    vi.mocked(api.views).mockRejectedValueOnce(new Error("no server"));
    render(<PlotPanel {...panelProps()} />);
    expect(await screen.findByText(/no server/)).toBeTruthy();
    expect(await screen.findByText("Forecast intervals")).toBeTruthy();
  });

  it("are those that show the stream that the gallery is about", async () => {
    server.views = [doc("a", plot("p.q", "pmp.prediction-set"))];
    render(<PlotPanel {...panelProps({ focus: "assess.assessment" })} />);
    await screen.findByText("Scores");
    expect(screen.queryByText("View a")).toBeNull();
    press("all streams");
    expect(await screen.findByText("View a")).toBeTruthy();
  });
});
