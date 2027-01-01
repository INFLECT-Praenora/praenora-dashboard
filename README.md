# praenora-dashboard

An interactive dashboard for the [Praenora runtime](https://github.com/INFLECT-Praenora/praenora-runtime):
pick a workflow configuration, run it on a chosen runtime build, watch it live (workflow graph
with the executing step, tick and step timings, logs, the data moving between modules), and
reload finished runs to replay them with pause, step and inspection. Plots of the messages show
data, forecasts, their uncertainty and error, parameters and candidate models. Layouts of panels
can be customized, saved and loaded.

It is a server (Python, FastAPI) with a browser client (React), installed from a wheel or run as
a [container image](#container-image).

## Quick start

Each [release](https://github.com/INFLECT-Praenora/praenora-dashboard/releases) has a wheel
holding the server and the built client, with a `.sha256` file beside it. With
[uv](https://docs.astral.sh/uv/):

```sh
shasum -a 256 -c praenora_dashboard-<version>-py3-none-any.whl.sha256
uv tool install ./praenora_dashboard-<version>-py3-none-any.whl
praenora-dashboard serve   # http://127.0.0.1:8765
```

From a checkout (uv and Node.js 22+):

```sh
make setup
make serve                 # http://127.0.0.1:8765
```

Then, in the dashboard: add a runtime (install a release, or register a local build directory),
add a workspace (a directory of workflow configurations and the module search paths they need),
pick a configuration and launch it. A release from v0.3.0 can be installed *with examples*: the
Runtimes panel then offers its example workflows as a workspace (*Add examples workspace*). Runs
on a runtime's own control-API server (`praenora serve`, `praenora run --listen`) can be followed
too: *Runs → Attach to a runtime server*.

Runs start in their own directory under the data directory, where the dashboard keeps their logs,
status and output. From v0.4.0 the runtime tells each module its configuration's directory, to
resolve relative paths against, and its step's work directory, to write files in (`out/work/<step>`
of the run directory). Modules that take relative paths but don't use these directories, as those
written for earlier runtimes, resolve them against the current directory on any runtime, and work
only when `praenora run` starts in the workflow's directory. For them, set the workspace's
*Start runs in* to *the configuration's directory* (*New…* or *Edit…* in the Launch panel;
`"run_cwd": "config"` through the API): its runs then start in their configuration file's directory,
while their own files still go to the run directory. What such modules write there (a `sessions/`
folder, say) stays in the workspace, shared by the runs of that directory, even those running at
once, and the server must be able to write there: in a read-only directory, those modules fail.

The panels (drag their tabs to rearrange; *Layout* saves, loads, exports and resets arrangements):

| Panel | Shows |
|---|---|
| Runs, Launch, Runtimes | run history, import and attach; launching with overrides; runtime builds and releases |
| Workflow | the graph with ports and delays; the executing step live, the cursor's step in replay; boxes can be dragged, *reset positions* returns them to the automatic layout |
| Plot | plots of the run's messages, ready-made or your own (see [Plots](#plots)) |
| Data | the messages into and out of the selected step or edge at the cursor's tick (JSON, table, series) |
| Steps | per-step state, call counts, failures and durations |
| Tick timing, Step timing, Timeline | tick durations by step, per-step durations and distributions, time by part (runtime v0.3.0 and later), a Gantt of the ticks at the cursor (from logs, or the timing profile) |
| Logs | the run's log records, filtered by level, tick and text |

The positions of dragged boxes are kept for each workflow (its name and version) by the Workflow
panel, in its layout: the browser remembers the last layout of each address (a dashboard reached
at another host or port starts from the default one), and named layouts and layout files carry
them. *Layout ▸ Reset* clears them; loading a layout restores its positions; a newly opened (or
reopened) Workflow panel starts with none.

### Plots

The Plot panel offers the views that a run's messages support, by their types: observations,
forecast trajectories and intervals, calibration (ranks and coverage), residuals and errors by lead
time or candidate, parameter distributions and trade-offs, the fate and the ranking of candidates,
scores over ticks, estimated states, and, for any type of message, its numbers over ticks. *Plot* on
a message in the Data panel shows the views of its source only. A browser that remembers its layout
from a version before 0.4.0 opens without the panel: add it with *Layout ▸ Add a panel*.

- Plots follow the cursor: in replay they show what was known at its tick, live they grow with the
  run. Views of calibration, residuals and errors take all ticks, wherever the cursor is. Each plot
  says which ticks it is drawn from. Open several (*Layout ▸ Add a panel*): each keeps its own plot,
  and layouts save them.
- *Adjust* opens the settings that matter for the view: which variables, series and ticks are shown,
  interval levels, colors and marker sizes, the panels. A small panel gets the whole window while they
  are open (*Smaller* gives it back); a floating one shows them where it is, so make it large enough.
  *Advanced* beside them changes everything: what is drawn from which messages (several can be drawn
  over each other), how, axes, reference lines and style.
- Trying things out is safe: *Undo* and *Redo* (Ctrl+Z and Ctrl+Y, or ⌘Z and ⇧⌘Z) go step by step, and
  *Reset view* goes back to what the view opened with. Plots changed and left with *◂ Views* wait in
  the gallery under *Changed and not saved*, the latest 10 of them.
- *Save as a view…* keeps a plot in the gallery under a name, for every run whose messages have the
  same types, and for everyone who uses the server. A saved view can be updated, or deleted there.
- *Start from a question* makes a new plot: choose data and a number, then what you want to know
  (how it changes over time, how it is distributed, which candidate has the best, ...).
- Point at a mark for its values; click one to highlight its candidate, draw or series in every
  plot, or choose it by name in the toolbar; shift-click to move the cursor to its tick.
- *Table* shows the records behind the drawing: filtered, but before a statistic is taken or records
  are left out for their number. *Export* saves the picture (SVG, PNG; with the plot's notes, if you
  like), the plot with its data (Vega-Lite) or its tables (CSV). To a spreadsheet, cells that begin
  with `=`, `+`, `-` or `@` may be formulas: import a CSV from a run you do not trust as text.
- The notes below a plot say what a statistic is taken over and what was left out. Check them before
  drawing conclusions: predictions without observation noise, for one, look overconfident.

To try every view without a workflow that has all these messages, make a synthetic run and import
it (*Runs → Import a run*): `uv run python scripts/make_demo_run.py <new directory>`, in a checkout.

Replay: space plays and pauses (unless it presses a button), ← and → step (shift for 10), the slider
scrubs. A live run can be paused and stepped back through while it keeps running; *live* returns to
following it.

An imported run is read where it lies, and only within its directory: one whose files are links to
elsewhere (its `out/`, say) is refused, and the Runs panel names the files it does not read of a run
imported before version 0.4.0, which followed such links. Import a directory that holds the files.

`praenora-dashboard serve --help` lists the options (`--host`, `--port`, `--data-dir`,
`--token`, `--allow-host`, `--allow-root`, `--preload`). Without a token the server answers only
requests addressed to a loopback name (or one given with `--allow-host`), and it refuses to listen
beyond loopback unless `--insecure` is given: whoever can reach it can run programs on the machine.
With `--allow-root DIR` (repeatable), or directories in `PRAENORA_DASHBOARD_ALLOWED_ROOTS`
(separated as in `PATH`), runtimes, workspaces with their module, provider and catalog paths, and
imported runs are registered only under them (and the runtimes the dashboard installed).

With `--preload FILE`, or `PRAENORA_DASHBOARD_PRELOAD`, the server registers at start the local
runtimes and the workspaces a TOML file names, unless one with the same root is registered already:

```toml
[[runtime]]
path = "/opt/praenora-prototype/stage"  # the binary, a build directory or an installation prefix
name = "praenora-prototype"             # optional

[[workspace]]
name = "praenora-prototype"
root = "/opt/praenora-prototype/workflow"
module_paths = ["/opt/praenora-prototype/stage/lib/praenora/modules"]
catalog_paths = ["/opt/praenora-prototype/stage/share/praenora/module-catalog"]
run_cwd = "config"                      # optional, as provider_paths
```

A relative `path` or `root` is relative to the file's directory; search paths are relative to the
workspace's root, as in the Launch panel. Entries already registered are left as they are, so
changes made in the dashboard survive a restart, and nothing is removed; an entry deleted in the
dashboard comes back at the next start. The server does not start when the file is invalid or an
entry can't be registered: outside the allowed roots, without `bin/praenora`, or a root that is not
a directory. A derived container image can keep the image's entry point and set
`PRAENORA_DASHBOARD_PRELOAD` (see [AGENTS.md](AGENTS.md#container-image)).

## Container image

The image `ghcr.io/inflect-praenora/praenora-dashboard` (linux/amd64) serves the dashboard on port
8765, keeps its runtimes, runs and database in the volume `/data`, and registers workspaces only
under `/workspaces`, where you mount them. Listening beyond the container's loopback, it needs a
token, which the browser asks for once:

```sh
docker run --rm -p 127.0.0.1:8765:8765 -v praenora-data:/data \
  -v ~/my-workflows:/workspaces/my-workflows:ro \
  -e PRAENORA_DASHBOARD_TOKEN=$(openssl rand -hex 16) \
  ghcr.io/inflect-praenora/praenora-dashboard:<version>
```

Arguments after the image are added to `serve`'s: `--insecure` instead of the token, when only
this machine can reach the port (`-p 127.0.0.1:…`). Built from a checkout: `make image`, then
`make try-image` checks it.

Differences from a local install:

- **Paths are the container's**: the folder picker and path fields show `/workspaces/...` and
  `/data`; only what you mount is there.
- **Runtimes are Linux x86_64 releases**, installed from the Runtimes panel into `/data`: a local
  macOS or Windows build of the runtime cannot be registered.
- **A runtime server on the host** (*Attach*) is at `http://host.docker.internal:<port>` (Docker
  Desktop) or, on Linux, reachable with `--network host`.
- **Files**: the server runs as uid 1000; on Linux, give `--user $(id -u):$(id -g)` to write
  into bind mounts as yourself. Without `-v …:/data`, runtimes and runs go with the container.
  A workspace whose runs start in the configuration's directory, and whose modules write there,
  must be writable by that user: not mounted `:ro`, nor copied into an image as root.
- **Speed**: native on x86_64 Linux; slower on Docker Desktop's bind mounts; emulated, and much
  slower, on Apple silicon or other ARM machines, where the wheel and the runtime's native
  archive are the better choice.

See [AGENTS.md](AGENTS.md) for development. The dashboard is under the [MIT license](LICENSE); the
built client bundles packages under their own, which it serves at `/third-party-licenses.txt`.
