"""Attach to runtimes' control-API servers and follow their runs."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.services import Services

router = APIRouter(tags=["attachments"])


class AttachBody(BaseModel):
    address: str
    token: str | None = None


@router.get("/attachments")
async def list_attachments(services: Services = Depends(get_services)) -> list[dict[str, Any]]:
    return [a.to_dict() for a in services.attachments.list()]


@router.post("/attachments", status_code=201)
async def attach(body: AttachBody, services: Services = Depends(get_services)) -> dict[str, Any]:
    attachment = await services.attachments.attach(body.address, body.token or None)
    return attachment.to_dict()


@router.delete("/attachments/{attachment_id}", status_code=204)
async def detach(attachment_id: str, services: Services = Depends(get_services)) -> Response:
    if not await services.attachments.detach(attachment_id):
        raise HTTPException(404, f"no attachment {attachment_id}")
    return Response(status_code=204)
