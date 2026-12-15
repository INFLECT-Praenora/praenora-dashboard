"""Saved GUI layouts."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.services import Services

router = APIRouter()


class LayoutBody(BaseModel):
    layout: dict[str, Any]


@router.get("/layouts")
def list_layouts(s: Services = Depends(get_services)) -> list[dict[str, Any]]:
    return s.layouts.list()


@router.get("/layouts/{name}")
def get_layout(name: str, s: Services = Depends(get_services)) -> dict[str, Any]:
    doc = s.layouts.get(name)
    if doc is None:
        raise HTTPException(404, f"no layout {name}")
    return doc


@router.put("/layouts/{name}")
def put_layout(name: str, body: LayoutBody, s: Services = Depends(get_services)) -> dict[str, Any]:
    return s.layouts.put(name, body.layout)


@router.delete("/layouts/{name}", status_code=204)
def delete_layout(name: str, s: Services = Depends(get_services)) -> Response:
    if not s.layouts.delete(name):
        raise HTTPException(404, f"no layout {name}")
    return Response(status_code=204)
