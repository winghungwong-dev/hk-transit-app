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

export function importBookmarksJson(text) {
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error('格式不正確，需要 JSON 陣列');
  }
  const valid = parsed.filter((item) => item && typeof item === 'object' && item.id && (item.kind === 'mtr' || item.kind === 'bus'));
  saveBookmarks(valid);
  return valid;
}

export function getSavedTheme() {
  return localStorage.getItem(THEME_KEY);
}

export function saveTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
}
