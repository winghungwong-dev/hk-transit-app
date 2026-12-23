// LocalStorage management for bookmarks & preferences

const BOOKMARKS_KEY = 'hk_transit_bookmarks_v1';
const THEME_KEY = 'hk_transit_theme_v1';

export function getBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBookmarks(list) {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(list));
  } catch (e) {
    console.warn('Failed to persist bookmarks', e);
  }
}

export function makeBookmarkId(item) {
  if (item.kind === 'mtr') {
    return `MTR:${item.line}:${item.sta}`;
  }
  if (item.operator === 'KMB') {
    return `KMB:${item.route}:${item.bound}:${item.serviceType}:${item.stopId}:${item.seq || ''}`;
  }
  if (item.operator === 'CTB') {
    return `CTB:${item.route}:${item.bound}:${item.stopId}:${item.seq || ''}`;
  }
  if (item.operator === 'NLB') {
    return `NLB:${item.routeId}:${item.stopId}`;
  }
  if (item.operator === 'GMB') {
    return `GMB:${item.routeId}:${item.routeSeq || item.bound || '1'}:${item.seq}:${item.stopId}`;
  }
  if (item.operator === 'MTRB') {
    return `MTRB:${item.route}:${item.stopId}`;
  }
  return `${item.operator}:${item.route}:${item.stopId}`;
}

export function isBookmarked(id) {
  return getBookmarks().some((b) => b.id === id);
}

export function toggleBookmark(item) {
  const id = item.id || makeBookmarkId(item);
  const list = getBookmarks();
  const idx = list.findIndex((b) => b.id === id);
  if (idx >= 0) {
    list.splice(idx, 1);
    saveBookmarks(list);
    return { added: false, list };
  }
  const record = { ...item, id, createdAt: Date.now() };
  list.unshift(record);
  saveBookmarks(list);
  return { added: true, list };
}

export function removeBookmark(id) {
  const list = getBookmarks().filter((b) => b.id !== id);
  saveBookmarks(list);
  return list;
}

export function moveBookmark(id, delta) {
  const list = getBookmarks();
  const idx = list.findIndex((b) => b.id === id);
  if (idx < 0) return list;
  const target = idx + delta;
  if (target < 0 || target >= list.length) return list;
  const [item] = list.splice(idx, 1);
  list.splice(target, 0, item);
  saveBookmarks(list);
  return list;
}

export function updateBookmarkNote(id, note) {
  const list = getBookmarks().map((b) => (b.id === id ? { ...b, note: note.trim() } : b));
  saveBookmarks(list);
  return list;
}

export function exportBookmarksJson() {
  return JSON.stringify(getBookmarks(), null, 2);
}

const VALID_BUS_OPERATORS = new Set(['KMB', 'CTB', 'NLB', 'GMB', 'MTRB']);
const MAX_IMPORT_BYTES = 200 * 1024;
const MAX_BOOKMARKS = 200;

function cleanStr(val, maxLen = 120) {
  if (val == null) return '';
  return String(val).trim().slice(0, maxLen);
}

function cleanOptCoord(val, min, max) {
  if (val == null || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

function sanitizeBookmarkRecord(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const kind = item.kind === 'mtr' ? 'mtr' : item.kind === 'bus' ? 'bus' : null;
  if (!kind) return null;

  const createdAt = Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now();
  const note = cleanStr(item.note, 60);

  if (kind === 'mtr') {
    const line = cleanStr(item.line, 12);
    const sta = cleanStr(item.sta, 12);
    if (!line || !sta) return null;
    const rec = { kind: 'mtr', line, sta, createdAt };
    if (note) rec.note = note;
    rec.id = makeBookmarkId(rec);
    return rec;
  }

  const operator = cleanStr(item.operator, 10);
  const route = cleanStr(item.route, 24);
  const stopId = cleanStr(item.stopId, 48);
  if (!VALID_BUS_OPERATORS.has(operator) || !route || !stopId) return null;

  const rec = {
    kind: 'bus',
    operator,
    operatorLabel: cleanStr(item.operatorLabel, 24) || operator,
    route,
    bound: cleanStr(item.bound, 12),
    serviceType: cleanStr(item.serviceType, 12),
    origZh: cleanStr(item.origZh, 80),
    destZh: cleanStr(item.destZh, 80),
    stopId,
    stopNameZh: cleanStr(item.stopNameZh, 100),
    createdAt,
  };
  if (item.routeId != null && item.routeId !== '') rec.routeId = cleanStr(item.routeId, 32);
  if (item.routeSeq != null && item.routeSeq !== '') rec.routeSeq = cleanStr(item.routeSeq, 12);
  if (item.seq != null && item.seq !== '') rec.seq = cleanStr(item.seq, 12);
  const poleCode = cleanStr(item.poleCode, 24);
  if (poleCode) rec.poleCode = poleCode;
  const lat = cleanOptCoord(item.lat, -90, 90);
  const lng = cleanOptCoord(item.lng, -180, 180);
  if (lat !== undefined && lng !== undefined) {
    rec.lat = lat;
    rec.lng = lng;
  }
  if (note) rec.note = note;
  rec.id = makeBookmarkId(rec);
  return rec;
}

export function importBookmarksJson(text) {
  if (typeof text !== 'string' || text.length > MAX_IMPORT_BYTES) {
    throw new Error('匯入內容過大或格式不正確（上限 200 KB）');
  }
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error('格式不正確，需要 JSON 陣列');
  }
  const seen = new Set();
  const valid = [];
  for (const raw of parsed) {
    if (valid.length >= MAX_BOOKMARKS) break;
    const clean = sanitizeBookmarkRecord(raw);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      valid.push(clean);
    }
  }
  saveBookmarks(valid);
  return valid;
}

export function getSavedTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

export function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage quota or private mode errors
  }
}
