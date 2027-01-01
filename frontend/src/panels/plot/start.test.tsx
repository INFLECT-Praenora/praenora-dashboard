import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PlotPanel } from "../PlotPanel";
import { chart } from "./__fixtures__/chart";
import { button, change, field, panelProps, params, press, saved, setUp } from "./__fixtures__/panel";

vi.mock("../../viz/VegaChart", () => import("./__fixtures__/chart"));

setUp();

const asked = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "").filter((name) => name.includes("?"));

describe("starting from a question", () => {
  it("goes from the data to a number, a question and its plot, with the settings beside it", async () => {
    const props = panelProps();
    render(<PlotPanel {...props} />);
    await screen.findByText("Observations over time");
    expect(asked()).toEqual([]);
    change("Data", "propose.candidates candidates");
    expect(asked()).toContain("Which candidate has the best fitness?");
    change("Number", "parameters.r");
    expect(asked().every((name) => !name.includes("best fitness"))).toBe(true);
    press("How is parameters.r distributed?");
    await waitFor(() => expect(chart.props?.compiled.empty).toBe(false));
    expect(saved(props).layers[0]).toMatchObject({ source: "propose.candidates", mark: "histogram" });
    expect(params(props).original).toEqual(saved(props));
    expect(field("Bins")).toBeTruthy(); // the settings are open
  });

  it("has no heading for settings that a plot has not", async () => {
    render(<PlotPanel {...panelProps()} />);
    await screen.findByText("Observations over time");
    change("Data", "propose.candidates candidates");
    press("Which candidate has the best fitness?");
    await screen.findByText("How it looks");
    expect(screen.queryByText("What is shown")).toBeNull();
  });

  it("offers a plain drawing of any table", async () => {
    const props = panelProps();
    render(<PlotPanel {...props} />);
    await screen.findByText("Observations over time");
    change("Data", "propose.candidates parameters");
    press("None of these: just draw it");
    await waitFor(() => expect(chart.props?.compiled.empty).toBe(false));
    expect(saved(props).layers).toHaveLength(1);
  });

  it("has the data chosen when there is but one", async () => {
    render(<PlotPanel {...panelProps({ focus: "assess.assessment" })} />);
    expect(await screen.findByRole("button", { name: "How do the scores change from tick to tick?" })).toBeTruthy();
    expect(field("Data").value).toBe("assess.assessment scores");
    expect(button("How are the scores distributed?")).toBeTruthy();
  });

  it("keeps the data and the number chosen for the next question", async () => {
    render(<PlotPanel {...panelProps()} />);
    await screen.findByText("Observations over time");
    change("Data", "propose.candidates candidates");
    change("Number", "parameters.r");
    press("How is parameters.r distributed?");
    await waitFor(() => expect(chart.props?.compiled.empty).toBe(false));
    press("◂ Views");
    expect(field("Data").value).toBe("propose.candidates candidates");
    expect(field("Number").value).toBe("parameters.r");
    expect(button("How is parameters.r distributed?")).toBeTruthy();
    change("Data", "propose.candidates parameters");
    expect(asked()).not.toContain("How is parameters.r distributed?");
  });

  it("lists the data by stream, and the tables that every message has last", async () => {
    render(<PlotPanel {...panelProps()} />);
    await screen.findByText("Observations over time");
    const groups = [...field("Data").querySelectorAll("optgroup")].map((g) => [g.label, [...g.querySelectorAll("option")].map((o) => o.textContent)] as const);
    const of = (source: string) => groups.find(([label]) => label === source)![1];
    expect(of("assess.assessment")).toEqual(["scores"]);
    // The closed list shows no group: where two streams have tables of one name, it says whose.
    expect(of("propose.candidates")).toEqual(["propose.candidates · candidates", "propose.candidates · parameters"]);
    const [last, whole] = groups.at(-1)!;
    expect(last).toBe("Of whole messages");
    expect(whole).toContain("propose.candidates · messages");
    expect(groups.slice(0, -1).flatMap(([, names]) => names)).not.toContain("messages");
  });
});
