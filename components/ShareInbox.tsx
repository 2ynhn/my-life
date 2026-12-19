"use client";

import { Dumbbell, NotebookPen, Plane, Plus, Receipt, Trash2, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { quickNote } from "@/app/(app)/note-actions";
import { readExif } from "@/lib/exif";
import { findMapUrl } from "@/lib/map-link";
import { clearShared, peekShared } from "@/lib/share-store";
import { requestLocalSync } from "@/lib/local-store";

// 휴대폰 '공유하기'로 받은 것을 어디에 넣을지 고른다.
// 이미지: 구매(영수증으로 읽기) · 일기(오늘 일기에 사진) · 음식 · 여행(최근 여행이나 새 여행에 사진) · 운동(건강 폴더에 운동 기록).
// 글·링크: 오늘 일기에 한 줄, 또는 운동 기록 본문으로.
// 설정에서 'AI로 정리'를 켜 두면 일기·음식·여행·운동에 넣은 사진을 AI가 읽어 칸과 본문을 채운다 (편집기에서).
// 지도 앱 장소 공유(글 안에 지도 링크, 이미지 없음): 고르지 않고 바로 새 음식 기록.
// 받은 내용은 브라우저 안(Cache Storage)에만 있고, 다 쓰거나 버리면 지운다.

export type ShareTargets = {
  purchase: string | null;
  /** 일기에 넣을 수 있는지 (넣을 일기는 사진 찍은 날로 /share/diary가 정한다) */
  diary: boolean;
  /** 새 음식 기록 주소 */
  food: string | null;
  /** 지도 앱 공유 글로 새 음식 기록 (장소·식당을 채움) */
  foodPlace: string | null;
  travelNew: string | null;
  trips: { title: string; path: string; href: string }[];
  /** 새 운동 기록 (건강 폴더, 운동 서식). 뒤에 &shared=photos 또는 &shared=text 를 붙인다 */
  exercise: string | null;
};

const todayKST = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
/** 2025-05-04 → 올해면 '5월 4일', 아니면 '2025년 5월 4일' */
const dayLabel = (d: string) =>
  `${d.slice(0, 4) === todayKST().slice(0, 4) ? "" : `${d.slice(0, 4)}년 `}${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;

export function ShareInbox({ rootId, targets, retry }: { rootId: string | null; targets: ShareTargets; retry: boolean }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState(false);
  const [opening, setOpening] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  // 사진 찍은 날 (여러 장이면 가장 이른 날). 모르면 null → 오늘
  const [photoDay, setPhotoDay] = useState<string | null>(null);
  // 가장 늦은 찍은 날 (새 여행의 돌아온 날)
  const [lastDay, setLastDay] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: true; href: string } | { ok: false; error: string } | null>(null);

  useEffect(() => {
    let urls: string[] = [];
    (async () => {
      const shared = await peekShared();
      // 지도 앱(네이버 지도 등)에서 장소만 공유했으면 고르지 않고 바로 그 가게의 음식 기록으로
      if (!shared.images.length && targets.foodPlace && findMapUrl(shared.text)) {
        setOpening(true);
        return router.replace(targets.foodPlace);
      }
      setImages((urls = shared.images.map((b) => URL.createObjectURL(b))));
      const days = await Promise.all(
        shared.images.map(async (b) =>
          b.type === "image/jpeg" ? readExif(await b.slice(0, 256 * 1024).arrayBuffer())?.taken?.slice(0, 10) : undefined,
        ),
      );
      const known = days.filter((d): d is string => !!d).sort();
      setPhotoDay(known[0] ?? null);
      setLastDay(known.at(-1) ?? null);
      setText(shared.text);
      setLoaded(true);
    })();
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!loaded) return <p className="muted">{opening ? "음식 기록을 여는 중…" : "받은 내용을 여는 중…"}</p>;

  if (!images.length && !text)
    return (
      <div className="share-empty">
        {retry ? (
          <p className="status error">앱이 공유를 받을 준비를 막 마쳤어요. 같은 이미지(또는 글)를 한 번 더 공유해 주세요.</p>
        ) : (
          <p className="muted">공유받은 내용이 없어요.</p>
        )}
        <p className="muted small">
          휴대폰(안드로이드 크롬)에 Amber를 홈 화면에 설치하면, 갤러리·쇼핑 앱의 <b>공유하기</b> 목록에 Amber가 나옵니다. 사진은 구매(영수증
          읽기)·일기·음식·여행·운동 중 넣을 곳을 고르고, 글이나 링크는 오늘 일기에 한 줄로 남기거나 운동 기록으로 넣을 수 있어요. 네이버 지도·카카오맵에서 장소를 공유하면 그 가게의 음식 기록이 바로 열려요. (아이폰은 아직 이 기능을 지원하지 않아요)
        </p>
        <Link className="btn" href="/">
          첫 화면으로
        </Link>
      </div>
    );

  const many = images.length > 1;
  // 운동 기록: 사진 찍은 날(없으면 오늘)로, 이름은 '날짜 운동' (AI가 종류를 알면 '날짜 러닝'처럼 바뀜)
  const exerciseHref = (shared: "photos" | "text") => {
    const day = (shared === "photos" && photoDay) || todayKST();
    return `${targets.exercise}&shared=${shared}&date=${day}&name=${encodeURIComponent(`${day} 운동`)}`;
  };
  return (
    <div className="share-inbox">
      {images.length > 0 && (
        <section className="share-card">
          <div className={`share-thumbs${many ? " many" : ""}`}>
            {images.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={src} alt={`공유받은 이미지 ${i + 1}`} />
            ))}
          </div>
          <h2 className="share-q">{many ? `사진 ${images.length}장을 어디에 넣을까요?` : "어디에 넣을까요?"}</h2>
          <ul className="share-targets">
            {targets.purchase && (
              <li>
                <Link href={targets.purchase} className="share-target">
                  <span className="ficon ficon-md ficon-spending" aria-hidden>
                    <Receipt size={20} strokeWidth={1.75} />
                  </span>
                  <span>
                    <strong>구매 · 영수증으로 읽기</strong>
                    <span className="muted small">
                      {many ? "첫 장을 읽어 금액·가게를 채워요" : "금액·가게를 채워요"} (사진 파일은 만들지 않음)
                    </span>
                  </span>
                </Link>
              </li>
            )}
            {targets.diary && (
              <li>
                <Link href={`/share/diary${photoDay ? `?date=${photoDay}` : ""}`} className="share-target">
                  <span className="ficon ficon-md ficon-diary" aria-hidden>
                    <NotebookPen size={20} strokeWidth={1.75} />
                  </span>
                  <span>
                    <strong>
                      일기 · {photoDay && photoDay !== todayKST() ? `${dayLabel(photoDay)} 일기에 사진 넣기` : "오늘 일기에 사진 넣기"}
                    </strong>
                    <span className="muted small">
                      {photoDay ? "사진 찍은 날의 일기예요. " : ""}그날 일기가 있으면 끝에 붙이고, 없으면 그 날짜로 새로 써요
                    </span>
                  </span>
                </Link>
              </li>
            )}
            {targets.food && (
              <li>
                <Link href={photoDay ? `${targets.food}&date=${photoDay}` : targets.food} className="share-target">
                  <span className="ficon ficon-md ficon-food" aria-hidden>
                    <UtensilsCrossed size={20} strokeWidth={1.75} />
                  </span>
                  <span>
                    <strong>음식 · 먹은 것 기록{photoDay && photoDay !== todayKST() ? ` (${dayLabel(photoDay)})` : ""}</strong>
                    <span className="muted small">찍은 날짜와 찍은 곳(지도)이 자동으로 들어가요</span>
                  </span>
                </Link>
              </li>
            )}
            {targets.exercise && (
              <li>
                <Link href={exerciseHref("photos")} className="share-target">
                  <span className="ficon ficon-md ficon-health" aria-hidden>
                    <Dumbbell size={20} strokeWidth={1.75} />
                  </span>
                  <span>
                    <strong>운동 · 운동 기록{photoDay && photoDay !== todayKST() ? ` (${dayLabel(photoDay)})` : ""}</strong>
                    <span className="muted small">운동 앱 화면을 넣으면 종류·시간·거리·칼로리를 기록해요 (건강 그래프에 이어짐)</span>
                  </span>
                </Link>
              </li>
            )}
            {(targets.travelNew || targets.trips.length > 0) && (
              <li className="share-travel">
                <span className="share-target static">
                  <span className="ficon ficon-md ficon-travel" aria-hidden>
                    <Plane size={20} strokeWidth={1.75} />
                  </span>
                  <span>
                    <strong>여행 · 여행 글에 사진 넣기</strong>
                    <span className="muted small">넣을 여행을 고르세요</span>
                  </span>
                </span>
                <ul className="share-trips">
                  {targets.trips.map((t) => (
                    <li key={t.href}>
                      <Link href={t.href}>
                        {t.title}
                        {t.path && <span className="muted small"> · {t.path}</span>}
                      </Link>
                    </li>
                  ))}
                  {targets.travelNew && (
                    <li>
                      <Link
                        href={photoDay ? `${targets.travelNew}&date=${photoDay}&end=${lastDay ?? photoDay}` : targets.travelNew}
                        className="new-trip"
                        title={photoDay ? `출발 ${photoDay} · 돌아온 날 ${lastDay ?? photoDay} (사진 찍은 날)` : undefined}
                      >
                        <Plus size={14} aria-hidden /> 새 여행
                        {photoDay && (
                          <span className="muted small">
                            {" "}
                            · {dayLabel(photoDay)}
                            {lastDay && lastDay !== photoDay && ` ~ ${dayLabel(lastDay)}`}
                          </span>
                        )}
                      </Link>
                    </li>
                  )}
                </ul>
              </li>
            )}
          </ul>
          <p className="muted small">일기·음식·여행에 넣은 사진은 줄인 사본이 그 글의 attachments 폴더에 저장돼요. 넣은 뒤 저장을 눌러야 글에 남아요.</p>
        </section>
      )}
      {text && rootId && (
        <section className="share-card">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="공유받은 글" />
          <div className="share-actions">
            <button
              className="btn btn-save"
              disabled={pending || !text.trim()}
              onClick={() =>
                start(async () => {
                  const res = await quickNote(rootId, text).catch(() => ({ ok: false as const, error: "서버에 연결하지 못했습니다." }));
                  setResult(res);
                  if (res.ok) {
                    await clearShared("text");
                    requestLocalSync();
                  }
                })
              }
            >
              <NotebookPen size={16} aria-hidden />
              {pending ? "남기는 중…" : "오늘 일기에 한 줄로"}
            </button>
            {targets.exercise && (
              <Link className="btn" href={exerciseHref("text")}>
                <Dumbbell size={16} aria-hidden />
                운동 기록으로
              </Link>
            )}
          </div>
          {result && (
            <p className={`small ${result.ok ? "quick-result ok" : "status error"}`}>
              {result.ok ? (
                <>
                  오늘 일기에 남겼어요 · <Link href={result.href}>보기</Link>
                </>
              ) : (
                result.error
              )}
            </p>
          )}
        </section>
      )}
      <button
        className="btn"
        onClick={async () => {
          await clearShared();
          router.push("/");
        }}
      >
        <Trash2 size={16} aria-hidden />
        버리기
      </button>
    </div>
  );
}
