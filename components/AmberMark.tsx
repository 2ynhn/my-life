// 앰버(Amber) 표시: 깎은 호박 보석으로 된 아래 화살표 M (앱 아이콘과 같은 그림, 투명 바탕). public/amber-mark.svg (910×930)
// 원본과 만드는 스크립트는 design/logo

export function AmberMark({ size = 22, title }: { size?: number; title?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="amber-mark"
      src="/amber-mark.svg"
      width={Math.round((size * 910) / 930)}
      height={size}
      alt={title ?? ""}
      aria-hidden={title ? undefined : true}
      draggable={false}
    />
  );
}
