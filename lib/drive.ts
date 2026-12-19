import "server-only";
import { featureByName } from "@/lib/features";
import { kindOfTemplate, type TemplateFile } from "@/lib/template-types";
import { BUILTIN_TEMPLATES, DEFAULT_TEMPLATE, TEMPLATE_FOLDER, isTemplateFile } from "@/lib/templates";
import { createHash } from "node:crypto";
import { API, DriveError, driveFetch, isNotFound, type DriveUser } from "@/lib/google";
import type { LinkResolver, LinkTable } from "@/lib/markdown";

export { DriveError, ReauthError, type DriveUser } from "@/lib/google";

// 일기장(library) = 누군가의 Drive에 있는 my-life 폴더 하나.
// 누가 무엇을 읽고 쓸 수 있는지는 전부 Drive 권한이 정한다: 모든 호출은 로그인한 사람 본인의 토큰으로 하고,
// 앱은 Drive가 알려 주는 capabilities(편집 가능 여부 등)로 버튼을 보여 줄지만 정한다.

const FOLDER_MIME = "application/vnd.google-apps.folder";
const MD_MIME = "text/markdown; charset=UTF-8";
export const LIBRARY_NAME = "my-life";
/** 이 간격마다 Drive 변경 목록으로 바뀐 게 있는지만 확인한다 (싸다) */
const CHECK_MS = 30 * 1000;
/** 변경 목록에 안 잡히는 것(상속 권한 변화 등)에 대비해 이 시간이 지나면 통째로 다시 읽는다 */
const MAX_AGE_MS = 15 * 60 * 1000;

const CAP_FIELDS = "capabilities(canEdit,canAddChildren,canListChildren,canRename,canTrash)";
const ITEM_FIELDS = `id,name,mimeType,modifiedTime,size,inheritedPermissionsDisabled,appProperties,${CAP_FIELDS}`;

type RawCaps = {
  canEdit?: boolean;
  canAddChildren?: boolean;
  canListChildren?: boolean;
  canRename?: boolean;
  canTrash?: boolean;
};
type RawItem = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: string;
  inheritedPermissionsDisabled?: boolean;
  /** 이 앱이 사진에 붙여 둔 정보: 찍은 위치·시각 (올릴 때 원본 EXIF에서 읽음) */
  appProperties?: Record<string, string>;
  capabilities?: RawCaps;
};

export type Caps = { edit: boolean; addChildren: boolean; listChildren: boolean; rename: boolean; trash: boolean };
const caps = (c: RawCaps = {}): Caps => ({
  edit: !!c.canEdit,
  addChildren: !!c.canAddChildren,
  listChildren: c.canListChildren !== false,
  rename: !!c.canRename,
  trash: !!c.canTrash,
});

const md5 = (buf: Uint8Array) => createHash("md5").update(buf).digest("hex");
const fileApi = (id: string) => `${API.drive}/files/${encodeURIComponent(id)}`;
const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

// ───────────── 일기장 찾기 ─────────────

export type Library = {
  rootId: string;
  name: string;
  ownedByMe: boolean;
  ownerName: string;
  ownerEmail: string;
  /** 소유자이거나 공유 권한이 있으면 게스트를 초대할 수 있다 */
  canShare: boolean;
  /** 이 일기장 안의 페이지 주소 앞부분: /d/<rootId> */
  base: string;
};

export const libraryBase = (rootId: string) => `/d/${encodeURIComponent(rootId)}`;

type RawLibrary = {
  id: string;
  name: string;
  mimeType: string;
  trashed?: boolean;
  ownedByMe?: boolean;
  owners?: { displayName?: string; emailAddress?: string }[];
  capabilities?: { canShare?: boolean };
  modifiedTime?: string;
};
const LIB_FIELDS = "id,name,mimeType,trashed,ownedByMe,modifiedTime,owners(displayName,emailAddress),capabilities(canShare)";

const toLibrary = (f: RawLibrary): Library => ({
  rootId: f.id,
  name: f.name,
  ownedByMe: !!f.ownedByMe,
  ownerName: f.owners?.[0]?.displayName ?? f.owners?.[0]?.emailAddress ?? "",
  ownerEmail: f.owners?.[0]?.emailAddress ?? "",
  canShare: !!f.capabilities?.canShare,
  base: libraryBase(f.id),
});

/** 이 사람이 열 수 있는 폴더면 일기장 정보, 아니면 null (Drive가 판단) */
export async function openLibrary(user: DriveUser, rootId: string): Promise<Library | null> {
  try {
    const res = await driveFetch(user, `${fileApi(rootId)}?fields=${LIB_FIELDS}`);
    const f = (await res.json()) as RawLibrary;
    return f.mimeType === FOLDER_MIME && !f.trashed ? toLibrary(f) : null;
  } catch (e) {
    if (isNotFound(e) || (e instanceof DriveError && e.status === 400)) return null;
    throw e;
  }
}

async function searchFolders(user: DriveUser, query: string): Promise<Library[]> {
  const params = new URLSearchParams({ q: query, fields: `files(${LIB_FIELDS})`, pageSize: "50", orderBy: "modifiedTime desc" });
  const res = await driveFetch(user, `${API.drive}/files?${params}`);
  return ((await res.json()) as { files: RawLibrary[] }).files.map(toLibrary);
}

/** 내 Drive에 있는 my-life 폴더들 */
export const findMyLibraries = (user: DriveUser) =>
  searchFolders(user, `name = '${LIBRARY_NAME}' and mimeType = '${FOLDER_MIME}' and 'me' in owners and trashed = false`);

/** 나에게 공유된 my-life 폴더들 (Drive 공유 = 초대) */
export const sharedLibraries = (user: DriveUser) =>
  searchFolders(user, `sharedWithMe = true and name = '${LIBRARY_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`);

/** 내 Drive 맨 위에 my-life 폴더를 만든다 */
export async function createMyLibrary(user: DriveUser): Promise<string> {
  const res = await driveFetch(user, `${API.drive}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: LIBRARY_NAME, mimeType: FOLDER_MIME }),
  });
  return ((await res.json()) as { id: string }).id;
}

// ───────────── 인덱스 ─────────────

type BaseEntry = {
  id: string;
  name: string;
  /** URL 경로 조각. .md 확장자는 떼고, 같은 폴더에 이름이 겹치면 id 일부를 붙인다 */
  slug: string;
  slugPath: string[];
  modifiedTime: string;
  parent: FolderEntry | null;
  lib: Library;
  /** 이 사람이 이 항목에 대해 할 수 있는 일 (Drive capabilities) */
  can: Caps;
};
export type FolderEntry = BaseEntry & {
  kind: "folder";
  children: Entry[];
  /** Drive '접근 제한'(상위 공유를 상속하지 않음)이 켜진 폴더 */
  restricted: boolean;
  /** 예전 앱 규칙의 .private 표시 파일이 남아 있는 폴더 (Drive 제한으로 옮기라고 안내) */
  legacyPrivate: boolean;
};
/** 사진을 찍은 위치·시각 (taken: "2025-05-04 13:22", 찍은 곳 시각) */
export type PhotoInfo = { lat?: number; lng?: number; taken?: string };
export type FileEntry = BaseEntry & { kind: "file"; mimeType: string; size: number; isMarkdown: boolean; photo?: PhotoInfo };

function photoOf(props?: Record<string, string>): PhotoInfo | undefined {
  if (!props) return undefined;
  const lat = Number(props.lat);
  const lng = Number(props.lng);
  const geo = props.lat && props.lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : {};
  const taken = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(props.taken ?? "") ? props.taken : undefined;
  return "lat" in geo || taken ? { ...geo, taken } : undefined;
}

/** 올리는 사진에 붙일 정보 (Drive appProperties: 값은 글자) */
export function photoProps(p: PhotoInfo): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.lat !== undefined && p.lng !== undefined) {
    out.lat = p.lat.toFixed(6);
    out.lng = p.lng.toFixed(6);
  }
  if (p.taken) out.taken = p.taken;
  return out;
}
export type Entry = FolderEntry | FileEntry;

export type DriveIndex = {
  lib: Library;
  user: DriveUser;
  root: FolderEntry;
  byId: Map<string, Entry>;
  builtAt: number;
  /** 마지막으로 Drive 변경 목록을 확인한 시각과 그 위치(page token) */
  checkedAt: number;
  changeToken: string | null;
};

const isHidden = (name: string) => name.startsWith(".");
const isLegacyPrivateMarker = (item: RawItem) => item.mimeType !== FOLDER_MIME && /^\.private(\.|$)/i.test(item.name);
const isMarkdownName = (name: string) => name.toLowerCase().endsWith(".md");

async function listChildren(user: DriveUser, folderId: string): Promise<RawItem[]> {
  const items: RawItem[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${q(folderId)}' in parents and trashed = false`,
      fields: `nextPageToken, files(${ITEM_FIELDS})`,
      pageSize: "1000",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await driveFetch(user, `${API.drive}/files?${params}`);
    const json = (await res.json()) as { files: RawItem[]; nextPageToken?: string };
    items.push(...json.files);
    pageToken = json.nextPageToken;
  } while (pageToken);
  return items;
}

function assignSlugs(folder: FolderEntry) {
  const seen = new Map<string, number>();
  for (const child of folder.children) {
    const key = child.slug.toLowerCase();
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const child of folder.children) {
    if ((seen.get(child.slug.toLowerCase()) ?? 0) > 1) child.slug = `${child.slug}~${child.id.slice(-6)}`;
    child.slugPath = [...folder.slugPath, child.slug];
  }
}

/** 폴더 먼저. 숫자로 시작하는 이름(연도·날짜)은 최신이 위로, 나머지는 가나다순 */
function compareEntries(a: Entry, b: Entry): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  const aDated = /^\d/.test(a.name);
  const bDated = /^\d/.test(b.name);
  if (aDated !== bDated) return aDated ? -1 : 1;
  return aDated ? b.name.localeCompare(a.name, "ko") : a.name.localeCompare(b.name, "ko");
}

async function startPageToken(user: DriveUser): Promise<string | null> {
  try {
    const res = await driveFetch(user, `${API.drive}/changes/startPageToken?fields=startPageToken`);
    return ((await res.json()) as { startPageToken: string }).startPageToken;
  } catch (e) {
    console.error("[drive] startPageToken", e);
    return null; // 없으면 예전처럼 시간이 지나면 통째로 다시 읽는다
  }
}

async function buildIndex(user: DriveUser, lib: Library): Promise<DriveIndex> {
  // 목록을 읽기 '전'의 위치를 기억해야, 읽는 도중 바뀐 것도 다음 확인 때 잡힌다
  const changeToken = await startPageToken(user);
  const rootMeta = (await (
    await driveFetch(user, `${fileApi(lib.rootId)}?fields=${ITEM_FIELDS}`)
  ).json()) as RawItem;
  const root: FolderEntry = {
    kind: "folder",
    id: lib.rootId,
    name: lib.name,
    slug: "",
    slugPath: [],
    modifiedTime: rootMeta.modifiedTime,
    parent: null,
    lib,
    can: caps(rootMeta.capabilities),
    restricted: false,
    legacyPrivate: false,
    children: [],
  };
  const byId = new Map<string, Entry>([[root.id, root]]);

  // 폴더 단위 너비우선 탐색. 목록을 볼 수 없는 폴더(접근 제한)는 들어가지 않는다
  let level: FolderEntry[] = [root];
  while (level.length) {
    const lists = await Promise.all(level.map((f) => listChildren(user, f.id)));
    const next: FolderEntry[] = [];
    level.forEach((folder, i) => {
      folder.legacyPrivate = lists[i].some(isLegacyPrivateMarker);
      for (const item of lists[i]) {
        if (isHidden(item.name)) continue;
        const base = {
          id: item.id,
          name: item.name,
          modifiedTime: item.modifiedTime,
          parent: folder,
          slugPath: [],
          lib,
          can: caps(item.capabilities),
        };
        let entry: Entry;
        if (item.mimeType === FOLDER_MIME) {
          entry = {
            ...base,
            kind: "folder",
            slug: item.name,
            children: [],
            restricted: !!item.inheritedPermissionsDisabled,
            legacyPrivate: false,
          };
          if (entry.can.listChildren) next.push(entry);
        } else {
          const md = isMarkdownName(item.name);
          entry = {
            ...base,
            kind: "file",
            slug: md ? item.name.slice(0, -3) : item.name,
            mimeType: item.mimeType,
            size: Number(item.size ?? 0),
            isMarkdown: md,
            photo: md ? undefined : photoOf(item.appProperties),
          };
        }
        folder.children.push(entry);
        byId.set(entry.id, entry);
      }
      folder.children.sort(compareEntries);
      assignSlugs(folder);
    });
    level = next;
  }

  const now = Date.now();
  return { lib, user, root, byId, builtAt: now, checkedAt: now, changeToken };
}

type RawChange = { fileId: string; removed?: boolean; file?: RawItem & { trashed?: boolean; parents?: string[] } };

const sameCaps = (a: Caps, b: Caps) =>
  a.edit === b.edit && a.addChildren === b.addChildren && a.listChildren === b.listChildren && a.rename === b.rename && a.trash === b.trash;

/**
 * 마지막 확인 이후 Drive 변경 목록을 훑는다.
 * - 이 일기장과 상관없는 변경만 있으면 그대로 쓴다
 * - 글 내용만 바뀐 경우(수정 시각·크기)는 그 자리에서 고친다
 * - 새 파일·이름 변경·이동·삭제·권한 변화처럼 구조가 바뀌면 false → 통째로 다시 읽기
 */
async function catchUp(index: DriveIndex): Promise<boolean> {
  if (!index.changeToken) return false;
  const changes: RawChange[] = [];
  let pageToken: string | undefined = index.changeToken;
  let newToken = index.changeToken;
  while (pageToken) {
    const params = new URLSearchParams({
      pageToken,
      pageSize: "1000",
      includeRemoved: "true",
      fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${ITEM_FIELDS},trashed,parents))`,
    });
    const res = await driveFetch(index.user, `${API.drive}/changes?${params}`);
    const json = (await res.json()) as { changes: RawChange[]; nextPageToken?: string; newStartPageToken?: string };
    changes.push(...json.changes);
    pageToken = json.nextPageToken;
    if (json.newStartPageToken) newToken = json.newStartPageToken;
  }

  const patches: (() => void)[] = [];
  for (const c of changes) {
    const known = index.byId.get(c.fileId);
    const intoKnownFolder = c.file?.parents?.some((p) => index.byId.get(p)?.kind === "folder");
    if (!known && !intoKnownFolder) continue; // 이 일기장과 상관없음
    if (!known || c.removed || !c.file || c.file.trashed) return false;
    if (c.file.name !== known.name) return false;
    if (known.parent && !c.file.parents?.includes(known.parent.id)) return false;
    const can = caps(c.file.capabilities);
    if (known.kind === "folder") {
      // 폴더 권한·접근 제한이 바뀌면 하위 전체가 달라질 수 있다
      if (!sameCaps(known.can, can) || !!c.file.inheritedPermissionsDisabled !== known.restricted) return false;
      continue;
    }
    const file = c.file;
    patches.push(() => {
      known.modifiedTime = file.modifiedTime;
      known.can = can;
      if (known.kind === "file") known.size = Number(file.size ?? known.size);
    });
  }
  for (const patch of patches) patch();
  index.changeToken = newToken;
  index.checkedAt = Date.now();
  return true;
}

// 사람마다·일기장마다 따로 캐시한다. 같은 폴더라도 사람마다 Drive 권한이 달라 보이는 내용이 다르기 때문
const indexes = new Map<string, { index?: DriveIndex; building?: Promise<DriveIndex>; checking?: Promise<boolean> }>();
const cacheKey = (user: DriveUser, rootId: string) => `${user.email.toLowerCase()}\n${rootId}`;
const MAX_CACHED = 100;

export async function getIndex(
  user: DriveUser,
  lib: Library,
  options: { fresh?: boolean; since?: number } = {},
): Promise<DriveIndex> {
  const key = cacheKey(user, lib.rootId);
  const slot = indexes.get(key) ?? {};
  const cached = slot.index;
  if (!options.fresh && cached && !slot.building) {
    const now = Date.now();
    // since: 이 사람이 마지막으로 쓴 시각. 그보다 전에 확인한 목록이면 30초가 안 됐어도 변경을 확인한다
    if (now - cached.checkedAt < CHECK_MS && !(options.since && cached.checkedAt < options.since)) return cached;
    if (now - cached.builtAt < MAX_AGE_MS) {
      // 동시에 여러 요청이 와도 변경 확인은 한 번만
      slot.checking ??= catchUp(cached)
        .catch((e) => {
          console.error("[drive] changes", e);
          return false;
        })
        .finally(() => (slot.checking = undefined));
      if (await slot.checking) return cached;
    }
  }
  // fresh: 진행 중인 읽기는 이 요청(방금 쓴 것) 전에 시작했을 수 있으니 기다리지 않고 새로 읽는다
  if (options.fresh || !slot.building) {
    const building: Promise<DriveIndex> = buildIndex(user, lib)
      .then((idx) => {
        // 뒤에 시작한 읽기가 있으면 그 결과가 맞다 (늦게 끝난 옛 읽기가 덮지 않게)
        if (slot.building === building || !slot.index) slot.index = idx;
        return idx;
      })
      .finally(() => {
        if (slot.building === building) slot.building = undefined;
      });
    slot.building = building;
  }
  indexes.delete(key); // 최근 쓴 것이 뒤로 가게 (오래된 것부터 지운다)
  indexes.set(key, slot);
  if (indexes.size > MAX_CACHED) indexes.delete(indexes.keys().next().value!);
  return slot.building;
}

/** 쓰기 직후: 이 사람의 이 일기장 목록을 다음에 다시 읽게 한다 */
export function invalidateIndex(index: { user: DriveUser; lib: Library }) {
  indexes.delete(cacheKey(index.user, index.lib.rootId));
}

export function resolveSlugPath(index: DriveIndex, slugs: string[]): Entry | null {
  let current: Entry = index.root;
  for (const slug of slugs) {
    if (current.kind !== "folder") return null;
    const next: Entry | undefined = current.children.find((c) => c.slug === slug);
    if (!next) return null;
    current = next;
  }
  return current;
}

// ───────────── 링크·첨부 ─────────────

/**
 * 옵시디언식 첨부 찾기: 노트가 있는 폴더부터 위로 올라가며
 * 같은 폴더 → 그 폴더의 attachments 하위 폴더 순서로 이름을 찾는다.
 */
export function findAttachment(from: FolderEntry, name: string): FileEntry | null {
  const target = name.toLowerCase();
  const match = (folder: FolderEntry) =>
    folder.children.find((c): c is FileEntry => c.kind === "file" && c.name.toLowerCase() === target);
  for (let folder: FolderEntry | null = from; folder; folder = folder.parent) {
    const direct = match(folder);
    if (direct) return direct;
    for (const child of folder.children) {
      if (child.kind === "folder" && child.name.toLowerCase() === "attachments") {
        const found = match(child);
        if (found) return found;
      }
    }
  }
  // 위쪽에 없으면 일기장 전체에서 이름으로 (옵시디언처럼). 예: 여행 사진으로 쓴 일기
  for (let root: FolderEntry = from; ; root = root.parent!) {
    if (!root.parent) return searchAll(root, target);
  }
}

function searchAll(folder: FolderEntry, target: string): FileEntry | null {
  for (const c of folder.children) {
    if (c.kind === "file" && c.name.toLowerCase() === target) return c;
    if (c.kind === "folder") {
      const found = searchAll(c, target);
      if (found) return found;
    }
  }
  return null;
}

/** [[노트 이름]] 링크용: 이름(확장자 제외)이 같은 첫 번째 md 파일 */
export function findNoteByName(index: DriveIndex, name: string): FileEntry | null {
  const target = name.toLowerCase().replace(/\.md$/, "");
  for (const entry of index.byId.values()) {
    if (entry.kind === "file" && entry.isMarkdown && entry.slug.toLowerCase() === target) return entry;
  }
  return null;
}

/** 첨부 주소에 일기장 id를 넣어, 서버가 그 사람의 그 일기장 안에 있는 파일인지 확인할 수 있게 한다 */
export const fileUrl = (file: FileEntry) =>
  `/api/file/${encodeURIComponent(file.lib.rootId)}/${encodeURIComponent(file.id)}`;

export function linkResolver(index: DriveIndex, folder: FolderEntry): LinkResolver {
  return {
    attachment(name) {
      const file = findAttachment(folder, name);
      return file && !file.isMarkdown ? fileUrl(file) : null;
    },
    note(name) {
      const note = findNoteByName(index, name);
      return note ? hrefFor(note) : null;
    },
  };
}

/** 편집기 미리보기용: 이 폴더에서 보이는 첨부와 전체 노트 링크를 표로 만들어 넘긴다 */
export function linkTable(index: DriveIndex, folder: FolderEntry): LinkTable {
  const attachments: Record<string, string> = {};
  const add = (f: FolderEntry) => {
    for (const c of f.children) {
      if (c.kind === "file" && !c.isMarkdown) attachments[c.name.toLowerCase()] ??= fileUrl(c);
    }
  };
  // findAttachment와 같은 순서: 가까운 폴더가 우선
  for (let f: FolderEntry | null = folder; f; f = f.parent) {
    add(f);
    for (const c of f.children) if (c.kind === "folder" && c.name.toLowerCase() === "attachments") add(c);
  }
  // 그다음 일기장 전체 (findAttachment처럼): 여행 사진으로 쓴 일기의 미리보기 등
  for (const e of index.byId.values()) {
    if (e.kind === "file" && !e.isMarkdown) attachments[e.name.toLowerCase()] ??= fileUrl(e);
  }
  const notes: Record<string, string> = {};
  for (const e of index.byId.values()) {
    if (e.kind === "file" && e.isMarkdown) notes[e.slug.toLowerCase()] ??= hrefFor(e);
  }
  return { attachments, notes };
}

// ───────────── 읽기 ─────────────

export function downloadFile(index: DriveIndex, file: FileEntry): Promise<Response> {
  return driveFetch(index.user, `${fileApi(file.id)}?alt=media`);
}

export async function readNote(index: DriveIndex, file: FileEntry): Promise<{ text: string; checksum: string }> {
  const res = await downloadFile(index, file);
  const buf = new Uint8Array(await res.arrayBuffer());
  const text = new TextDecoder().decode(buf);
  rememberText(index, file, text);
  return { text, checksum: md5(buf) };
}

// ───────────── 글 내용 기억 (검색용) ─────────────
// 검색할 때마다 모든 글을 내려받지 않도록 잠깐 기억한다. 사람별로 따로 두고(권한이 다를 수 있음),
// 수정 시각이 바뀌면 다시 읽는다. 서버 인스턴스 메모리에만 있고 디스크·DB에는 남지 않는다.

const texts = new Map<string, { modifiedTime: string; text: string }>();
let textChars = 0;
const MAX_TEXT_CHARS = 40_000_000;
const textKey = (index: DriveIndex, file: FileEntry) => `${index.user.email.toLowerCase()}\n${file.id}`;

export function rememberText(index: DriveIndex, file: FileEntry, text: string) {
  const key = textKey(index, file);
  const old = texts.get(key);
  if (old) textChars -= old.text.length;
  texts.delete(key);
  texts.set(key, { modifiedTime: file.modifiedTime, text });
  textChars += text.length;
  // 오래 안 쓴 것부터 버린다
  for (const [k, v] of texts) {
    if (textChars <= MAX_TEXT_CHARS) break;
    texts.delete(k);
    textChars -= v.text.length;
  }
}

/** 기억해 둔 최신 내용 (수정 시각이 다르면 없음) */
export function cachedText(index: DriveIndex, file: FileEntry): string | null {
  const hit = texts.get(textKey(index, file));
  return hit && hit.modifiedTime === file.modifiedTime ? hit.text : null;
}

/** 기억해 둔 내용(수정 시각이 같을 때)이 있으면 그것을, 없으면 내려받는다 — 템플릿·설정처럼 자주 읽는 파일용 */
export async function readText(index: DriveIndex, file: FileEntry): Promise<string> {
  return cachedText(index, file) ?? (await readNote(index, file)).text;
}

/** Drive 본문 검색 (단어 전체가 맞아야 찾음). 이 일기장 안의 md 파일 id만 돌려준다 */
export async function driveFullText(index: DriveIndex, term: string): Promise<Set<string>> {
  const params = new URLSearchParams({
    q: `fullText contains '${q(term)}' and trashed = false and mimeType != '${FOLDER_MIME}'`,
    fields: "files(id)",
    pageSize: "200",
  });
  const res = await driveFetch(index.user, `${API.drive}/files?${params}`);
  const ids = ((await res.json()) as { files: { id: string }[] }).files.map((f) => f.id);
  return new Set(ids.filter((id) => index.byId.get(id)?.kind === "file"));
}

// ───────────── 쓰기 (Drive가 권한을 확인한다) ─────────────

export async function fileChecksum(index: DriveIndex, file: FileEntry): Promise<string> {
  const res = await driveFetch(index.user, `${fileApi(file.id)}?fields=md5Checksum`);
  return ((await res.json()) as { md5Checksum: string }).md5Checksum;
}

export async function updateFile(index: DriveIndex, file: FileEntry, text: string): Promise<string> {
  texts.delete(textKey(index, file));
  const res = await driveFetch(
    index.user,
    `${API.upload}/files/${encodeURIComponent(file.id)}?uploadType=media&fields=md5Checksum,modifiedTime,size`,
    { method: "PATCH", headers: { "Content-Type": MD_MIME }, body: text },
  );
  const json = (await res.json()) as { md5Checksum: string; modifiedTime?: string; size?: string };
  // 목록 캐시를 버리지 않고 이 글만 고쳐 둔다 (다음 화면이 Drive 전체를 다시 읽지 않게)
  if (json.modifiedTime) {
    file.modifiedTime = json.modifiedTime;
    file.size = Number(json.size ?? file.size);
    rememberText(index, file, text);
  }
  return json.md5Checksum;
}

type Created = { id: string; modifiedTime?: string; capabilities?: RawCaps };

async function createRaw(
  user: DriveUser,
  parentId: string,
  name: string,
  content: string | Uint8Array,
  mimeType: string,
  appProperties?: Record<string, string>,
): Promise<Created> {
  const boundary = `my-life-${crypto.randomUUID()}`;
  const meta = JSON.stringify({ name, parents: [parentId], mimeType, ...(appProperties && Object.keys(appProperties).length ? { appProperties } : {}) });
  const contentType = mimeType === "text/markdown" ? MD_MIME : mimeType;
  // 이미지 같은 바이너리도 그대로 넣을 수 있게 Blob으로 이어 붙인다
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
    content as BlobPart,
    `\r\n--${boundary}--`,
  ]);
  const res = await driveFetch(user, `${API.upload}/files?uploadType=multipart&fields=id,modifiedTime,${CAP_FIELDS}`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  return (await res.json()) as Created;
}

/**
 * 만든 파일을 캐시된 목록에 바로 끼워 넣는다 (사진을 연달아 올리거나 글을 만들 때마다 Drive 전체를 다시 훑지 않게).
 * 캐시가 다르거나 폴더가 목록에 없으면(방금 만든 폴더 등) 그냥 무효화한다. 권한은 Drive가 돌려준 capabilities 그대로.
 */
function addToIndex(
  index: DriveIndex,
  folder: FolderEntry,
  created: Created,
  file: { name: string; mimeType: string; size: number; photo?: PhotoInfo },
): FileEntry | null {
  const cachedFolder = index.byId.get(folder.id);
  if (indexes.get(cacheKey(index.user, index.lib.rootId))?.index !== index || cachedFolder?.kind !== "folder" || !created.capabilities) {
    invalidateIndex(index);
    return null;
  }
  const md = isMarkdownName(file.name);
  const entry: FileEntry = {
    kind: "file",
    id: created.id,
    name: file.name,
    slug: md ? file.name.slice(0, -3) : file.name,
    slugPath: [],
    modifiedTime: created.modifiedTime ?? new Date().toISOString(),
    parent: cachedFolder,
    lib: index.lib,
    can: caps(created.capabilities),
    mimeType: file.mimeType,
    size: file.size,
    isMarkdown: md,
    photo: file.photo,
  };
  cachedFolder.children.push(entry);
  cachedFolder.children.sort(compareEntries);
  assignSlugs(cachedFolder);
  index.byId.set(entry.id, entry);
  return entry;
}

async function patchMeta(user: DriveUser, id: string, body: Record<string, unknown>) {
  await driveFetch(user, `${fileApi(id)}?fields=id`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * 같은 글을 두 번 만들지 않게: 이 폴더에 방금(10분 안) 같은 내용으로 만든 같은 이름(자동 이름이면 이름-2 …)의 글이 있으면 그 id.
 * (저장 중에 앱을 닫거나 화면을 새로 불러오면 대기열이 같은 저장을 다시 보낼 수 있다. 목록 캐시가 아니라 Drive에 바로 묻는다)
 */
export async function recentSameNote(index: DriveIndex, folderId: string, base: string, text: string): Promise<string | null> {
  const md5 = createHash("md5").update(text, "utf8").digest("hex");
  const params = new URLSearchParams({
    q: `'${q(folderId)}' in parents and trashed = false`,
    fields: "files(id,name,md5Checksum,modifiedTime)",
    pageSize: "1000",
  });
  const res = await driveFetch(index.user, `${API.drive}/files?${params}`);
  const files = ((await res.json()) as { files?: { id: string; name: string; md5Checksum?: string; modifiedTime?: string }[] }).files ?? [];
  const since = Date.now() - 10 * 60_000;
  const lower = base.toLowerCase();
  const hit = files.find((f) => {
    const n = f.name.toLowerCase();
    const sameName = n === `${lower}.md` || (n.startsWith(`${lower}-`) && /^-\d+\.md$/.test(n.slice(lower.length)));
    return sameName && f.md5Checksum === md5 && Date.parse(f.modifiedTime ?? "") > since;
  });
  return hit?.id ?? null;
}

export async function createFile(index: DriveIndex, folder: FolderEntry, name: string, text: string): Promise<string> {
  const created = await createRaw(index.user, folder.id, name, text, "text/markdown");
  const entry = addToIndex(index, folder, created, { name, mimeType: "text/markdown", size: new TextEncoder().encode(text).length });
  if (entry) rememberText(index, entry, text);
  return created.id;
}

export async function createFolder(index: DriveIndex, parent: FolderEntry, name: string): Promise<string> {
  const res = await driveFetch(index.user, `${API.drive}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, parents: [parent.id], mimeType: FOLDER_MIME }),
  });
  return ((await res.json()) as { id: string }).id;
}

export async function renameFile(index: DriveIndex, file: FileEntry, name: string): Promise<string> {
  await patchMeta(index.user, file.id, { name });
  return file.id;
}

export const trashFile = (index: DriveIndex, file: FileEntry) => patchMeta(index.user, file.id, { trashed: true });

/** Drive '접근 제한': 켜면 상위 폴더 공유가 이 폴더로 이어지지 않는다 (게스트에게 숨김) */
export const setRestricted = (index: DriveIndex, folder: FolderEntry, on: boolean) =>
  patchMeta(index.user, folder.id, { inheritedPermissionsDisabled: on });

/** 파일 이름 검사. 문제가 있으면 오류 메시지, 없으면 .md를 붙인 이름 */
export function checkNoteName(raw: string, folder: FolderEntry, self?: FileEntry): { name: string } | { error: string } {
  const base = raw.trim().replace(/\.md$/i, "").trim();
  if (!base) return { error: "파일 이름을 입력하세요." };
  if (base.length > 120) return { error: "파일 이름이 너무 깁니다." };
  if (/[\/\\\x00-\x1f]/.test(base) || base.startsWith(".")) return { error: "파일 이름에 / \\ 나 맨 앞 . 은 쓸 수 없습니다." };
  const name = `${base}.md`;
  // 폴더 서식 이름은 '서식' 버튼으로만 (글로 만들면 목록에서 사라진다). 서식 파일 자신의 이름은 그대로 둔다
  if (isTemplateFile(name) && !(self && isTemplateFile(self.name)))
    return { error: "_template은 폴더 서식 이름이라 글 이름으로 쓸 수 없어요. 폴더 화면의 '서식' 버튼을 쓰세요." };
  const taken = folder.children.some((c) => c !== self && c.name.toLowerCase() === name.toLowerCase());
  return taken ? { error: `이 폴더에 '${name}' 파일이 이미 있습니다.` } : { name };
}

// ───────────── 첨부 업로드 ─────────────

const ATTACHMENTS = "attachments";

/**
 * 노트 폴더에서 올라가며 가장 가까운 attachments 폴더를 찾는다 (findAttachment가 찾는 순서와 같음).
 * 없으면 최상위 분류 폴더(예: daily) 아래에 만든다.
 */
export async function attachmentFolderFor(index: DriveIndex, folder: FolderEntry): Promise<FolderEntry> {
  const find = (f: FolderEntry) =>
    f.children.find((c): c is FolderEntry => c.kind === "folder" && c.name.toLowerCase() === ATTACHMENTS);
  for (let f: FolderEntry | null = folder; f; f = f.parent) {
    if (f.name.toLowerCase() === ATTACHMENTS) return f;
    const found = find(f);
    if (found) return found;
  }
  let top = folder;
  while (top.parent && top.parent !== index.root) top = top.parent;
  const id = await createFolder(index, top, ATTACHMENTS);
  return {
    ...top,
    id,
    name: ATTACHMENTS,
    parent: top,
    children: [],
    slug: ATTACHMENTS,
    slugPath: [...top.slugPath, ATTACHMENTS],
    restricted: false,
    legacyPrivate: false,
  };
}

/** 폴더 안에서 겹치지 않는 이름: "이름.jpg" → "이름-2.jpg" … */
export function uniqueName(folder: FolderEntry, base: string, ext: string): string {
  const taken = new Set(folder.children.map((c) => c.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const name = `${i === 1 ? base : `${base}-${i}`}${ext}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/**
 * 업로드 후 캐시된 인덱스에 바로 끼워 넣는다. 사진 여러 장을 연달아 올릴 때마다
 * Drive 전체를 다시 훑지 않도록. (새로 만든 폴더라 인덱스에 없으면 그냥 무효화)
 */
export async function uploadFile(
  index: DriveIndex,
  folder: FolderEntry,
  name: string,
  bytes: Uint8Array,
  mimeType: string,
  photo?: PhotoInfo,
) {
  const created = await createRaw(index.user, folder.id, name, bytes, mimeType, photo ? photoProps(photo) : undefined);
  addToIndex(index, folder, created, { name, mimeType, size: bytes.length, photo });
  return created.id;
}

// ───────────── 공유 (Drive 공유 = 초대) ─────────────

export type Share = { id: string; email: string; name: string; role: "reader" | "commenter" | "writer" | "owner" | string };

export async function listShares(index: DriveIndex): Promise<Share[]> {
  const res = await driveFetch(
    index.user,
    `${fileApi(index.lib.rootId)}/permissions?fields=permissions(id,type,role,emailAddress,displayName,deleted)`,
  );
  const { permissions } = (await res.json()) as {
    permissions: { id: string; type: string; role: string; emailAddress?: string; displayName?: string; deleted?: boolean }[];
  };
  return permissions
    .filter((p) => p.type === "user" && p.role !== "owner" && !p.deleted)
    .map((p) => ({ id: p.id, email: p.emailAddress ?? "", name: p.displayName ?? "", role: p.role }));
}

/** 일기장 폴더를 이 사람과 공유한다. Drive가 초대 메일(앱 주소 포함)을 보낸다 */
export async function addShare(index: DriveIndex, email: string, role: "reader" | "writer", message: string) {
  const params = new URLSearchParams({ sendNotificationEmail: "true", emailMessage: message, fields: "id" });
  await driveFetch(index.user, `${fileApi(index.lib.rootId)}/permissions?${params}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "user", role, emailAddress: email }),
  });
}

export async function removeShare(index: DriveIndex, permissionId: string) {
  await driveFetch(index.user, `${fileApi(index.lib.rootId)}/permissions/${encodeURIComponent(permissionId)}`, {
    method: "DELETE",
  });
}

// ───────────── 템플릿 ─────────────

// 템플릿 글은 브라우저(기기 사본으로 새 글 열기)와 같이 쓰도록 lib/templates.ts에 있다
const topFolderOf = (index: DriveIndex, folder: FolderEntry) => {
  let top: FolderEntry = folder;
  while (top.parent && top.parent !== index.root) top = top.parent;
  return top;
};

/** 일기장의 _templates 폴더 (없으면 null) */
export function templatesFolder(index: DriveIndex): FolderEntry | null {
  return index.root.children.find((c): c is FolderEntry => c.kind === "folder" && c.name === TEMPLATE_FOLDER) ?? null;
}

/** _templates 안의 서식들 (유형 고르기용). 못 읽은 파일은 text: null */
export async function templateFiles(index: DriveIndex): Promise<TemplateFile[]> {
  const folder = templatesFolder(index);
  if (!folder) return [];
  const md = folder.children.filter((c): c is FileEntry => c.kind === "file" && c.isMarkdown);
  return Promise.all(md.map(async (f) => ({ stem: f.name.replace(/\.md$/i, ""), text: await readText(index, f).catch(() => null) })));
}

/** 유형이 정해진 폴더의 서식 파일 자리: _templates/<최상위 폴더 이름>.md (있으면 그 파일) */
export function ownTemplateFile(index: DriveIndex, folder: FolderEntry): FileEntry | null {
  const top = topFolderOf(index, folder);
  const t = templatesFolder(index);
  if (!t || top === index.root) return null;
  return t.children.find((c): c is FileEntry => c.kind === "file" && c.name.toLowerCase() === `${top.name}.md`.toLowerCase()) ?? null;
}

/** 최상위 폴더의 내장 서식: 폴더 이름으로 아는 쓰임새(purchase·구매·eat·음식 …) → 그 서식 */
function builtinFor(index: DriveIndex, top: FolderEntry): string {
  if (top === index.root) return DEFAULT_TEMPLATE;
  const byName = BUILTIN_TEMPLATES[top.name.toLowerCase()];
  if (byName) return byName;
  const feature = featureByName(top.name);
  const key = feature === "spending" ? "purchase" : feature === "diary" ? null : feature;
  return (key && BUILTIN_TEMPLATES[key]) || DEFAULT_TEMPLATE;
}

/** 새 글 서식: _templates/<최상위 폴더 이름>.md → 폴더 쓰임새의 내장 서식 → _templates/default.md → 기본 */
export async function loadTemplate(index: DriveIndex, folder: FolderEntry): Promise<string> {
  const top = topFolderOf(index, folder);
  const own = ownTemplateFile(index, folder);
  if (own) return readText(index, own);
  // 폴더 전용 내장 서식이 있으면 default.md보다 우선
  const builtin = builtinFor(index, top);
  if (builtin !== DEFAULT_TEMPLATE) return builtin;
  const fallback = templatesFolder(index)?.children.find((c): c is FileEntry => c.kind === "file" && c.name.toLowerCase() === "default.md");
  return fallback ? readText(index, fallback) : DEFAULT_TEMPLATE;
}

export type FolderKind = "spending" | "travel" | "health" | "food";

/**
 * 템플릿 모양으로 폴더 종류를 정한다 (폴더 이름이 아니라 템플릿 기준이라, 이름을 바꿔도 템플릿만 맞추면 된다)
 *  amount: → 지출 · places: → 여행 · weight/sleep/steps: → 건강
 */
export async function folderKind(index: DriveIndex, folder: FolderEntry): Promise<FolderKind | null> {
  if (folder === index.root) return null;
  try {
    return kindOfTemplate(await loadTemplate(index, folder));
  } catch {}
  return null;
}

export const isSpendingFolder = async (index: DriveIndex, folder: FolderEntry) =>
  (await folderKind(index, folder)) === "spending";

// ───────────── 앱 설정 파일 (내 일기장의 _settings) ─────────────
// _로 시작해 목록에 안 보인다. 비밀값은 넣기 전에 암호화한다 (lib/ai-settings.ts) — 공유받은 사람이 열어도 읽을 수 없게.

const SETTINGS_FOLDER = "_settings";

export async function readSettingsJson<T>(index: DriveIndex, name: string): Promise<T | null> {
  const folder = index.root.children.find(
    (c): c is FolderEntry => c.kind === "folder" && c.name === SETTINGS_FOLDER,
  );
  const file = folder?.children.find((c): c is FileEntry => c.kind === "file" && c.name === name);
  if (!file) return null;
  try {
    // 설정은 바꾼 즉시 다른 서버 인스턴스에서도 맞아야 해서 늘 새로 받는다 (작은 파일)
    return JSON.parse((await readNote(index, file)).text) as T;
  } catch {
    return null;
  }
}

export async function writeSettingsJson(index: DriveIndex, name: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data, null, 2) + "\n";
  const fresh = await getIndex(index.user, index.lib, { fresh: true });
  let folder = fresh.root.children.find((c): c is FolderEntry => c.kind === "folder" && c.name === SETTINGS_FOLDER);
  if (!folder) {
    const id = await createFolder(fresh, fresh.root, SETTINGS_FOLDER);
    folder = { ...fresh.root, id, name: SETTINGS_FOLDER, parent: fresh.root, children: [] };
  }
  const file = folder.children.find((c): c is FileEntry => c.kind === "file" && c.name === name);
  if (file) await updateFile(fresh, file, text);
  else await createRaw(fresh.user, folder.id, name, text, "application/json");
  invalidateIndex(fresh);
}

// ───────────── 나에 대해 (내 일기장의 _me/me.md) ─────────────
// 물어보기(Claude)가 답하기 전에 먼저 읽는 '나에 대한 설명'. _me 폴더는 Drive '접근 제한'이라
// 일기장을 공유받은 사람(가족 등)은 열 수 없다. 목록·검색에도 나오지 않는다 (_로 시작).

export const ME_FOLDER = "_me";
export const ME_FILE = "me.md";

export function meFolder(index: DriveIndex): FolderEntry | null {
  return index.root.children.find((c): c is FolderEntry => c.kind === "folder" && c.name === ME_FOLDER) ?? null;
}

export function meFile(index: DriveIndex): FileEntry | null {
  return meFolder(index)?.children.find((c): c is FileEntry => c.kind === "file" && c.name.toLowerCase() === ME_FILE) ?? null;
}

/** 나에 대해 글 (없거나 못 읽으면 null). 바꾼 즉시 맞도록 늘 새로 받는다 (작은 파일) */
export async function readMe(index: DriveIndex): Promise<string | null> {
  const file = meFile(index);
  if (!file) return null;
  try {
    return (await readNote(index, file)).text;
  } catch {
    return null;
  }
}

// ───────────── 주소·목록 ─────────────

export function webUrlFor(entry: Entry): string {
  return entry.kind === "folder"
    ? `https://drive.google.com/drive/folders/${entry.id}`
    : `https://drive.google.com/file/d/${entry.id}/view`;
}

export function hrefFor(entry: Entry): string {
  return [entry.lib.base, ...entry.slugPath.map(encodeURIComponent)].join("/");
}

/** attachments(이미지 보관)·_로 시작하는 앱 내부 폴더(_templates)·폴더 서식(_template.md)은 목록에서 숨긴다 */
export function isListable(entry: Entry): boolean {
  if (entry.kind === "folder")
    return entry.name.toLowerCase() !== "attachments" && !entry.name.startsWith("_") && entry.can.listChildren;
  return entry.isMarkdown && !isTemplateFile(entry.name);
}

/** 목록에 보여 줄 하위 항목. 열 수 없는 폴더(Drive 접근 제한)는 빠진다 */
export function visibleChildren(folder: FolderEntry): Entry[] {
  return folder.children.filter(isListable);
}

export type TreeNode = { name: string; href: string; restricted: boolean; children: TreeNode[] };

/** 사이드바용: 폴더만, 클라이언트로 넘길 수 있는 순수 객체 */
export function folderTree(folder: FolderEntry): TreeNode[] {
  return visibleChildren(folder)
    .filter((c): c is FolderEntry => c.kind === "folder")
    .map((c) => ({ name: c.name, href: hrefFor(c), restricted: c.restricted, children: folderTree(c) }));
}

/** 설정 화면용: 최상위 폴더 + 더 깊은 곳에서 접근 제한이 켜졌거나 .private 표시가 남은 폴더 */
export function sharingFolders(index: DriveIndex): FolderEntry[] {
  const out: FolderEntry[] = [];
  const walk = (f: FolderEntry, depth: number) => {
    for (const c of f.children) {
      if (c.kind !== "folder" || c.name.startsWith("_") || c.name.toLowerCase() === "attachments") continue;
      if (depth === 0 || c.restricted || c.legacyPrivate) out.push(c);
      walk(c, depth + 1);
    }
  };
  walk(index.root, 0);
  return out;
}

export { DEFAULT_TEMPLATE, PURCHASE_TEMPLATE, TRAVEL_TEMPLATE, HEALTH_TEMPLATE, FOOD_TEMPLATE } from "@/lib/templates";
