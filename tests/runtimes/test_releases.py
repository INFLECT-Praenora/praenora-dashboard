import hashlib
from pathlib import Path

import pytest

from praenora_dashboard.paths import PathNotAllowed
from praenora_dashboard.runtimes.releases import (
    ReleaseAsset,
    ReleaseClient,
    ReleaseError,
    host_platform,
    install_release,
)
from tests.fakes.releases import BASE, fake_github, release_doc, tar_xz, with_checksums

ARCHIVE = "praenora-runtime-0.2.0-macos-arm64-appleclang21-release.tar.xz"
TOP = "praenora-runtime-0.3.0-macos-arm64-appleclang21-release"
RUNTIME = TOP + ".tar.xz"
EXAMPLES = "praenora-examples-0.3.0-macos-arm64-appleclang21-release.tar.xz"
WORKFLOW = "share/praenora/examples/workflows/estimate-predict/workflow.yaml"


def releases_json() -> list[dict]:
    names = [
        ARCHIVE,
        ARCHIVE + ".sha256",
        "praenora-runtime-0.2.0-linux-x86_64-gcc13-release.tar.xz",
        "praenora-runtime-0.2.0-linux-x86_64-gcc13-release.tar.xz.sha256",
        "notes.txt",
    ]
    return [release_doc("0.2.0", names)]


def client(files: dict[str, bytes]) -> ReleaseClient:
    return fake_github(releases_json(), files)


def v030(files: dict[str, bytes]) -> ReleaseClient:
    """Release 0.3.0: each runtime archive with an examples archive of the same build beside it."""
    names = []
    for build in ("macos-arm64-appleclang21-release", "windows-x86_64-msvc143-debug",
                  "windows-x86_64-msvc143-release"):  # fmt: skip
        ext = "tar.xz" if build.startswith("macos") else "zip"
        for kind in ("runtime", "examples"):
            name = f"praenora-{kind}-0.3.0-{build}.{ext}"
            names += [name, name + ".sha256"]
    return fake_github([release_doc("0.3.0", names)], files)


def v030_archives(examples: bytes | None = None) -> dict[str, bytes]:
    runtime = tar_xz(
        {
            f"{TOP}/bin/praenora": b"#!/bin/sh\n",
            f"{TOP}/share/praenora/licenses/x": b"x",
        }
    )
    if examples is None:
        examples = tar_xz({
            f"{TOP}/lib/praenora/modules/example-predictor/example-predictor.so": b"so",
            f"{TOP}/{WORKFLOW}": b"kind: workflow-config\n",
            f"{TOP}/share/praenora/licenses/x": b"x",
        })  # fmt: skip
    return with_checksums({RUNTIME: runtime, EXAMPLES: examples})


async def test_list_and_pick() -> None:
    releases = await client({}).list_releases()
    assert [r.version for r in releases] == ["0.2.0"]
    assert {a.platform for a in releases[0].assets} == {"macos-arm64", "linux-x86_64"}
    asset = releases[0].pick("macos-arm64")
    assert asset is not None and asset.name == ARCHIVE
    assert asset.sha256_url == BASE + "v0.2.0/" + ARCHIVE + ".sha256"
    assert releases[0].pick("windows-x86_64") is None


def test_host_platform_names() -> None:
    assert host_platform("Darwin", "arm64") == "macos-arm64"
    assert host_platform("Linux", "x86_64") == "linux-x86_64"


async def test_install_release_verifies_and_extracts(tmp_path: Path) -> None:
    data = tar_xz({"praenora-runtime-0.2.0-macos-arm64/bin/praenora": b"#!/bin/sh\n"})
    c = client(with_checksums({ARCHIVE: data}))
    asset = (await c.list_releases())[0].pick("macos-arm64")
    assert asset is not None
    root = await install_release(c, asset, tmp_path / "runtimes")
    assert (root / "bin" / "praenora").is_file()
    assert root.is_relative_to(tmp_path / "runtimes")


async def test_list_takes_only_archives_whose_version_is_a_version() -> None:
    build = "macos-arm64-appleclang21-release.tar.xz"
    names = [f"praenora-runtime-{version}-{build}" for version in ("..", "x", "0.4", "0.4.0-rc.1")]
    (release,) = await fake_github([release_doc("0.4.0", names)], {}).list_releases()
    assert [asset.version for asset in release.assets] == ["0.4.0-rc.1"]


async def test_install_release_stays_in_its_directory(tmp_path: Path) -> None:
    # An asset not taken from a release list: its version leads out of the runtimes directory
    outside = tmp_path / "macos-arm64" / "kept"
    outside.mkdir(parents=True)
    files = with_checksums({ARCHIVE: tar_xz({"x/bin/praenora": b"x"})})
    asset = ReleaseAsset("..", ARCHIVE, "macos-arm64", "appleclang21", "release", BASE + ARCHIVE,
                         BASE + ARCHIVE + ".sha256")  # fmt: skip
    with pytest.raises(PathNotAllowed):
        await install_release(fake_github([], files), asset, tmp_path / "runtimes")
    assert outside.is_dir()


async def test_install_release_rejects_bad_checksum(tmp_path: Path) -> None:
    data = tar_xz({"x/bin/praenora": b"x"})
    c = client({ARCHIVE: data, ARCHIVE + ".sha256": b"0" * 64 + b"  " + ARCHIVE.encode()})
    asset = (await c.list_releases())[0].pick("macos-arm64")
    assert asset is not None
    with pytest.raises(ReleaseError, match="sha256"):
        await install_release(c, asset, tmp_path / "runtimes")
    assert not any((tmp_path / "runtimes").rglob("praenora"))


async def test_install_release_refuses_unsafe_members(tmp_path: Path) -> None:
    data = tar_xz({"../evil": b"x", "x/bin/praenora": b"x"})
    sha = hashlib.sha256(data).hexdigest()
    c = client({ARCHIVE: data, ARCHIVE + ".sha256": sha.encode()})
    asset = (await c.list_releases())[0].pick("macos-arm64")
    assert asset is not None
    with pytest.raises(ReleaseError):
        await install_release(c, asset, tmp_path / "runtimes")
    assert not (tmp_path / "evil").exists()


async def test_examples_archives_are_paired_with_their_runtime_archive() -> None:
    (release,) = await v030({}).list_releases()
    asset = release.pick("macos-arm64")
    assert asset is not None and asset.name == RUNTIME
    examples = release.examples_for(asset)
    assert examples is not None and examples.name == EXAMPLES
    assert examples.sha256_url == BASE + "v0.3.0/" + EXAMPLES + ".sha256"
    debug = release.pick("windows-x86_64", "debug")
    assert debug is not None and debug.name.startswith("praenora-runtime-")
    paired = release.examples_for(debug)
    assert paired is not None and paired.name.endswith("-msvc143-debug.zip")
    (old,) = await client({}).list_releases()
    v020 = old.pick("macos-arm64")
    assert v020 is not None and old.examples_for(v020) is None


async def test_install_release_merges_the_examples_into_the_runtime(tmp_path: Path) -> None:
    c = v030(v030_archives())
    (release,) = await c.list_releases()
    asset = release.pick("macos-arm64")
    assert asset is not None
    root = await install_release(c, asset, tmp_path / "runtimes", release.examples_for(asset))
    assert (root / "bin" / "praenora").is_file()
    assert (root / WORKFLOW).read_text() == "kind: workflow-config\n"
    assert (root / "lib/praenora/modules/example-predictor/example-predictor.so").is_file()


async def test_install_release_refuses_examples_that_fail_their_checksum(tmp_path: Path) -> None:
    files = v030_archives()
    files[EXAMPLES + ".sha256"] = b"0" * 64 + b"  " + EXAMPLES.encode()
    c = v030(files)
    (release,) = await c.list_releases()
    asset = release.pick("macos-arm64")
    assert asset is not None
    with pytest.raises(ReleaseError, match=f"{EXAMPLES}: sha256"):
        await install_release(c, asset, tmp_path / "runtimes", release.examples_for(asset))
    assert not any((tmp_path / "runtimes").rglob("praenora"))


async def test_install_release_refuses_examples_of_another_layout(tmp_path: Path) -> None:
    # The examples archive holds one directory named as the runtime archive's
    c = v030(v030_archives(tar_xz({"elsewhere/share/x": b"x"})))
    (release,) = await c.list_releases()
    asset = release.pick("macos-arm64")
    assert asset is not None
    with pytest.raises(ReleaseError, match=TOP):
        await install_release(c, asset, tmp_path / "runtimes", release.examples_for(asset))
    assert not any((tmp_path / "runtimes").rglob("praenora"))
