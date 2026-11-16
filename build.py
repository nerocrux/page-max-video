#!/usr/bin/env python3
"""Firefox 用と Chrome / Edge 用の拡張を組み立てる。

    python3 build.py

build/<browser>/        「パッケージ化されていない拡張機能」として読み込める形
web-ext-artifacts/*.zip ストア提出用
"""
import json
import shutil
import zipfile
from pathlib import Path

VERSION = "0.2.0"

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
BUILD = ROOT / "build"
ARTIFACTS = ROOT / "web-ext-artifacts"

SHARED = ["background.js", "content.js", "content.css"]
TARGETS = {
    "firefox": SHARED + ["icon.svg"],
    "chrome": SHARED + [f"icons/icon-{s}.png" for s in (16, 32, 48, 128)],
}


def build(browser, files):
    out = BUILD / browser
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)

    manifest = json.loads((ROOT / "manifests" / f"{browser}.json").read_text("utf-8"))
    manifest["version"] = VERSION
    (out / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8"
    )
    for name in files:
        dest = out / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SRC / name, dest)
    shutil.copyfile(ROOT / "LICENSE", out / "LICENSE")

    ARTIFACTS.mkdir(exist_ok=True)
    archive = ARTIFACTS / f"page-max-video-{browser}-{VERSION}.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(p for p in out.rglob("*") if p.is_file()):
            z.write(path, path.relative_to(out).as_posix())
    print(archive.relative_to(ROOT))


if __name__ == "__main__":
    for browser, files in TARGETS.items():
        build(browser, files)
