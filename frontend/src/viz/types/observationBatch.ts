import type { TypeSpec } from "./spec";

export const observationBatch: TypeSpec = {
  type: "pmp.observation-batch",
  tables: [
    {
      name: "observations",
      path: "observations",
      holds: "observations",
      censored: { value: "value", by: "censoring", lower: "lower_limit", upper: "upper_limit" },
      columns: {
        observation_id: { role: "observation" },
        censoring: { role: "censoring", default: "none" },
        missing: { role: "missing", default: false },
        lower_limit: { role: "lower" },
        upper_limit: { role: "upper" },
        shown: { role: "shown", label: "value" },
      },
    },
  ],
};
