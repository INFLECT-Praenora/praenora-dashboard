"""Saved views of the Plot panel."""

from __future__ import annotations

import json
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import AfterValidator, BaseModel, StringConstraints

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.services import Services
from praenora_dashboard.views import ViewChanged, ViewNotFound

router = APIRouter()

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
About = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]

# Far beyond what the client writes.
MOST_NESTED = 50
LARGEST = 1_000_000


def sendable(plot: dict[str, Any]) -> dict[str, Any]:
    """Refuse a plot that could be stored but not sent back: it would break the list of views."""
    values: list[Any] = [plot]
    for _ in range(MOST_NESTED):
        inner = [
            v.values() if isinstance(v, dict) else v for v in values if isinstance(v, dict | list)
        ]
        values = [value for held in inner for value in held]
    if values:
        raise ValueError(f"the plot is nested more than {MOST_NESTED} deep")
    try:
        size = len(json.dumps(plot, ensure_ascii=False, allow_nan=False).encode())
    except ValueError as e:  # half of a character, or not a number
        raise ValueError("the plot holds what JSON cannot") from e
    if size > LARGEST:
        raise ValueError(f"the plot takes more than {LARGEST} bytes")
    return plot


class ViewBody(BaseModel):
    name: Name
    about: About = ""
    # The client's document (frontend/src/viz/doc.ts), which it checks whenever it reads one.
    plot: Annotated[dict[str, Any], AfterValidator(sendable)]


class ViewUpdate(ViewBody):
    # The `updated_at` of the view as it was read; without it, any is replaced.
    updated_at: str | None = None


@router.get("/views")
def list_views(s: Services = Depends(get_services)) -> list[dict[str, Any]]:
    return s.views.list()


@router.post("/views", status_code=201)
def create_view(body: ViewBody, s: Services = Depends(get_services)) -> dict[str, Any]:
    return s.views.create(body.name, body.about, body.plot)


@router.put("/views/{id}")
def replace_view(id: str, body: ViewUpdate, s: Services = Depends(get_services)) -> dict[str, Any]:
    try:
        return s.views.replace(id, body.name, body.about, body.plot, body.updated_at)
    except (ViewNotFound, ViewChanged) as e:
        raise refused(id, e) from e


@router.delete("/views/{id}", status_code=204)
def delete_view(
    id: str, updated_at: str | None = None, s: Services = Depends(get_services)
) -> Response:
    """Delete a view; with `updated_at`, only as it was then."""
    try:
        s.views.delete(id, updated_at)
    except (ViewNotFound, ViewChanged) as e:
        raise refused(id, e) from e
    return Response(status_code=204)


def refused(id: str, error: ViewNotFound | ViewChanged) -> HTTPException:
    if isinstance(error, ViewNotFound):
        return HTTPException(404, f"no view {id}")
    return HTTPException(409, "the view was changed since it was read")
