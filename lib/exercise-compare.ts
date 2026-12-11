import { readMeta } from "@/lib/frontmatter-edit";

// 운동 기록: 같은 종류의 지난 기록과 비교해 늘어난 시간·거리·심박 등을 본문의 한 영역으로 (브라우저·서버 공용, Drive 호출 없음)
// 영역은 '### 지난 <종류>와 비교' 제목부터 다음 제목(또는 끝)까지. 다시 만들면 그 영역만 바꾼다.

/** 같은 운동으로 보는 다른 이름 (공백·대소문자는 무시) */
const SAME: Record<string, string> = {
  러닝머신: "트레드밀",
  실내달리기: "트레드밀",
  실내러닝: "트레드밀",
  treadmill: "트레드밀",
  실외달리기: "야외달리기",
  야외러닝: "야외달리기",
  실외러닝: "야외달리기",
  야외달리기: "야외달리기",
  outdoorrun: "야외달리기",
  핑퐁: "탁구",
  pingpong: "탁구",
  tabletennis: "탁구",
  걷기: "걷기",
  산책: "걷기",
  walking: "걷기",
  웨이트: "헬스",
  웨이트트레이닝: "헬스",
  근력운동: "헬스",
  사이클: "자전거",
  실내자전거: "실내자전거",
  스피닝: "실내자전거",
};

/** 비교용 종류 이름: 공백·대소문자를 없애고 같은 운동은 한 이름으로 */
export function exerciseKey(name: unknown): string {
  const raw = String(name ?? "").replace(/\s+/g, "").toLowerCase();
  return raw ? (SAME[raw] ?? raw) : "";
}

export type ExerciseNote = { id: string; date: string; meta: Record<string, unknown> };

/** 마크다운 글 목록에서 운동 기록만 (앞머리에 exercise가 있는 글) */
export function exerciseNotes(notes: { id: string; name: string; text: string }[]): ExerciseNote[] {
  return notes.flatMap((n) => {
    if (!/^exercise:/m.test(n.text.slice(0, 2000))) return [];
    const meta = readMeta(n.text);
    if (!meta || !String(meta.exercise ?? "").trim()) return [];
    const date = /^\d{4}-\d{2}-\d{2}/.exec(String(meta.date ?? ""))?.[0] ?? /^\d{4}-\d{2}-\d{2}/.exec(n.name)?.[0] ?? "";
    return date ? [{ id: n.id, date, meta }] : [];
  });
}

/** 지금까지 쓴 운동 종류 이름 (최근 것 먼저, 같은 운동은 하나로) — AI가 같은 이름을 쓰도록 알려 준다 */
export function exerciseTypes(notes: ExerciseNote[]): string[] {
  const seen = new Map<string, string>();
  for (const n of [...notes].sort((a, b) => b.date.localeCompare(a.date))) {
    const name = String(n.meta.exercise).trim();
    const key = exerciseKey(name);
    if (key && !seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()].slice(0, 30);
}

/** 같은 종류의 바로 전 기록 (이 글의 날짜까지, 이 글은 빼고) */
export function previousOf(notes: ExerciseNote[], type: unknown, date: string, selfId?: string): ExerciseNote | null {
  const key = exerciseKey(type);
  if (!key) return null;
  return (
    notes
      .filter((n) => n.id !== selfId && exerciseKey(n.meta.exercise) === key && (!date || n.date <= date))
      .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
  );
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const fmt = (n: number, digits: number) => (digits ? n.toFixed(digits).replace(/\.?0+$/, "") : Math.round(n).toLocaleString("ko-KR"));
const signed = (d: number, digits: number) => `${d > 0 ? "+" : d < 0 ? "−" : "±"}${fmt(Math.abs(d), digits)}`;
/** 분 → 6'01" */
const pace = (minPerKm: number) => {
  const total = Math.round(minPerKm * 60);
  return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, "0")}"`;
};

const ROWS: { key: string; label: string; unit: string; digits: number }[] = [
  { key: "exercise_min", label: "시간", unit: "분", digits: 1 },
  { key: "distance_km", label: "거리", unit: "km", digits: 2 },
  { key: "avg_hr", label: "평균 심박", unit: "회/분", digits: 0 },
  { key: "calories", label: "칼로리", unit: "kcal", digits: 0 },
  { key: "steps", label: "걸음", unit: "보", digits: 0 },
];

export const COMPARE_HEADING = /^### 지난 .+(와|과) 비교.*$/m;

/** 비교 영역 마크다운. 둘 다 값이 있는 칸이 하나도 없으면 null */
export function compareSection(cur: Record<string, unknown>, prev: ExerciseNote): string | null {
  const type = String(cur.exercise ?? prev.meta.exercise).trim();
  const lines: string[] = [];
  for (const r of ROWS) {
    const a = num(prev.meta[r.key]);
    const b = num(cur[r.key]);
    if (a === null || b === null) continue;
    lines.push(`- ${r.label} ${signed(b - a, r.digits)}${r.unit} (${fmt(a, r.digits)} → ${fmt(b, r.digits)})`);
  }
  // 페이스 (시간·거리가 둘 다 있을 때): 빨라졌는지
  const [pm, pd, cm, cd] = [num(prev.meta.exercise_min), num(prev.meta.distance_km), num(cur.exercise_min), num(cur.distance_km)];
  if (pm && pd && cm && cd) {
    const before = pm / pd;
    const after = cm / cd;
    const sec = Math.round((before - after) * 60);
    lines.push(`- 페이스 ${pace(before)} → ${pace(after)}/km (${sec > 0 ? `${sec}초 빨라짐` : sec < 0 ? `${-sec}초 느려짐` : "같음"})`);
  }
  if (!lines.length) return null;
  const josa = /[가-힣]$/.test(type) && (type.charCodeAt(type.length - 1) - 0xac00) % 28 !== 0 ? "과" : "와";
  return `### 지난 ${type}${josa} 비교 (${prev.date})\n\n${lines.join("\n")}`;
}

/** 본문에 비교 영역을 넣거나(있으면 바꾸거나), section이 null이면 있던 영역을 뺀다 */
export function upsertCompare(doc: string, section: string | null): string {
  const m = COMPARE_HEADING.exec(doc);
  if (m) {
    const start = m.index;
    const rest = doc.slice(start + m[0].length);
    const next = /^#{1,3} /m.exec(rest);
    const end = next ? start + m[0].length + next.index : doc.length;
    const before = doc.slice(0, start).trimEnd();
    const after = doc.slice(end).trimStart();
    return [before, section, after].filter(Boolean).join("\n\n") + "\n";
  }
  return section ? `${doc.trimEnd()}\n\n${section}\n` : doc;
}
