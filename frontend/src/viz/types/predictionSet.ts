import type { TypeSpec } from "./spec";

export const predictionSet: TypeSpec = {
  type: "pmp.prediction-set",
  tables: [
    {
      name: "predictions",
      path: "predictions",
      holds: "predictions",
      // Not in the type's schema: a list of the ensemble's members that simcore-predict adds.
      join: { path: "x-members", on: "draw" },
      columns: { "member.x-fitness": { role: "score", label: "fitness", better: "lower" } },
    },
  ],
};
