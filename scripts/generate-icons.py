"""Generate crisp RGBA PNG icons (16, 32, 48, 128) for the Chrome extension using pure Python."""

import math
import os
import struct
import zlib


def write_png(filepath: str, width: int, height: int, rgba_bytes: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)  # filter type 0
        raw_rows.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), 9)
    png_data = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", idat)
        + chunk(b"IEND", b"")
    )
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    with open(filepath, "wb") as f:
        f.write(png_data)


def sd_rounded_box(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    return math.hypot(max(dx, 0.0), max(dy, 0.0)) + min(max(dx, dy), 0.0) - r


def sd_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    denom = bax * bax + bay * bay
    h = 0.0 if denom == 0 else max(0.0, min(1.0, (pax * bax + pay * bay) / denom))
    return math.hypot(pax - bax * h, pay - bay * h)


def sd_triangle(px: float, py: float, x1: float, y1: float, x2: float, y2: float, x3: float, y3: float) -> float:
    # Signed distance to triangle (negative inside)
    e1x, e1y = x2 - x1, y2 - y1
    e2x, e2y = x3 - x2, y3 - y2
    e3x, e3y = x1 - x3, y1 - y3
    v1x, v1y = px - x1, py - y1
    v2x, v2y = px - x2, py - y2
    v3x, v3y = px - x3, py - y3

    def dot(ax, ay, bx, by):
        return ax * bx + ay * by

    def clamp(val):
        return max(0.0, min(1.0, val))

    pq1x = v1x - e1x * clamp(dot(v1x, v1y, e1x, e1y) / dot(e1x, e1y, e1x, e1y))
    pq1y = v1y - e1y * clamp(dot(v1x, v1y, e1x, e1y) / dot(e1x, e1y, e1x, e1y))
    pq2x = v2x - e2x * clamp(dot(v2x, v2y, e2x, e2y) / dot(e2x, e2y, e2x, e2y))
    pq2y = v2y - e2y * clamp(dot(v2x, v2y, e2x, e2y) / dot(e2x, e2y, e2x, e2y))
    pq3x = v3x - e3x * clamp(dot(v3x, v3y, e3x, e3y) / dot(e3x, e3y, e3x, e3y))
    pq3y = v3y - e3y * clamp(dot(v3x, v3y, e3x, e3y) / dot(e3x, e3y, e3x, e3y))

    s = 1.0 if (e1x * e3y - e1y * e3x) >= 0 else -1.0
    d1 = dot(pq1x, pq1y, pq1x, pq1y)
    s1 = s * (v1x * e1y - v1y * e1x)
    d2 = dot(pq2x, pq2y, pq2x, pq2y)
    s2 = s * (v2x * e2y - v2y * e2x)
    d3 = dot(pq3x, pq3y, pq3x, pq3y)
    s3 = s * (v3x * e3y - v3y * e3x)

    d_min = min(d1, d2, d3)
    s_min = min(s1, s2, s3)
    return -math.sqrt(d_min) if s_min > 0 else math.sqrt(d_min)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    samples = 4  # 4x4 supersampling for crisp anti-aliased edges
    inv_s = 1.0 / samples

    for y in range(size):
        for x in range(size):
            acc_r = acc_g = acc_b = acc_a = 0.0
            for sy in range(samples):
                for sx in range(samples):
                    u = (x + (sx + 0.5) * inv_s) / size
                    v = (y + (sy + 0.5) * inv_s) / size

                    # Rounded squircle background
                    bg_d = sd_rounded_box(u, v, 0.5, 0.5, 0.45, 0.45, 0.22)
                    if bg_d > 0.015:
                        continue

                    bg_alpha = max(0.0, min(1.0, 0.5 - bg_d * size))

                    # Messenger-inspired vibrant gradient: #00B2FF -> #006AFF -> #A033FF -> #FF5280
                    t = max(0.0, min(1.0, u * 0.45 + (1.0 - v) * 0.55))
                    if t < 0.35:
                        k = t / 0.35
                        r = lerp(0, 0, k)
                        g = lerp(178, 106, k)
                        b = lerp(255, 255, k)
                    elif t < 0.72:
                        k = (t - 0.35) / 0.37
                        r = lerp(0, 160, k)
                        g = lerp(106, 51, k)
                        b = lerp(255, 255, k)
                    else:
                        k = (t - 0.72) / 0.28
                        r = lerp(160, 255, k)
                        g = lerp(51, 82, k)
                        b = lerp(255, 128, k)

                    # Foreground white glyph: soundwave bars (left/right) + downward arrow (center)
                    # Center arrow shaft
                    shaft_d = sd_segment(u, v, 0.5, 0.24, 0.5, 0.58) - 0.048
                    # Center arrow head
                    head_d = sd_triangle(u, v, 0.33, 0.51, 0.67, 0.51, 0.5, 0.73)
                    # Base tray bar
                    tray_d = sd_segment(u, v, 0.30, 0.77, 0.70, 0.77) - 0.036
                    # Voice waveform bars flanking the arrow
                    bar_l1 = sd_segment(u, v, 0.23, 0.38, 0.23, 0.56) - 0.032
                    bar_l2 = sd_segment(u, v, 0.33, 0.31, 0.33, 0.44) - 0.030
                    bar_r1 = sd_segment(u, v, 0.77, 0.38, 0.77, 0.56) - 0.032
                    bar_r2 = sd_segment(u, v, 0.67, 0.31, 0.67, 0.44) - 0.030

                    fg_d = min(shaft_d, head_d, tray_d, bar_l1, bar_l2, bar_r1, bar_r2)
                    fg_alpha = max(0.0, min(1.0, 0.5 - fg_d * size))

                    # Composite white foreground over gradient background
                    out_r = lerp(r, 255.0, fg_alpha)
                    out_g = lerp(g, 255.0, fg_alpha)
                    out_b = lerp(b, 255.0, fg_alpha)

                    acc_r += out_r * bg_alpha
                    acc_g += out_g * bg_alpha
                    acc_b += out_b * bg_alpha
                    acc_a += bg_alpha

            n = samples * samples
            a = acc_a / n
            idx = (y * size + x) * 4
            if a > 0.001:
                buf[idx] = max(0, min(255, int(round(acc_r / acc_a))))
                buf[idx + 1] = max(0, min(255, int(round(acc_g / acc_a))))
                buf[idx + 2] = max(0, min(255, int(round(acc_b / acc_a))))
                buf[idx + 3] = max(0, min(255, int(round(a * 255.0))))

    return bytes(buf)


def main() -> None:
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    icons_dir = os.path.join(base_dir, "icons")
    for size in (16, 32, 48, 128):
        rgba = render_icon(size)
        out_path = os.path.join(icons_dir, f"icon-{size}.png")
        write_png(out_path, size, size, rgba)
        print(f"Generated {out_path} ({size}x{size})")


if __name__ == "__main__":
    main()
