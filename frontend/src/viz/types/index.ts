// The message types the dashboard describes: one file each. An undescribed type still gets tables,
// with roles by well-known field names (table.ts), and the generic views (views.ts).
import { assessment } from "./assessment";
import { candidateSet } from "./candidateSet";
import { observationBatch } from "./observationBatch";
import { predictionSet } from "./predictionSet";
import type { TypeSpec } from "./spec";
import { stateEstimate } from "./stateEstimate";

const TYPES: TypeSpec[] = [observationBatch, predictionSet, candidateSet, assessment, stateEstimate];

const byType = new Map(TYPES.map((spec) => [spec.type, spec]));

/** The description of a message type, for any version of it. */
export function describeType(type: string | null): TypeSpec | undefined {
  return type === null ? undefined : byType.get(type);
}
