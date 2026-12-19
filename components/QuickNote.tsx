"use client";

import { ArrowUp, LoaderCircle, PenLine } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { quickNote } from "@/app/(app)/note-actions";
import { requestLocalSync } from "@/lib/local-store";

// 첫 화면 '지금 한 줄': 오늘 일기 끝에 시간과 함께 붙인다
export function QuickNote({ rootId }: { rootId: string }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: true; href: string } | { ok: false; error: string } | null>(null);

  const submit = () =>
    start(async () => {
      try {
        const res = await quickNote(rootId, text);
        setResult(res);
        if (res.ok) {
          setText("");
          requestLocalSync();
        }
      } catch {
        setResult({ ok: false, error: "서버에 연결하지 못했습니다." });
      }
    });

  return (
    <form
      className="quick-note"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !pending) submit();
      }}
    >
      <label className="quick-label" htmlFor="quick-note-input">
        <PenLine size={15} aria-hidden />
        지금 한 줄 · 오늘 일기에 시간과 함께 붙어요
      </label>
      <input
        id="quick-note-input"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (result?.ok) setResult(null);
        }}
        placeholder="지금 한 줄 · 오늘 일기에 붙어요"
        maxLength={2000}
        enterKeyHint="send"
      />
      <button className="btn btn-save" type="submit" disabled={pending || !text.trim()} title="오늘 일기에 남기기">
        {pending ? <LoaderCircle size={18} className="spin" aria-hidden /> : <ArrowUp size={18} aria-hidden />}
        <span className="sr-only">{pending ? "남기는 중…" : "남기기"}</span>
      </button>
      {result && (
        <p className={`quick-result small ${result.ok ? "ok" : "error"}`} role="status">
          {result.ok ? (
            <>
              오늘 일기에 남겼어요 · <Link href={result.href}>보기</Link>
            </>
          ) : (
            result.error
          )}
        </p>
      )}
    </form>
  );
}
