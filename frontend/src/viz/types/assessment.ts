import type { TypeSpec } from "./spec";

export const assessment: TypeSpec = {
  type: "pmp.assessment",
  tables: [{ name: "scores", path: "scores", holds: "scores" }],
};
