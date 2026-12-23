import type { TypeSpec } from "./spec";

export const stateEstimate: TypeSpec = {
  type: "example.state-estimate",
  tables: [{ name: "estimates", path: "estimates", holds: "estimates", columns: { basis: { role: "basis" } } }],
};
