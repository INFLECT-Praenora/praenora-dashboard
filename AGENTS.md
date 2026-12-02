# AGENTS.md

Guide for contributors and coding agents working on **praenora-dashboard**: a server plus a
browser client for running [Praenora runtime](https://github.com/INFLECT-Praenora/praenora-runtime)
workflows, watching their telemetry live, and replaying finished runs.

## Rules

- This file is the agent guide. Do not add a `CLAUDE.md`.
- Build plans, design notes and scratch documents do not go in this repository.
- Never commit unless asked; staging is fine.
- Tests first: every behavior change starts with a failing test (`pytest`, `vitest`).
- Fixtures committed under `tests/fixtures/` must not contain absolute user paths
  (`scripts/capture_fixture.py` sanitizes them; `tests/test_fixtures.py` checks).
- Detect runtime features by probing the binary (`version --json`, `--help`, `run --help`), never
  from the version string: the runtime's `develop` branch (the next release in progress) reports
  the last released version.
- The server must never read or serve a file outside the registered roots (workspace roots,
  runtime roots, the data directory). Use `praenora_dashboard.paths.confine()`.

## Commands

| Task | Command |
|---|---|
| Install | `make setup` (`uv sync`, `npm ci` in `frontend/`) |
| Serve (built UI) | `make serve` → http://127.0.0.1:8765 |
| Develop | `make dev-server` and `make dev-web` (Vite on :5173, proxies `/api`) |
| Tests | `make test` (`uv run pytest`, `npm test`) |
| Lint / types | `make lint` (ruff, pyright, eslint, tsc) |
| Format | `make fmt` |

Python 3.12 (pinned in `.python-version`), managed by uv. Node 22+ for the frontend.

## Layout

```
src/praenora_dashboard/
  cli.py, config.py, app.py      entry point, Settings, FastAPI factory (create_app)
  db.py                          sqlite database and migrations
  paths.py                       path confinement
  layouts.py                     saved GUI layouts
  api/                           REST routers and the run WebSocket
  runtimes/                      probe, compat, registry, releases, CLI wrapper
  workspaces/                    workspace registry, config discovery, workflow graph
  runs/                          run store, drivers, ingestion, timeline, event hub
    ingest/                      parsers: logs, status, message trace, timing profile
  static/                        built frontend (git-ignored; `make build`)
frontend/src/
  api/                           typed client for the REST API and WebSocket
  state/                         zustand store: runs, timeline, cursor, selection
  layout/                        dockview workspace and layout persistence
  panels/                        one file per panel; registry.ts lists them
  components/, inspect/, hooks/  charts, JSON tree, tables, data renderers, hooks
compat/runtimes.toml             runtime versions and document formats the dashboard knows
scripts/capture_fixture.py       capture a sanitized fixture run from a real runtime
tests/                           pytest; fixtures/ holds captured runs; fakes/ a fake CLI
```

## How it works

- **Runtimes** are release archives (downloaded from GitHub, sha256-checked, unpacked under the
  data directory) or local build/install directories. Each is probed for its versions, formats
  and capabilities (`trace_timings`, `control_api`, ...) and graded against
  `compat/runtimes.toml`.
- **Workspaces** are directories of `kind: workflow-config` YAML files plus module, provider and
  catalog search paths. The workflow graph comes from `praenora graph --format json` and
  `praenora catalog show`.
- **Runs** are launched as `praenora run` subprocesses with debug JSON logs, a status file, the
  message trace and (when supported) the timing profile, each run in its own directory under
  `<data>/runs/<id>/` (`out/` is the runtime's output directory). Tailers turn the growing files
  into normalized events (`runs/events.py`), applied to a tick-indexed `RunTimeline` and
  streamed over `WS /api/runs/{id}/stream`. Replay loads the same files into the same timeline.
- **Attached runs** are followed on a runtime's control-API server (`runs/driver_attach.py`): it
  polls `GET /v0/runs` and each unfinished run's status every 0.5 s, so their ticks are samples.
  Tokens stay in memory. A server that stops answering (as `run --listen` does when its run ends)
  closes its unfinished runs as `stopped` with error `DISCONNECTED`.
- **Limits.** Followers parse in a thread (`asyncio.to_thread`) and batch every 100 ms; tested at
  about 2000 ticks/s for 10 000 ticks on one run. A timeline keeps every log record in memory and
  a WebSocket batch carries full records, so very long debug-logged runs grow the server's memory
  and the client's per-batch work. Malformed records are skipped and counted (`LiveRun.malformed`).
- **Log attributes** are normalized: a leading `praenora.` is stripped from attribute keys
  (the `develop` runtime prefixes them; v0.2.0 does not).
- **The client** keeps a cursor over (tick, step) positions: live-follow, paused, or playing.
  Pause/step/scrub are client-side; the runtime itself cannot pause a live run.

## Supporting a new runtime version

1. Build or install it, then capture a fixture:
   `uv run python scripts/capture_fixture.py --runtime <bin/praenora> --config <workflow.yaml>
   --module-path <dir> --name <fixture-name>`.
2. Add the version and any new document format versions to `compat/runtimes.toml`.
3. Run `uv run pytest`; parser and timeline tests run over every fixture. Fix the parsers (keep
   the old formats working) until they pass.

## Conventions

- Python: ruff (line length 100), pyright standard mode, pydantic models at boundaries, `async`
  for I/O-bound server code, no blocking calls on the event loop (use `asyncio.to_thread`).
- TypeScript: strict mode, function components, state in zustand, no default exports except
  where a library requires them.
- Durations are integers of nanoseconds from the runtime; convert only for display.
