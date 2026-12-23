"""Write a synthetic continuous-forecast run, to try the Plot panel's views with.

No module gives candidate sets, quantiles or assessments over several ticks yet, so this makes
them up: a population of candidate models (logistic growth, and exponential growth, which fails as
the data level off) is fitted, curated, forecast from and scored, tick after tick. Nothing here
comes from the runtime or from a model fit; every message says so (`x-synthetic`).

    uv run python scripts/make_demo_run.py <new directory> [--ticks 30] [--candidates 20]
        [--draws 2] [--seed 1]

Import the directory in the dashboard (Runs > Import).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

WORKFLOW = {"name": "synthetic.continuous-forecast", "version": "0.1.0"}
SCHEDULE = ["propose", "curate", "predict", "assess"]
SERIES = {"S01": (1.0, 12.0), "S02": (2.2, 4.0)}  # initial values of x and y
TRUTH = {"r": 0.42, "K": 40.0, "d": 0.12}
LIMIT = 0.6  # the detection limit of y
NOISE = {"x": 1.2, "y": 0.35}
QUANTILES = [0.05, 0.25, 0.5, 0.75, 0.95]
REJECT = 1.8  # the fitness (lower is better) above which a candidate is rejected

CONNECTIONS = [
    ("inputs.observations", "propose.observations", 0),
    ("inputs.model_set", "propose.model_set", 0),
    ("curate.replenish", "propose.replenish", 1),
    ("propose.candidates", "curate.candidates", 0),
    ("inputs.observations", "curate.observations", 0),
    ("curate.survivors", "predict.candidates", 0),
    ("inputs.observations", "predict.observations", 0),
    ("predict.predictions", "assess.predictions", 0),
    ("inputs.observations", "assess.observations", 0),
    ("predict.predictions", "outputs.predictions", 0),
    ("predict.summary", "outputs.summary", 0),
    ("curate.survivors", "outputs.candidates", 0),
    ("assess.assessment", "outputs.assessment", 0),
]
TYPES = {
    "inputs.observations": "pmp.observation-batch",
    "inputs.model_set": "pmp.model-set",
    "propose.candidates": "pmp.candidate-set",
    "curate.survivors": "pmp.candidate-set",
    "curate.replenish": "pmp.replenishment-request",
    "predict.predictions": "pmp.prediction-set",
    "predict.summary": "pmp.prediction-set",
    "assess.assessment": "pmp.assessment",
}


def model(name: str) -> dict[str, str]:
    text = f"// synthetic: a stand-in for the {name} model\nmodel {name}\nend\n"
    href = "data:text/plain," + text.replace("\n", "%0A").replace(" ", "%20")
    return {"href": href, "sha256": hashlib.sha256(text.encode()).hexdigest()}


def value_at(kind: str, p: dict[str, float], series: str, variable: str, t: float) -> float:
    x0, y0 = SERIES[series]
    if variable == "y":
        return y0 * math.exp(-p["d"] * t)
    if kind == "exponential":
        return min(x0 * math.exp(p["r"] * t), 1e4)
    return p["K"] / (1 + (p["K"] - x0) / x0 * math.exp(-p["r"] * t))


@dataclass
class Candidate:
    id: str
    kind: str
    offsets: dict[str, float]  # how far each parameter lies from the truth, in standard deviations
    origin: str
    status: str = "proposed"
    fitness: float | None = None

    def parameters(self, tick: int) -> dict[str, float]:
        """Fitted to more data each tick, so closer to the truth."""
        spread = 0.35 / math.sqrt(1 + tick)
        return {k: TRUTH[k] * math.exp(z * spread) for k, z in self.offsets.items()}

    def document(self, tick: int) -> dict[str, Any]:
        doc = {
            "id": self.id,
            "model": model(self.kind),
            "parameters": self.parameters(tick),
            "status": self.status,
            "origin": self.origin,
            "x-model": self.kind,
        }
        return doc if self.fitness is None else {**doc, "x-fitness": self.fitness}


@dataclass
class Demo:
    ticks: int
    size: int
    draws: int
    rng: random.Random
    series: list[str] = field(default_factory=lambda: list(SERIES))
    history: int = 2  # ticks a forecast covers before its issue
    horizon: int = 6  # and after it
    candidates: list[Candidate] = field(default_factory=list)
    observed: list[dict[str, Any]] = field(default_factory=list)
    made: int = 0

    def add(self, count: int, origin: str) -> None:
        for _ in range(count):
            kind = "exponential" if self.made % 4 == 3 else "logistic"
            names = ["r", "d"] if kind == "exponential" else ["r", "K", "d"]
            offsets = {name: self.rng.gauss(0, 1) for name in names}
            self.candidates.append(Candidate(f"c{self.made:03d}", kind, offsets, origin))
            self.made += 1

    def observe(self, tick: int) -> dict[str, Any]:
        rows: list[dict[str, Any]] = []
        for series in self.series:
            for variable in ("x", "y"):
                for t in (tick + 0.25, tick + 0.75):
                    true = value_at("logistic", TRUTH, series, variable, t)
                    value = max(0.0, true + self.rng.gauss(0, NOISE[variable]))
                    row = {
                        "series_id": series,
                        "variable_id": variable,
                        "time": t,
                        "value": value,
                        "observation_id": f"{series}-{variable}-{t}",
                    }
                    if series == "S02" and variable == "x" and tick % 5 == 3 and t % 1 > 0.5:
                        row |= {"value": None, "missing": True}
                    elif variable == "y" and value < LIMIT:
                        row |= {"value": None, "censoring": "left", "upper_limit": LIMIT}
                    rows.append(row)
        self.observed += rows
        window = {"start": float(tick), "end": tick + 1.0}
        return {"window": window, "time_unit": "d", "observations": rows}

    def curate(self, tick: int) -> int:
        """Rate every candidate against the data so far; how many were rejected."""
        data = [o for o in self.observed[-24:] if o["value"] is not None]
        for c in self.candidates:
            p = c.parameters(tick)
            errors = [
                (o["value"] - value_at(c.kind, p, o["series_id"], o["variable_id"], o["time"]))
                / NOISE[o["variable_id"]]
                for o in data
            ]
            c.fitness = math.sqrt(sum(e * e for e in errors) / len(errors))
            late = tick >= 2  # the first data tell little
            c.status = "rejected" if late and c.fitness > REJECT else "active"
        return sum(c.status == "rejected" for c in self.candidates)

    def predict(self, tick: int) -> tuple[dict[str, Any], dict[str, Any]]:
        issued = tick + 1.0
        first = max(0, tick + 1 - self.history)
        times = [t + part for t in range(first, tick + 1 + self.horizon) for part in (0.25, 0.75)]
        active = [c for c in self.candidates if c.status == "active"]
        rows, summary = [], []
        for series in self.series:
            for variable in ("x", "y"):
                pooled: dict[float, list[float]] = {t: [] for t in times}
                key = {"series_id": series, "variable_id": variable}
                for c in active:
                    p = c.parameters(tick)
                    for draw in range(self.draws):
                        for t in times:
                            mean = value_at(c.kind, p, series, variable, t)
                            value = mean + self.rng.gauss(0, NOISE[variable])
                            pooled[t].append(value)
                            row = {"time": t, "prediction_kind": "observation", "value": value}
                            rows.append({**key, **row, "draw": draw, "x-candidate": c.id})
                for t in times:
                    for q in QUANTILES if pooled[t] else []:
                        row = {"time": t, "prediction_kind": "quantile", "quantile": q}
                        summary.append({**key, **row, "value": quantile(pooled[t], q)})
        head = {"issued_at": issued, "time_unit": "d"}
        return {**head, "predictions": rows}, {**head, "predictions": summary}


def quantile(values: list[float], q: float) -> float:
    """The quantile at rank q (n + 1), as the dashboard takes it from draws."""
    ordered = sorted(values)
    rank = min(max(q * (len(ordered) + 1), 1), len(ordered))
    low = math.floor(rank)
    high = min(low + 1, len(ordered))
    return ordered[low - 1] + (rank - low) * (ordered[high - 1] - ordered[low - 1])


def assess(previous: dict[str, Any] | None, batch: dict[str, Any]) -> dict[str, Any]:
    """Scores of the last tick's quantiles against this tick's observations."""
    limits: dict[tuple[str, str, float], dict[float, float]] = {}
    for p in (previous or {"predictions": []})["predictions"]:
        at = (p["series_id"], p["variable_id"], p["time"])
        limits.setdefault(at, {})[p["quantile"]] = p["value"]
    errors: dict[tuple[str, str], list[tuple[float, bool]]] = {}
    for o in batch["observations"]:
        found = limits.get((o["series_id"], o["variable_id"], o["time"]))
        if found and o["value"] is not None:
            inside = found[0.05] <= o["value"] <= found[0.95]
            pair = (o["value"] - found[0.5], inside)
            errors.setdefault((o["series_id"], o["variable_id"]), []).append(pair)
    scores = []
    for (series, variable), pairs in errors.items():
        key = {"series_id": series, "variable_id": variable}
        rmse = math.sqrt(sum(e * e for e, _ in pairs) / len(pairs))
        scores.append({**key, "metric": "rmse", "value": rmse})
        covered = sum(inside for _, inside in pairs) / len(pairs)
        scores.append({**key, "metric": "coverage_90", "value": covered})
    return {"scores": scores}


def rounded(value: Any) -> Any:
    """The numbers to 6 decimals: the last digits of exp() and log() differ between systems."""
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, dict):
        return {k: rounded(v) for k, v in value.items()}
    return [rounded(v) for v in value] if isinstance(value, list) else value


@dataclass
class Tick:
    """One tick's messages, written to the trace as the runtime does: each as its step gives it
    out, and again as every step receives it (a delayed one a tick later)."""

    tick: int
    delayed: dict[str, dict[str, Any]]
    write: Callable[[dict[str, Any]], None]
    messages: dict[str, dict[str, Any]] = field(default_factory=dict)

    def give(
        self, source: str, data: dict[str, Any], diagnostics: dict[str, Any] | None = None
    ) -> None:
        self.messages[source] = {
            "pmp_version": "0.1.0",
            "id": f"synthetic:{self.tick}:{source}",
            "source": source,
            "type": TYPES[source],
            "type_version": "0.1.0",
            "tick": self.tick,
            "logical_time": self.tick + 1.0,
            "data": {**rounded(data), "x-synthetic": True},
        }
        step, port = source.split(".")
        if step != "inputs":
            extra = {"diagnostics": rounded(diagnostics)} if diagnostics else {}
            self._record(step, "out", port, self.messages[source], extra)

    def take(self, step: str) -> None:
        for source, target, delay in CONNECTIONS:
            to, port = target.split(".")
            message = (self.delayed if delay else self.messages).get(source)
            if to == step and message is not None:
                self._record(step, "in", port, message, {})

    def _record(
        self, step: str, direction: str, port: str, envelope: dict[str, Any], extra: dict[str, Any]
    ) -> None:
        where = {"tick": self.tick, "step": step, "direction": direction, "port": port}
        self.write({**where, "envelope": envelope, **extra})


def make(demo: Demo, write: Callable[[dict[str, Any]], None]) -> None:
    delayed: dict[str, dict[str, Any]] = {}
    last_summary: dict[str, Any] | None = None
    demo.add(demo.size, "initial")
    models = {"models": [{"id": name, **model(name)} for name in ("logistic", "exponential")]}
    for tick in range(demo.ticks):
        now = Tick(tick, delayed, write)
        batch = demo.observe(tick)
        now.give("inputs.observations", batch)
        now.give("inputs.model_set", models)

        now.take("propose")
        kept = [c for c in demo.candidates if c.status != "rejected"]
        requested = len(demo.candidates) - len(kept)
        demo.candidates = kept
        demo.add(requested, f"replenished at tick {tick}")
        evaluations = 40 * len(demo.candidates) + demo.rng.randrange(40)
        loss = 0.8 + 2 / (1 + tick) + 0.05 * demo.rng.random()
        now.give(
            "propose.candidates",
            {"candidates": [c.document(tick) for c in demo.candidates]},
            {"evaluations": evaluations, "best_loss": loss},
        )

        now.take("curate")
        rejected = demo.curate(tick)
        now.give("curate.survivors", {"candidates": [c.document(tick) for c in demo.candidates]})
        delayed = {}
        if rejected:
            request = {"requested": rejected, "reason": "candidates were rejected"}
            now.give("curate.replenish", request)
            delayed["curate.replenish"] = now.messages["curate.replenish"]

        now.take("predict")
        predictions, summary = demo.predict(tick)
        now.give("predict.predictions", predictions)
        now.give("predict.summary", summary)

        now.take("assess")
        now.give("assess.assessment", assess(last_summary, batch))
        last_summary = summary


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("directory", type=Path, help="a new or empty directory")
    parser.add_argument("--ticks", type=int, default=30)
    parser.add_argument("--candidates", type=int, default=20)
    parser.add_argument("--draws", type=int, default=2)
    parser.add_argument("--seed", type=int, default=1)
    args = parser.parse_args()
    root: Path = args.directory
    if root.exists() and (not root.is_dir() or any(root.iterdir())):
        raise SystemExit(f"{root} exists and is not an empty directory")
    trace, outputs = root / "out" / "trace" / "messages.jsonl", root / "out" / "outputs"
    trace.parent.mkdir(parents=True)
    outputs.mkdir()
    recorded = {s: t.partition(".")[2] for s, t, _ in CONNECTIONS if t.startswith("outputs.")}
    files = {source: (outputs / f"{name}.jsonl").open("w") for source, name in recorded.items()}

    demo = Demo(args.ticks, args.candidates, args.draws, random.Random(args.seed))
    with trace.open("w") as fh:

        def write(record: dict[str, Any]) -> None:
            fh.write(json.dumps(record, sort_keys=True) + "\n")
            source = record["envelope"]["source"]
            if record["direction"] == "out" and source in files:
                files[source].write(json.dumps(record["envelope"], sort_keys=True) + "\n")

        make(demo, write)
    for file in files.values():
        file.close()

    graph = {
        "workflow": WORKFLOW,
        "schedule": SCHEDULE,
        "connections": [
            {"from": s, "to": t, "delay": d, "type": TYPES[s], "type_version": "0.1.0"}
            for s, t, d in CONNECTIONS
        ],
    }
    (root / "graph.json").write_text(json.dumps(graph, indent=1) + "\n")
    record = {
        "kind": "run-record",
        "x-synthetic": True,
        "execution": {"status": "completed", "started_at": None, "finished_at": None},
        "reproducibility": {"workflow": WORKFLOW},
    }
    (root / "out" / "run-record.json").write_text(json.dumps(record, indent=1) + "\n")
    print(f"wrote {args.ticks} synthetic ticks to {root}")


if __name__ == "__main__":
    main()
