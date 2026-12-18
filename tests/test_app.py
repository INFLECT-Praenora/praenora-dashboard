import os
from pathlib import Path

from fastapi.testclient import TestClient

from praenora_dashboard.app import create_app
from praenora_dashboard.config import Settings


def make_client(tmp_path: Path, token: str | None = None) -> TestClient:
    app = create_app(Settings(data_dir=tmp_path, token=token))
    return TestClient(app, base_url="http://127.0.0.1")


def test_health(tmp_path: Path) -> None:
    with make_client(tmp_path) as client:
        response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_token_required(tmp_path: Path) -> None:
    with make_client(tmp_path, token="s3cret") as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/info").status_code == 401
        response = client.get("/api/info", headers={"Authorization": "Bearer s3cret"})
    assert response.status_code == 200
    assert response.json()["auth_required"] is True


def test_non_ascii_tokens_are_refused_not_errors(tmp_path: Path) -> None:
    with make_client(tmp_path, token="s3cret") as client:
        response = client.get("/api/info", headers={"Authorization": "Bearer sécret".encode()})
    assert response.status_code == 401
    with make_client(tmp_path / "t", token="sécret") as client:
        response = client.get("/api/info", headers={"Authorization": "Bearer s3cret"})
    assert response.status_code == 401


def test_foreign_host_headers_are_refused_without_a_token(tmp_path: Path) -> None:
    # DNS rebinding: a page on attacker.example resolving to 127.0.0.1 must not reach the API
    with make_client(tmp_path) as client:
        assert client.get("/api/info", headers={"host": "attacker.example"}).status_code == 400
        assert client.get("/api/info", headers={"host": "localhost:8765"}).status_code == 200
    with make_client(tmp_path / "t", token="s3cret") as client:  # the token protects instead
        assert client.get("/api/health", headers={"host": "dash.example"}).status_code == 200


def test_runs_left_unfinished_by_a_previous_server_are_marked_lost(tmp_path: Path) -> None:
    from praenora_dashboard.services import Services

    services = Services.build(Settings(data_dir=tmp_path))
    record = services.runs.create(name="r", config="c", state="running")
    services.db.close()
    services = Services.build(Settings(data_dir=tmp_path))
    reloaded = services.runs.require(record.id)
    services.db.close()
    assert reloaded.state == "stopped"
    assert reloaded.error is not None and reloaded.error["name"] == "LOST"


def test_serve_refuses_a_public_address_without_a_token(tmp_path: Path, monkeypatch) -> None:
    import uvicorn

    from praenora_dashboard.cli import main

    started: list[object] = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: started.append(k))
    monkeypatch.delenv("PRAENORA_DASHBOARD_TOKEN", raising=False)
    base = ["serve", "--host", "0.0.0.0", "--data-dir", str(tmp_path)]
    assert main(base) == 2
    assert started == []
    assert main([*base, "--insecure"]) == 0
    assert main([*base, "--token", "x" * 32]) == 0
    assert len(started) == 2


def test_serve_takes_allowed_roots(tmp_path: Path, monkeypatch) -> None:
    import uvicorn

    from praenora_dashboard.cli import main

    apps: list[object] = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **k: apps.append(app))
    monkeypatch.delenv("PRAENORA_DASHBOARD_ALLOWED_ROOTS", raising=False)
    a, b = tmp_path / "a", tmp_path / "b"
    assert main(["serve", "--data-dir", str(tmp_path), "--allow-root", str(a),
                 "--allow-root", str(b)]) == 0  # fmt: skip
    (app,) = apps
    assert app.state.settings.allowed_roots == [a, b]  # pyright: ignore[reportAttributeAccessIssue]


def test_serve_reload_hands_its_settings_to_a_reloading_worker(tmp_path: Path, monkeypatch) -> None:
    import uvicorn

    import praenora_dashboard
    from praenora_dashboard.app import create_app_from_env
    from praenora_dashboard.cli import main
    from praenora_dashboard.config import SETTINGS_ENV

    calls: list[tuple[tuple[object, ...], dict[str, object]]] = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: calls.append((a, k)))
    monkeypatch.setenv(SETTINGS_ENV, "")  # so that the test's end removes what main sets
    monkeypatch.delenv("PRAENORA_DASHBOARD_ALLOWED_ROOTS", raising=False)
    a, preload = tmp_path / "a", tmp_path / "preload.toml"
    preload.write_text("")
    assert main(["serve", "--data-dir", str(tmp_path), "--port", "9000", "--token", "s3cret",
                 "--allow-root", str(a), "--preload", str(preload), "--reload"]) == 0  # fmt: skip
    ((args, kwargs),) = calls
    assert args == ("praenora_dashboard.app:create_app_from_env",)
    assert kwargs["factory"] is True and kwargs["reload"] is True
    assert kwargs["reload_dirs"] == [str(Path(praenora_dashboard.__file__).parent)]
    assert (kwargs["host"], kwargs["port"]) == ("127.0.0.1", 9000)

    app = create_app_from_env()  # as the worker process does
    settings = app.state.settings
    assert (settings.data_dir, settings.port, settings.token) == (tmp_path, 9000, "s3cret")
    assert settings.allowed_roots == [a]
    assert settings.preload == preload
    assert SETTINGS_ENV not in os.environ  # runs the worker launches don't inherit the token


def test_serve_adds_the_allowed_roots_of_the_environment(tmp_path: Path, monkeypatch) -> None:
    import uvicorn

    from praenora_dashboard.cli import main

    apps: list[object] = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **k: apps.append(app))
    a, b, c = tmp_path / "a", tmp_path / "b", tmp_path / "c"
    monkeypatch.setenv("PRAENORA_DASHBOARD_ALLOWED_ROOTS", os.pathsep.join([str(a), "", str(b)]))
    assert main(["serve", "--data-dir", str(tmp_path), "--allow-root", str(c)]) == 0
    (app,) = apps
    assert app.state.settings.allowed_roots == [a, b, c]  # pyright: ignore[reportAttributeAccessIssue]
