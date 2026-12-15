import sys, os, random, colorsys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from shapely.geometry import Polygon, LineString, Point
from shapely.ops import unary_union, polygonize
fontdir, out = sys.argv[1], sys.argv[2]
f = TTFont(f"{fontdir}/montserrat-latin-500-normal.woff"); gs = f.getGlyphSet(); cm = f.getBestCmap()
def glyph(ch):
    g = gs[cm[ord(ch)]]; p = SVGPathPen(gs); g.draw(p); return p.getCommands(), g.width
TRACK = 70
h, e, d, yw, yt, sb = 360, 95, 225, 70, -230, 50
cx = sb + e + h; L, R = cx - h, cx + h
# 꼭짓점
TL, N, TR, RB, RW, T, LW, LB = (L, 700), (cx, 700 - d), (R, 700), (R, yw), (R + e, yw), (cx, yt), (L - e, yw), (L, yw)
OUTLINE = [TL, N, TR, RB, RW, T, LW, LB]
POLY = Polygon(OUTLINE)
X0, X1, Y0, Y1 = L - e, R + e, yt, 700
def on_left(y): return (L, y)
def on_right(y): return (R, y)
def on_top_l(t): return (L + (cx - L) * t, 700 - d * t)   # 왼쪽 윗변 위의 점 (t: 0~1)
def on_top_r(t): return (cx + (R - cx) * t, 700 - d + d * t)

DESIGNS = {
    # 꼭짓점→꼭짓점이 대부분, 한두 개는 꼭짓점→변
    "A": [(TL, T), (TR, LB), (N, RW), (LW, on_right(430))],
    "B": [(TL, RW), (TR, LW), (N, LB), (N, RB), (on_top_l(0.35), T)],
    # 스케치 사선을 가까운 꼭짓점에 붙임
    "C": [(on_top_l(0.3), T), (on_left(520), LB), (TR, on_left(130)), (on_right(470), LW), (on_top_r(0.6), T)],
}

def faces(segs):
    edges = [POLY.exterior]
    for a, b in segs:
        dx, dy = b[0] - a[0], b[1] - a[1]
        ext = LineString([(a[0] - dx * 0.02, a[1] - dy * 0.02), (b[0] + dx * 0.02, b[1] + dy * 0.02)])
        seg = POLY.intersection(ext)
        if not seg.is_empty: edges.append(seg)
    return [p for p in polygonize(unary_union(edges)) if p.area > 1 and POLY.contains(p.representative_point())]

def colorize(polys, seed):
    r = random.Random(seed); res = []
    for p in polys:
        c = p.centroid; nx = (c.x - X0) / (X1 - X0); ny = (Y1 - c.y) / (Y1 - Y0)
        light = 0.70 - 0.17 * nx - 0.18 * ny + r.uniform(-0.08, 0.08)
        sat = 0.72 + 0.14 * ny + r.uniform(-0.08, 0.06)
        hue = (38 + r.uniform(-4, 4) - 9 * ny - 3 * nx) / 360
        rr, gg, bb = colorsys.hls_to_rgb(hue, max(0.32, min(0.80, light)), max(0.5, min(1, sat)))
        res.append((list(p.exterior.coords), "#%02x%02x%02x" % (round(rr*255), round(gg*255), round(bb*255))))
    return res

poly = lambda pts: "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in pts) + "Z"
def m_svg_base(fs): return f'<path d="{poly(OUTLINE)}" fill="#d98a2b"/>' + "".join(f'<path d="{poly(p)}" fill="{c}"/>' for p, c in fs)
def wordmark(fs, theme, scale=0.1, pad=40):
    ink = "#1f1b16" if theme == "light" else "#f6efe4"; x = 0; parts = []
    for ch in "AMBer":
        if ch == "M": body, adv = m_svg(fs), X1 + sb
        else: dd, adv = glyph(ch); body = f'<path d="{dd}" fill="{ink}"/>'
        parts.append(f'<g transform="translate({x} 0)">{body}</g>'); x += adv + TRACK
    width = x - TRACK; top, bottom = 760, -270
    W, H = width * scale + pad * 2, (top - bottom) * scale + pad * 2
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{H:.0f}" viewBox="0 0 {W:.0f} {H:.0f}">'
            f'<g transform="translate({pad} {pad + top*scale}) scale({scale} {-scale})">{"".join(parts)}</g></svg>')
def mark(fs, size=220):
    s = size / 1100; w = (X1 + sb) * s
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w+40:.0f}" height="{size+40}" viewBox="0 0 {w+40:.0f} {size+40}">'
            f'<g transform="translate(20 {20 + 760*s}) scale({s} {-s})">{m_svg(fs)}</g></svg>')


import math
SEGS_C = DESIGNS["C"]
def clipped(segs):
    res = []
    for a, b in segs:
        dx, dy = b[0]-a[0], b[1]-a[1]
        g = POLY.intersection(LineString([(a[0]-dx*.02, a[1]-dy*.02), (b[0]+dx*.02, b[1]+dy*.02)]))
        for part in getattr(g, "geoms", [g]):
            if part.length > 30: res.append(list(part.coords))
    return res
LIGHT = (-0.6, 0.8)  # 왼쪽 위에서 오는 빛
def glint(p0, p1, t0, t1, w, side, col):
    (x0, y0), (x1, y1) = p0, p1; dx, dy = x1-x0, y1-y0; ln = math.hypot(dx, dy); nx, ny = -dy/ln, dx/ln
    if (nx*LIGHT[0] + ny*LIGHT[1] > 0) != (side > 0): nx, ny = -nx, -ny
    P = lambda t: (x0+dx*t, y0+dy*t); tm = (t0+t1)/2; m = P(tm)
    return [P(t0), (m[0]+nx*w, m[1]+ny*w), P(t1)], col
def star(x, y, r, col):
    pts = []
    for i in range(8):
        a = math.pi/2 + i*math.pi/4; rr = r if i % 2 == 0 else r*0.18
        pts.append((x + rr*math.cos(a), y + rr*math.sin(a)))
    return pts, col
HI, HI2, SH = "#fff4d8", "#ffd98a", "#8f4210"
def reflections():
    shapes = []
    rnd = random.Random(5)
    for seg in clipped(SEGS_C):
        p0, p1 = seg[0], seg[-1]
        t0 = rnd.uniform(0.08, 0.3); t1 = t0 + rnd.uniform(0.35, 0.55)
        shapes.append(glint(p0, p1, t0, min(t1, 0.95), 11, +1, HI))      # 빛 받는 쪽 가는 반사
        shapes.append(glint(p0, p1, t0+0.1, min(t1, 0.95)-0.1, 5, -1, SH))  # 반대쪽 짙은 그늘 실선
    # 바깥 테두리 중 빛을 향한 변: 왼쪽 윗변·왼쪽 기둥
    shapes.append(glint(TL, N, 0.12, 0.8, 16, -1, HI2))
    shapes.append(glint(LB, TL, 0.25, 0.9, 14, -1, HI2))
    shapes.append(glint(LW, T, 0.15, 0.6, 10, +1, HI2))
    shapes.append(star(on_top_l(0.3)[0]+25, on_top_l(0.3)[1]-40, 70, "#fffaf0"))
    shapes.append(star(cx-35, yt+150, 38, "#fff4d8"))
    return shapes
FS = colorize(faces(SEGS_C), 11)
CLIP = f'<clipPath id="mclip"><path d="{poly(OUTLINE)}"/></clipPath>'
def refl(shapes):  # 반사광은 M 바깥으로 삐져나가지 않게 윤곽 안으로 자름 (반짝이 별은 예외)
    inner = "".join(f'<path d="{poly(p)}" fill="{c}"/>' for p, c in shapes[:-2])
    stars = "".join(f'<path d="{poly(p)}" fill="{c}"/>' for p, c in shapes[-2:])
    return CLIP + f'<g clip-path="url(#mclip)">{inner}</g>' + stars
def m_solid():
    return m_svg_base(FS) + refl(reflections())
def m_real():
    # 실사 판: 면마다 빛 방향 그라데이션 + 반사광 번짐 (solid 지침 밖)
    defs = '<defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter>'
    body = f'<path d="{poly(OUTLINE)}" fill="#d98a2b"/>'
    for i, (p, c) in enumerate(FS):
        defs += (f'<linearGradient id="g{i}" gradientUnits="userSpaceOnUse" x1="{X0}" y1="{Y1}" x2="{X1}" y2="{Y0}">'
                 f'<stop offset="0" stop-color="#fff2cf" stop-opacity="0.55"/><stop offset="0.55" stop-color="{c}" stop-opacity="0"/>'
                 f'<stop offset="1" stop-color="#5a2508" stop-opacity="0.35"/></linearGradient>')
        body += f'<path d="{poly(p)}" fill="{c}"/><path d="{poly(p)}" fill="url(#g{i})"/>'
    defs += '</defs>'
    glints = refl(reflections())
    glow = "".join(f'<path d="{poly(p)}" fill="#fff0c0" opacity="0.8"/>' for p, c in reflections() if c in (HI, "#fffaf0"))
    return defs + body + f'<g clip-path="url(#mclip)"><g filter="url(#glow)">{glow}</g></g>' + glints

def m_hybrid():
    # 면은 단색 그대로, 빛만 실사: 빛줄기 안에서 양끝이 사라지는 그라데이션 + 둘레 번짐 + 별빛 퍼짐
    shapes = reflections(); defs = '<defs><filter id="hglow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>'
    defs += '<radialGradient id="flare"><stop offset="0" stop-color="#fffbef" stop-opacity="0.95"/><stop offset="0.35" stop-color="#ffe2a0" stop-opacity="0.45"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>'
    glints = ""
    for i, (pts, c) in enumerate(shapes[:-2]):
        a, b = pts[0], pts[2]
        if c == SH:
            glints += f'<path d="{poly(pts)}" fill="{c}" opacity="0.85"/>'; continue
        defs += (f'<linearGradient id="hg{i}" gradientUnits="userSpaceOnUse" x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}">'
                 f'<stop offset="0" stop-color="#fff6dc" stop-opacity="0"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="1"/>'
                 f'<stop offset="1" stop-color="#fff6dc" stop-opacity="0"/></linearGradient>')
        glints += f'<path d="{poly(pts)}" fill="url(#hg{i})"/>'
    glow = "".join(f'<path d="{poly(p)}" fill="#fff0c0" opacity="0.7"/>' for p, c in shapes[:-2] if c != SH)
    flares = ""
    for pts, c in shapes[-2:]:
        x = sum(q[0] for q in pts) / len(pts); y = sum(q[1] for q in pts) / len(pts)
        r = max(abs(q[0] - x) for q in pts)
        flares += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r*0.9:.1f}" fill="url(#flare)"/><path d="{poly(pts)}" fill="#ffffff"/>'
    defs += '</defs>'
    return defs + m_svg_base(FS) + CLIP + f'<g clip-path="url(#mclip)"><g filter="url(#hglow)">{glow}</g>{glints}</g>' + flares

def light_lines():
    # 깎인 선 위의 빛줄기만 (그늘 실선·별 없음)
    rnd = random.Random(5); res = []
    for seg in clipped(SEGS_C):
        p0, p1 = seg[0], seg[-1]
        t0 = rnd.uniform(0.08, 0.3); t1 = min(t0 + rnd.uniform(0.35, 0.55), 0.95)
        res.append((p0, p1, t0, t1))
    return res
def m_glow():
    defs = '<defs><filter id="wide" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="26"/></filter>'
    defs += '<filter id="mid" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="9"/></filter>'
    wide = mid = core = ""
    for i, (p0, p1, t0, t1) in enumerate(light_lines()):
        a = (p0[0] + (p1[0]-p0[0])*t0, p0[1] + (p1[1]-p0[1])*t0); b = (p0[0] + (p1[0]-p0[0])*t1, p0[1] + (p1[1]-p0[1])*t1)
        defs += (f'<linearGradient id="lg{i}" gradientUnits="userSpaceOnUse" x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}">'
                 f'<stop offset="0" stop-color="#fff3d0" stop-opacity="0"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="1"/>'
                 f'<stop offset="1" stop-color="#fff3d0" stop-opacity="0"/></linearGradient>')
        wpts, _ = glint(p0, p1, t0 - 0.05, min(t1 + 0.05, 1), 70, +1, "")   # 넓게 번지는 빛
        mpts, _ = glint(p0, p1, t0, t1, 30, +1, "")
        cpts, _ = glint(p0, p1, t0, t1, 10, +1, "")                         # 가운데 또렷한 빛
        wide += f'<path d="{poly(wpts)}" fill="url(#lg{i})" opacity="0.75"/>'
        mid += f'<path d="{poly(mpts)}" fill="url(#lg{i})" opacity="0.8"/>'
        core += f'<path d="{poly(cpts)}" fill="url(#lg{i})"/>'
    defs += '</defs>'
    edges = "".join(f'<path d="{poly(p)}" fill="{c}"/>' for p, c in reflections()[-5:-2])  # 바깥 테두리 금빛은 그대로
    return (defs + m_svg_base(FS) + CLIP + f'<g clip-path="url(#mclip)">{edges}'
            f'<g filter="url(#wide)">{wide}</g><g filter="url(#mid)">{mid}</g>{core}</g>')

# 빛줄기마다 (번짐 넓이, 세기) — 넓이·투명도를 서로 다르게
MIX = {
    "a": [(110, 1.0), (45, 0.55), (75, 0.8), (30, 0.4), (60, 0.7)],
    "b": [(50, 0.6), (120, 0.95), (35, 0.45), (85, 0.8), (40, 0.5)],
    # A에서: V자 두 줄 중 왼쪽(0번)은 더 넓고 세게, 오른쪽(4번)은 옅게
    "a2": [(150, 1.0), (45, 0.55), (75, 0.8), (30, 0.4), (55, 0.3)],
}
SPAN = {"a2": {0: (0.03, 0.92)}}  # 왼쪽 V줄은 빛 구간을 길게
def m_glow_mix(kind):
    def f():
        defs = "<defs>"; layers = ""
        for i, (p0, p1, t0, t1) in enumerate(light_lines()):
            w, k = MIX[kind][i % len(MIX[kind])]
            t0, t1 = SPAN.get(kind, {}).get(i, (t0, t1))
            a = (p0[0] + (p1[0]-p0[0])*t0, p0[1] + (p1[1]-p0[1])*t0); b = (p0[0] + (p1[0]-p0[0])*t1, p0[1] + (p1[1]-p0[1])*t1)
            defs += (f'<linearGradient id="mg{kind}{i}" gradientUnits="userSpaceOnUse" x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}">'
                     f'<stop offset="0" stop-color="#fff3d0" stop-opacity="0"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="1"/>'
                     f'<stop offset="1" stop-color="#fff3d0" stop-opacity="0"/></linearGradient>'
                     f'<filter id="bw{kind}{i}" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="{w*0.34:.1f}"/></filter>'
                     f'<filter id="bm{kind}{i}" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="{w*0.12:.1f}"/></filter>')
            wpts, _ = glint(p0, p1, t0 - 0.05, min(t1 + 0.05, 1), w, +1, "")
            mpts, _ = glint(p0, p1, t0, t1, w * 0.42, +1, "")
            cpts, _ = glint(p0, p1, t0, t1, 4 + 7 * k, +1, "")
            g = f'url(#mg{kind}{i})'
            layers += (f'<g filter="url(#bw{kind}{i})"><path d="{poly(wpts)}" fill="{g}" opacity="{0.8*k:.2f}"/></g>'
                       f'<g filter="url(#bm{kind}{i})"><path d="{poly(mpts)}" fill="{g}" opacity="{0.85*k:.2f}"/></g>'
                       f'<path d="{poly(cpts)}" fill="{g}" opacity="{min(1, 0.45 + 0.6*k):.2f}"/>')
        defs += "</defs>"
        edges = "".join(f'<path d="{poly(p)}" fill="{c}"/>' for p, c in reflections()[-5:-2])
        return defs + m_svg_base(FS) + CLIP + f'<g clip-path="url(#mclip)">{edges}{layers}</g>'
    return f

def m_svg(fs): return CUR()
CUR = m_solid

os.makedirs(out, exist_ok=True); rows = ""
def darker(hexc, dl):
    r, g, b = (int(hexc[i:i+2], 16) / 255 for i in (1, 3, 5)); hh, ll, ss = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(hh, max(0, ll - dl), min(1, ss + dl * 0.5))
    return "#%02x%02x%02x" % (round(r*255), round(g*255), round(b*255))
BIG_RIGHT = 3  # V자 오른쪽 줄 바깥, 맨 오른쪽의 가장 큰 면
ORIG = list(FS)
def with_right(dl, fn):
    def f():
        FS[:] = ORIG; FS[BIG_RIGHT] = (ORIG[BIG_RIGHT][0], darker(ORIG[BIG_RIGHT][1], dl)); return fn()
    return f
for name, fn in [("오른쪽 면 조금 어둡게", with_right(0.05, m_glow_mix("a2"))), ("오른쪽 면 더 어둡게", with_right(0.10, m_glow_mix("a2"))), ("(이전)", with_right(0, m_glow_mix("a2")))]:
    CUR = fn
    key = {"오른쪽 면 조금 어둡게": "dark5", "오른쪽 면 더 어둡게": "dark10"}.get(name, "mixA2")
    for th in ("light", "dark"): open(f"{out}/amber7-{key}-{th}.svg", "w").write(wordmark(FS, th))
    open(f"{out}/amber7-{key}-mark.svg", "w").write(mark(FS, 300))
    rows += (f'<div class="lbl">{name}</div><div class="c light">{mark(FS, 300)}</div><div class="c dark">{mark(FS, 300)}</div>'
             f'<div class="c light">{wordmark(FS,"light")}</div><div class="c dark">{wordmark(FS,"dark")}</div>')
css = ("body{margin:0;padding:32px;background:#fff;font:600 15px system-ui;color:#333}.g{display:grid;grid-template-columns:150px auto auto auto auto;gap:12px;align-items:center}"
       ".c{display:flex;justify-content:center;align-items:center;padding:4px;height:100%}.light{background:#faf6ef}.dark{background:#1f1b16}svg{display:block}")
open(f"{out}/../sheet12.html", "w").write(f'<!doctype html><meta charset="utf-8"><style>{css}</style><div class="g">{rows}</div>')
