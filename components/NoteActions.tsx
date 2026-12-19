"use client";

import type React from "react";
import { Pencil, TextCursorInput, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { renameNote, trashNote } from "@/app/(app)/note-actions";
import { useLocalContext } from "@/components/LocalData";
import { removeLocalEntry, renameLocalEntry, requestLocalSync } from "@/lib/local-store";

/** 보기 화면의 버튼: 편집 / 이름 바꾸기 / 삭제 — Drive 권한이 허락한 것만 보인다 */
export function NoteActions({
  rootId,
  fileId,
  fileName,
  editHref,
  canRename,
  canTrash,
  extra,
}: {
  rootId: string;
  fileId: string;
  fileName: string;
  editHref: string | null;
  canRename: boolean;
  canTrash: boolean;
  /** 줄 끝에 붙일 것 (연결된 글로 가기) */
  extra?: React.ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const local = useLocalContext();
  const run = async (
    action: () => Promise<{ ok: true; href: string } | { ok: false; error: string }>,
    /** 성공하면 기기 사본에도 바로 (목록이 사본으로 그려지므로) */
    applyLocal?: (href: string) => void,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const res = await action();
      if (res.ok) {
        applyLocal?.(res.href);
        requestLocalSync();
        router.push(res.href);
      }
      else setError(res.error);
    } catch {
      setError("서버에 연결하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="note-actions">
      {editHref && (
        <Link className="btn btn-save" href={editHref}>
          <Pencil size={15} aria-hidden />
          편집
        </Link>
      )}
      {canRename && (
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            const next = prompt("새 파일 이름", fileName.replace(/\.md$/i, ""));
            if (next !== null && next.trim())
              void run(
                () => renameNote(rootId, fileId, next),
                (href) => local && renameLocalEntry(local.email, local.rootId, fileId, next.trim(), href),
              );
          }}
        >
          <TextCursorInput size={15} aria-hidden />
          이름 바꾸기
        </button>
      )}
      {canTrash && (
        <button
          className="btn danger"
          disabled={busy}
          onClick={() => {
            if (confirm(`'${fileName}'을(를) 휴지통으로 옮길까요?\nDrive 휴지통에서 30일 안에 복구할 수 있어요.`))
              void run(
                () => trashNote(rootId, fileId),
                () => local && removeLocalEntry(local.email, local.rootId, fileId),
              );
          }}
        >
          <Trash2 size={15} aria-hidden />
          삭제
        </button>
      )}
      {error && <span className="status small error">{error}</span>}
      {extra}
    </div>
  );
}
