import sys, os
OUT = sys.argv[2]
M15 = __file__.replace("make_final.py", "make15.py")
src = open(M15).read()
src = src[:src.index("import os\nos.makedirs(OUTDIR")]
__file__ = M15
exec(src)
MODE = "round"; RADIUS = 32; ROUND_SET = "ABer"
os.makedirs(OUT, exist_ok=True)
# M 단독: 여백 없이 딱 맞게 (가로 X0~X1, 세로 촉 끝~윗변)
w, h = X1 - X0, 700 - yt
open(f"{OUT}/amber-mark.svg", "w").write(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
    f'<g transform="translate({-X0} 700) scale(1 -1)">{m_svg(FS)}</g></svg>')
# 워드마크: 여백 최소
def tight(theme):
    ink = "#1f1b16" if theme == "light" else "#f6efe4"; x = 0; parts = []
    for ch in "AMBer":
        if ch == "M": body, adv = m_svg(FS), X1 + sb
        else: dd, adv = glyph(ch); body = f'<path d="{dd}" fill="{ink}"/>'
        parts.append(f'<g transform="translate({x} 0)">{body}</g>'); x += adv + TRACK
    W = x - TRACK + 20; top, bottom = 720, yt - 10
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {top-bottom}" width="{W/10:.0f}" height="{(top-bottom)/10:.0f}">'
            f'<g transform="translate(10 {top}) scale(1 -1)">{"".join(parts)}</g></svg>')
for th in ("light", "dark"): open(f"{OUT}/amber-wordmark-{th}.svg", "w").write(tight(th))
print(w, h)
