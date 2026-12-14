import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from praenora_dashboard.app import create_app
from praenora_dashboard.config import Settings


def make_client(tmp_path: Path, **settings: object):
    app = create_app(Settings(data_dir=tmp_path / "data", **settings))  # type: ignore[arg-type]
    return TestClient(app, base_url="http://127.0.0.1")


@pytest.fixture
def client(tmp_path: Path):
    with make_client(tmp_path) as c:
        yield c


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    root = tmp_path / "tree"
    for d in ("b", "A", ".hid", "A/inner"):
        (root / d).mkdir(parents=True)
    (root / "file.txt").write_text("x")
    return root


def dirs(client: TestClient, **params: object) -> dict:
    response = client.get("/api/fs/dirs", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_lists_subfolders_only_sorted(client: TestClient, tree: Path) -> None:
    listing = dirs(client, path=str(tree))
    assert listing["path"] == str(tree.resolve())
    assert listing["parent"] == str(tree.resolve().parent)
    assert listing["dirs"] == [
        {"name": "A", "path": str(tree.resolve() / "A")},
        {"name": "b", "path": str(tree.resolve() / "b")},
    ]
    assert listing["relative"] is None


def test_hidden_folders_on_request(client: TestClient, tree: Path) -> None:
    names = [d["name"] for d in dirs(client, path=str(tree), hidden=True)["dirs"]]
    assert names == [".hid", "A", "b"]


def test_relative_path_against_base(client: TestClient, tree: Path) -> None:
    listing = dirs(client, path="A/inner", base=str(tree))
    assert listing["path"] == str(tree.resolve() / "A" / "inner")
    assert listing["relative"] == "A/inner"
    assert dirs(client, path=str(tree), base=str(tree))["relative"] == "."
    assert dirs(client, path=str(tree.parent), base=str(tree))["relative"] is None


def test_missing_path_or_file_opens_nearest_folder(client: TestClient, tree: Path) -> None:
    assert dirs(client, path=str(tree / "A" / "nope" / "deeper"))["path"] == str(
        tree.resolve() / "A"
    )
    assert dirs(client, path=str(tree / "file.txt"))["path"] == str(tree.resolve())


def test_default_is_home(client: TestClient, tree: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tree))
    assert dirs(client)["path"] == str(tree.resolve())
    assert dirs(client, path="")["path"] == str(tree.resolve())


def test_allowed_roots_confine(tmp_path: Path, tree: Path) -> None:
    allowed = tmp_path / "allowed"
    (allowed / "sub").mkdir(parents=True)
    (allowed / "out").symlink_to(tree, target_is_directory=True)
    with make_client(tmp_path, allowed_roots=[allowed]) as c:
        listing = dirs(c)
        assert listing["path"] == str(allowed.resolve())
        assert listing["parent"] is None
        assert dirs(c, path=str(allowed / "sub"))["parent"] == str(allowed.resolve())
        assert c.get("/api/fs/dirs", params={"path": str(tree)}).status_code == 403
        assert c.get("/api/fs/dirs", params={"path": str(allowed / "out")}).status_code == 403


def test_allowed_roots_error_names_the_requested_path(tmp_path: Path, tree: Path) -> None:
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    (allowed / "out").symlink_to(tree, target_is_directory=True)
    with make_client(tmp_path, allowed_roots=[allowed]) as c:
        for requested in (allowed / "out", tree / "nope" / "deeper"):
            response = c.get("/api/fs/dirs", params={"path": str(requested)})
            assert response.status_code == 403
            assert response.json()["detail"] == f"{requested} is outside the allowed directories"


def test_allowed_roots_hide_symlinks_leading_out(tmp_path: Path, tree: Path) -> None:
    allowed = tmp_path / "allowed"
    (allowed / "sub").mkdir(parents=True)
    (allowed / "out").symlink_to(tree, target_is_directory=True)
    (allowed / "in").symlink_to(allowed / "sub", target_is_directory=True)
    with make_client(tmp_path, allowed_roots=[allowed]) as c:
        assert [d["name"] for d in dirs(c)["dirs"]] == ["in", "sub"]


def test_relative_path_without_base_is_from_working_directory(
    client: TestClient, tree: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tree)
    assert dirs(client, path="A")["path"] == str(tree.resolve() / "A")


@pytest.mark.skipif(os.name != "posix" or os.geteuid() == 0, reason="needs a non-root POSIX user")
def test_unreadable_folder_is_403(client: TestClient, tree: Path) -> None:
    locked = tree / "b"
    locked.chmod(0)
    try:
        response = client.get("/api/fs/dirs", params={"path": str(locked)})
        assert response.status_code == 403
        assert "cannot read" in response.json()["detail"]
    finally:
        locked.chmod(0o755)


@pytest.mark.skipif(os.name != "posix" or os.geteuid() == 0, reason="needs a non-root POSIX user")
def test_path_beneath_unreadable_folder_is_403(client: TestClient, tree: Path) -> None:
    locked = tree / "A"
    locked.chmod(0)
    try:
        response = client.get("/api/fs/dirs", params={"path": str(locked / "inner")})
        assert response.status_code == 403
        assert response.json()["detail"] == f"cannot read {locked.resolve()}"
    finally:
        locked.chmod(0o755)


def test_overlong_name_opens_nearest_folder(client: TestClient, tree: Path) -> None:
    assert dirs(client, path=str(tree / ("x" * 300)))["path"] == str(tree.resolve())


def test_unusable_paths_are_400(client: TestClient, tree: Path) -> None:
    (tree / "loop").symlink_to(tree / "loop")
    for params in (
        {"path": str(tree / "loop")},
        {"path": "a\x00b"},
        {"path": str(tree), "base": "a\x00b"},
    ):
        response = client.get("/api/fs/dirs", params=params)
        assert response.status_code == 400, params
        assert response.json()["detail"].startswith("cannot open ")


def test_requires_token(tmp_path: Path, tree: Path) -> None:
    with make_client(tmp_path, token="t") as c:
        assert c.get("/api/fs/dirs", params={"path": str(tree)}).status_code == 401
        ok = c.get(
            "/api/fs/dirs", params={"path": str(tree)}, headers={"Authorization": "Bearer t"}
        )
        assert ok.status_code == 200
