"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 받아 둔 화면(서비스 워커가 기기에서 꺼내 준 것)으로 열렸는지: 서비스 워커가 Server-Timing에 표시한다 */
function openedFromCache(): boolean {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return !!nav?.serverTiming?.some((t) => t.name === "amber-cache");
  } catch {
    return false;
  }
}

/**
 * 서비스 워커 등록 (공유하기 받기·사진 보관·앱 껍데기, public/sw.js). 개발 서버에서도 동작하되 화면 파일은 두지 않는다.
 * 받아 둔 화면으로 열렸으면 인터넷이 될 때 서버 화면을 다시 받아 맞춘다 (보던 화면은 그대로, 새 배포면 새로 불러옴).
 */
export function SwRegister() {
  const router = useRouter();
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      // 개발 서버에서 화면 파일까지 두고 시험하려면 localStorage my-life:sw-static = 1
      let devStatic = false;
      try {
        devStatic = localStorage.getItem("my-life:sw-static") === "1";
      } catch {}
      const url = process.env.NODE_ENV === "production" || devStatic ? "/sw.js" : "/sw.js?static=0";
      navigator.serviceWorker.register(url).catch(() => {});
    }
    if (!openedFromCache()) return;
    const refresh = () => router.refresh();
    if (navigator.onLine) {
      refresh();
      return;
    }
    window.addEventListener("online", refresh, { once: true });
    return () => window.removeEventListener("online", refresh);
  }, [router]);
  return null;
}
