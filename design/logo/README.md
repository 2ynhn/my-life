# Amber 로고

`AMBer` 워드마크. M 자리는 글자가 아니라 **깎은 호박 보석으로 된 아래 화살표**(Markdown의 ↓)다.

| 파일 | 쓰는 곳 |
|---|---|
| `amber-mark.svg` / `.png` | M 보석만 (투명 바탕). 앱 안 표시는 `public/amber-mark.svg` |
| `amber-wordmark-light.svg` / `.png` | 밝은 바탕용 워드마크. 로그인 화면은 `public/amber-wordmark.svg` |
| `amber-wordmark-dark.svg` / `.png` | 어두운 바탕용 워드마크 |

앱 아이콘(`app/icon.png`, `app/apple-icon.png`, `public/icon-*.png`)은 짙은 바탕(#1f1b16) 가운데 M 보석.

## 디자인

- 글자: Montserrat Medium(500), 자간 +70/1000. A·B·e·r 모서리를 획 굵기의 약 1/3(반지름 32)로 둥글림
- M: 위가 V로 파인(깊이 225) 통짜 아래 화살표. 사선 5개로 8면을 깎음. 면은 단색, 왼쪽 위에서 빛 → 오른쪽·아래로 어둡게. 맨 오른쪽 큰 면은 명도 −10%
- 빛: 깎인 선 위에 그라데이션 + 흐림 번짐. 왼쪽 V줄이 가장 넓고 길고 세게, 오른쪽 V줄은 옅게, 나머지는 줄마다 강약을 다르게
- 앱 디자인 지침(solid)의 예외는 이 빛 번짐뿐 (CLAUDE.md)

## 다시 만들기

`scripts/`의 스크립트로 만든다. Python(fonttools, shapely)과 Playwright가 필요하다.

```bash
pip install fonttools shapely
npm pack @fontsource/montserrat && tar xzf fontsource-montserrat-*.tgz   # package/files/montserrat-latin-*-normal.woff
python3 scripts/make_final.py package/files out          # amber-mark.svg, amber-wordmark-*.svg
node scripts/icons.js out icons                           # 앱 아이콘 PNG (Playwright)
```

- `make12.py`: M 보석(면 나누기, 색, 빛)과 워드마크의 바탕 코드
- `make15.py`: 글자 모서리 둥글리기(`RADIUS`, `ROUND_SET`)를 더한 판. `make12.py`를 읽어 씀
- `make_final.py`: 확정본을 여백 없이 내보냄. `make15.py`를 읽어 씀
- `icons.js`, `png.js`: SVG를 아이콘·PNG로
