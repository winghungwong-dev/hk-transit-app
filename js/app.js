import { MTR_LINES, MTR_LINE_MAP, MTR_STATIONS, getStationName, getStationEn } from './mtr-data.js?v=12';
import {
  loadAllBusRoutes,
  fetchGmbRouteDirections,
  fetchGmbStopCoord,
  resolveGmbStopCoords,
  resolveKmbStopPole,
  getCachedKmbPole,
  fetchRouteStops,
  fetchBusEta,
  fetchKmbStopEta,
  fetchMtrBusNearbyStopEta,
  findNearbyStops,
  fetchMtrSchedule,
} from './api.js?v=12';
import {
  getBookmarks,
  makeBookmarkId,
  isBookmarked,
  toggleBookmark,
  removeBookmark,
  moveBookmark,
  updateBookmarkNote,
  exportBookmarksJson,
  importBookmarksJson,
  getSavedTheme,
  saveTheme,
} from './storage.js?v=12';

// App State
const state = {
  activeTab: 'bookmarks', // 'bookmarks' | 'bus' | 'mtr'
  routes: [],
  routesLoaded: false,
  busOperator: 'ALL',
  gmbRegion: 'ALL',
  busQuery: '',
  busVisibleCount: 60,
  selectedRoute: null,
  gmbDirections: [], // directions/variants for active GMB route
  gmbDirIndex: 0,
  selectedRouteStops: [],
  expandedStops: new Set(), // stop keys expanded inside route detail
  stopEtaCache: new Map(), // key -> { loading, error, data }
  nearestStopId: null,
  nearestDistMap: new Map(),

  mtrLineFilter: 'ALL',
  mtrQuery: '',
  selectedMtr: null, // { line, sta }
  mtrSchedule: null,

  bookmarkEtaMap: new Map(), // bookmarkId -> { loading, error, data }
  countdown: 30,

  nearbyCoords: null, // { lat, lng, label }
  nearbyLoading: false,
  nearbyError: null,
  nearbyStops: [],
  nearbyTypeFilter: 'ALL', // 'ALL' | 'kmb_stop' | 'mtrb_stop' | 'mtr_station'
  nearbyRadius: 300,
  nearbyVisibleCount: 15,
  nearbyExpanded: new Set(),
  nearbyEtaCache: new Map(), // stop.id -> { loading, error, data }
};

// DOM References
const els = {
  statusSubtitle: document.getElementById('status-subtitle'),
  btnRefresh: document.getElementById('btn-refresh'),
  refreshCountdown: document.getElementById('refresh-countdown'),
  btnTheme: document.getElementById('btn-theme'),
  themeColorMeta: document.getElementById('theme-color-meta'),

  navItems: document.querySelectorAll('.nav-item'),
  bookmarksBadge: document.getElementById('bookmarks-count-badge'),

  views: {
    bookmarks: document.getElementById('view-bookmarks'),
    bus: document.getElementById('view-bus'),
    mtr: document.getElementById('view-mtr'),
  },

  bookmarksList: document.getElementById('bookmarks-list'),
  bookmarksUpdated: document.getElementById('bookmarks-updated'),
  btnBackup: document.getElementById('btn-backup'),

  nearbySubtitle: document.getElementById('nearby-subtitle'),
  btnNearbyLocate: document.getElementById('btn-nearby-locate'),
  nearbyToolbar: document.getElementById('nearby-toolbar'),
  nearbyTypeFilters: document.getElementById('nearby-type-filters'),
  nearbyRadiusGroup: document.getElementById('nearby-radius-group'),
  nearbyList: document.getElementById('nearby-list'),

  busSearchInput: document.getElementById('bus-search-input'),
  busSearchClear: document.getElementById('bus-search-clear'),
  busOperatorFilters: document.getElementById('bus-operator-filters'),
  gmbRegionFilters: document.getElementById('gmb-region-filters'),
  busLoadingBanner: document.getElementById('bus-loading-banner'),
  busRouteList: document.getElementById('bus-route-list'),
  busDetailPanel: document.getElementById('bus-detail-panel'),
  busDetailMeta: document.getElementById('bus-detail-meta'),
  busStopsList: document.getElementById('bus-stops-list'),
  btnBusBack: document.getElementById('btn-bus-back'),
  btnSwapDir: document.getElementById('btn-swap-dir'),
  btnNearestStop: document.getElementById('btn-nearest-stop'),

  mtrSearchInput: document.getElementById('mtr-search-input'),
  mtrSearchClear: document.getElementById('mtr-search-clear'),
  mtrLinePills: document.getElementById('mtr-line-pills'),
  mtrStationList: document.getElementById('mtr-station-list'),
  mtrDetailPanel: document.getElementById('mtr-detail-panel'),
  mtrDetailMeta: document.getElementById('mtr-detail-meta'),
  mtrScheduleContent: document.getElementById('mtr-schedule-content'),
  btnMtrBack: document.getElementById('btn-mtr-back'),
  btnMtrMaps: document.getElementById('btn-mtr-maps'),
  btnMtrBookmark: document.getElementById('btn-mtr-bookmark'),

  backupModal: document.getElementById('backup-modal'),
  backupTextarea: document.getElementById('backup-textarea'),
  btnCloseModal: document.getElementById('btn-close-modal'),
  btnCopyBackup: document.getElementById('btn-copy-backup'),
  btnImportBackup: document.getElementById('btn-import-backup'),
  toast: document.getElementById('toast'),
};

// Utilities
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2400);
}

function formatMinText(min) {
  if (min == null) return '未有班次';
  if (min <= 0) return '即將到達';
  return `${min} 分鐘`;
}

function minClass(min) {
  if (min == null) return '';
  if (min <= 1) return 'imminent';
  if (min <= 5) return 'soon';
  return '';
}

function formatTimeNow() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
}

/**
 * Build Google Maps walking directions URL from user's live current location to the stop
 */
function buildGoogleMapsUrl({ lat, lng, nameZh }) {
  const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  const dest = hasCoords
    ? `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`
    : `${nameZh || ''} 香港`.trim();
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=walking`;
}

/**
 * Compact physical stop-code pill for stop rows & bookmarks
 * - KMB/LWB: real physical pole code (e.g. YL280, KT975) — never raw hex hash
 * - CTB: official 6-digit pole number (e.g. 001313)
 * - MTR: official 3-letter station code (e.g. MOK)
 * - NLB/GMB: official stop ID
 */
function renderStopCodeBadge(operator, stopId, poleCode) {
  if (operator === 'MTR') {
    return stopId ? `<span class="stop-code-badge">${esc(stopId)}</span>` : '';
  }
  if (operator === 'CTB') {
    return stopId ? `<span class="stop-code-badge ctb">${esc(stopId)}</span>` : '';
  }
  if (operator === 'KMB') {
    const resolved = poleCode || getCachedKmbPole(stopId)?.poleCode;
    return resolved ? `<span class="stop-code-badge pole">${esc(resolved)}</span>` : '';
  }
  if (operator === 'MTRB') {
    return stopId ? `<span class="stop-code-badge mtrb">${esc(stopId)}</span>` : '';
  }
  if (operator === 'NLB' || operator === 'GMB') {
    return stopId ? `<span class="stop-code-badge">#${esc(stopId)}</span>` : '';
  }
  return '';
}

/**
 * Stop pole code copy button + optional street location + Google Maps walking navigation link
 */
function renderStopActionBar({ operator, stopId, poleCode, locationZh, lat, lng, nameZh, cls = 'stop-drawer-actions' }) {
  const mapsUrl = buildGoogleMapsUrl({ lat, lng, nameZh });
  let codeText = '';
  let copyVal = '';
  if (operator === 'KMB') {
    const resolved = poleCode || getCachedKmbPole(stopId)?.poleCode;
    if (resolved) {
      codeText = `車站號 ${resolved}`;
      copyVal = resolved;
    }
  } else if (operator === 'CTB') {
    codeText = `城巴站號 ${stopId}`;
    copyVal = stopId;
  } else if (operator === 'NLB') {
    codeText = `嶼巴站號 ${stopId}`;
    copyVal = stopId;
  } else if (operator === 'GMB') {
    codeText = `小巴站號 ${stopId}`;
    copyVal = stopId;
  } else if (operator === 'MTRB') {
    codeText = `港鐵巴士站號 ${stopId}`;
    copyVal = stopId;
  } else if (operator === 'MTR') {
    codeText = `港鐵站碼 ${stopId}`;
    copyVal = stopId;
  }

  const locNote = locationZh || (operator === 'KMB' ? getCachedKmbPole(stopId)?.locationZh : '');

  return `
    ${locNote ? `<div class="stop-location-note">📍 ${esc(locNote)}</div>` : ''}
    <div class="${cls}">
      ${codeText ? `<button class="stop-id-copy" data-copy-text="${esc(copyVal)}" title="點擊複製車站號">📋 ${esc(codeText)}</button>` : '<span></span>'}
      <a class="maps-link-btn" href="${esc(mapsUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Google Maps 步行導航</a>
    </div>
  `;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Theme
function initTheme() {
  const saved = getSavedTheme();
  const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
  applyTheme(saved || (prefersLight ? 'light' : 'dark'));
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  els.themeColorMeta.setAttribute('content', theme === 'light' ? '#f1f5f9' : '#0b1120');
  saveTheme(theme);
}

// Navigation
function switchTab(tab) {
  state.activeTab = tab;
  for (const [k, el] of Object.entries(els.views)) {
    el.classList.toggle('active', k === tab);
  }
  els.navItems.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  if (tab === 'bookmarks') {
    renderBookmarks();
    renderNearbyStops();
    refreshBookmarksEta();
    refreshExpandedNearbyStops();
  } else if (tab === 'bus') {
    ensureBusRoutesLoaded();
  } else if (tab === 'mtr') {
    renderMtrStations();
    if (state.selectedMtr) refreshSelectedMtr();
  }
}

function updateBookmarkBadge() {
  const count = getBookmarks().length;
  els.bookmarksBadge.textContent = String(count);
  els.bookmarksBadge.classList.toggle('hidden', count === 0);
}

// =========================
// BOOKMARKS TAB
// =========================
function renderBookmarks() {
  const list = getBookmarks();
  updateBookmarkBadge();

  if (list.length === 0) {
    els.bookmarksList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🚌🚇</div>
        <h3>未有常用收藏</h3>
        <p>喺「巴士」或「港鐵」撳 ★ 收藏你最常搭嘅車站，以後一開 App 即睇到站倒數，零廣告秒開！</p>
        <div class="empty-actions">
          <button class="btn-primary" id="empty-go-bus">搜尋巴士路線</button>
          <button class="btn-secondary" id="empty-go-mtr">揀選港鐵站</button>
        </div>
      </div>
    `;
    document.getElementById('empty-go-bus')?.addEventListener('click', () => switchTab('bus'));
    document.getElementById('empty-go-mtr')?.addEventListener('click', () => switchTab('mtr'));
    return;
  }

  els.bookmarksList.innerHTML = list
    .map((bm, index) => {
      const entry = state.bookmarkEtaMap.get(bm.id);
      const bmLat = bm.kind === 'mtr' ? MTR_STATIONS[bm.sta]?.lat : bm.lat;
      const bmLng = bm.kind === 'mtr' ? MTR_STATIONS[bm.sta]?.lng : bm.lng;
      const bmName = bm.kind === 'mtr' ? `${getStationName(bm.sta)}港鐵站` : bm.stopNameZh;
      const bmMapsUrl = buildGoogleMapsUrl({ lat: bmLat, lng: bmLng, nameZh: bmName });
      const controls = `
        <div class="bm-controls">
          <a class="mini-btn" href="${esc(bmMapsUrl)}" target="_blank" rel="noopener noreferrer" title="用 Google Maps 導航去此站">🗺️</a>
          <button class="mini-btn" data-action="note" data-id="${esc(bm.id)}" title="編輯備註（如：返工、返屋企）">✏️</button>
          ${index > 0 ? `<button class="mini-btn" data-action="up" data-id="${esc(bm.id)}" title="上移">↑</button>` : ''}
          ${index < list.length - 1 ? `<button class="mini-btn" data-action="down" data-id="${esc(bm.id)}" title="下移">↓</button>` : ''}
          <button class="mini-btn" data-action="remove" data-id="${esc(bm.id)}" title="移除收藏">✕</button>
        </div>
      `;

      if (bm.kind === 'mtr') {
        const lineInfo = MTR_LINE_MAP[bm.line] || { nameZh: bm.line, color: '#64748b', upLabel: '上行', downLabel: '下行' };
        let bodyHtml = '<div class="eta-empty">載入實時列車班次中...</div>';
        if (entry?.error) {
          bodyHtml = `<div class="eta-empty">載入失敗（${esc(entry.error)}）</div>`;
        } else if (entry?.data) {
          const d = entry.data;
          if (!d.ok) {
            bodyHtml = `<div class="eta-empty">${esc(d.message)}</div>`;
          } else {
            const renderDir = (title, trains) => {
              if (!trains || trains.length === 0) return '';
              const rows = trains
                .slice(0, 2)
                .map(
                  (t) => `
                  <div class="mtr-bm-mini-row">
                    <span>往 <strong>${esc(getStationName(t.dest))}</strong> <span class="eta-clock">(${esc(t.plat)}號月台)</span></span>
                    <strong class="${minClass(t.ttnt)}">${esc(formatMinText(t.ttnt))}</strong>
                  </div>`
                )
                .join('');
              return `<div class="mtr-bm-dir-col"><div class="mtr-bm-dir-title">${esc(title)}</div>${rows}</div>`;
            };
            const upHtml = renderDir(lineInfo.upLabel, d.up);
            const downHtml = renderDir(lineInfo.downLabel, d.down);
            bodyHtml = `
              ${d.isDelay ? '<div class="delay-banner" style="margin-bottom:8px;">⚠️ 列車服務有延誤</div>' : ''}
              <div class="mtr-bm-dirs">${upHtml}${downHtml || ''}</div>
            `;
            if (!upHtml && !downHtml) {
              bodyHtml = '<div class="eta-empty">目前暫無列車班次資料（或已過尾班車時間）</div>';
            }
          }
        }

        return `
          <article class="bm-card" data-bm-id="${esc(bm.id)}">
            <div class="bm-head">
              <div class="bm-title-group">
                <div class="bm-route-pill" style="background:${lineInfo.color};color:#fff;font-size:0.86rem;padding:8px 6px;">
                  ${esc(lineInfo.nameZh)}
                </div>
                <div class="bm-info">
                  <div class="bm-stop">
                    <span>${esc(getStationName(bm.sta))}站</span>
                    ${bm.note ? `<span class="bm-note-chip">${esc(bm.note)}</span>` : ''}
                  </div>
                  <div class="bm-sub">港鐵 ${esc(getStationEn(bm.sta))} (${esc(bm.sta)})</div>
                </div>
              </div>
              ${controls}
            </div>
            <div class="bm-body">${bodyHtml}</div>
          </article>
        `;
      }

      // Bus bookmark
      let bodyHtml = '<div class="eta-empty">載入實時到站中...</div>';
      if (entry?.error) {
        bodyHtml = `<div class="eta-empty">載入失敗（${esc(entry.error)}）</div>`;
      } else if (entry?.data) {
        const etas = entry.data;
        if (etas.length === 0) {
          bodyHtml = '<div class="eta-empty">暫時未有未來 60 分鐘班次（或非服務時間）</div>';
        } else {
          bodyHtml = `
            <div class="bm-eta-strip">
              ${etas
                .map(
                  (e, i) => `
                <div class="bm-eta-box ${i === 0 ? 'primary' : ''}">
                  <div class="big ${minClass(e.minutes)}">${esc(formatMinText(e.minutes))}</div>
                  <div class="meta">
                    <span>${esc(e.clock || '--:--')}</span>
                    <span class="eta-tag ${e.isScheduled ? 'sched' : 'live'}">${e.isScheduled ? '預定' : '實時'}</span>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          `;
        }
      }

      return `
        <article class="bm-card" data-bm-id="${esc(bm.id)}">
          <div class="bm-head">
            <div class="bm-title-group">
              <div class="bm-route-pill op-${esc(bm.operator)}">${esc(bm.route)}</div>
              <div class="bm-info">
                <div class="bm-stop">
                  <span>${esc(bm.stopNameZh)}</span>
                  ${renderStopCodeBadge(bm.operator, bm.stopId, bm.poleCode)}
                  ${bm.note ? `<span class="bm-note-chip">${esc(bm.note)}</span>` : ''}
                </div>
                <div class="bm-sub">
                  <span class="op-badge op-${esc(bm.operator)}">${esc(bm.operatorLabel || bm.operator)}</span>
                  往 ${esc(bm.destZh)}
                </div>
              </div>
            </div>
            ${controls}
          </div>
          <div class="bm-body">${bodyHtml}</div>
        </article>
      `;
    })
    .join('');
}

async function refreshBookmarksEta() {
  const list = getBookmarks();
  if (list.length === 0) return;

  await Promise.all(
    list.map(async (bm) => {
      try {
        const data =
          bm.kind === 'mtr'
            ? await fetchMtrSchedule(bm.line, bm.sta)
            : await fetchBusEta({
                operator: bm.operator,
                route: bm.route,
                routeId: bm.routeId,
                routeSeq: bm.routeSeq,
                bound: bm.bound,
                serviceType: bm.serviceType,
                stopId: bm.stopId,
                seq: bm.seq,
              });
        state.bookmarkEtaMap.set(bm.id, { loading: false, error: null, data });
      } catch (err) {
        state.bookmarkEtaMap.set(bm.id, { loading: false, error: err.message || '網絡錯誤', data: null });
      }
    })
  );

  els.bookmarksUpdated.textContent = `最後更新：${formatTimeNow()}（每 30 秒自動更新）`;
  if (state.activeTab === 'bookmarks') {
    renderBookmarks();
  }
}

// =========================
// NEARBY 1KM STOPS (HOME)
// =========================
const HK_PRESET_LOCATIONS = [
  { label: '旺角', lat: 22.3193, lng: 114.1694 },
  { label: '中環', lat: 22.2819, lng: 114.1581 },
  { label: '元朗', lat: 22.4446, lng: 114.0270 },
  { label: '大埔墟', lat: 22.4446, lng: 114.1704 },
  { label: '觀塘', lat: 22.3122, lng: 114.2264 },
];

function formatDist(meters) {
  if (meters < 1000) return `${Math.round(meters)}m`;
  return `${(meters / 1000).toFixed(2)}km`;
}

async function loadNearbyAtCoords(lat, lng, label = '目前位置') {
  state.nearbyCoords = { lat, lng, label };
  state.nearbyLoading = true;
  state.nearbyError = null;
  state.nearbyVisibleCount = 15;
  state.nearbyExpanded.clear();
  state.nearbyEtaCache.clear();
  els.nearbySubtitle.textContent = `正在搜尋「${label}」方圓 ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius}m`} 內的車站...`;
  renderNearbyStops();

  try {
    const stops = await findNearbyStops(lat, lng, state.nearbyRadius);
    state.nearbyStops = stops;
    state.nearbyLoading = false;
    els.nearbyToolbar.classList.remove('hidden');
    els.nearbySubtitle.textContent = `${label} · ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius}m`}內找到 ${stops.length} 個車站`;

    // Auto-expand the #1 closest stop so live ETAs show up immediately
    if (stops.length > 0) {
      state.nearbyExpanded.add(stops[0].id);
      renderNearbyStops();
      fetchNearbyStopEta(stops[0]);
    } else {
      renderNearbyStops();
    }
  } catch (err) {
    state.nearbyLoading = false;
    state.nearbyError = err.message || '載入附近車站失敗';
    els.nearbySubtitle.textContent = '載入附近車站失敗';
    renderNearbyStops();
  }
}

function queryPositionOnce(options, hardTimeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const watchdog = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject({ code: 3, message: '定位逾時' });
    }, hardTimeoutMs);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          resolve(pos);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          reject(err);
        },
        options
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(watchdog);
        reject(err);
      }
    }
  });
}

/**
 * Reliable two-stage GPS lookup for iOS Safari / PWA:
 * 1) Fast Wi-Fi/Cell/cached lock (< 1s indoors)
 * 2) High-accuracy GPS fallback if fast lock times out
 * Protected by hard JS watchdog timers so iOS Safari never hangs silently.
 */
async function getCurrentPositionSafe() {
  if (!navigator.geolocation) {
    throw { code: -1, message: '此瀏覽器不支援 GPS 定位' };
  }
  if (!window.isSecureContext) {
    throw { code: -2, message: 'GPS 定位需要 HTTPS 網址（請使用 GitHub Pages 網址開啟）' };
  }
  try {
    return await queryPositionOnce(
      { enableHighAccuracy: false, timeout: 5500, maximumAge: 60000 },
      6500
    );
  } catch (err) {
    // If permission explicitly denied, do not retry
    if (err && err.code === 1) throw err;
    // Fallback: try high accuracy / older cache
    return await queryPositionOnce(
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 300000 },
      10000
    );
  }
}

function formatGeoError(err) {
  if (!err) return '定位失敗，請重試。';
  if (err.code === -1 || err.code === -2) return err.message;
  if (err.code === 1) {
    return '未開啟定位權限：請到 iPhone「設定 → 私隱與保安 → 定位服務 → Safari 網站」設為「使用 App 期間」，然後再試。';
  }
  if (err.code === 2) {
    return '暫時偵測唔到位置訊號（室內／地底訊號較弱），請行近窗邊再試，或點選下方地區試睇。';
  }
  if (err.code === 3) {
    return 'GPS 定位逾時，請再按「📍 定位」重試，或點選下方地區試睇。';
  }
  return '未能取得位置，請重試或點選下方地區試睇。';
}

let nearbyGeoSeq = 0;

async function requestNearbyLocation(silent = false) {
  const reqId = ++nearbyGeoSeq;
  state.nearbyLoading = true;
  state.nearbyError = null;
  els.btnNearbyLocate.disabled = true;
  els.btnNearbyLocate.textContent = '定位中...';
  els.nearbySubtitle.textContent = '正在取得位置...';
  if (!silent) showToast('📍 正在定位中...');
  renderNearbyStops();

  try {
    const pos = await getCurrentPositionSafe();
    if (reqId !== nearbyGeoSeq) return;
    await loadNearbyAtCoords(pos.coords.latitude, pos.coords.longitude, '目前位置');
  } catch (err) {
    if (reqId !== nearbyGeoSeq) return;
    state.nearbyLoading = false;
    const msg = formatGeoError(err);
    if (!silent) {
      state.nearbyError = msg;
      showToast(err?.code === 1 ? '請允許瀏覽器定位權限' : '定位逾時，請再試或揀地區');
    }
    els.nearbySubtitle.textContent = `顯示附近 ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius}m`} 內的九巴／龍運、港鐵巴士及港鐵站`;
    renderNearbyStops();
  } finally {
    if (reqId === nearbyGeoSeq) {
      els.btnNearbyLocate.disabled = false;
      els.btnNearbyLocate.textContent = '📍 定位';
    }
  }
}

async function fetchNearbyStopEta(stop) {
  if (!state.nearbyEtaCache.has(stop.id)) {
    state.nearbyEtaCache.set(stop.id, { loading: true, error: null, data: null });
    renderNearbyStops();
  }

  try {
    if (stop.kind === 'kmb_stop') {
      const routes = await fetchKmbStopEta(stop.stopId);
      state.nearbyEtaCache.set(stop.id, { loading: false, error: null, data: routes });
      // Also resolve real KMB physical pole code (e.g. YL280) via a passing route if not cached yet
      if (!stop.poleCode && routes.length > 0) {
        const first = routes[0];
        resolveKmbStopPole(stop.stopId, first.route, first.bound, first.serviceType, first.seq).then((poleInfo) => {
          if (poleInfo) {
            stop.poleCode = poleInfo.poleCode || stop.poleCode;
            stop.locationZh = poleInfo.locationZh || stop.locationZh;
            // Refresh any other nearby stops that got cached from the same route
            for (const s of state.nearbyStops) {
              if (s.kind === 'kmb_stop' && !s.poleCode) {
                const c = getCachedKmbPole(s.stopId);
                if (c?.poleCode) {
                  s.poleCode = c.poleCode;
                  s.locationZh = c.locationZh || s.locationZh;
                }
              }
            }
            if (state.activeTab === 'bookmarks') renderNearbyStops();
          }
        });
      }
    } else if (stop.kind === 'mtrb_stop') {
      const routes = await fetchMtrBusNearbyStopEta(stop.routeRefs || []);
      state.nearbyEtaCache.set(stop.id, { loading: false, error: null, data: routes });
    } else if (stop.kind === 'mtr_station') {
      const results = await Promise.all(
        stop.lines.map(async (lineCode) => ({
          line: lineCode,
          schedule: await fetchMtrSchedule(lineCode, stop.sta),
        }))
      );
      state.nearbyEtaCache.set(stop.id, { loading: false, error: null, data: results });
    }
  } catch (err) {
    state.nearbyEtaCache.set(stop.id, { loading: false, error: err.message || '查詢失敗', data: null });
  }
  if (state.activeTab === 'bookmarks') {
    renderNearbyStops();
  }
}

async function refreshExpandedNearbyStops() {
  if (state.nearbyExpanded.size === 0) return;
  const targets = state.nearbyStops.filter((s) => state.nearbyExpanded.has(s.id));
  await Promise.all(targets.map((s) => fetchNearbyStopEta(s)));
}

function renderNearbyStops() {
  if (state.nearbyLoading) {
    els.nearbyList.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    return;
  }

  if (!state.nearbyCoords) {
    const presetBtns = HK_PRESET_LOCATIONS.map(
      (p) => `<button class="chip-btn" data-preset-loc="${p.lat},${p.lng},${esc(p.label)}">${esc(p.label)}</button>`
    ).join('');
    const radiusLabel = state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius}m`;
    els.nearbyList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">📍</div>
        <h3>開啟定位，即睇 ${radiusLabel} 內車站</h3>
        <p>${state.nearbyError ? esc(state.nearbyError) : `按下方按鈕獲取你嘅 GPS 位置，即刻按距離列出 ${radiusLabel} 內嘅九巴／龍運、港鐵巴士及港鐵站實時到站時間。`}</p>
        <div class="empty-actions">
          <button class="btn-primary" id="btn-nearby-enable">📍 立即定位（${radiusLabel}內）</button>
        </div>
        <div class="nearby-preset-row">
          <span class="nearby-preset-label">或試睇地區：</span>
          ${presetBtns}
        </div>
      </div>
    `;
    document.getElementById('btn-nearby-enable')?.addEventListener('click', () => requestNearbyLocation(false));
    return;
  }

  const filtered = state.nearbyStops.filter(
    (s) => state.nearbyTypeFilter === 'ALL' || s.kind === state.nearbyTypeFilter
  );

  if (filtered.length === 0) {
    const presetBtns = HK_PRESET_LOCATIONS.map(
      (p) => `<button class="chip-btn" data-preset-loc="${p.lat},${p.lng},${esc(p.label)}">${esc(p.label)}</button>`
    ).join('');
    els.nearbyList.innerHTML = `
      <div class="empty-state">
        <h3>此範圍內未找到符合車站</h3>
        <p>可切換至 1km 範圍或改睇全部類型；若你在海外測試，可點選香港地區試睇：</p>
        <div class="nearby-preset-row">${presetBtns}</div>
      </div>
    `;
    return;
  }

  const slice = filtered.slice(0, state.nearbyVisibleCount);
  const cardsHtml = slice
    .map((stop) => {
      const expanded = state.nearbyExpanded.has(stop.id);
      const cache = state.nearbyEtaCache.get(stop.id);

      let drawerHtml = '';
      if (expanded) {
        const nearbyActionTop = renderStopActionBar({
          operator: stop.kind === 'mtr_station' ? 'MTR' : stop.kind === 'mtrb_stop' ? 'MTRB' : 'KMB',
          stopId: stop.kind === 'mtr_station' ? stop.sta : stop.stopId,
          poleCode: stop.poleCode,
          locationZh: stop.locationZh,
          lat: stop.lat,
          lng: stop.lng,
          nameZh: stop.kind === 'mtr_station' ? `${stop.nameZh} 港鐵` : stop.nameZh,
          cls: 'nearby-drawer-top',
        });

        if (!cache || cache.loading) {
          drawerHtml = `<div class="stop-eta-drawer nearby-drawer">${nearbyActionTop}<div class="eta-empty">查詢實時到站中...</div></div>`;
        } else if (cache.error) {
          drawerHtml = `<div class="stop-eta-drawer nearby-drawer">${nearbyActionTop}<div class="eta-empty">查詢失敗：${esc(cache.error)}</div></div>`;
        } else if (stop.kind === 'kmb_stop' || stop.kind === 'mtrb_stop') {
          const routes = cache.data || [];
          const opCode = stop.kind === 'mtrb_stop' ? 'MTRB' : 'KMB';
          if (routes.length === 0) {
            drawerHtml = `<div class="stop-eta-drawer nearby-drawer">${nearbyActionTop}<div class="eta-empty">此站暫無未來 60 分鐘班次（或非服務時間）</div></div>`;
          } else {
            const rowsHtml = routes
              .map((r) => {
                const bmId = makeBookmarkId({
                  kind: 'bus',
                  operator: opCode,
                  route: r.route,
                  bound: r.bound,
                  serviceType: r.serviceType,
                  stopId: r.stopId || stop.stopId,
                  seq: r.seq,
                });
                const starred = isBookmarked(bmId);
                const first = r.etas[0];
                const nextMins = r.etas
                  .slice(1)
                  .map((e) => (e.minutes != null ? `${e.minutes}分` : ''))
                  .filter(Boolean)
                  .join(' / ');
                return `
                  <div class="nearby-route-row">
                    <div class="nearby-route-left">
                      <span class="nearby-route-num op-${opCode}">${esc(r.route)}</span>
                      <div style="min-width:0;">
                        <div class="nearby-route-dest">往 ${esc(r.destZh)}</div>
                        <div class="eta-clock">${first?.isScheduled ? '原定／預定班次' : first?.minutes != null ? 'GPS 實時' : esc(first?.remark || '暫無班次')}</div>
                      </div>
                    </div>
                    <div class="nearby-route-etas">
                      <div class="nearby-eta-vals">
                        <div class="nearby-eta-primary ${minClass(first?.minutes)}">${esc(formatMinText(first?.minutes))}</div>
                        ${nextMins ? `<div class="nearby-eta-next">下班 ${esc(nextMins)}</div>` : ''}
                      </div>
                      <button
                        class="star-btn ${starred ? 'starred' : ''}"
                        data-nearby-star-bus="${esc(stop.id)}|${esc(r.key)}"
                        title="${starred ? '取消收藏' : '加入常用收藏'}"
                      >${starred ? '★' : '☆'}</button>
                    </div>
                  </div>
                `;
              })
              .join('');
            drawerHtml = `<div class="stop-eta-drawer nearby-drawer">${nearbyActionTop}<div class="nearby-route-list">${rowsHtml}</div></div>`;
          }
        } else if (stop.kind === 'mtr_station') {
          const lineResults = cache.data || [];
          const blocks = lineResults
            .map(({ line, schedule }) => {
              const lineInfo = MTR_LINE_MAP[line];
              const bmId = makeBookmarkId({ kind: 'mtr', line, sta: stop.sta });
              const starred = isBookmarked(bmId);
              const renderDir = (title, trains) => {
                if (!trains || trains.length === 0) return '';
                const items = trains
                  .slice(0, 2)
                  .map(
                    (t) => `
                    <div class="mtr-bm-mini-row">
                      <span>往 <strong>${esc(getStationName(t.dest))}</strong> <span class="eta-clock">(${esc(t.plat)}號月台)</span></span>
                      <strong class="${minClass(t.ttnt)}">${esc(formatMinText(t.ttnt))}</strong>
                    </div>`
                  )
                  .join('');
                return `<div class="mtr-bm-dir-col"><div class="mtr-bm-dir-title">${esc(title)}</div>${items}</div>`;
              };
              const body = !schedule.ok
                ? `<div class="eta-empty">${esc(schedule.message)}</div>`
                : `<div class="mtr-bm-dirs">${renderDir(lineInfo.upLabel, schedule.up)}${renderDir(lineInfo.downLabel, schedule.down)}</div>`;
              return `
                <div style="margin-bottom:10px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                    <span class="op-badge" style="background:${lineInfo.color};color:#fff;">${esc(lineInfo.nameZh)}</span>
                    <button
                      class="chip-btn ${starred ? 'active' : ''}"
                      data-nearby-star-mtr="${esc(line)}|${esc(stop.sta)}"
                    >${starred ? '★ 已收藏' : '☆ 收藏此綫'}</button>
                  </div>
                  ${body}
                </div>
              `;
            })
            .join('');
          drawerHtml = `<div class="stop-eta-drawer nearby-drawer">${nearbyActionTop}${blocks}</div>`;
        }
      }

      if (stop.kind === 'mtr_station') {
        const badges = stop.lines
          .map((lc) => {
            const info = MTR_LINE_MAP[lc];
            return `<span class="nearby-mtr-badge" style="background:${info.color};">${esc(info.nameZh)}</span>`;
          })
          .join('');
        return `
          <div class="stop-card ${expanded ? 'expanded' : ''}" data-nearby-card="${esc(stop.id)}">
            <div class="stop-row" data-toggle-nearby="${esc(stop.id)}">
              <span class="stop-seq" style="background:#7c3aed;color:#fff;border-color:#7c3aed;">鐵</span>
              <div class="stop-name-wrap">
                <div class="stop-name">
                  ${esc(stop.nameZh)}
                  ${renderStopCodeBadge('MTR', stop.sta)}
                  <span class="dist-tag">${esc(formatDist(stop.dist))}</span>
                </div>
                <div class="nearby-mtr-lines">${badges}</div>
              </div>
              <span class="eta-clock">${expanded ? '▲' : '▼'}</span>
            </div>
            ${drawerHtml}
          </div>
        `;
      }

      if (stop.kind === 'mtrb_stop') {
        const routePreview = [...new Set((stop.routeRefs || []).map((r) => r.route))].join(' · ');
        return `
          <div class="stop-card ${expanded ? 'expanded' : ''}" data-nearby-card="${esc(stop.id)}">
            <div class="stop-row" data-toggle-nearby="${esc(stop.id)}">
              <span class="stop-seq" style="background:var(--mtrb);color:#fff;border-color:var(--mtrb);">港</span>
              <div class="stop-name-wrap">
                <div class="stop-name">
                  ${esc(stop.nameZh)}
                  ${renderStopCodeBadge('MTRB', stop.stopId)}
                  <span class="dist-tag">${esc(formatDist(stop.dist))}</span>
                </div>
                <div class="stop-sub">港鐵巴士／接駁巴：${esc(routePreview)}</div>
              </div>
              <span class="eta-clock">${expanded ? '▲' : '▼'}</span>
            </div>
            ${drawerHtml}
          </div>
        `;
      }

      return `
        <div class="stop-card ${expanded ? 'expanded' : ''}" data-nearby-card="${esc(stop.id)}">
          <div class="stop-row" data-toggle-nearby="${esc(stop.id)}">
            <span class="stop-seq" style="background:var(--kmb);color:#fff;border-color:var(--kmb);">巴</span>
            <div class="stop-name-wrap">
              <div class="stop-name">
                ${esc(stop.nameZh)}
                ${renderStopCodeBadge('KMB', stop.stopId, stop.poleCode)}
                <span class="dist-tag">${esc(formatDist(stop.dist))}</span>
              </div>
              ${stop.nameEn ? `<div class="stop-sub">${esc(stop.nameEn)}</div>` : ''}
            </div>
            <span class="eta-clock">${expanded ? '▲' : '▼'}</span>
          </div>
          ${drawerHtml}
        </div>
      `;
    })
    .join('');

  const moreBtn =
    filtered.length > state.nearbyVisibleCount
      ? `<button class="load-more-btn" id="btn-nearby-more">顯示更多 1 公里內車站（尚餘 ${filtered.length - state.nearbyVisibleCount} 個）</button>`
      : '';

  els.nearbyList.innerHTML = cardsHtml + moreBtn;

  document.getElementById('btn-nearby-more')?.addEventListener('click', () => {
    state.nearbyVisibleCount += 20;
    renderNearbyStops();
  });
}

// =========================
// BUS SEARCH & ROUTE DETAIL
// =========================
let busLoadingPromise = null;

async function ensureBusRoutesLoaded() {
  if (state.routesLoaded) {
    renderBusRouteList();
    return;
  }
  if (!busLoadingPromise) {
    els.busLoadingBanner.textContent = '正在從 DATA.GOV.HK 載入全港巴士及專線小巴路線（九巴／城巴／小巴／嶼巴）...';
    els.busLoadingBanner.classList.remove('hidden');
    els.busRouteList.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';

    const partial = [];
    busLoadingPromise = loadAllBusRoutes((op, list) => {
      partial.push(...list);
      state.routes = [...partial];
      renderBusRouteList();
    })
      .then((all) => {
        state.routes = all;
        state.routesLoaded = true;
        els.busLoadingBanner.classList.add('hidden');
        renderBusRouteList();
      })
      .catch((err) => {
        els.busLoadingBanner.textContent = `載入路線失敗：${err.message}，請稍後重試。`;
        busLoadingPromise = null;
      });
  }
}

function getFilteredRoutes() {
  const op = state.busOperator;
  const q = state.busQuery.trim().toLowerCase();

  let list = state.routes;
  if (op !== 'ALL') {
    list = list.filter((r) => r.operator === op);
  }
  if (op === 'GMB' && state.gmbRegion !== 'ALL') {
    list = list.filter((r) => r.region === state.gmbRegion);
  }

  if (!q) {
    return list;
  }

  const scored = [];
  for (const r of list) {
    const rNum = r.route.toLowerCase();
    const text = `${r.operatorLabel || ''} ${r.origZh} ${r.destZh} ${r.origEn} ${r.destEn}`.toLowerCase();
    let score = 0;
    if (rNum === q) score = 100;
    else if (rNum.startsWith(q)) score = 70;
    else if (rNum.includes(q)) score = 40;
    else if (text.includes(q)) score = 20;

    if (score > 0) {
      scored.push({ r, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Natural numeric sort for route numbers
    return a.r.route.localeCompare(b.r.route, undefined, { numeric: true });
  });

  return scored.map((s) => s.r);
}

function renderBusRouteList() {
  if (state.selectedRoute) return;

  const filtered = getFilteredRoutes();
  if (!state.routesLoaded && filtered.length === 0) return;

  if (filtered.length === 0) {
    els.busRouteList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔍</div>
        <h3>搵唔到符合嘅巴士路線</h3>
        <p>試下輸入其他路線編號（如 1A、968、A21）或者切換巴士公司篩選。</p>
      </div>
    `;
    return;
  }

  const slice = filtered.slice(0, state.busVisibleCount);
  const cardsHtml = slice
    .map(
      (r) => `
      <button class="route-card" data-route-key="${esc(r.key)}">
        <div class="route-num-col">
          <span class="op-badge op-${esc(r.operator)}">${esc(r.operatorLabel)}</span>
          <span class="route-num">${esc(r.route)}</span>
        </div>
        <div class="route-info">
          <div class="route-dest">
            <span class="prefix">往</span>${esc(r.destZh)}
            ${r.serviceType && r.serviceType !== '1' ? `<span class="route-special-tag">特別班 ${esc(r.serviceType)}</span>` : ''}
            ${r.special ? '<span class="route-special-tag">特別班</span>' : ''}
          </div>
          <div class="route-orig">由 ${esc(r.origZh)} 開出</div>
        </div>
      </button>
    `
    )
    .join('');

  const moreBtn =
    filtered.length > state.busVisibleCount
      ? `<button class="load-more-btn" id="btn-load-more-routes">顯示更多路線（尚餘 ${filtered.length - state.busVisibleCount} 條）</button>`
      : '';

  els.busRouteList.innerHTML = cardsHtml + moreBtn;

  document.getElementById('btn-load-more-routes')?.addEventListener('click', () => {
    state.busVisibleCount += 80;
    renderBusRouteList();
  });
}

function renderBusDetailMeta() {
  const routeObj = state.selectedRoute;
  if (!routeObj) return;

  let gmbPillsHtml = '';
  if (routeObj.operator === 'GMB' && state.gmbDirections.length > 1) {
    gmbPillsHtml = `
      <div class="gmb-dir-pills" id="gmb-dir-pills">
        ${state.gmbDirections
          .map((d, idx) => {
            const label = `${d.descriptionZh && d.descriptionZh !== '正常班次' ? `[${d.descriptionZh}] ` : ''}往 ${d.destZh}`;
            return `<button class="gmb-dir-pill ${idx === state.gmbDirIndex ? 'active' : ''}" data-gmb-dir-idx="${idx}">${esc(label)}</button>`;
          })
          .join('')}
      </div>
    `;
  }

  els.busDetailMeta.innerHTML = `
    <div class="detail-route-top">
      <span class="op-badge op-${esc(routeObj.operator)}">${esc(routeObj.operatorLabel)}</span>
      <span class="detail-route-num">${esc(routeObj.route)}</span>
      ${routeObj.serviceType !== '1' ? `<span class="route-special-tag">特別班次 ${esc(routeObj.serviceType)}</span>` : ''}
      ${routeObj.descriptionZh && routeObj.descriptionZh !== '正常班次' ? `<span class="route-special-tag">${esc(routeObj.descriptionZh)}</span>` : ''}
    </div>
    <div class="detail-route-dest">往 ${esc(routeObj.destZh)}</div>
    <div class="detail-route-sub">由 ${esc(routeObj.origZh)} 開出 · 點擊車站即睇實時到站，按 ★ 收藏</div>
    ${gmbPillsHtml}
  `;
}

async function openBusRoute(routeObj, gmbDirIdx = 0) {
  state.selectedRoute = { ...routeObj };
  state.selectedRouteStops = [];
  state.expandedStops.clear();
  state.stopEtaCache.clear();
  state.nearestStopId = null;
  state.nearestDistMap.clear();
  if (routeObj.operator !== 'GMB') {
    state.gmbDirections = [];
    state.gmbDirIndex = 0;
  }

  // Hide search list, show detail panel
  els.busRouteList.classList.add('hidden');
  document.querySelector('#view-bus .search-sticky').classList.add('hidden');
  els.busDetailPanel.classList.remove('hidden');

  renderBusDetailMeta();
  els.busStopsList.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';

  try {
    // For GMB, fetch detailed route_id & directions first
    if (routeObj.operator === 'GMB') {
      if (!state.gmbDirections.length || state.gmbDirections[0]?._routeKey !== routeObj.key) {
        const dirs = await fetchGmbRouteDirections(routeObj.region, routeObj.route);
        if (state.selectedRoute?.key !== routeObj.key) return;
        state.gmbDirections = dirs.map((d) => ({ ...d, _routeKey: routeObj.key }));
      }
      if (!state.gmbDirections.length) {
        els.busStopsList.innerHTML = '<div class="empty-state"><h3>暫無此專線小巴路線資料</h3></div>';
        return;
      }
      const chosenIdx = Math.min(gmbDirIdx, state.gmbDirections.length - 1);
      state.gmbDirIndex = chosenIdx;
      const dir = state.gmbDirections[chosenIdx];
      state.selectedRoute = {
        ...routeObj,
        routeId: dir.routeId,
        routeSeq: dir.routeSeq,
        bound: dir.routeSeq,
        origZh: dir.origZh,
        destZh: dir.destZh,
        origEn: dir.origEn,
        destEn: dir.destEn,
        descriptionZh: dir.descriptionZh,
      };
      renderBusDetailMeta();
    }

    const activeRoute = state.selectedRoute;
    const stops = await fetchRouteStops(activeRoute);
    if (state.selectedRoute?.key !== activeRoute.key) return;
    state.selectedRouteStops = stops;

    if (stops.length === 0) {
      els.busStopsList.innerHTML = `
        <div class="empty-state">
          <h3>此方向未有車站資料</h3>
          <p>此路線可能為循環線或單向特別班次，可按右上角「⇄ 轉方向」查看另一方向。</p>
        </div>
      `;
      return;
    }

    renderRouteStops();
  } catch (err) {
    els.busStopsList.innerHTML = `
      <div class="empty-state">
        <h3>載入車站失敗</h3>
        <p>${esc(err.message)}</p>
      </div>
    `;
  }
}

function closeBusRoute() {
  state.selectedRoute = null;
  state.selectedRouteStops = [];
  state.expandedStops.clear();
  els.busDetailPanel.classList.add('hidden');
  els.busRouteList.classList.remove('hidden');
  document.querySelector('#view-bus .search-sticky').classList.remove('hidden');
  renderBusRouteList();
}

function swapBusDirection() {
  const cur = state.selectedRoute;
  if (!cur) return;

  if (cur.operator === 'KMB' || cur.operator === 'CTB' || cur.operator === 'MTRB') {
    const targetBound = cur.bound === 'O' ? 'I' : 'O';
    const opposite = state.routes.find(
      (r) =>
        r.operator === cur.operator &&
        r.route === cur.route &&
        r.bound === targetBound &&
        r.serviceType === cur.serviceType
    );
    if (opposite) {
      openBusRoute(opposite);
      return;
    }
    // Fallback for KMB service_type 1 if special service doesn't have reverse
    const fallback = state.routes.find(
      (r) => r.operator === cur.operator && r.route === cur.route && r.bound === targetBound
    );
    if (fallback) {
      openBusRoute(fallback);
      return;
    }
  } else if (cur.operator === 'NLB') {
    const opposite = state.routes.find(
      (r) => r.operator === 'NLB' && r.route === cur.route && r.routeId !== cur.routeId
    );
    if (opposite) {
      openBusRoute(opposite);
      return;
    }
  } else if (cur.operator === 'GMB' && state.gmbDirections.length > 1) {
    const nextIdx = (state.gmbDirIndex + 1) % state.gmbDirections.length;
    openBusRoute(cur, nextIdx);
    return;
  }

  showToast('此路線只有單向或循環線方向');
}

function makeStopKey(stop) {
  return `${stop.seq}:${stop.stopId}`;
}

function renderRouteStops() {
  const r = state.selectedRoute;
  if (!r) return;

  els.busStopsList.innerHTML = state.selectedRouteStops
    .map((stop) => {
      const sKey = makeStopKey(stop);
      const expanded = state.expandedStops.has(sKey);
      const isNearest = state.nearestStopId === stop.stopId;
      const dist = state.nearestDistMap.get(stop.stopId);

      const bmId = makeBookmarkId({
        kind: 'bus',
        operator: r.operator,
        route: r.route,
        routeId: r.routeId,
        routeSeq: r.routeSeq,
        bound: r.bound,
        serviceType: r.serviceType,
        stopId: stop.stopId,
        seq: stop.seq,
      });
      const starred = isBookmarked(bmId);

      let drawerHtml = '';
      if (expanded) {
        const cache = state.stopEtaCache.get(sKey);
        const actionBar = renderStopActionBar({
          operator: r.operator,
          stopId: stop.stopId,
          poleCode: stop.poleCode,
          locationZh: stop.locationZh,
          lat: stop.lat,
          lng: stop.lng,
          nameZh: stop.nameZh,
        });
        if (!cache || cache.loading) {
          drawerHtml = `<div class="stop-eta-drawer"><div class="eta-empty">查詢實時到站中...</div>${actionBar}</div>`;
        } else if (cache.error) {
          drawerHtml = `<div class="stop-eta-drawer"><div class="eta-empty">查詢失敗：${esc(cache.error)}</div>${actionBar}</div>`;
        } else if (cache.data.length === 0) {
          drawerHtml = `<div class="stop-eta-drawer"><div class="eta-empty">暫無未來 60 分鐘班次（或非服務時間）</div>${actionBar}</div>`;
        } else {
          const rows = cache.data
            .map(
              (e) => `
              <div class="eta-row">
                <div class="eta-main">
                  <span class="eta-min ${minClass(e.minutes)}">${esc(formatMinText(e.minutes))}</span>
                  ${e.clock ? `<span class="eta-clock">${esc(e.clock)}</span>` : ''}
                </div>
                <div class="eta-tags">
                  <span class="eta-tag ${e.isScheduled ? 'sched' : 'live'}">${e.isScheduled ? '原定／預定' : 'GPS 實時'}</span>
                  ${e.remark && !e.isScheduled ? `<span class="eta-tag">${esc(e.remark)}</span>` : ''}
                </div>
              </div>
            `
            )
            .join('');
          drawerHtml = `<div class="stop-eta-drawer"><div class="eta-list">${rows}</div>${actionBar}</div>`;
        }
      }

      return `
        <div class="stop-card ${expanded ? 'expanded' : ''} ${isNearest ? 'nearest' : ''}" data-stop-key="${esc(sKey)}">
          <div class="stop-row" data-toggle-stop="${esc(sKey)}">
            <span class="stop-seq">${stop.seq}</span>
            <div class="stop-name-wrap">
              <div class="stop-name">
                ${esc(stop.nameZh)}
                ${renderStopCodeBadge(r.operator, stop.stopId, stop.poleCode)}
                ${dist != null ? `<span class="dist-tag">約 ${dist < 1000 ? `${Math.round(dist)}m` : `${(dist / 1000).toFixed(1)}km`}</span>` : ''}
              </div>
              ${stop.nameEn ? `<div class="stop-sub">${esc(stop.nameEn)}${stop.fare ? ` · 車費 $${esc(stop.fare)}` : ''}</div>` : ''}
            </div>
            <button
              class="star-btn ${starred ? 'starred' : ''}"
              data-star-stop="${esc(sKey)}"
              title="${starred ? '取消收藏' : '加入常用收藏'}"
              aria-label="${starred ? '取消收藏' : '加入常用收藏'}"
            >${starred ? '★' : '☆'}</button>
          </div>
          ${drawerHtml}
        </div>
      `;
    })
    .join('');
}

async function fetchAndRenderStopEta(stop) {
  const r = state.selectedRoute;
  if (!r) return;
  const sKey = makeStopKey(stop);

  if (!state.stopEtaCache.has(sKey)) {
    state.stopEtaCache.set(sKey, { loading: true, error: null, data: [] });
    renderRouteStops();
  }

  try {
    const [data, gmbCoord] = await Promise.all([
      fetchBusEta({
        operator: r.operator,
        route: r.route,
        routeId: r.routeId,
        routeSeq: r.routeSeq,
        bound: r.bound,
        serviceType: r.serviceType,
        stopId: stop.stopId,
        seq: stop.seq,
      }),
      r.operator === 'GMB' && !Number.isFinite(stop.lat) ? fetchGmbStopCoord(stop.stopId) : Promise.resolve(null),
    ]);
    if (state.selectedRoute?.key !== r.key) return;
    if (gmbCoord) {
      stop.lat = gmbCoord.lat;
      stop.lng = gmbCoord.lng;
    }
    state.stopEtaCache.set(sKey, { loading: false, error: null, data });
    renderRouteStops();
  } catch (err) {
    state.stopEtaCache.set(sKey, { loading: false, error: err.message, data: [] });
    renderRouteStops();
  }
}

async function refreshExpandedBusStops() {
  if (!state.selectedRoute || state.expandedStops.size === 0) return;
  const stopsToUpdate = state.selectedRouteStops.filter((s) => state.expandedStops.has(makeStopKey(s)));
  await Promise.all(stopsToUpdate.map((s) => fetchAndRenderStopEta(s)));
}

async function locateNearestStopOnRoute() {
  if (!state.selectedRouteStops.length) return;
  els.btnNearestStop.disabled = true;
  els.btnNearestStop.textContent = '定位中...';
  showToast('📍 正在定位最近車站...');

  try {
    const pos = await getCurrentPositionSafe();
    if (state.selectedRoute?.operator === 'GMB') {
      state.selectedRouteStops = await resolveGmbStopCoords(state.selectedRouteStops);
    }
    const { latitude, longitude } = pos.coords;
    let bestStop = null;
    let bestDist = Infinity;
    state.nearestDistMap.clear();

    for (const s of state.selectedRouteStops) {
      if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
        const d = haversineMeters(latitude, longitude, s.lat, s.lng);
        state.nearestDistMap.set(s.stopId, d);
        if (d < bestDist) {
          bestDist = d;
          bestStop = s;
        }
      }
    }

    if (bestStop) {
      state.nearestStopId = bestStop.stopId;
      const sKey = makeStopKey(bestStop);
      state.expandedStops.add(sKey);
      renderRouteStops();
      fetchAndRenderStopEta(bestStop);
      const card = els.busStopsList.querySelector(`[data-stop-key="${CSS.escape(sKey)}"]`);
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      showToast(`最近車站：${bestStop.nameZh}（約 ${formatDist(bestDist)}）`);
    } else {
      showToast('此路線車站暫無座標資料');
    }
  } catch (err) {
    showToast(err?.code === 1 ? '請允許瀏覽器定位權限' : formatGeoError(err));
  } finally {
    els.btnNearestStop.disabled = false;
    els.btnNearestStop.textContent = '📍 最近車站';
  }
}

// =========================
// MTR TAB
// =========================
function renderMtrLinePills() {
  const allActive = state.mtrLineFilter === 'ALL';
  const pills = [
    `<button class="mtr-pill ${allActive ? 'active' : ''}" style="${allActive ? 'background:#334155;' : ''}" data-mtr-line="ALL">全部路綫</button>`,
    ...MTR_LINES.map((l) => {
      const active = state.mtrLineFilter === l.code;
      return `
        <button
          class="mtr-pill ${active ? 'active' : ''}"
          style="${active ? `background:${l.color};` : ''}"
          data-mtr-line="${l.code}"
        >
          <span class="mtr-line-dot" style="background:${active ? '#fff' : l.color};"></span>
          ${esc(l.nameZh)}
        </button>
      `;
    }),
  ];
  els.mtrLinePills.innerHTML = pills.join('');
}

function renderMtrStations() {
  if (state.selectedMtr) return;

  renderMtrLinePills();
  const q = state.mtrQuery.trim().toLowerCase();
  const linesToShow =
    state.mtrLineFilter === 'ALL'
      ? MTR_LINES
      : MTR_LINES.filter((l) => l.code === state.mtrLineFilter);

  const items = [];
  for (const line of linesToShow) {
    for (const sta of line.stations) {
      const info = MTR_STATIONS[sta] || { zh: sta, en: sta };
      if (q) {
        const hay = `${info.zh} ${info.en} ${sta} ${line.nameZh} ${line.code}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      items.push({ line, sta, info });
    }
  }

  if (items.length === 0) {
    els.mtrStationList.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-icon">🚇</div>
        <h3>搵唔到符合嘅港鐵站</h3>
        <p>請試下輸入其他站名（例如：旺角、中環、將軍澳、TKO）。</p>
      </div>
    `;
    return;
  }

  els.mtrStationList.innerHTML = items
    .map(
      ({ line, sta, info }) => `
      <button
        class="mtr-station-card"
        style="--line-color:${line.color};"
        data-mtr-open-line="${line.code}"
        data-mtr-open-sta="${sta}"
      >
        <div class="mtr-sta-line-tag">
          <span class="mtr-line-dot" style="background:${line.color};"></span>
          ${esc(line.nameZh)}
        </div>
        <div class="mtr-sta-zh">${esc(info.zh)}</div>
        <div class="mtr-sta-en">${esc(info.en)} · ${sta}</div>
      </button>
    `
    )
    .join('');
}

async function openMtrStation(lineCode, staCode) {
  state.selectedMtr = { line: lineCode, sta: staCode };
  state.mtrSchedule = null;

  els.mtrStationList.classList.add('hidden');
  document.querySelector('#view-mtr .search-sticky').classList.add('hidden');
  els.mtrDetailPanel.classList.remove('hidden');

  const line = MTR_LINE_MAP[lineCode];
  const staInfo = MTR_STATIONS[staCode];
  els.btnMtrMaps.href = buildGoogleMapsUrl({
    lat: staInfo?.lat,
    lng: staInfo?.lng,
    nameZh: `${getStationName(staCode)}港鐵站`,
  });
  updateMtrBookmarkBtn();

  els.mtrDetailMeta.innerHTML = `
    <div class="detail-route-top">
      <span class="op-badge" style="background:${line.color};color:#fff;">${esc(line.nameZh)}</span>
      <span class="detail-route-num">${esc(getStationName(staCode))}站</span>
    </div>
    <div class="detail-route-sub">${esc(getStationEn(staCode))} (${staCode}) · 官方港鐵實時列車班次</div>
  `;

  els.mtrScheduleContent.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
  await refreshSelectedMtr();
}

function updateMtrBookmarkBtn() {
  if (!state.selectedMtr) return;
  const id = makeBookmarkId({ kind: 'mtr', line: state.selectedMtr.line, sta: state.selectedMtr.sta });
  const starred = isBookmarked(id);
  els.btnMtrBookmark.textContent = starred ? '★ 已收藏車站' : '☆ 收藏車站';
  els.btnMtrBookmark.classList.toggle('active', starred);
}

async function refreshSelectedMtr() {
  if (!state.selectedMtr) return;
  const { line, sta } = state.selectedMtr;
  const lineInfo = MTR_LINE_MAP[line];

  try {
    const res = await fetchMtrSchedule(line, sta);
    if (state.selectedMtr?.line !== line || state.selectedMtr?.sta !== sta) return;
    state.mtrSchedule = res;

    if (!res.ok) {
      els.mtrScheduleContent.innerHTML = `
        <div class="empty-state">
          <h3>暫時未能顯示班次</h3>
          <p>${esc(res.message)}</p>
        </div>
      `;
      return;
    }

    const buildSection = (title, trains) => {
      if (!trains || trains.length === 0) return '';
      const rows = trains
        .map(
          (t) => `
          <div class="mtr-train-row">
            <div class="mtr-train-left">
              <span class="plat-badge" style="--line-color:${lineInfo.color};">${esc(t.plat)}</span>
              <div>
                <div class="mtr-train-dest">往 ${esc(getStationName(t.dest))}</div>
                <div class="eta-clock">${esc(getStationEn(t.dest))} · ${esc(t.plat)} 號月台</div>
              </div>
            </div>
            <div class="mtr-train-right">
              <div class="eta-min ${minClass(t.ttnt)}">${esc(formatMinText(t.ttnt))}</div>
              <div class="eta-clock">${esc(t.time)}</div>
            </div>
          </div>
        `
        )
        .join('');
      return `
        <div class="mtr-dir-card" style="--line-color:${lineInfo.color};">
          <div class="mtr-dir-head">
            <span>${esc(title)}</span>
            <span class="eta-clock">${esc(res.currTime.slice(11, 19))}</span>
          </div>
          ${rows}
        </div>
      `;
    };

    const upHtml = buildSection(lineInfo.upLabel, res.up);
    const downHtml = buildSection(lineInfo.downLabel, res.down);
    const delayHtml = res.isDelay ? '<div class="delay-banner">⚠️ 港鐵提示：此路綫目前列車服務有延誤</div>' : '';

    if (!upHtml && !downHtml) {
      els.mtrScheduleContent.innerHTML = `${delayHtml}<div class="empty-state"><h3>暫無班次資料</h3><p>目前可能已過服務時間或為終點站單向落客。</p></div>`;
    } else {
      els.mtrScheduleContent.innerHTML = `${delayHtml}${upHtml}${downHtml}`;
    }
  } catch (err) {
    els.mtrScheduleContent.innerHTML = `
      <div class="empty-state">
        <h3>載入失敗</h3>
        <p>${esc(err.message)}</p>
      </div>
    `;
  }
}

function closeMtrStation() {
  state.selectedMtr = null;
  state.mtrSchedule = null;
  els.mtrDetailPanel.classList.add('hidden');
  els.mtrStationList.classList.remove('hidden');
  document.querySelector('#view-mtr .search-sticky').classList.remove('hidden');
  renderMtrStations();
}

// =========================
// GLOBAL REFRESH & TIMER
// =========================
async function refreshCurrentView() {
  els.btnRefresh.classList.add('spinning');
  state.countdown = 30;
  els.refreshCountdown.textContent = '30s';
  try {
    if (state.activeTab === 'bookmarks') {
      await Promise.all([refreshBookmarksEta(), refreshExpandedNearbyStops()]);
    } else if (state.activeTab === 'bus' && state.selectedRoute) {
      await refreshExpandedBusStops();
    } else if (state.activeTab === 'mtr' && state.selectedMtr) {
      await refreshSelectedMtr();
    }
  } finally {
    setTimeout(() => els.btnRefresh.classList.remove('spinning'), 300);
  }
}

function startAutoRefreshTimer() {
  setInterval(() => {
    if (document.hidden) return;
    state.countdown -= 1;
    if (state.countdown <= 0) {
      refreshCurrentView();
    } else {
      els.refreshCountdown.textContent = `${state.countdown}s`;
    }
  }, 1000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshCurrentView();
    }
  });
}

// =========================
// EVENT LISTENERS
// =========================
function bindEvents() {
  // Bottom Nav
  els.navItems.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Topbar actions
  els.btnRefresh.addEventListener('click', () => {
    refreshCurrentView();
    showToast('已更新實時到站時間');
  });

  els.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  // Bookmarks interactions
  els.bookmarksList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;
    if (action === 'remove') {
      removeBookmark(id);
      state.bookmarkEtaMap.delete(id);
      renderBookmarks();
      showToast('已移除收藏');
    } else if (action === 'up') {
      moveBookmark(id, -1);
      renderBookmarks();
    } else if (action === 'down') {
      moveBookmark(id, 1);
      renderBookmarks();
    } else if (action === 'note') {
      const bm = getBookmarks().find((b) => b.id === id);
      const next = window.prompt('輸入自訂標籤（例如：返工、返屋企，留空可清除）', bm?.note || '');
      if (next !== null) {
        updateBookmarkNote(id, next);
        renderBookmarks();
      }
    }
  });

  // Nearby 1km interactions
  els.btnNearbyLocate.addEventListener('click', () => requestNearbyLocation(false));

  els.nearbyTypeFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nearby-type]');
    if (!btn) return;
    state.nearbyTypeFilter = btn.dataset.nearbyType;
    state.nearbyVisibleCount = 15;
    els.nearbyTypeFilters.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === btn));
    renderNearbyStops();
  });

  els.nearbyRadiusGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-radius]');
    if (!btn) return;
    const nextRadius = Number(btn.dataset.radius);
    if (nextRadius === state.nearbyRadius) return;
    state.nearbyRadius = nextRadius;
    els.nearbyRadiusGroup.querySelectorAll('.radius-btn').forEach((b) => b.classList.toggle('active', b === btn));
    if (state.nearbyCoords) {
      loadNearbyAtCoords(state.nearbyCoords.lat, state.nearbyCoords.lng, state.nearbyCoords.label);
    } else {
      els.nearbySubtitle.textContent = `顯示附近 ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius}m`} 內的九巴／龍運、港鐵巴士及港鐵站`;
      renderNearbyStops();
    }
  });

  els.nearbyList.addEventListener('click', (e) => {
    const presetBtn = e.target.closest('[data-preset-loc]');
    if (presetBtn) {
      const [lat, lng, label] = presetBtn.dataset.presetLoc.split(',');
      loadNearbyAtCoords(parseFloat(lat), parseFloat(lng), label);
      return;
    }

    const starBus = e.target.closest('[data-nearby-star-bus]');
    if (starBus) {
      e.stopPropagation();
      const [stopKey, routeKey] = starBus.dataset.nearbyStarBus.split('|');
      const stop = state.nearbyStops.find((s) => s.id === stopKey);
      const cache = state.nearbyEtaCache.get(stopKey);
      const route = cache?.data?.find((r) => r.key === routeKey);
      if (!stop || !route) return;
      const isMtrb = stop.kind === 'mtrb_stop';
      const res = toggleBookmark({
        kind: 'bus',
        operator: isMtrb ? 'MTRB' : 'KMB',
        operatorLabel: route.operatorLabel,
        route: route.route,
        routeId: null,
        bound: route.bound,
        serviceType: route.serviceType,
        origZh: '',
        destZh: route.destZh,
        stopId: route.stopId || stop.stopId,
        poleCode: isMtrb ? (route.stopId || stop.stopId) : (stop.poleCode || null),
        lat: stop.lat,
        lng: stop.lng,
        stopNameZh: stop.nameZh,
        seq: route.seq,
      });
      renderBookmarks();
      refreshBookmarksEta();
      renderNearbyStops();
      showToast(res.added ? `已收藏 ${route.route}（${stop.nameZh}）` : '已取消收藏');
      return;
    }

    const starMtr = e.target.closest('[data-nearby-star-mtr]');
    if (starMtr) {
      e.stopPropagation();
      const [line, sta] = starMtr.dataset.nearbyStarMtr.split('|');
      const res = toggleBookmark({ kind: 'mtr', line, sta });
      renderBookmarks();
      refreshBookmarksEta();
      renderNearbyStops();
      showToast(res.added ? `已收藏 ${getStationName(sta)}站` : '已取消收藏');
      return;
    }

    const row = e.target.closest('[data-toggle-nearby]');
    if (!row) return;
    const stopId = row.dataset.toggleNearby;
    const stop = state.nearbyStops.find((s) => s.id === stopId);
    if (!stop) return;
    if (state.nearbyExpanded.has(stopId)) {
      state.nearbyExpanded.delete(stopId);
      renderNearbyStops();
    } else {
      state.nearbyExpanded.add(stopId);
      fetchNearbyStopEta(stop);
    }
  });

  // Bus Search & Filters
  els.busSearchInput.addEventListener('input', (e) => {
    state.busQuery = e.target.value;
    state.busVisibleCount = 60;
    els.busSearchClear.classList.toggle('hidden', !state.busQuery);
    renderBusRouteList();
  });

  els.busSearchClear.addEventListener('click', () => {
    els.busSearchInput.value = '';
    state.busQuery = '';
    els.busSearchClear.classList.add('hidden');
    renderBusRouteList();
    els.busSearchInput.focus();
  });

  els.busOperatorFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    state.busOperator = btn.dataset.op;
    state.busVisibleCount = 60;
    els.busOperatorFilters.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === btn));
    els.gmbRegionFilters.classList.toggle('hidden', state.busOperator !== 'GMB');
    renderBusRouteList();
  });

  els.gmbRegionFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-gmb-region]');
    if (!btn) return;
    state.gmbRegion = btn.dataset.gmbRegion;
    state.busVisibleCount = 60;
    els.gmbRegionFilters.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === btn));
    renderBusRouteList();
  });

  els.busDetailMeta.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-gmb-dir-idx]');
    if (!pill || !state.selectedRoute) return;
    const idx = Number(pill.dataset.gmbDirIdx);
    if (idx !== state.gmbDirIndex) {
      openBusRoute(state.selectedRoute, idx);
    }
  });

  els.busRouteList.addEventListener('click', (e) => {
    const card = e.target.closest('.route-card');
    if (!card) return;
    const routeObj = state.routes.find((r) => r.key === card.dataset.routeKey);
    if (routeObj) openBusRoute(routeObj);
  });

  els.btnBusBack.addEventListener('click', closeBusRoute);
  els.btnSwapDir.addEventListener('click', swapBusDirection);
  els.btnNearestStop.addEventListener('click', locateNearestStopOnRoute);

  els.busStopsList.addEventListener('click', (e) => {
    const starBtn = e.target.closest('[data-star-stop]');
    if (starBtn) {
      e.stopPropagation();
      const sKey = starBtn.dataset.starStop;
      const stop = state.selectedRouteStops.find((s) => makeStopKey(s) === sKey);
      const r = state.selectedRoute;
      if (!stop || !r) return;
      const res = toggleBookmark({
        kind: 'bus',
        operator: r.operator,
        operatorLabel: r.operatorLabel,
        region: r.region || null,
        route: r.route,
        routeId: r.routeId || null,
        routeSeq: r.routeSeq || null,
        bound: r.bound,
        serviceType: r.serviceType,
        origZh: r.origZh,
        destZh: r.destZh,
        stopId: stop.stopId,
        poleCode: stop.poleCode || null,
        lat: stop.lat,
        lng: stop.lng,
        stopNameZh: stop.nameZh,
        seq: stop.seq,
      });
      updateBookmarkBadge();
      renderRouteStops();
      showToast(res.added ? `已收藏 ${r.route}（${stop.nameZh}）` : '已取消收藏');
      return;
    }

    const row = e.target.closest('[data-toggle-stop]');
    if (!row) return;
    const sKey = row.dataset.toggleStop;
    const stop = state.selectedRouteStops.find((s) => makeStopKey(s) === sKey);
    if (!stop) return;

    if (state.expandedStops.has(sKey)) {
      state.expandedStops.delete(sKey);
      renderRouteStops();
    } else {
      state.expandedStops.add(sKey);
      fetchAndRenderStopEta(stop);
    }
  });

  // MTR Search & Interactions
  els.mtrSearchInput.addEventListener('input', (e) => {
    state.mtrQuery = e.target.value;
    els.mtrSearchClear.classList.toggle('hidden', !state.mtrQuery);
    renderMtrStations();
  });

  els.mtrSearchClear.addEventListener('click', () => {
    els.mtrSearchInput.value = '';
    state.mtrQuery = '';
    els.mtrSearchClear.classList.add('hidden');
    renderMtrStations();
    els.mtrSearchInput.focus();
  });

  els.mtrLinePills.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-mtr-line]');
    if (!pill) return;
    state.mtrLineFilter = pill.dataset.mtrLine;
    renderMtrStations();
  });

  els.mtrStationList.addEventListener('click', (e) => {
    const card = e.target.closest('.mtr-station-card');
    if (!card) return;
    openMtrStation(card.dataset.mtrOpenLine, card.dataset.mtrOpenSta);
  });

  els.btnMtrBack.addEventListener('click', closeMtrStation);
  els.btnMtrBookmark.addEventListener('click', () => {
    if (!state.selectedMtr) return;
    const { line, sta } = state.selectedMtr;
    const res = toggleBookmark({ kind: 'mtr', line, sta });
    updateBookmarkBadge();
    updateMtrBookmarkBtn();
    showToast(res.added ? `已收藏 ${getStationName(sta)}站` : '已取消收藏');
  });

  // Copy stop code handler (global delegation)
  document.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy-text]');
    if (!copyBtn) return;
    e.stopPropagation();
    const text = copyBtn.dataset.copyText;
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已複製車站代號：${text}`);
    } catch {
      showToast(`車站代號：${text}`);
    }
  });

  // Backup Modal
  els.btnBackup.addEventListener('click', () => {
    els.backupTextarea.value = exportBookmarksJson();
    els.backupModal.classList.remove('hidden');
  });

  els.btnCloseModal.addEventListener('click', () => els.backupModal.classList.add('hidden'));
  els.backupModal.addEventListener('click', (e) => {
    if (e.target === els.backupModal) els.backupModal.classList.add('hidden');
  });

  els.btnCopyBackup.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(els.backupTextarea.value);
      showToast('已複製備份到剪貼簿');
    } catch {
      els.backupTextarea.select();
      showToast('請手動全選並複製內容');
    }
  });

  els.btnImportBackup.addEventListener('click', () => {
    try {
      const imported = importBookmarksJson(els.backupTextarea.value);
      els.backupModal.classList.add('hidden');
      renderBookmarks();
      refreshBookmarksEta();
      showToast(`已成功還原 ${imported.length} 個常用收藏`);
    } catch (err) {
      showToast(`匯入失敗：${err.message}`);
    }
  });
}

// Register PWA Service Worker
function registerSW() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// Init
function init() {
  initTheme();
  bindEvents();
  registerSW();
  updateBookmarkBadge();

  // Always start on Home (Bookmarks + Nearby 1km Stops)
  switchTab('bookmarks');
  startAutoRefreshTimer();

  // Auto-locate nearby 1km stops immediately if location permission is already granted
  if (navigator.permissions?.query) {
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((status) => {
        if (status.state === 'granted') {
          requestNearbyLocation(true);
        }
      })
      .catch(() => {});
  }
}

init();
