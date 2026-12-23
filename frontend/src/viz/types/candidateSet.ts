import type { ColumnSpec, TypeSpec } from "./spec";

const columns: Record<string, ColumnSpec> = {
  id: { role: "candidate", label: "candidate" },
  // Not in the type's schema: the convention of the modules that rate their candidates.
  "x-fitness": { role: "score", label: "fitness", better: "lower" },
};

export const candidateSet: TypeSpec = {
  type: "pmp.candidate-set",
  tables: [
    { name: "candidates", path: "candidates", holds: "candidates", drop: ["model."], columns },
    {
      name: "parameters",
      path: "candidates",
      holds: "parameters",
      drop: ["model."],
      unpivot: { prefix: "parameters.", name: "parameter" },
      columns: { ...columns, parameter: { role: "parameter" } },
    },
  ],
};
