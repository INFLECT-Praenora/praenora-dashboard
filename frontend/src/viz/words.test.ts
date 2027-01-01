import { describe, expect, it } from "vitest";
import { newLayer } from "./doc";
import { message } from "./__fixtures__/runs";
import { makeTable, tablesOf } from "./table";
import { columnNames, columnWords, layerNames, scopeWords } from "./words";

describe("the ticks of a layer in words", () => {
  it("name what was chosen", () => {
    expect(scopeWords({ kind: "cursor" })).toBe("the tick at the cursor");
    expect(scopeWords({ kind: "last", n: 5 })).toBe("the last 5 messages");
    expect(scopeWords({ kind: "last", n: 1 })).toBe("the last message");
    expect(scopeWords({ kind: "ticks", expr: "0, 5" })).toBe("the ticks 0, 5");
  });
});

describe("what to call things", () => {
  it("tells layers of one name and mark apart", () => {
    const of = (mark: "line" | "point", name?: string) => newLayer({ source: "s.p", table: "scores", mark, name });
    expect(layerNames([of("line"), of("point"), of("line"), of("line", "best")])).toEqual(["scores (lines)", "scores (points)", "scores (lines) 2", "best (lines)"]);
  });

  it("calls the field of a lone number what it holds", () => {
    const numbers = tablesOf(null, [message({ loss: 1, size: 2 })]).find((t) => t.name === "numbers")!;
    expect(columnWords(numbers, numbers.columns.find((c) => c.name === "field")!)).toBe("number");
  });

  it("gives a column's name after its words, where they differ", () => {
    const table = makeTable("t", [{ variable_id: "x", loss: 1 }], { columns: { variable_id: { role: "variable" } } });
    expect(columnNames(table)).toEqual([{ value: "variable_id", label: "variable (variable_id)" }, { value: "loss", label: "loss" }]);
  });
});
