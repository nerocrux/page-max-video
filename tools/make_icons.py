#!/usr/bin/env python3
"""src/icon.svg と同じ図形を PNG に描く。Chrome は SVG アイコンを受け付けないため。

外部ライブラリなしで動くよう、図形を直接ラスタライズしている。
src/icon.svg を変えたら、ここの図形定義も合わせて変えること。
"""
import math
import struct
import sys
import zlib
from pathlib import Path

SIZES = (16, 32, 48, 128)
SUPERSAMPLE = 4

BG = (0x1C, 0x1C, 0x1F)
FG = (0xFF, 0xFF, 0xFF)
CORNER_RADIUS = 5.5
SCALE = 0.72
HALF_STROKE = 1.0 * SCALE
POLYLINES = [
    [(4, 9), (4, 4), (9, 4)],
    [(20, 9), (20, 4), (15, 4)],
    [(4, 15), (4, 20), (9, 20)],
    [(20, 15), (20, 20), (15, 20)],
]


def scaled(p):
    return (12 + SCALE * (p[0] - 12), 12 + SCALE * (p[1] - 12))


SEGMENTS = [
    (scaled(line[i]), scaled(line[i + 1]))
    for line in POLYLINES
    for i in range(len(line) - 1)
]


def in_background(x, y):
    dx = max(CORNER_RADIUS - x, 0, x - (24 - CORNER_RADIUS))
    dy = max(CORNER_RADIUS - y, 0, y - (24 - CORNER_RADIUS))
    return dx * dx + dy * dy <= CORNER_RADIUS * CORNER_RADIUS


def in_stroke(x, y):
    for (ax, ay), (bx, by) in SEGMENTS:
        vx, vy = bx - ax, by - ay
        t = ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)
        t = min(1.0, max(0.0, t))
        if math.hypot(x - (ax + t * vx), y - (ay + t * vy)) <= HALF_STROKE:
            return True
    return False


def render(size):
    n = SUPERSAMPLE
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            bg = fg = 0
            for sy in range(n):
                for sx in range(n):
                    x = (px + (sx + 0.5) / n) * 24 / size
                    y = (py + (sy + 0.5) / n) * 24 / size
                    if in_background(x, y):
                        bg += 1
                        if in_stroke(x, y):
                            fg += 1
            if bg == 0:
                row += bytes(4)
                continue
            mix = fg / bg
            row += bytes(round(b + (f - b) * mix) for b, f in zip(BG, FG))
            row.append(round(255 * bg / (n * n)))
        rows.append(bytes(row))
    return b"".join(rows)


def chunk(kind, data):
    body = kind + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))


def png(size):
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(render(size), 9))
        + chunk(b"IEND", b"")
    )


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("src/icons")
    out.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        path = out / f"icon-{size}.png"
        path.write_bytes(png(size))
        print(path)


if __name__ == "__main__":
    main()
