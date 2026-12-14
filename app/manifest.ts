import type { MetadataRoute } from "next";

/** 휴대폰 홈 화면에 앱으로 설치하기 위한 정보 (로그인 없이 읽을 수 있어야 함) */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    // 앱 이름은 앰버(Amber). Drive 폴더 이름(my-life)은 그대로
    name: "Amber",
    short_name: "Amber",
    description: "시간과 기억을 담아 두는 내 기록장 (Google Drive에 저장)",
    lang: "ko",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f6f7f3",
    theme_color: "#f6f7f3",
    // 휴대폰 '공유하기' 목록에 Amber가 나온다 (안드로이드 크롬에 설치했을 때). 받는 쪽은 public/sw.js
    share_target: {
      action: "/share-target",
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url", files: [{ name: "image", accept: ["image/*"] }] },
    },
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
