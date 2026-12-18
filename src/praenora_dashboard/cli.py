"""Command line: `praenora-dashboard serve`."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from praenora_dashboard import __version__
from praenora_dashboard.config import (
    ALLOWED_ROOTS_ENV,
    DEFAULT_HOST,
    DEFAULT_PORT,
    PRELOAD_ENV,
    SETTINGS_ENV,
    TOKEN_ENV,
    Settings,
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="praenora-dashboard")
    parser.add_argument("--version", action="version", version=__version__)
    sub = parser.add_subparsers(dest="command", required=True)
    serve = sub.add_parser("serve", help="serve the dashboard")
    serve.add_argument(
        "--host", default=DEFAULT_HOST, help=f"bind address (default {DEFAULT_HOST})"
    )
    serve.add_argument("--port", type=int, default=DEFAULT_PORT)
    serve.add_argument("--data-dir", type=Path, help="where runs, runtimes and the database live")
    serve.add_argument("--token", help=f"require this bearer token (or set {TOKEN_ENV})")
    serve.add_argument("--reload", action="store_true", help="reload on code changes (development)")
    serve.add_argument(
        "--allow-host",
        action="append",
        default=[],
        metavar="NAME",
        help="accept requests addressed to NAME (without a token, only loopback names are)",
    )
    serve.add_argument(
        "--allow-root",
        action="append",
        default=[],
        type=Path,
        metavar="DIR",
        help="register runtimes, workspaces (with their search paths) and imports only under DIR "
        f"(repeatable; added to those of {ALLOWED_ROOTS_ENV}; default: any)",
    )
    serve.add_argument(
        "--preload",
        type=Path,
        metavar="FILE",
        help="at start, register the runtimes and workspaces this TOML file names that are absent "
        f"(or set {PRELOAD_ENV}); the server does not start if one can't be registered",
    )
    serve.add_argument(
        "--insecure",
        action="store_true",
        help="listen beyond loopback without a token (anyone who can connect can run programs)",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "serve":
        import uvicorn

        from praenora_dashboard.app import create_app
        from praenora_dashboard.preload import PreloadError, read_preload

        settings = Settings.from_env(
            host=args.host,
            port=args.port,
            data_dir=args.data_dir,
            token=args.token,
            allowed_hosts=args.allow_host,
            allowed_roots=args.allow_root,
            preload=args.preload,
        )
        if settings.host not in ("127.0.0.1", "::1", "localhost") and settings.token is None:
            if not args.insecure:
                print(
                    f"praenora-dashboard: refusing to listen on {settings.host} without a token: "
                    "whoever can connect could run programs on this machine. Set --token (or "
                    f"{TOKEN_ENV}), or pass --insecure.",
                    file=sys.stderr,
                )
                return 2
            print("praenora-dashboard: warning: listening beyond loopback without a token")
        if settings.preload is not None:  # its entries are registered at start, by the app
            try:
                read_preload(settings.preload)
            except PreloadError as exc:
                print(f"praenora-dashboard: {exc}", file=sys.stderr)
                return 2
        print(f"praenora-dashboard: serving on http://{settings.host}:{settings.port}")
        if args.reload:  # the worker, restarted on each change, imports the app's factory
            os.environ[SETTINGS_ENV] = settings.model_dump_json()
            uvicorn.run(
                "praenora_dashboard.app:create_app_from_env",
                factory=True,
                reload=True,
                reload_dirs=[str(Path(__file__).parent)],
                host=settings.host,
                port=settings.port,
            )
        else:
            uvicorn.run(create_app(settings), host=settings.host, port=settings.port)
    return 0
