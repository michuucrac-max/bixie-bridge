from __future__ import annotations

import base64
import csv
import hashlib
import io
import os
import pathlib
import py_compile
import sys
import tomllib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE_PACKAGE = ROOT / "python" / "bixie_bridge"
OUTPUT_DIR = ROOT / "dist" / "python"
PROJECT = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]


def record_hash(data: bytes) -> str:
    digest = hashlib.sha256(data).digest()
    return "sha256=" + base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def main() -> None:
    if sys.implementation.name != "cpython":
        raise SystemExit("Bixie Bridge bytecode packages require CPython.")

    version = str(PROJECT["version"])
    py_tag = f"cp{sys.version_info.major}{sys.version_info.minor}"
    distribution = "bixie_bridge"
    dist_info = f"{distribution}-{version}.dist-info"
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    wheel_path = OUTPUT_DIR / f"{distribution}-{version}-{py_tag}-none-any.whl"

    files: dict[str, bytes] = {}
    for source in sorted(SOURCE_PACKAGE.rglob("*.py")):
        relative = source.relative_to(SOURCE_PACKAGE)
        target_name = pathlib.PurePosixPath(distribution, relative.as_posix() + "c")
        temporary = OUTPUT_DIR / "bytecode" / target_name
        temporary.parent.mkdir(parents=True, exist_ok=True)
        py_compile.compile(
            str(source),
            cfile=str(temporary),
            dfile=f"bixie_bridge/{relative.as_posix()}",
            doraise=True,
            optimize=2,
        )
        files[target_name.as_posix()] = temporary.read_bytes()

    for data_file in sorted((SOURCE_PACKAGE / "data").rglob("*.json")):
        relative = data_file.relative_to(SOURCE_PACKAGE)
        files[pathlib.PurePosixPath(distribution, relative.as_posix()).as_posix()] = data_file.read_bytes()

    metadata = (
        "Metadata-Version: 2.1\n"
        "Name: bixie-bridge\n"
        f"Version: {version}\n"
        f"Summary: {PROJECT.get('description', 'Bixie Bridge runtime')}\n"
        "Requires-Python: >=3.11\n"
        "License: MIT\n"
        "\n"
    ).encode("utf-8")
    wheel_metadata = (
        "Wheel-Version: 1.0\n"
        "Generator: bixie-bridge-private-build\n"
        "Root-Is-Purelib: true\n"
        f"Tag: {py_tag}-none-any\n"
    ).encode("utf-8")

    files[f"{dist_info}/METADATA"] = metadata
    files[f"{dist_info}/WHEEL"] = wheel_metadata

    record_path = f"{dist_info}/RECORD"
    record_buffer = io.StringIO(newline="")
    writer = csv.writer(record_buffer, lineterminator="\n")
    for name, content in sorted(files.items()):
        writer.writerow((name, record_hash(content), str(len(content))))
    writer.writerow((record_path, "", ""))
    files[record_path] = record_buffer.getvalue().encode("utf-8")

    with zipfile.ZipFile(wheel_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, content in sorted(files.items()):
            archive.writestr(name, content)

    with zipfile.ZipFile(wheel_path) as archive:
        names = archive.namelist()
        if any(name.endswith(".py") for name in names):
            raise RuntimeError("A source .py file leaked into the distribution.")
        if not any(name.endswith("/__init__.pyc") for name in names):
            raise RuntimeError("Compiled package entry point is missing.")
        if not any(name.endswith("permissions.v1.json") for name in names):
            raise RuntimeError("The shared permission map is missing.")

    print(f"Built bytecode-only Python wheel: {wheel_path.name}")


if __name__ == "__main__":
    main()
