// my-life 서비스 워커
// 1) 휴대폰 '공유하기'로 받은 이미지(여러 장)·글을 브라우저 안(Cache Storage)에만 잠깐 두고 /share 화면으로 넘긴다.
//    서버나 Drive에 파일을 만들지 않는다.
// 2) 글 속 사진(/api/file/…)은 한 번 본 것을 브라우저 안에 두고 다음부터 바로 보여 준다 (오프라인에서도).
//    로그아웃하면 지운다 (lib/local-store clearLocal).
// 3) 앱 껍데기: 화면 파일(/_next/static, 이름에 내용 해시가 붙어 바뀌지 않음)은 기기에 두고 쓴다.
//    화면 주소를 열면 서버를 먼저 기다리되, 1.5초 안에 답이 없거나 인터넷이 없으면 지난번에 받아 둔 그 화면을 바로 보여 준다.
//    (내용은 기기 사본이 채우고, 받아 둔 화면을 썼으면 앱이 서버 화면을 다시 받아 맞춘다: components/SwRegister)
//    받아 둔 화면도 로그아웃하면 지운다. 편집·검색처럼 주소에 ?가 붙은 화면과 /api, 로그인은 건드리지 않는다.

const CACHE = "my-life-share";
const FILES = "my-life-files";
const FILES_MAX = 400;
const PAGES = "my-life-pages";
const PAGES_MAX = 60;
const STATIC = "my-life-static";
const STATIC_MAX = 600;
/** 서버 첫 응답을 이만큼 기다린 뒤 받아 둔 화면으로 */
const NAV_WAIT_MS = 1500;
/** 개발 서버의 화면 파일은 이름이 그대로 바뀌므로 두지 않는다 (SwRegister가 ?static=0) */
const KEEP_STATIC = new URL(self.location.href).searchParams.get("static") !== "0";
const LAST_ROOT = "/__amber/last-root";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// 글 속 사진: 받아 둔 것이 있으면 그것으로, 없으면 받아서 넣어 둔다 (같은 주소 = 같은 Drive 파일)
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith("/api/file/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(FILES);
      const hit = await cache.match(event.request, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok && res.status === 200 && (res.headers.get("content-type") || "").startsWith("image/")) {
        event.waitUntil(
          (async () => {
            await cache.put(event.request, res.clone());
            const keys = await cache.keys();
            for (const k of keys.slice(0, Math.max(0, keys.length - FILES_MAX))) await cache.delete(k);
          })(),
        );
      }
      return res;
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/share-target") return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open(CACHE);
        // 지난번 것은 지우고 이번 것만 (이미지는 여러 장, 10장까지)
        await Promise.all((await cache.keys()).map((k) => cache.delete(k)));
        const images = form
          .getAll("image")
          .filter((f) => typeof f !== "string" && f.size > 0 && /^image\//.test(f.type))
          .slice(0, 10);
        await Promise.all(images.map((img, i) => cache.put(`/__share/image/${i}`, new Response(img, { headers: { "Content-Type": img.type } }))));
        await cache.put("/__share/count", new Response(String(images.length)));
        const text = ["title", "text", "url"]
          .map((k) => form.get(k))
          .filter((v) => typeof v === "string" && v.trim())
          .join("\n")
          .trim();
        if (text) await cache.put("/__share/text", new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } }));
      } catch (e) {
        console.error("[sw] share", e);
      }
      return Response.redirect("/share", 303);
    })(),
  );
});

// ───────────── 앱 껍데기 ─────────────

async function trim(cache, max) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(k);
}

// 화면 파일: 있으면 그것으로 (이름이 같으면 내용도 같다)
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (!KEEP_STATIC || event.request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith("/_next/static/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC);
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.status === 200 && res.type === "basic") {
        const copy = res.clone();
        event.waitUntil(cache.put(event.request, copy).then(() => trim(cache, STATIC_MAX)).catch(() => {}));
      }
      return res;
    })(),
  );
});

const pageKey = (url) => url.origin + (url.pathname.replace(/\/+$/, "") || "/");
const isHtml = (res) => (res.headers.get("content-type") || "").includes("text/html");
/** 받아 둔 화면을 쓴 주소와 시각 (바로 다시 열 때는 서버를 기다린다: 새로 받기가 되풀이되지 않게) */
const fellBack = new Map();
/** 첫 화면(/)에서 지난번 일기장으로 넘긴 주소: 이미 기다렸으니 바로 받아 둔 화면으로 */
const instant = new Map();

function fromCache(res) {
  const headers = new Headers(res.headers);
  headers.set("Server-Timing", "amber-cache");
  return new Response(res.body, { status: 200, statusText: "OK", headers });
}

function offlinePage(root) {
  const home = root ? `<a href="${root}">일기장 첫 화면</a>` : `<a href="/">다시 열기</a>`;
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Amber</title>
<style>body{margin:0;background:#f6f7f3;color:#23281f;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
main{max-width:420px;margin:0 auto;padding:64px 20px}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 24px;color:#5f665a}
a{display:inline-block;background:#2f6a47;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600}</style></head>
<body><main><h1>인터넷이 없어요</h1><p>이 화면은 아직 기기에 받아 두지 않았어요. 열어 본 적 있는 화면은 인터넷 없이도 열립니다.</p>${home}</main></body></html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || req.mode !== "navigate" || url.origin !== self.location.origin || url.search) return;
  if (!(url.pathname === "/" || url.pathname.startsWith("/d/") || url.pathname === "/libraries" || url.pathname === "/settings")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(PAGES);
      const key = pageKey(url);
      // 서버 답은 언제 오든 받아 둔다 (다음번을 위해)
      const net = fetch(req).then((res) => {
        if (res.status === 200 && res.type === "basic" && !res.redirected && isHtml(res)) {
          const copy = res.clone();
          const root = url.pathname.match(/^\/d\/[^/]+/)?.[0];
          event.waitUntil(
            (async () => {
              await cache.put(key, copy);
              if (root) await cache.put(LAST_ROOT, new Response(root));
              await trim(cache, PAGES_MAX);
            })().catch(() => {}),
          );
        }
        return res;
      });
      // 첫 화면(/)은 서버가 일기장으로 넘겨 준다: 받아 둘 수 없으니 지난번 일기장으로
      const lastRoot = async () => (await (await cache.match(LAST_ROOT))?.text()) || null;
      const cached = url.pathname === "/" ? null : await cache.match(key);
      const fallback = async () => {
        if (cached) {
          fellBack.set(key, Date.now());
          return fromCache(cached);
        }
        const root = await lastRoot();
        const rootKey = root && pageKey(new URL(root, url));
        if (url.pathname === "/" && rootKey && (await cache.match(rootKey))) {
          instant.set(rootKey, Date.now());
          return Response.redirect(root, 302);
        }
        return offlinePage(root);
      };
      const canFallBack = cached || url.pathname === "/";
      if (!canFallBack || Date.now() - (fellBack.get(key) || 0) < 30_000) return net.catch(fallback);
      const wait = Date.now() - (instant.get(key) || 0) < 5_000 ? 0 : NAV_WAIT_MS;
      instant.delete(key);
      const timer = new Promise((r) => setTimeout(() => r("wait"), wait));
      const first = await Promise.race([net.catch(() => "offline"), timer]);
      if (first instanceof Response && first.status < 500) return first;
      if (first instanceof Response && !cached) return first;
      return fallback();
    })(),
  );
});
