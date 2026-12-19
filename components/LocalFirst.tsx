"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useLocal } from "@/components/LocalData";
import { canPreview, PreviewFor } from "@/components/LocalPreview";
import { isPendingId, normHref, topOf } from "@/lib/local-store";

// 사본 우선: 기기에 받아 둔 사본으로 그릴 수 있는 화면(폴더 목록·첫 화면·글 보기)은 늘 사본으로 그린다.
// 저장·이름 바꾸기·삭제를 사본에 바로 반영하므로, 서버 목록이 늦어도 방금 한 일이 곧바로 보인다. Drive와는 뒤에서 맞춘다.
// 사본이 없거나(처음 연 기기·첫 동기화 전) 사본으로 못 그리는 화면이면 서버 화면(children) 그대로.
// 여행 글은 위쪽 지도·사진·일기 묶음이 서버에서만 그려져 서버 화면을 쓴다.

export function LocalFirst({ children }: { children: React.ReactNode }) {
  const local = useLocal();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  if (!local || !canPreview(local, pathname, search)) return <>{children}</>;
  const entry = local.byHref.get(normHref(pathname));
  if (!entry || isPendingId(entry.id)) return <>{children}</>;
  if (entry.k === "f" && local.tree.kinds[topOf(local, entry).id] === "travel") return <>{children}</>;
  return <PreviewFor pathname={pathname} search={search} live />;
}
