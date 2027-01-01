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
  runtime roots, the data directory). Use `praenora_dashboard.paths.confine()`. With allowed
  roots (`--allow-root`, `PRAENORA_DASHBOARD_ALLOWED_ROOTS`), everything an operator registers
  goes through `Services.check_registrable()`: runtimes, imports, workspace roots and their search
  paths (resolved against the root, as the runtime gets them). The one exception is folder
  browsing (`GET /api/fs/dirs`, `api/fs.py`): it lists the names of a folder's subfolders, never
  file names or contents, and stays inside `allowed_roots` when those are set. A run's files are
  read only within its directory (`RunPaths.confined`, `RunPaths.holds`), live and in replay,
  whatever the allowed roots: an import that links out of it is refused, and `linked_outside` names
  what is not read of a run imported before (it is empty for other runs).
- Releases, `v*` tags and release assets are made only by the Build workflow and by publishing
  its drafts, never by hand ([Releasing](#releasing)).

## Commands

| Task | Command |
|---|---|
| Install | `make setup` (`uv sync`, `npm ci` in `frontend/`) |
| Serve (built UI) | `make serve` → http://127.0.0.1:8765 |
| Develop | `make dev-server` and `make dev-web` (Vite on :5173, proxies `/api`) |
| Tests | `make test` (`uv run pytest`, `npm test`) |
| Lint / types | `make lint` (ruff, pyright, eslint, tsc) |
| Format | `make fmt` |
| Packages | `make package` (client, then sdist and wheel into `dist/`) |
| Container image | `make image` (packages, then `praenora-dashboard:dev` for linux/amd64); `make try-image` |

Python 3.12 (pinned in `.python-version`), managed by uv. Node 22+ for the frontend.

## Layout

```
src/praenora_dashboard/
  cli.py, config.py, app.py      entry point, Settings, FastAPI factory (create_app)
  db.py                          sqlite database and migrations
  paths.py                       path confinement
  layouts.py                     saved GUI layouts
  views.py                       saved views of the Plot panel
  preload.py                     runtimes and workspaces registered at start (serve --preload)
  api/                           REST routers and the run WebSocket
  runtimes/                      probe, compat, registry, releases, CLI wrapper
  workspaces/                    workspace registry, config discovery, workflow graph
  runs/                          run store, drivers, ingestion, timeline, event hub
    ingest/                      parsers: logs, status, message trace, messages, timing profile
  static/                        built frontend (git-ignored; `make build`)
frontend/src/
  api/                           typed client for the REST API and WebSocket
  state/                         zustand store: runs, timeline, cursor, selection
  layout/                        dockview workspace and layout persistence
  panels/                        one file per panel; registry.ts lists them
    plot/                        the Plot panel's gallery, settings, editor and undo
  viz/                           plots of messages: tables, statistics, views, compilation (see Plots)
    types/                       the message types the dashboard describes, a file each
  components/, inspect/, hooks/  charts, JSON tree, tables, data renderers, hooks
compat/runtimes.toml             runtime versions and document formats the dashboard knows
                                 (the wheel carries it as praenora_dashboard/compat/runtimes.toml)
Dockerfile, .dockerignore        the container image, built from the wheel (see Container image)
.github/workflows/build.yml      checks, packages, the image and draft releases (see Releasing)
.github/workflows/image.yml      tags a published release's image with its version
scripts/capture_fixture.py       capture a sanitized fixture run from a real runtime
scripts/make_demo_run.py         write a synthetic run that has every kind of message
scripts/export_frontend_fixture.py  write the client tests' fixtures from runs
scripts/try_image.py             try the image through its API, as CI does (`make try-image`)
tests/                           pytest; fixtures/ holds captured runs; fakes/ a fake CLI
```

## How it works

- **Runtimes** are release archives (downloaded from GitHub, sha256-checked, unpacked under the
  data directory) or local build/install directories. Each is probed for its versions, formats
  and capabilities (`trace_timings`, `control_api`, ...) and graded against
  `compat/runtimes.toml`.
- **Examples.** From v0.3.0 each runtime archive has an examples archive beside it
  (`praenora-examples-<version>-<platform>-<compiler>-<build>`), holding the example modules and
  workflows below one directory named as the runtime archive. A release install with `examples`
  unpacks it over the runtime (`runtimes/releases.py`); a runtime whose root holds
  `share/praenora/examples/workflows` names it in `RuntimeEntry.examples`, and the Runtimes panel
  offers it as a workspace, whose workflows that runtime runs without a module path. With
  `allowed_roots`, paths under the data directory's `runtimes/` stay registrable for this.
- **Workspaces** are directories of `kind: workflow-config` YAML files plus module, provider and
  catalog search paths. The workflow graph comes from `praenora graph --format json` and
  `praenora catalog show`. A workspace's `run_cwd` says where its runs start: `run` (the default)
  in their run directory, `config` in their configuration file's directory (the confined
  `config.parent`), for modules that resolve relative paths against the current directory, as
  runtimes before v0.4.0 give them no other base (from v0.4.0 the create document's `directories`
  give a module the configuration's directory as its base and `out/work/<step>` to write in). Such
  modules write there too: into the workspace, shared by the runs of that directory, concurrent
  ones included. `graph`, `catalog show` and `validate`
  run in the server's working directory whatever the setting: they are given only absolute paths,
  and they load no module.
- **Preloading.** `serve --preload FILE` (or `PRAENORA_DASHBOARD_PRELOAD`; `Settings.preload`)
  names a TOML file of `[[runtime]]` tables (the fields of `LocalRuntime`) and `[[workspace]]`
  tables (those of `WorkspaceBody`), validated with those models, unknown fields refused
  (`preload.py`). `create_app`'s lifespan registers them after `Services.build`, before the server
  takes requests, with the API's checks (`Services.check_registrable`, `Services.check_workspace`)
  and registries; every entry is checked before any is registered. A relative `path` or `root`
  resolves against the file's directory; search paths stay relative to the root. An entry is
  present when a runtime, or a workspace, has its resolved root: present entries are left as they
  are (changes made in the client survive a restart), nothing missing from the file is removed,
  and a preloaded entry someone deleted comes back at the next start. Local runtimes only. `serve`
  exits 2 on a file it can't read or validate (`read_preload`, before uvicorn starts); an entry
  that can't be registered (outside the allowed roots, no `bin/praenora`, a root that isn't a
  directory) fails the lifespan, and uvicorn exits 3. A runtime whose probe fails is registered
  with status `error`, as through the API. Each entry logs one line: registered or already present.
- **Runs** are launched as `praenora run` subprocesses with debug JSON logs, a status file, the
  message trace and (when supported) the timing profile, each run in its own directory under
  `<data>/runs/<id>/` (`out/` is the runtime's output directory; from v0.4.0 it holds the steps'
  work directories in `out/work/`), and started there or in their configuration's directory
  (their workspace's `run_cwd`; `RunRecord.cwd` records it). Every path
  on their command line is absolute (`build_run_argv`), whatever the `--data-dir`. Tailers turn
  the growing files into normalized events (`runs/events.py`), applied to a tick-indexed
  `RunTimeline` and streamed over `WS /api/runs/{id}/stream`. Replay loads the same files into the
  same timeline.
- **Attached runs** are followed on a runtime's control-API server (`runs/driver_attach.py`): it
  polls `GET /v0/runs` and each unfinished run's status every 0.5 s, so their ticks are samples.
  Tokens stay in memory. A server that stops answering (as `run --listen` does when its run ends)
  closes its unfinished runs as `stopped` with error `DISCONNECTED`. Remote runs are known by
  `(id, created_at)`, since a restarted server numbers its runs from 1 again; a followed run no
  longer listed under them is closed with error `GONE`.
- **Limits.** Followers parse in a thread (`asyncio.to_thread`) and batch every 100 ms; tested at
  about 2000 ticks/s for 10 000 ticks on one run. A timeline keeps every log record in memory and
  a WebSocket batch carries full records, so very long debug-logged runs grow the server's memory
  and the client's per-batch work. Malformed records are skipped and counted (`LiveRun.malformed`).
- **Timelines are read on the event loop** while their run is followed, since the loop applies
  its events: endpoints go through `RunManager.read_timeline` (which loads and reads a finished
  run's timeline in a thread), never through `def` endpoints that run in the thread pool.
- **Log attributes** are normalized: a leading `praenora.` is stripped from attribute keys
  (v0.3.0 and later prefix them; v0.2.0 does not).
- **Path fields** (local build, run import, workspace root and search paths) are
  `components/PathInput.tsx`: its "…" button opens `components/FolderPicker.tsx`, which browses
  the server's folders through `GET /api/fs/dirs` (paths are the server's, wherever the browser
  is). A multi-path field gets the chosen folder as a new line, relative to the workspace root
  when it lies under it. A relative path without a root opens from the server's working
  directory, as registering it would resolve it; with `allowed_roots`, links leading out of them
  are not listed.
- **Workflow positions.** The Workflow panel keeps the boxes moved off their automatic (ELK)
  position in its dockview parameters, by workflow (`name@version`; `panels/nodeMoves.ts`), for at
  most `MAX_WORKFLOWS` (100) workflows, the least recently saved dropped first, so the last layout
  (`localStorage`, per origin), named layouts and layout files carry them. They are written when a
  drag ends, not on every pointer move, since each parameter write saves the last layout
  (`onDidLayoutChange`). Each Workflow panel has its own; Layout ▸ Reset or loading a layout
  replaces them with that layout's. Parameters may come from any layout or file: `movesOf` reads
  only well-formed positions.
- **The client** keeps a cursor over (tick, step) positions: live-follow, paused, or playing.
  Pause/step/scrub are client-side; the runtime itself cannot pause a live run.

## Plots

The Plot panel (`panels/PlotPanel.tsx`) draws the messages of a run. What it does is derived from
the messages' types; nothing in it knows a workflow. In order:

- **Streams.** `GET /api/runs/{id}/streams` lists the messages by source (`<step>.<port>`): type,
  message numbers (`idx`), ticks, sizes. `POST /api/runs/{id}/message-data` gives the contents of
  several, at most 16 MB in an answer (`left` are those to ask for next), strings beyond 1024
  characters cut. A run without a message trace has the outputs it recorded (`outputs/*.jsonl`)
  as streams, read when it ends. `viz/messageStore.ts` loads and keeps messages for all plots.
- **Tables** (`viz/table.ts`): each array of records in a message is a table, with its records' and
  parents' fields as columns, and lone numbers go to the table `numbers`. A column's *role*
  (`time`, `value`, `candidate`, ...) comes from the type's description (`viz/types/`) or from a
  well-known name, so types nobody described can be plotted too. A column measured in the unit
  that another one names (`unit`, `timeUnit`) gets it in its title.
- **Plot documents** (`viz/doc.ts`): a plot is plain JSON of layers, panels, axes and style, kept in
  the panel's dockview parameters, so layouts carry it. Parameters may come from any file:
  `readPlot` keeps only what is well-formed, and reads no document of a later `version`. A layer
  names a stream, a table of it, optionally a computed table (`derive`: `viz/compare.ts`), the
  ticks it covers (`viz/scope.ts`), its filters, and its marks and columns, by name or by role
  (`@time`). Colors chosen for categories are in the plot's style: a category has one color in all
  layers.
- **Views** (`viz/views.ts`) are the gallery's ready-made plots: data, offered for each table that
  holds what the view needs. To add one, append it to `VIEWS`.
- **Streams of a plot** (`streamsOf` in `viz/layers.ts`): a source takes the run's stream of its name,
  unless that has another known type, or else the only stream of its type that no other source has.
- **Rows** (`viz/rows.ts`): each layer's table, filtered, becomes rows to draw, after its statistic,
  if any. Bins are common to all layers (`viz/bins.ts`). Each palette color is given once in a
  plot, and a category keeps its color as others come and go (`viz/colors.ts`).
- **Compilation** (`viz/compile.ts`): one Vega-Lite specification with one dataset, `rows`. The
  names and texts of a run are only ever data or quoted strings, never expressions.
- **Drawing** (`viz/drawing.ts`, `viz/fit.ts`, `viz/VegaChart.tsx`, `viz/vega.ts`): Vega and
  Vega-Lite are in a chunk of their own, loaded with the first plot, and may fetch nothing. One
  drawing is made at a time, then the latest; panels are sized once their axes and legends are
  drawn.
- **Settings** (`viz/settings.ts`, drawn by `plot/Quick.tsx`): the few choices that matter for a
  plot follow from its document, its tables and the roles of their columns; none knows a view or a
  type. Each gives the document after a change, and a choice taken back leaves the document as it
  was: columns are written by role (`refOf`) where they have one, what is usual is not written, and
  what the `original` chose stays on offer. A filter by role goes into all layers (each has the
  column in some runs), one by name into those that have it. Where a choice adds ticks to a line,
  `goesOn` and `linesOver` (`viz/views.ts`) decide whether they part it: a line has one value at
  each X. To add a setting, return it from one of the functions that `settingsOf` calls (`shown`,
  `look`, `arrangement`): `settings.test.ts` tries every setting of every view of the fixtures, each
  of which must change the drawing. The full editor (*Advanced*: `plot/Editor.tsx`) has all that a
  document says. Both take their words for layers, columns and choices from `viz/words.ts`.
- **Undo and originals** (`plot/history.ts`): the panel's parameters hold the `plot`, the `original`
  it was opened as (*Reset view*; built again from `plot.view` when it is missing), and in `left` at
  most 10 changed plots (`MOST_LEFT`) from which the user went back to the gallery. The steps to
  undo are in memory only. Every change of a document goes through `step` in `PlotPanel.tsx`.
- **Keyboard** (`plot/Root.tsx`): the panel's element takes the focus when what had it in the panel
  is removed, so that Ctrl+Z still reaches the panel. A button with nothing to do stays focusable
  (`Action` in `plot/fields.tsx`: `aria-disabled`).
- **Room.** The settings open with a plot when the panel is at least 720 px wide (beside it) or 640
  px high (below it): `ROOM` in `PlotPanel.tsx`, with the container query in `styles.css`. In a
  smaller panel of the grid *Adjust* maximizes its group in dockview (`plot/useEnlarge.ts`) until
  the settings are closed in one of the group's panels, or *Smaller* is pressed, which each of its
  Plot panels has meanwhile. Floating groups cannot be maximized: they show the settings where they
  are, without the plot's notes when they are small. Layouts are saved and loaded without what is
  maximized (`settled` in `layout/layouts.ts`): it would hide the other panels at the next start.
- **Saved views** (`views.py`, `viz/savedViews.ts`) are documents with a name in the collection
  `views` of the server's database, for all of its users: `GET` and `POST /api/views`, `PUT` and
  `DELETE /api/views/{id}`. A `PUT` or `DELETE` with the `updated_at` that was read gets 409 when
  the view was changed since. The server does not read the documents, and refuses only those that it
  could not give back: larger than 1 MB, nested more than 50 deep, or with text that is no valid
  Unicode (`api/views.py`); the client reads them with `readPlot`. A document's `saved` says which
  view it came from, as of when. In another run (`viz/reuse.ts`) the source of the leading layer
  stands for each stream of its type whose messages have its table and columns, and the other
  sources go with it; a view that lacks something says what. A view is offered once each stream of a
  type that it needs has a sample (`awaited`).
- **Questions** (`viz/questions.ts`, drawn by `plot/Start.tsx`) make a plot from a table and one of
  its numbers. To add one, push it in `questionsFor`: `questions.test.ts` draws every question of
  every table of the fixtures.
- **Limits.** A plot draws at most 50 000 rows over all its panels (`ROW_LIMIT`) in at most 100
  panels, and loads at most 32 MB for a layer (`LAYER_BYTES`). Beyond that (`viz/thin.ts`), whole
  lines and points are left out, evenly in each color, shape and panel; a line longer than the limit
  is drawn by the lowest and highest points of its stretches; other marks keep their last rows. A
  plot's notes say what it leaves out, and what its statistics are taken over.
- **Cost.** A hidden panel neither loads nor compiles. While a run is live, plots draw at most
  twice a second, and making them takes at most half of the time. A panel that fails shows its
  error in its own place (`components/PanelBoundary.tsx`), since the last layout opens again at
  every start.

Statistics (`viz/compare.ts`) are diagnostics to look at:

- An observation counts as a *fit* when its tick is not after the prediction's, else as a
  *forecast*. A layer's `options.phase` chooses: `all`, `fit`, `forecast`, or `either` (the
  forecasts or, when there are none, the fits).
- Residuals are observed − predicted. Predictions are interpolated linearly to the times of
  observations, never extrapolated.
- An ensemble's members are its candidates' draws, pooled over candidates unless the layer has
  `options.pool: false`.
- Intervals are at 50 % and 90 %, or at the pairs of quantiles that the module gives, unless
  `options.levels` names others. A level is given only when there are members enough for it.
- Calibration (ranks, coverage) uses forecasts by default, each observation once (once for each
  candidate with `pool: false`), by its latest forecast. Ranks are pooled over the series of a
  variable. Coverage is given only for levels that the members can bound, up to
  (n − 1) / (n + 1). Draws that hold observation noise (kind `observation`) are ranked only at
  their own times: interpolated, they vary less.
- Missing and censored observations are left out. Of an observation given again with another value,
  the latest is used. Values or times in different units are not compared.

### Supporting a new message type

1. Add its schema to `tests/fixtures/message-types/<runtime version>/<type>@<version>.json`, and
   messages of it to `scripts/make_demo_run.py` (`tests/test_demo_run.py` validates these against
   the schemas). Write the client's fixtures again:
   `uv run python -m scripts.export_frontend_fixture`.
2. Describe it in `frontend/src/viz/types/`: the path of each table, what it `holds`, and the roles
   of columns whose names do not say them. List it in `types/index.ts`. Views that need only these
   are then offered for it.
3. Add views for questions that no view answers yet, and a derivation in `compare.ts` if they need a
   computed table. `compile.test.ts` draws every view offered for the fixtures.

## Container image

`Dockerfile` installs the wheel of `make package` (with the dependencies of `uv.lock`, checked
against their hashes) into `python:3.12-slim-trixie`. The base images are pinned by digest
(`tests/test_release.py` checks it); to move one, look up the tag's current digest (for example
`docker buildx imagetools inspect python:3.12-slim-trixie`) and change the `FROM` line.

- **linux/amd64 only**: the runtime's one Linux archive is `linux-x86_64`, and needs a glibc and a
  libstdc++ at least as new as Ubuntu 24.04's (Debian 13 has them). Elsewhere it runs emulated.
- **Serving**: the entry point is `tini -- praenora-dashboard serve --host 0.0.0.0 --port 8765
  --data-dir /data --allow-root /workspaces`; `docker run` arguments are added to it. Listening
  beyond loopback, the server needs `PRAENORA_DASHBOARD_TOKEN` or `--insecure`, as anywhere.
  `tini` reaps what runs leave behind; the server runs as user `praenora` (uid 1000); `/data` is
  a volume; the health check asks `/api/health` on port 8765.
- **Runtimes are not in the image**: they are installed from the Runtimes panel into `/data`
  (with their examples), as on any Linux host.
- **Derived images** that build a runtime and workflows in keep the entry point (and so take
  `docker run` arguments) and preload them ([How it works](#how-it-works)): `COPY` a preload file,
  set `PRAENORA_DASHBOARD_PRELOAD` to it, and set `PRAENORA_DASHBOARD_ALLOWED_ROOTS` to cover its
  paths, since the base image allows only `/workspaces` (the variable adds to `--allow-root`):

  ```dockerfile
  FROM ghcr.io/inflect-praenora/praenora-dashboard:<version>
  COPY stage /opt/praenora-prototype/stage
  COPY workflow /opt/praenora-prototype/workflow
  COPY preload.toml /etc/praenora-dashboard/preload.toml
  ENV PRAENORA_DASHBOARD_PRELOAD=/etc/praenora-dashboard/preload.toml \
      PRAENORA_DASHBOARD_ALLOWED_ROOTS=/opt/praenora-prototype
  ```

  On a kept `/data` volume the entries are found by root and left as they are. A workspace whose
  runs start in their configuration's directory, and whose modules write there, must be writable
  by uid 1000 (`COPY --chown=praenora`).
- `make try-image` (`scripts/try_image.py`) tries an image as the **Container image** check does:
  token refusal, version, client, compat table, unprivileged user, a runtime release installed
  with its examples, the example workflow run to completion, and the health check. It needs
  Docker and GitHub (`GITHUB_TOKEN` lifts the rate limit).

## Supporting a new runtime version

1. Build or install it, then capture a fixture:
   `uv run python scripts/capture_fixture.py --runtime <bin/praenora> --config <workflow.yaml>
   --module-path <dir> --name <fixture-name>`.
2. Add the version and any new document format versions to `compat/runtimes.toml`.
3. Run `uv run pytest`; parser and timeline tests run over every fixture. Fix the parsers (keep
   the old formats working) until they pass.

## Releasing

[`.github/workflows/build.yml`](.github/workflows/build.yml) ("Build") runs on every pull request
to `main` or `develop`, every push to either, and by hand on any branch (Actions → Build → Run
workflow, or `gh workflow run build.yml --ref <branch>`; GitHub offers this once the workflow is
on `main`).
Its jobs, which are also its check names:

- **Prepare** reads the version, `project.version` in `pyproject.toml` (`X.Y.Z`). With the input
  `publish`, it stops unless the run is on `main` and the tag `v<version>` does not exist.
- **Python (ubuntu-24.04)**, **Python (macos-26)**: `uv sync --locked`, ruff, pyright, pytest.
- **Frontend**: `npm ci`, eslint, tsc, vitest.
- **Package**: `make package`; checks that the wheel and the sdist carry the version and the built
  client, and the wheel the licenses of the packages the client bundles
  (`static/third-party-licenses.txt`, made by `build.license` and `notices` in `vite.config.ts`);
  installs the wheel alone into a new environment and serves it (`/api/info` reports the version,
  `/api/compat` the runtimes, `/` serves the client); keeps both packages and their `.sha256` files
  as the workflow artifact `packages` for 7 days.
- **Container image**: builds the image from that wheel and tries it (`scripts/try_image.py`,
  [Container image](#container-image)); with `publish`, keeps it as the artifact `image` for a day.
- **Draft release**, with `publish` only, after every other job passed: checks the packages
  against their checksums, pushes the image as `ghcr.io/<repository>:sha-<commit>` (the candidate
  image), writes notes (the runtime versions and formats of `compat/runtimes.toml`, install steps,
  the image's digest) and creates the draft release `v<version>` of the built commit with the
  packages: the release candidate. A draft is visible only to users with write access and has no
  tag; publishing it creates the tag on that commit.

[`.github/workflows/image.yml`](.github/workflows/image.yml) ("Image") runs when a release is
published: it checks that the candidate image of the tagged commit is labelled with the version,
then gives that same image (the same digest) the names `<version>`, `<major>.<minor>` and, when the
release is the repository's latest, `latest`.

The version is written in `pyproject.toml`, `src/praenora_dashboard/__init__.py`,
`frontend/package.json`, `frontend/package-lock.json` and `uv.lock`; `tests/test_release.py`
checks that they agree, and that each action in the workflows is pinned to a commit with its
version in a comment (`uses: <owner>/<name>@<40 hex digits> # vX.Y.Z`) on a fixed runner label.

**Release procedure.**

1. In a pull request to `main`, raise the version: edit `pyproject.toml` and `__init__.py`, then
   `uv lock` and, in `frontend/`, `npm version <X.Y.Z> --no-git-tag-version`. Each release
   raises it, since `publish` stops when the tag of its version exists.
2. Merge the pull request.
3. Run the workflow with `publish` on `main`:
   `gh workflow run build.yml --ref main -f publish=true`.
4. Check the draft `v<version>`: two packages and two `.sha256` files whose names carry the
   version. Download the wheel (`gh release download v<version> --pattern '*.whl*'`), check it
   (`shasum -a 256 -c <wheel>.sha256`), install it (`uv tool install ./<wheel>`) and try it with a
   runtime. Try the candidate image named in the notes
   (`make try-image IMAGE=ghcr.io/<repository>:sha-<commit>`, or `docker run` it).
5. Publish the release, after editing its notes if needed, and check that the Image workflow
   tagged the image `<version>`. A draft that should not be published is deleted
   (`gh release delete v<version>`); having no tag, the workflow can draft the same version again
   (its candidate image is pushed again under the same name). A published release with a defect is
   replaced by a new version.

**Repository settings** the procedure relies on: a ruleset on `main` that takes changes only
through pull requests and can require the checks above (all but Draft release); a ruleset that
lets only administrators create, move or delete `v*` tags (those who publish releases create
one); immutable releases; and, if allowed actions are restricted, `actions/checkout`,
`actions/setup-node`, `astral-sh/setup-uv`, `actions/upload-artifact` and
`actions/download-artifact` (the image is built and pushed with the runner's own `docker`). The
workflows ask for `contents: read`; the release job asks for `contents: write` and
`packages: write`, and the Image workflow for `packages: write`. The organization must let
repositories' workflows create packages: the first push creates the package
`ghcr.io/<repository>`, private and linked to the repository (by the image's
`org.opencontainers.image.source` label). Make it public once, in the package's settings.

## Conventions

- Python: ruff (line length 100), pyright standard mode, pydantic models at boundaries, `async`
  for I/O-bound server code, no blocking calls on the event loop (use `asyncio.to_thread`).
- TypeScript: strict mode, function components, state in zustand, no default exports except
  where a library requires them.
- Durations are integers of nanoseconds from the runtime; convert only for display.
