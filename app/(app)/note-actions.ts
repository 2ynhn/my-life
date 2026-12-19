"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  DriveError,
  checkNoteName,
  createFile,
  recentSameNote,
  createFolder,
  fileChecksum,
  getIndex,
  hrefFor,
  invalidateIndex,
  loadTemplate,
  ME_FILE,
  ME_FOLDER,
  meFile,
  meFolder,
  setRestricted,
  ownTemplateFile,
  templatesFolder,
  readNote,
  renameFile,
  trashFile,
  uniqueName,
  updateFile,
  type DriveIndex,
  type FileEntry,
  type FolderEntry,
} from "@/lib/drive";
import { FEATURES, featureByName } from "@/lib/features";
import { ME_TEMPLATE, TEMPLATE_FOLDER, isTemplateFile } from "@/lib/templates";
import { titleSnippet } from "@/lib/note-name";
import { loadLibrary, markWritten, myLibrary } from "@/lib/library";
import { getUser } from "@/lib/session";

// 모든 쓰기는 로그인한 사람 본인의 토큰으로 Drive에 요청한다 → 권한은 Drive가 최종 판단.
// 앱은 Drive가 알려 준 capabilities로 먼저 걸러서 알기 쉬운 오류를 돌려줄 뿐이다.
// 운영 환경에서는 던진 오류 메시지가 숨겨지므로, 실패는 값으로 돌려준다.

export type ActionResult = { ok: true; href: string } | { ok: false; error: string };
export type SaveResult =
  | { ok: true; checksum: string }
  | { ok: false; error: string; conflict?: { text: string; checksum: string } };

const MAX_TEXT = 900_000; // 서버 액션 요청 한도(1MB) 아래로
const NO_PERMISSION = "이 일기장에서 이 작업을 할 권한이 없습니다. (Drive 공유 권한 확인)";

async function libraryIndex(rootId: unknown): Promise<DriveIndex | string> {
  const user = await getUser();
  if (!user) return "로그인이 필요합니다.";
  if (typeof rootId !== "string") return "일기장을 찾을 수 없습니다.";
  const loaded = await loadLibrary(user, rootId);
  if (loaded.kind === "missing") return "일기장을 찾을 수 없습니다.";
  if (loaded.kind === "problem") return loaded.problem;
  return loaded.index;
}

function noteById(index: DriveIndex, id: unknown): FileEntry | null {
  const e = typeof id === "string" ? index.byId.get(id) : undefined;
  return e?.kind === "file" && e.isMarkdown ? e : null;
}

function folderById(index: DriveIndex, id: unknown): FolderEntry | null {
  const e = typeof id === "string" ? index.byId.get(id) : undefined;
  return e?.kind === "folder" ? e : null;
}

function failure(e: unknown): { ok: false; error: string } {
  console.error("[note-actions]", e);
  if (e instanceof DriveError && e.status === 403) return { ok: false, error: NO_PERMISSION };
  return { ok: false, error: e instanceof DriveError ? e.message : "저장 중 알 수 없는 오류가 났습니다." };
}

/** 같은 id로 다시 찾아서 주소를 만든다 (이름이 바뀌면 주소도 바뀜) */
async function freshHref(index: DriveIndex, id: string, fallback: string, justCreated = false): Promise<string> {
  // 방금 만든 파일은 보통 캐시 목록에 바로 들어가 있다 (lib/drive addToIndex). 없을 때만 Drive를 다시 읽는다
  const entry =
    (justCreated ? index.byId.get(id) : undefined) ?? (await getIndex(index.user, index.lib, { fresh: true })).byId.get(id);
  return entry ? hrefFor(entry) : fallback;
}

export async function saveNote(
  rootId: string,
  id: string,
  baseChecksum: string,
  text: string,
  force = false,
  /** 저장하고 목록으로 나갈 때: 화면들을 새로 그리게 한다 */
  leaving = false,
): Promise<SaveResult> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const file = noteById(index, id);
  if (!file) return { ok: false, error: "파일을 찾을 수 없습니다. 이름이 바뀌었거나 삭제되었을 수 있어요." };
  if (!file.can.edit) return { ok: false, error: NO_PERMISSION };
  if (typeof text !== "string" || text.length > MAX_TEXT) return { ok: false, error: "내용이 너무 깁니다." };

  try {
    if (!force) {
      const current = await fileChecksum(index, file);
      if (current !== baseChecksum) {
        const latest = await readNote(index, file);
        return {
          ok: false,
          error: "편집하는 동안 다른 곳에서 이 파일이 바뀌었습니다.",
          conflict: { text: latest.text, checksum: latest.checksum },
        };
      }
    }
    const checksum = await updateFile(index, file, text);
    // 페이지를 다시 그리지 않는다: 편집기가 새로 만들어지면 커서·되돌리기 기록이 사라진다.
    // 목록 캐시는 updateFile이 이 글만 고쳐 둔다.
    await markWritten();
    if (leaving) revalidatePath("/", "layout");
    return { ok: true, checksum };
  } catch (e) {
    return failure(e);
  }
}

/** subfolder: 없으면 만들고 그 안에 저장 (오늘 일기 쓰기의 연도 폴더, 숫자 4자리만) */
export async function createNote(
  rootId: string,
  folderId: string,
  rawName: string,
  text: string,
  subfolder?: string,
  /** 이름을 앱이 자동으로 지었으면 겹칠 때 -2, -3 … 을 붙인다 (직접 지은 이름은 겹치면 알려 줌) */
  autoName = false,
): Promise<ActionResult> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const folder = folderById(index, folderId);
  if (!folder) return { ok: false, error: "폴더를 찾을 수 없습니다." };
  if (!folder.can.addChildren) return { ok: false, error: NO_PERMISSION };
  if (typeof text !== "string" || text.length > MAX_TEXT) return { ok: false, error: "내용이 너무 깁니다." };
  if (subfolder !== undefined && (typeof subfolder !== "string" || !/^\d{4}$/.test(subfolder)))
    return { ok: false, error: "잘못된 폴더 이름입니다." };

  let target = folder;
  let needFolder = false;
  if (subfolder) {
    const existing = folder.children.find((c): c is FolderEntry => c.kind === "folder" && c.name === subfolder);
    if (existing) target = existing;
    else needFolder = true;
  }
  // 이름 검사를 먼저 해서, 실패할 때 빈 폴더만 남는 일이 없게 한다 (새 폴더는 비어 있으니 겹칠 이름도 없다)
  const into = needFolder ? { ...folder, children: [] } : target;
  const base = String(rawName ?? "").trim().replace(/\.md$/i, "").trim();
  // 같은 저장이 두 번 온 것이면(저장 중에 앱을 닫았다 열어 대기열이 다시 보냄 등) 새로 만들지 않고 방금 만든 글로.
  // 이름 검사보다 먼저 (첫 저장이 이미 목록에 있으면 '같은 이름이 있다'로 실패하지 않게)
  if (!needFolder && base) {
    const same = await recentSameNote(index, target.id, base, text).catch(() => null);
    if (same) return { ok: true, href: await freshHref(index, same, hrefFor(folder), true) };
  }
  const checked = checkNoteName(autoName === true && base ? uniqueName(into, base, ".md") : base, into);
  if ("error" in checked) return { ok: false, error: checked.error };

  try {
    if (needFolder) {
      const newId = await createFolder(index, folder, subfolder!);
      target = { ...folder, id: newId, name: subfolder!, children: [] };
    }
    const id = await createFile(index, target, checked.name, text);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: await freshHref(index, id, hrefFor(folder), true) };
  } catch (e) {
    return failure(e);
  }
}

export async function renameNote(rootId: string, id: string, rawName: string): Promise<ActionResult> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const file = noteById(index, id);
  if (!file?.parent) return { ok: false, error: "파일을 찾을 수 없습니다." };
  if (!file.can.rename) return { ok: false, error: NO_PERMISSION };
  const checked = checkNoteName(String(rawName ?? ""), file.parent, file);
  if ("error" in checked) return { ok: false, error: checked.error };
  if (checked.name === file.name) return { ok: true, href: hrefFor(file) };

  try {
    const newId = await renameFile(index, file, checked.name);
    invalidateIndex(index);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: await freshHref(index, newId, hrefFor(file.parent)) };
  } catch (e) {
    return failure(e);
  }
}

export async function trashNote(rootId: string, id: string): Promise<ActionResult> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const file = noteById(index, id);
  if (!file?.parent) return { ok: false, error: "파일을 찾을 수 없습니다." };
  if (!file.can.trash) return { ok: false, error: NO_PERMISSION };

  try {
    await trashFile(index, file);
    invalidateIndex(index);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: hrefFor(file.parent) };
  } catch (e) {
    return failure(e);
  }
}

/** 첫 화면 '시작하기': 쓰임새 폴더(daily·purchase·travel·health)를 만들고 바로 새 글로 */
export async function startFeature(rootId: string, key: string): Promise<void> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") redirect("/");
  const feature = FEATURES.find((f) => f.key === key);
  const root = index.root;
  if (!feature || !root.can.addChildren) redirect(root.lib.base);
  const next = `${root.lib.base}/${encodeURIComponent(feature.folder)}?mode=new`;
  // 같은 이름 폴더가 이미 있으면(다른 기기에서 방금 만듦 등) 그대로 쓴다
  if (root.children.some((c) => c.kind === "folder" && c.name === feature.folder)) redirect(next);
  try {
    await createFolder(index, root, feature.folder);
  } catch (e) {
    console.error("[note-actions] startFeature", e);
    redirect(root.lib.base);
  }
  invalidateIndex(index);
  await markWritten();
  revalidatePath("/", "layout");
  redirect(next);
}

const kstNow = () => {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date()); // 2026-10-28 14:32
  return { date: parts.slice(0, 10), time: parts.slice(11, 16) };
};

/**
 * 빠른 한 줄 기록: 오늘 일기 끝에 '- 14:32 내용'을 붙인다.
 * 일기 폴더·오늘 일기가 없으면 만든다 (오늘 일기는 템플릿으로 시작, daily 폴더에 바로).
 * 예전처럼 연도 폴더 안에 오늘 일기가 있으면 거기에 붙인다.
 */
export async function quickNote(rootId: string, raw: string): Promise<ActionResult> {
  const line = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!line) return { ok: false, error: "내용을 입력하세요." };
  if (line.length > 2000) return { ok: false, error: "한 줄 기록은 2000자까지예요." };
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const { date, time } = kstNow();
  const entry = `- ${time} ${line}`;

  try {
    const root = index.root;
    let daily = root.children.find((c): c is FolderEntry => c.kind === "folder" && featureByName(c.name) === "diary");
    if (!daily) {
      if (!root.can.addChildren) return { ok: false, error: NO_PERMISSION };
      const id = await createFolder(index, root, "daily");
      daily = { ...root, id, name: "daily", parent: root, children: [] };
    }
    const target = daily;
    const notesIn = (f: FolderEntry): FileEntry[] =>
      f.children.flatMap((c) => (c.kind === "file" ? (c.isMarkdown && !isTemplateFile(c.name) ? [c] : []) : notesIn(c)));
    const notes = notesIn(daily);
    const today = notes.find((n) => n.name === `${date}.md`) ?? notes.find((n) => n.slug.startsWith(date));

    let id: string;
    if (today) {
      if (!today.can.edit) return { ok: false, error: NO_PERMISSION };
      const { text } = await readNote(index, today); // 저장 직전의 최신 내용에 붙인다
      await updateFile(index, today, `${text.replace(/\s*$/, "")}\n${entry}\n`);
      id = today.id;
    } else {
      if (!target.can.addChildren) return { ok: false, error: NO_PERMISSION };
      const template = (await loadTemplate(index, daily)).replaceAll("{{date}}", date).replaceAll("{{title}}", "");
      // 이름: 날짜 + 그 한 줄의 앞부분 (다른 글처럼 날짜와 제목)
      const name = uniqueName(target, `${date} ${titleSnippet(line)}`.trim(), ".md");
      id = await createFile(index, target, name, `${template.replace(/\s*$/, "")}\n\n${entry}\n`);
    }
    invalidateIndex(index);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: await freshHref(index, id, hrefFor(target)) };
  } catch (e) {
    return failure(e);
  }
}

/** 새 폴더: parentId 폴더 안에 만들고 그 폴더 주소를 돌려준다 */
export async function createFolderIn(rootId: string, parentId: string, rawName: string): Promise<ActionResult> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const parent = folderById(index, parentId);
  if (!parent) return { ok: false, error: "폴더를 찾을 수 없습니다." };
  if (!parent.can.addChildren) return { ok: false, error: NO_PERMISSION };
  const name = String(rawName ?? "").trim();
  if (!name) return { ok: false, error: "폴더 이름을 입력하세요." };
  if (name.length > 100) return { ok: false, error: "폴더 이름이 너무 깁니다." };
  if (/[\/\\\x00-\x1f]/.test(name) || name.startsWith(".")) return { ok: false, error: "폴더 이름에 / \\ 나 맨 앞 . 은 쓸 수 없습니다." };
  if (name.startsWith("_") || name.toLowerCase() === "attachments")
    return { ok: false, error: "_로 시작하는 이름과 attachments는 앱이 숨기는 폴더라 쓸 수 없어요." };
  if (parent.children.some((c) => c.name.toLowerCase() === name.toLowerCase()))
    return { ok: false, error: "같은 이름이 이미 있습니다." };

  try {
    const id = await createFolder(index, parent, name);
    invalidateIndex(index);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: await freshHref(index, id, `${hrefFor(parent)}/${encodeURIComponent(name)}`) };
  } catch (e) {
    return failure(e);
  }
}

/**
 * 이 폴더(의 최상위 폴더) 서식 _templates/<최상위 폴더 이름>.md 만들기: 지금 쓰는 서식 내용으로 시작한다.
 * 이미 있으면 그 파일 주소만. _templates 폴더가 없으면 만든다. 만들 수 있는지는 Drive 권한이 정한다.
 */
export async function createFolderTemplate(rootId: string, folderId: string): Promise<ActionResult> {
  const index = await libraryIndex(rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const folder = folderById(index, folderId);
  if (!folder || folder === index.root) return { ok: false, error: "폴더를 찾을 수 없습니다." };
  const existing = ownTemplateFile(index, folder);
  if (existing) return { ok: true, href: hrefFor(existing) };
  let top = folder;
  while (top.parent && top.parent !== index.root) top = top.parent;
  try {
    let templates = templatesFolder(index);
    if (!templates) {
      if (!index.root.can.addChildren) return { ok: false, error: NO_PERMISSION };
      const id = await createFolder(index, index.root, TEMPLATE_FOLDER);
      templates = { ...index.root, id, name: TEMPLATE_FOLDER, parent: index.root, children: [] };
    } else if (!templates.can.addChildren) return { ok: false, error: NO_PERMISSION };
    const text = await loadTemplate(index, folder);
    const id = await createFile(index, templates, `${top.name}.md`, text);
    invalidateIndex(index);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: await freshHref(index, id, hrefFor(folder)) };
  } catch (e) {
    return failure(e);
  }
}

/**
 * 나에 대해(_me/me.md) 열기: 없으면 _me 폴더를 Drive '접근 제한'으로 만들고 처음 내용으로 파일을 만든다.
 * 내 일기장에만. 접근 제한을 못 걸면 만들지 않는다 (공유받은 사람에게 보이면 안 되므로).
 */
export async function openAboutMe(): Promise<ActionResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "로그인이 필요합니다." };
  const mine = await myLibrary(user);
  if (mine.kind !== "ok") return { ok: false, error: "먼저 내 일기장을 만들거나 고르세요." };
  const index = await libraryIndex(mine.lib.rootId);
  if (typeof index === "string") return { ok: false, error: index };
  const existing = meFile(index);
  if (existing) {
    // 누군가 접근 제한을 껐으면 다시 켠다
    const dir = meFolder(index);
    if (dir && !dir.restricted) {
      try {
        await setRestricted(index, dir, true);
        invalidateIndex(index);
      } catch (e) {
        return failure(e);
      }
    }
    return { ok: true, href: hrefFor(existing) };
  }
  if (!index.root.can.addChildren) return { ok: false, error: NO_PERMISSION };
  try {
    let folder = meFolder(index);
    if (!folder) {
      const id = await createFolder(index, index.root, ME_FOLDER);
      folder = { ...index.root, id, name: ME_FOLDER, parent: index.root, children: [] };
    }
    await setRestricted(index, folder, true);
    const id = await createFile(index, folder, ME_FILE, ME_TEMPLATE);
    invalidateIndex(index);
    await markWritten();
    revalidatePath("/", "layout");
    return { ok: true, href: await freshHref(index, id, "/settings") };
  } catch (e) {
    return failure(e);
  }
}
