import sys
sys.argv = ["x", sys.argv[1], sys.argv[2]]; OUTDIR = sys.argv[2]
src = open(__file__.replace("make15.py", "make12.py")).read()
exec(src[:src.index("os.makedirs(out")])
from fontTools.pens.basePen import BasePen
from shapely.geometry import Polygon as SPoly
from functools import reduce

def darker(hexc, dl):
    r, g, b = (int(hexc[i:i+2], 16) / 255 for i in (1, 3, 5)); hh, ll, ss = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(hh, max(0, ll - dl), min(1, ss + dl * 0.5))
    return "#%02x%02x%02x" % (round(r*255), round(g*255), round(b*255))
BIG_RIGHT = 3
# 기준 확정본: 맨 오른쪽 면 10% 어둡게 + 강약 A 수정 빛
FS[:] = list(FS); BASE = list(FS); FS[BIG_RIGHT] = (BASE[BIG_RIGHT][0], darker(BASE[BIG_RIGHT][1], 0.10))
CUR = m_glow_mix("a2")

class Flat(BasePen):  # 글자 윤곽을 잘게 꺾은선으로 (모서리 둥글리기용)
    def __init__(self, gs): super().__init__(gs); self.contours = []; self.cur = []
    def _moveTo(self, p): self.cur = [p]
    def _lineTo(self, p): self.cur.append(p)
    def _qCurveToOne(self, p1, p2):
        p0 = self.cur[-1]
        for i in range(1, 13):
            t = i / 12; self.cur.append(((1-t)**2*p0[0] + 2*(1-t)*t*p1[0] + t*t*p2[0], (1-t)**2*p0[1] + 2*(1-t)*t*p1[1] + t*t*p2[1]))
    def _curveToOne(self, p1, p2, p3):
        p0 = self.cur[-1]
        for i in range(1, 13):
            t = i / 12; u = 1 - t
            self.cur.append((u**3*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t**3*p3[0], u**3*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t**3*p3[1]))
    def _closePath(self): self.contours.append(self.cur); self.cur = []
    _endPath = _closePath

def shape(ch):
    g = gs[cm[ord(ch)]]; p = Flat(gs); g.draw(p)
    return reduce(lambda a, b: a.symmetric_difference(b), [SPoly(c) for c in p.contours]), g.width
def to_path(geom):
    out = ""
    for pg in getattr(geom, "geoms", [geom]):
        for ring in [pg.exterior, *pg.interiors]:
            out += "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in ring.coords[:-1]) + "Z"
    return out

APEX = 760  # 뾰족한 A 꼭짓점 높이 (대문자 높이 700보다 살짝 위)
def pointed_A():
    outer = [(-1, 0), (365.5, APEX), (733, 0), (628, 0), (551, 175), (179, 175), (102, 0)]
    inner = [(516, 255), (365, 598), (214, 255)]
    return SPoly(outer, [inner]), gs[cm[ord("A")]].width

RADIUS = 22  # 둥글리기 반지름 (획 굵기 약 96 기준)
def rounded(geom, R=None):
    R = R or RADIUS
    soft = geom.buffer(-R, join_style="round", quad_segs=8).buffer(R, join_style="round", quad_segs=8)   # 바깥 모서리
    return soft.buffer(R * 0.6, join_style="round", quad_segs=8).buffer(-R * 0.6, join_style="round", quad_segs=8)  # 안쪽 모서리

ROUND_SET = "Aer"
MODE = "sharp"
glyph_orig = glyph
def glyph(ch):
    if MODE == "sharp" and ch == "A":
        g, adv = pointed_A(); return to_path(g), adv
    if MODE == "round" and ch in ROUND_SET:
        g, adv = shape(ch); return to_path(rounded(g)), adv
    return glyph_orig(ch)

import os
os.makedirs(OUTDIR, exist_ok=True); rows = ""
def zoom(theme):  # A·e·r 확대 비교
    ink = "#1f1b16" if theme == "light" else "#f6efe4"; x = 0; parts = []
    for ch in "ABer":
        d, adv = glyph(ch); parts.append(f'<g transform="translate({x} 0)"><path d="{d}" fill="{ink}"/></g>'); x += adv + 70
    s = 0.28; W = x * s + 40; H = 900 * s + 40
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{H:.0f}" viewBox="0 0 {W:.0f} {H:.0f}">'
            f'<g transform="translate(20 {20 + 800*s}) scale({s} {-s})">{"".join(parts)}</g></svg>')
for mode, name, rad, rs in [("round", "A·B·e·r 둥글게 (1/3)", 32, "ABer"), ("round", "(이전) A·e·r만 (1/3)", 32, "Aer")]:
    MODE = mode; RADIUS = rad; ROUND_SET = rs
    for th in ("light", "dark"): open(f"{OUTDIR}/amber8-{mode}{rad}{rs}-{th}.svg", "w").write(wordmark(FS, th))
    rows += (f'<div class="lbl">{name}</div><div class="c light">{wordmark(FS,"light")}</div><div class="c dark">{wordmark(FS,"dark")}</div>'
             f'<div class="c light">{zoom("light")}</div>')
css = ("body{margin:0;padding:32px;background:#fff;font:600 15px system-ui;color:#333}.g{display:grid;grid-template-columns:170px auto auto auto;gap:12px;align-items:center}"
       ".c{display:flex;justify-content:center;align-items:center;padding:4px;height:100%}.light{background:#faf6ef}.dark{background:#1f1b16}svg{display:block}")
open(f"{OUTDIR}/../sheet15.html", "w").write(f'<!doctype html><meta charset="utf-8"><style>{css}</style><div class="g">{rows}</div>')
