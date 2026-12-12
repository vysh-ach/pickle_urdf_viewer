"""Writes meshes/textures/checker.png for this fixture: a 64x64 RGB checker (8x8 squares, orange and dark blue).

Stdlib only (zlib + struct). Re-run from anywhere: python tests/fixtures/textured/make_checker.py
"""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent / "meshes" / "textures" / "checker.png"
SIZE, CELL = 64, 8
A, B = (230, 120, 30), (30, 60, 140)


def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def checker_png() -> bytes:
    rows = b"".join(
        b"\x00" + b"".join(bytes(A if (x // CELL + y // CELL) % 2 else B) for x in range(SIZE)) for y in range(SIZE)
    )
    ihdr = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 2, 0, 0, 0)   # 8-bit RGB
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(checker_png())
    print(OUT, OUT.stat().st_size, "bytes")
