// 뒤에서 저장하기 (브라우저용): 저장을 누르면 여기에 넣고 바로 다음 화면으로 넘어간다.
// 하나씩 차례로 /api/notes 로 보내고, 끝날 때까지 브라우저 저장소에 남겨 두어 창을 닫거나 인터넷이 끊겨도 다시 보낸다.
// 실패하면 내용을 임시본으로 돌려놓아, 그 글을 다시 열면 '복원'할 수 있다.

export type Draft = { text: string; name?: string; at: number };

export type Job = {
  id: string;
  at: number;
  op: "save" | "create";
  rootId: string;
  text: string;
  /** 알림에 보일 이름 */
  label: string;
  /** 실패하면 내용을 돌려놓을 임시본 자리 */
  draftKey: string;
  /** 실패했을 때 다시 열 주소 */
  reopenHref: string;
  // save
  fileId?: string;
  checksum?: string;
  /** 같은 글의 앞선 저장이 끝난 뒤의 checksum을 써야 함 */
  chain?: boolean;
  force?: boolean;
  // create
  folderId?: string;
  name?: string;
  subfolder?: string;
  autoName?: boolean;
  state: "waiting" | "sending" | "failed";
  error?: string;
  /** 보내기 시작한 때 */
  sentAt?: number;
  /** 이때까지는 다시 보내지 않는다 (창을 닫거나 새로 불러올 때 보내던 중이었던 것: 그 요청이 서버에서 끝날 시간을 준다) */
  notBefore?: number;
};

export type JobResult =
  | { ok: true; checksum?: string; href?: string }
  | { ok: false; error: string; conflict?: { text: string; checksum: string } };

const KEY = "my-life:save-queue";

// 브라우저 저장소는 사생활 보호 모드 등에서 막힐 수 있으므로 항상 try/catch
export function readDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
export function writeDraft(key: string, draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
  } catch {}
}

let jobs: Job[] | null = null;
const RESEND_AFTER_MS = 20_000;
const listeners = new Set<() => void>();
const resultListeners = new Set<(job: Job, result: JobResult) => void>();

function load(): Job[] {
  if (jobs) return jobs;
  try {
    const raw = localStorage.getItem(KEY);
    // 보내던 중에 창이 닫혔으면 다시 보낸다. 다만 그 요청이 서버에서는 계속 진행 중일 수 있어 20초 뒤에
    // (그사이 끝났으면 서버가 '방금 만든 같은 글'로 알아보고 두 번 만들지 않는다)
    jobs = raw
      ? (JSON.parse(raw) as Job[]).map((j) =>
          j.state === "sending" ? { ...j, state: "waiting" as const, notBefore: (j.sentAt ?? Date.now()) + RESEND_AFTER_MS } : j,
        )
      : [];
  } catch {
    jobs = [];
  }
  return jobs;
}

function commit(next: Job[]) {
  jobs = next;
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {}
  for (const l of listeners) l();
}

const patch = (id: string, fields: Partial<Job>) => commit(load().map((j) => (j.id === id ? { ...j, ...fields } : j)));

export const getJobs = (): Job[] => load();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 저장이 끝날 때마다 (편집기가 checksum·충돌을 받는다) */
export function onResult(listener: (job: Job, result: JobResult) => void): () => void {
  resultListeners.add(listener);
  return () => resultListeners.delete(listener);
}

/** 이 글의 아직 안 끝난 저장 (편집기를 다시 열 때 그 내용으로 시작) */
export const pendingSave = (fileId: string): Job | undefined =>
  load()
    .filter((j) => j.op === "save" && j.fileId === fileId && j.state !== "failed")
    .at(-1);

type NewJob = Omit<Job, "id" | "at" | "state" | "chain" | "error">;

export function enqueue(input: NewJob) {
  const list = load();
  writeDraft(input.draftKey, null);
  if (input.op === "save") {
    const same = list.filter((j) => j.op === "save" && j.fileId === input.fileId);
    const waiting = same.find((j) => j.state === "waiting");
    if (waiting) {
      // 아직 안 보낸 저장이 있으면 내용만 새것으로
      patch(waiting.id, { text: input.text, force: waiting.force || input.force, at: Date.now() });
      return void kick();
    }
    const sending = same.some((j) => j.state === "sending");
    const rest = list.filter((j) => !(j.op === "save" && j.fileId === input.fileId && j.state === "failed"));
    commit([...rest, { ...input, id: crypto.randomUUID(), at: Date.now(), state: "waiting", chain: sending }]);
  } else {
    commit([...list, { ...input, id: crypto.randomUUID(), at: Date.now(), state: "waiting" }]);
  }
  void kick();
}

/** 실패한 것을 다시 보내기 */
export function retry(id: string) {
  const job = load().find((j) => j.id === id);
  if (!job) return;
  writeDraft(job.draftKey, null);
  patch(id, { state: "waiting", error: undefined });
  void kick();
}

/** 실패한 것을 그만두기 (내용은 임시본에 남아 있음) */
export function dismiss(id: string) {
  commit(load().filter((j) => j.id !== id));
}

let running = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** 한 번에 묶어 보내는 저장 수·글자 수 */
const BATCH_JOBS = 10;
const BATCH_CHARS = 800_000;

export async function kick() {
  if (running || typeof window === "undefined") return;
  running = true;
  clearTimeout(retryTimer);
  try {
    for (;;) {
      // 기다리는 것들을 묶는다: 같은 글은 하나만(다음 것은 앞 저장의 checksum이 필요), 앞 저장을 기다리는 것은 다음 번에
      const batch: Job[] = [];
      let chars = 0;
      const now = Date.now();
      let wait = 0;
      for (const j of load()) {
        if (j.state !== "waiting" || j.chain) continue;
        if (j.notBefore && j.notBefore > now) {
          wait = Math.max(wait, j.notBefore - now);
          continue;
        }
        if (j.op === "save" && batch.some((b) => b.op === "save" && b.fileId === j.fileId)) continue;
        if (batch.length && (batch.length >= BATCH_JOBS || chars + j.text.length > BATCH_CHARS)) break;
        batch.push(j);
        chars += j.text.length;
      }
      if (!batch.length) {
        if (wait) retryTimer = setTimeout(() => void kick(), wait + 50);
        break;
      }
      const ids = new Set(batch.map((j) => j.id));
      commit(load().map((j) => (ids.has(j.id) ? { ...j, state: "sending" as const, sentAt: now, notBefore: undefined } : j)));
      let results: JobResult[];
      try {
        results = await send(batch);
      } catch {
        // 인터넷이 끊겼거나 서버가 잠깐 안 됨(창을 새로 불러와 요청이 끊긴 경우도): 서버가 이미 받았을 수 있어
        // 20초 뒤에 다시 보낸다 (그사이 서버 쪽이 끝났으면 '방금 만든 같은 글'로 알아보고 두 번 만들지 않는다)
        commit(load().map((j) => (ids.has(j.id) ? { ...j, state: "waiting" as const, notBefore: now + RESEND_AFTER_MS } : j)));
        retryTimer = setTimeout(() => void kick(), RESEND_AFTER_MS + 50);
        break;
      }
      batch.forEach((job, i) => finish(job, results[i] ?? { ok: false, error: "서버가 결과를 돌려주지 않았습니다." }));
    }
  } finally {
    running = false;
  }
}

const bodyOf = (job: Job) =>
  job.op === "save"
    ? { op: "save", rootId: job.rootId, fileId: job.fileId, checksum: job.checksum, text: job.text, force: job.force }
    : {
        op: "create",
        rootId: job.rootId,
        folderId: job.folderId,
        name: job.name,
        text: job.text,
        subfolder: job.subfolder,
        autoName: job.autoName,
      };

async function send(batch: Job[]): Promise<JobResult[]> {
  const res = await fetch("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobs: batch.map(bodyOf) }),
  });
  if (res.status >= 500 || !res.headers.get("content-type")?.includes("json")) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as { results?: JobResult[] } & JobResult;
  // 묶음을 못 받는 옛 서버면 한 덩어리 결과
  return json.results ?? batch.map(() => json);
}

function finish(job: Job, result: JobResult) {
  const rest = load().filter((j) => j.id !== job.id);
  if (result.ok) {
    // 같은 글의 다음 저장은 방금 받은 checksum 기준으로
    commit(
      rest.map((j) =>
        j.chain && j.op === "save" && j.fileId === job.fileId ? { ...j, chain: false, checksum: result.checksum } : j,
      ),
    );
  } else {
    // 같은 글의 다음 저장이 기다리고 있으면 그 (더 새) 내용으로 합쳐 하나만 실패로 남긴다
    const next = rest.find((j) => j.chain && j.op === "save" && j.fileId === job.fileId);
    const failed: Job = { ...job, text: next?.text ?? job.text, state: "failed", error: result.error };
    // 내용은 임시본으로 돌려놓아, 그 글을 다시 열면 복원할 수 있다
    writeDraft(job.draftKey, { text: failed.text, name: job.name, at: Date.now() });
    commit([...rest.filter((j) => j !== next), failed]);
  }
  for (const l of resultListeners) l(job, result);
}
