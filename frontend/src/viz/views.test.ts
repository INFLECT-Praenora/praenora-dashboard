import { describe, expect, it } from "vitest";
import { newLayer, newPlot } from "./doc";
import { nextId } from "./views";

describe("the id of a layer that is added", () => {
  const plot = (...ids: string[]) => newPlot({ layers: ids.map((id) => newLayer({ id, source: "s.p", table: "t", mark: "point" })) });

  it("is none that a layer has, nor one of the view that was removed: it would get that one's look", () => {
    expect(nextId(plot())).toBe("layer-1");
    expect(nextId(plot("layer-1", "layer-3", "mine"))).toBe("layer-4");
    expect(nextId(plot("layer-1"), plot("layer-1", "layer-2"))).toBe("layer-3");
  });
});
