// 앰버(Amber) 표시: 깎은 호박 보석 안에 나뭇잎 하나 — 시간과 기억을 가둔 보석 (앱 아이콘 app/icon.svg와 같은 그림)

export function AmberMark({ size = 22, title }: { size?: number; title?: string }) {
  return (
    <svg
      className="amber-mark"
      width={size}
      height={size}
      viewBox="112 88 288 336"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <g stroke="#2f2a24" strokeWidth="6" strokeLinejoin="round">
      <polygon points="256,96 132,170 182,204 256,160" fill="#f7c65e"/>
      <polygon points="256,96 380,170 330,204 256,160" fill="#efac3d"/>
      <polygon points="380,170 380,330 330,300 330,204" fill="#d98a24"/>
      <polygon points="380,330 256,416 256,352 330,300" fill="#bf6f19"/>
      <polygon points="256,416 132,330 182,300 256,352" fill="#cf7d20"/>
      <polygon points="132,170 132,330 182,300 182,204" fill="#e99b31"/>
      <polygon points="256,160 330,204 330,300 256,352 182,300 182,204" fill="#f0a93a"/>
      </g>
      <path d="M226 312 C 222 262 250 224 300 212 C 300 262 272 300 226 312 Z" fill="#8f4b10"/>
      <path d="M226 312 L 268 252" stroke="#f0a93a" strokeWidth="6" strokeLinecap="round"/>
      <path d="M226 312 L 212 332" stroke="#8f4b10" strokeWidth="8" strokeLinecap="round"/>
      <polygon points="214,150 176,174 196,186 226,166" fill="#fde7a8"/>
    </svg>
  );
}
