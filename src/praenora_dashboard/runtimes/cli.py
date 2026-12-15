"""Call the `praenora` CLI with `--json` and get its result or its error."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from praenora_dashboard.runtimes.probe import run_text


class CliError(RuntimeError):
    def __init__(
        self,
        message: str,
        *,
        name: str = "CLI_FAILED",
        code: int | None = None,
        exit_code: int | None = None,
        details: Any = None,
        diagnostics: list[Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.name, self.code, self.exit_code = name, code, exit_code
        self.details, self.diagnostics = details, diagnostics or []

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "code": self.code,
            "message": str(self),
            "exit_code": self.exit_code,
            "details": self.details,
            "diagnostics": self.diagnostics,
        }


def search_args(
    module_paths: list[str], provider_paths: list[str], catalog_paths: list[str]
) -> list[str]:
    args: list[str] = []
    for flag, paths in (
        ("--module-path", module_paths),
        ("--provider-path", provider_paths),
        ("--catalog-path", catalog_paths),
    ):
        for path in paths:
            args += [flag, path]
    return args


def error_from_document(doc: Any, exit_code: int | None, fallback: str) -> CliError:
    if isinstance(doc, dict) and isinstance(doc.get("error"), dict):
        err = doc["error"]
        return CliError(
            str(err.get("message", fallback)),
            name=str(err.get("name", "CLI_FAILED")),
            code=err.get("code"),
            exit_code=exit_code,
            details=err.get("details"),
            diagnostics=doc.get("diagnostics") or [],
        )
    return CliError(fallback, exit_code=exit_code)


class RuntimeCli:
    def __init__(self, binary: Path) -> None:
        self.binary = binary

    async def run_json(self, *args: str, timeout: float = 120.0) -> Any:
        code, out, err = await run_text(self.binary, *args, "--json", timeout=timeout)
        try:
            doc = json.loads(out)
        except json.JSONDecodeError:
            raise CliError(
                f"praenora {args[0] if args else ''} gave no JSON document: {err.strip()[-500:]}",
                exit_code=code,
            ) from None
        if isinstance(doc, dict) and doc.get("ok") is True:
            return doc.get("result")
        raise error_from_document(doc, code, f"praenora {' '.join(args[:1])} failed ({code})")
