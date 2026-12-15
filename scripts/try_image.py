"""Try the dashboard's container image the way a user would, through its API.

Checks that the image refuses to listen without a token; serves its version, the compat table and
the client; runs as an unprivileged user; installs a runtime release with its examples archive (the
runtime's Linux archive running in the image is what checks the base image's libraries); registers
the examples as a workspace; runs the example workflow to completion; and reports healthy.

    python3 scripts/try_image.py --image praenora-dashboard:dev [--runtime-version 0.3.0] [--keep]

Needs Docker and network access to GitHub (set GITHUB_TOKEN to avoid its rate limit; it is passed
to the container by name). Uses only the standard library, so that CI can run it without setup.
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Any

WORKFLOW = "estimate-predict/workflow.yaml"
FINISHED = {"completed", "stopped", "failed"}


class Failed(Exception):
    pass


def docker(*args: str, check: bool = True, env: dict[str, str] | None = None) -> str:
    done = subprocess.run(["docker", *args], capture_output=True, text=True, env=env, check=False)
    if check and done.returncode != 0:
        raise Failed(f"docker {' '.join(args[:2])}: {done.stderr.strip() or done.stdout.strip()}")
    return done.stdout.strip()


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Api:
    def __init__(self, port: int, token: str) -> None:
        self.base, self.token = f"http://127.0.0.1:{port}", token

    def call(self, method: str, path: str, body: Any = None, timeout: float = 30) -> Any:
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.base + path, data=data, method=method)
        request.add_header("Authorization", f"Bearer {self.token}")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                text = response.read().decode()
        except urllib.error.HTTPError as exc:
            raise Failed(f"{method} {path}: HTTP {exc.code}: {exc.read().decode()[:500]}") from exc
        return json.loads(text) if path.startswith("/api/") else text

    def get(self, path: str, timeout: float = 30) -> Any:
        return self.call("GET", path, timeout=timeout)

    def post(self, path: str, body: Any = None, timeout: float = 30) -> Any:
        return self.call("POST", path, body if body is not None else {}, timeout)

    def wait_healthy(self, timeout: float) -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                if self.get("/api/health", timeout=2) == {"status": "ok"}:
                    return
            except (Failed, OSError):
                pass
            time.sleep(0.5)
        raise Failed(f"/api/health did not answer within {timeout:.0f} s")


def step(message: str) -> None:
    print(f"try-image: {message}", flush=True)


def check(condition: bool, message: str) -> None:
    if not condition:
        raise Failed(message)


def newest_supported(compat: dict[str, Any]) -> str:
    versions = [
        r["version"]
        for r in compat["runtimes"]
        if r.get("status") == "supported" and "+" not in r["version"]
    ]
    check(bool(versions), "/api/compat lists no supported runtime release")
    return max(versions, key=lambda v: tuple(int(part) for part in v.split(".")))


def try_image(args: argparse.Namespace, name: str) -> None:
    image = args.image
    version = docker(
        "image", "inspect", image, "--format",
        '{{index .Config.Labels "org.opencontainers.image.version"}}',
    )  # fmt: skip
    check(bool(version), f"{image} has no org.opencontainers.image.version label")
    step(f"{image} is version {version}")

    refused = subprocess.run(
        ["docker", "run", "--rm", image], capture_output=True, text=True, check=False
    )
    check(
        refused.returncode == 2 and "refusing to listen" in refused.stderr,
        f"without a token the image should refuse to listen (exit {refused.returncode}): "
        f"{refused.stderr.strip()}",
    )
    step("without a token, the server refuses to listen beyond loopback")

    port, token = args.port or free_port(), secrets.token_hex(16)
    env = {**os.environ, "PRAENORA_DASHBOARD_TOKEN": token}
    run_args = ["run", "--detach", "--name", name, "--publish", f"127.0.0.1:{port}:8765"]
    run_args += ["--env", "PRAENORA_DASHBOARD_TOKEN"]
    if os.environ.get("GITHUB_TOKEN"):
        run_args += ["--env", "GITHUB_TOKEN"]
    docker(*run_args, image, env=env)
    api = Api(port, token)
    api.wait_healthy(args.start_timeout)

    info = api.get("/api/info")
    check(info["version"] == version, f"/api/info reports version {info['version']}")
    check(info["platform"] == "linux-x86_64", f"/api/info reports platform {info['platform']}")
    check(info["auth_required"] is True, "/api/info does not require the token")
    check('<div id="root">' in api.get("/"), "/ does not serve the client")
    check(docker("exec", name, "id", "-u") != "0", "the server runs as root")
    compat = api.get("/api/compat")
    runtime_version = args.runtime_version or newest_supported(compat)
    step(f"serves {version} on port {port}, with the client and the compat table, not as root")

    if args.no_runtime:
        return
    listed = api.get("/api/releases?refresh=true", timeout=60)
    release = next((r for r in listed["releases"] if r["version"] == runtime_version), None)
    check(release is not None, f"GitHub lists no runtime release {runtime_version}")
    assert release is not None
    check(release["asset"] is not None, f"release {runtime_version} has no linux-x86_64 archive")
    check(release["examples"] is not None, f"release {runtime_version} has no examples archive")
    step(f"installing runtime {runtime_version} with its examples (downloads and unpacks)")
    runtime = api.post(f"/api/releases/{runtime_version}/install?examples=true", timeout=1800)
    check(runtime["status"] == "ok", f"the runtime does not run in the image: {runtime['error']}")
    check(runtime["support"] == "supported", f"runtime support is {runtime['support']}")
    check(bool(runtime["examples"]), "the runtime came without its examples")
    step(f"runtime {runtime['label']} runs in the image ({runtime['support']})")

    ws = api.post("/api/workspaces", {"name": "examples", "root": runtime["examples"]})
    configs = [c["path"] for c in api.get(f"/api/workspaces/{ws['id']}/configs")]
    check(WORKFLOW in configs, f"the examples workspace holds {configs}, not {WORKFLOW}")
    run = api.post(
        "/api/runs",
        {"runtime_id": runtime["id"], "workspace_id": ws["id"], "config": WORKFLOW},
        timeout=120,
    )
    deadline = time.monotonic() + args.run_timeout
    while run["state"] not in FINISHED and time.monotonic() < deadline:
        time.sleep(1)
        run = api.get(f"/api/runs/{run['id']}")
    check(run["state"] == "completed", f"the example run ended {run['state']}: {run.get('error')}")
    step(f"the example workflow {WORKFLOW} ran to completion")

    deadline = time.monotonic() + 60
    health = ""
    while time.monotonic() < deadline:
        health = docker("inspect", name, "--format", "{{.State.Health.Status}}")
        if health == "healthy":
            break
        time.sleep(2)
    check(health == "healthy", f"the container's health check reports {health!r}")
    step("the container reports healthy")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Try the dashboard's container image.")
    parser.add_argument("--image", required=True)
    parser.add_argument("--runtime-version", help="default: the newest supported in /api/compat")
    parser.add_argument("--no-runtime", action="store_true", help="stop before the runtime")
    parser.add_argument("--port", type=int, help="host port (default: a free one)")
    parser.add_argument("--start-timeout", type=float, default=120)
    parser.add_argument("--run-timeout", type=float, default=600)
    parser.add_argument("--keep", action="store_true", help="leave the container running")
    args = parser.parse_args(argv)
    name = f"praenora-dashboard-try-{secrets.token_hex(3)}"
    try:
        try_image(args, name)
    except Failed as exc:
        print(f"try-image: FAILED: {exc}", file=sys.stderr)
        logs = subprocess.run(["docker", "logs", name], capture_output=True, text=True, check=False)
        print(logs.stdout[-4000:] + logs.stderr[-4000:], file=sys.stderr)
        return 1
    finally:
        if args.keep:
            step(f"left the container {name} running (docker rm -f {name})")
        else:
            docker("rm", "--force", name, check=False)
    step("passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
