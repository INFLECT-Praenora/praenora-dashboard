# praenora-dashboard

An interactive dashboard for the [Praenora runtime](https://github.com/INFLECT-Praenora/praenora-runtime):
pick a workflow configuration, run it on a chosen runtime build, watch it live (workflow graph
with the executing step, tick and step timings, logs, the data moving between modules), and
reload finished runs to replay them with pause, step and inspection. Layouts of panels can be
customized, saved and loaded.

It is a server (Python, FastAPI) with a browser client (React). It runs locally for now and is
built to be deployed remotely later.

## Quick start

Requires [uv](https://docs.astral.sh/uv/) and Node.js 22+.

```sh
make setup
make serve            # http://127.0.0.1:8765
```

Then, in the dashboard: add a runtime (install a release, or register a local build directory),
add a workspace (a directory of workflow configurations and the module search paths they need),
pick a configuration and launch it. Runs on a runtime's own control-API server (`praenora serve`,
`praenora run --listen`) can be followed too: *Runs → Attach to a runtime server*.

The panels (drag their tabs to rearrange; *Layout* saves, loads, exports and resets arrangements):

| Panel | Shows |
|---|---|
| Runs, Launch, Runtimes | run history, import and attach; launching with overrides; runtime builds and releases |
| Workflow | the graph with ports and delays; the executing step live, the cursor's step in replay |
| Data | the messages into and out of the selected step or edge at the cursor's tick (JSON, table, series) |
| Steps | per-step state, call counts, failures and durations |
| Tick timing, Step timing, Timeline | tick durations by step, per-step durations and distributions, time by part (runtime `develop`), a Gantt of the ticks at the cursor (from logs, or the timing profile) |
| Logs | the run's log records, filtered by level, tick and text |

Replay: space plays and pauses, ← and → step (shift for 10), the slider scrubs. A live run can be
paused and stepped back through while it keeps running; *live* returns to following it.

`praenora-dashboard serve --help` lists the options (`--host`, `--port`, `--data-dir`,
`--token`, `--allow-host`). Without a token the server answers only requests addressed to a
loopback name (or one given with `--allow-host`), and it refuses to listen beyond loopback unless
`--insecure` is given: whoever can reach it can run programs on the machine.

See [AGENTS.md](AGENTS.md) for development.
