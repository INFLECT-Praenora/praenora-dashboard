"""Saved views of the Plot panel."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from praenora_dashboard.app import create_app
from praenora_dashboard.config import Settings

LOCAL = "http://127.0.0.1"
PLOT = {"title": "Mine", "layers": [{"source": "a.b"}], "later": {"kept": True}}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(Settings(data_dir=tmp_path / "data")), base_url=LOCAL) as c:
        yield c


def saved(client: TestClient, name: str = "Mine", **more: Any) -> dict[str, Any]:
    answer = client.post("/api/views", json={"name": name, "plot": PLOT, **more})
    assert answer.status_code == 201
    return answer.json()


def test_views_are_kept_with_their_plots_in_order(client: TestClient) -> None:
    first = saved(client, "  Mine ", about=" What it is for ")
    second = saved(client)  # the same name again: the server gives the ids
    assert first["id"] != second["id"]
    assert {k: first[k] for k in ("name", "about", "plot")} == {
        "name": "Mine",
        "about": "What it is for",
        "plot": PLOT,
    }
    assert second["about"] == ""
    assert client.get("/api/views").json() == [first, second]


def test_a_view_is_replaced_in_its_place(client: TestClient) -> None:
    first, second = saved(client), saved(client, "Other")
    body = {"name": "New", "about": "x", "plot": {"title": "N"}, "updated_at": first["updated_at"]}
    answer = client.put(f"/api/views/{first['id']}", json=body)
    assert answer.status_code == 200
    assert answer.json()["updated_at"] > first["updated_at"]
    assert client.get("/api/views").json() == [answer.json(), second]
    assert answer.json()["id"] == first["id"]


def test_a_view_that_someone_changed_is_replaced_only_when_told_to(client: TestClient) -> None:
    first = saved(client)
    body = {"name": "A", "plot": PLOT, "updated_at": first["updated_at"]}
    second = client.put(f"/api/views/{first['id']}", json=body).json()
    refused = client.put(f"/api/views/{first['id']}", json={**body, "name": "B"})
    assert refused.status_code == 409
    assert client.get("/api/views").json() == [second]
    # Without the time it was read at, whatever is there is replaced.
    forced = client.put(f"/api/views/{first['id']}", json={"name": "B", "plot": PLOT})
    assert forced.status_code == 200
    assert client.get("/api/views").json()[0]["name"] == "B"


def test_a_view_is_deleted_once(client: TestClient) -> None:
    view = saved(client)
    assert client.delete(f"/api/views/{view['id']}").status_code == 204
    assert client.get("/api/views").json() == []
    assert client.delete(f"/api/views/{view['id']}").status_code == 404
    body = {"name": "A", "plot": PLOT, "updated_at": view["updated_at"]}
    assert client.put(f"/api/views/{view['id']}", json=body).status_code == 404
    assert client.get("/api/views").json() == []


@pytest.mark.parametrize(
    "body",
    [
        {"name": "", "plot": PLOT},
        {"name": "   ", "plot": PLOT},
        {"name": "x" * 121, "plot": PLOT},
        {"name": "x", "about": "x" * 501, "plot": PLOT},
        {"name": "x", "plot": [1]},
        {"name": "x"},
    ],
)
def test_a_view_needs_a_name_and_a_plot(client: TestClient, body: dict[str, Any]) -> None:
    assert client.post("/api/views", json=body).status_code == 422
    assert client.get("/api/views").json() == []


def nested(depth: int) -> dict[str, Any]:
    plot: dict[str, Any] = {}
    for _ in range(depth):
        plot = {"a": plot}
    return plot


@pytest.mark.parametrize(
    "body",
    [
        '{"name": "x", "plot": {"title": "\\ud83d"}}',
        '{"name": "x", "plot": {"\\ud83d": 1}}',
        '{"name": "x\\ud83d", "plot": {}}',
        '{"name": "x", "about": "\\ud83d", "plot": {}}',
        '{"name": "x", "plot": {"n": NaN}}',
        json.dumps({"name": "x", "plot": nested(400)}),
        json.dumps({"name": "x", "plot": {"title": "x" * 3_000_000}}),
    ],
    ids=[
        "half a character",
        "in a key",
        "in the name",
        "in the text",
        "NaN",
        "too deep",
        "too big",
    ],
)
def test_what_could_not_be_sent_back_is_refused(client: TestClient, body: str) -> None:
    """One such view would make the list unreadable for everyone."""
    view = saved(client)
    headers = {"Content-Type": "application/json"}
    assert client.post("/api/views", content=body, headers=headers).status_code == 422
    answer = client.put(f"/api/views/{view['id']}", content=body, headers=headers)
    assert answer.status_code == 422
    assert client.get("/api/views").json() == [view]


def test_a_view_that_someone_changed_is_deleted_only_when_told_to(client: TestClient) -> None:
    first = saved(client)
    path = f"/api/views/{first['id']}"
    body = {"name": "B", "plot": PLOT, "updated_at": first["updated_at"]}
    second = client.put(path, json=body).json()
    assert client.delete(path, params={"updated_at": first["updated_at"]}).status_code == 409
    assert client.get("/api/views").json() == [second]
    assert client.delete(path, params={"updated_at": second["updated_at"]}).status_code == 204
    assert client.delete(path, params={"updated_at": second["updated_at"]}).status_code == 404


def test_views_need_the_token(tmp_path: Path) -> None:
    app = create_app(Settings(data_dir=tmp_path / "data", token="sesame"))
    with TestClient(app, base_url=LOCAL) as client:
        assert client.get("/api/views").status_code == 401
        assert client.post("/api/views", json={"name": "x", "plot": PLOT}).status_code == 401
        headers = {"Authorization": "Bearer sesame"}
        assert client.get("/api/views", headers=headers).json() == []


def test_a_database_made_before_views_gets_them(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path / "data")
    with TestClient(create_app(settings), base_url=LOCAL) as client:
        client.put("/api/layouts/mine", json={"layout": {}})
    [path] = (tmp_path / "data").glob("*.db")
    with sqlite3.connect(path) as db:
        db.execute("DROP TABLE IF EXISTS views")
    with TestClient(create_app(settings), base_url=LOCAL) as client:
        view = saved(client)
        assert client.get("/api/views").json() == [view]
        assert [entry["name"] for entry in client.get("/api/layouts").json()] == ["mine"]
