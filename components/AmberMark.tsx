// 앰버(Amber) 표시: 호박 보석 (앱 아이콘과 같은 그림, 투명 바탕). public/amber-mark.png (93×128)

export function AmberMark({ size = 22, title }: { size?: number; title?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="amber-mark"
      src="/amber-mark.png"
      width={Math.round((size * 93) / 128)}
      height={size}
      alt={title ?? ""}
      aria-hidden={title ? undefined : true}
      draggable={false}
    />
  );
}
