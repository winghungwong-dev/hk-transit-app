import { MTR_LINES, MTR_LINE_MAP, MTR_STATIONS, getStationName, getStationEn } from './mtr-data.js?v=21';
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
} from './api.js?v=21';
import {
  searchHkPlaces,
  planTop3Routes,
  getMtrLineInfo,
  getMtrStationZh,
} from './planner.js?v=21';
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
} from './storage.js?v=21';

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

  // Point-to-point route planner (origin defaults to manual text input; GPS is opt-in)
  plannerUseGps: false,
  plannerOrigin: null, // { name, sub, lat, lng }
  plannerDest: null, // { name, sub, lat, lng }
  plannerOriginSuggests: [],
  plannerDestSuggests: [],
  plannerPlans: null, // { top3, allPlans, fewestTransfers, fastest }
  plannerModeFilter: 'TOP3', // 'TOP3' | 'FEWEST_XFER' | 'FASTEST' | 'ALL' | 'MTR' | 'BUS'
  plannerLoading: false,
};

// DOM References
const els = {
  statusSubtitle: document.getElementById('status-subtitle'),
  btnRefresh: document.getElementById('btn-refresh'),
  refreshCountdown: document.getElementById('refresh-countdown'),
  btnTheme: document.getElementById('btn-theme'),
  themeBtnLabel: document.getElementById('theme-btn-label'),
  themePopover: document.getElementById('theme-popover'),
  themeColorMeta: document.getElementById('theme-color-meta'),

  navItems: document.querySelectorAll('.nav-item'),
  bookmarksBadge: document.getElementById('bookmarks-count-badge'),

  views: {
    bookmarks: document.getElementById('view-bookmarks'),
    bus: document.getElementById('view-bus'),
    mtr: document.getElementById('view-mtr'),
    planner: document.getElementById('view-planner'),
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

  btnPlannerGps: document.getElementById('btn-planner-gps'),
  btnPlannerSwap: document.getElementById('btn-planner-swap'),
  btnPlannerGo: document.getElementById('btn-planner-go'),
  plannerOriginInput: document.getElementById('planner-origin-input'),
  plannerOriginClear: document.getElementById('planner-origin-clear'),
  plannerOriginSuggest: document.getElementById('planner-origin-suggest'),
  plannerDestInput: document.getElementById('planner-dest-input'),
  plannerDestClear: document.getElementById('planner-dest-clear'),
  plannerDestSuggest: document.getElementById('planner-dest-suggest'),
  plannerStatus: document.getElementById('planner-status'),
  plannerResults: document.getElementById('planner-results'),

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
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function ownGet(obj, key) {
  return obj && key != null && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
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

// Theme (3 selectable UI styles: A=signboard, B=led, C=bento)
const THEME_META = {
  signboard: { code: 'A', label: '方案 A · 站牌極簡', metaColor: '#f8fafc' },
  led: { code: 'B', label: '方案 B · LED 燈箱', metaColor: '#05080f' },
  bento: { code: 'C', label: '方案 C · 柔和卡片', metaColor: '#f3f0ea' },
};

function normalizeThemeKey(raw) {
  if (raw === 'signboard' || raw === 'led' || raw === 'bento') return raw;
  // Migrate legacy light/dark preference cleanly
  if (raw === 'light') return 'signboard';
  if (raw === 'dark') return 'led';
  return null;
}

function initTheme() {
  const saved = normalizeThemeKey(getSavedTheme());
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'led' : 'signboard'));
}

function applyTheme(themeKey) {
  const key = normalizeThemeKey(themeKey) || 'signboard';
  const info = THEME_META[key];
  document.documentElement.setAttribute('data-theme', key);
  els.themeColorMeta.setAttribute('content', info.metaColor);
  if (els.themeBtnLabel) els.themeBtnLabel.textContent = info.code;
  els.themePopover?.querySelectorAll('[data-pick-theme]').forEach((btn) => {
    const active = btn.dataset.pickTheme === key;
    btn.classList.toggle('active', active);
    btn.querySelector('.theme-opt-check')?.classList.toggle('hidden', !active);
  });
  saveTheme(key);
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
  } else if (tab === 'planner') {
    if (!state.plannerPlans && !state.plannerLoading) {
      renderPlannerEmpty();
    }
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
      const bmSta = bm.kind === 'mtr' ? ownGet(MTR_STATIONS, bm.sta) : null;
      const bmLat = bm.kind === 'mtr' ? bmSta?.lat : bm.lat;
      const bmLng = bm.kind === 'mtr' ? bmSta?.lng : bm.lng;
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
        const lineInfo = ownGet(MTR_LINE_MAP, bm.line) || { nameZh: bm.line, color: '#64748b', upLabel: '上行', downLabel: '下行' };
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
  if (meters < 1000) return `${Math.round(meters)} 米`;
  return `${(meters / 1000).toFixed(2)} 公里`;
}

async function loadNearbyAtCoords(lat, lng, label = '目前位置') {
  state.nearbyCoords = { lat, lng, label };
  state.nearbyLoading = true;
  state.nearbyError = null;
  state.nearbyVisibleCount = 15;
  state.nearbyExpanded.clear();
  state.nearbyEtaCache.clear();
  els.nearbySubtitle.textContent = `正在搜尋「${label}」方圓 ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius} 米`} 內的車站...`;
  renderNearbyStops();

  try {
    const stops = await findNearbyStops(lat, lng, state.nearbyRadius);
    state.nearbyStops = stops;
    state.nearbyLoading = false;
    els.nearbyToolbar.classList.remove('hidden');
    els.nearbySubtitle.textContent = `${label} · ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius} 米`}內找到 ${stops.length} 個車站`;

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

// Shared recent GPS cache (persisted in sessionStorage for instant 1-tap reuse across Home & Route Finder)
let lastGpsFix = null; // { lat, lng, ts }
try {
  const savedFix = JSON.parse(sessionStorage.getItem('hk_transit_last_gps_v1') || 'null');
  if (savedFix && Number.isFinite(savedFix.lat) && Number.isFinite(savedFix.lng)) {
    lastGpsFix = savedFix;
  }
} catch {
  // Ignore
}

function recordGpsFix(lat, lng) {
  lastGpsFix = { lat, lng, ts: Date.now() };
  try {
    sessionStorage.setItem('hk_transit_last_gps_v1', JSON.stringify(lastGpsFix));
  } catch {
    // Ignore
  }
}

function getFreshGpsFix(maxAgeMs = 120000) {
  if (lastGpsFix && Date.now() - lastGpsFix.ts <= maxAgeMs) {
    return lastGpsFix;
  }
  return null;
}

/**
 * Use watchPosition() with automatic clearWatch on first valid fix.
 * Much more reliable than single-shot getCurrentPosition() on iOS Safari / PWA,
 * because iOS CoreLocation often returns transient POSITION_UNAVAILABLE (code 2) on cold start.
 */
function watchForFirstPosition(options, hardTimeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let watchId = null;
    let lastTransientErr = null;

    const cleanup = () => {
      if (watchId != null) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {
          // Ignore
        }
        watchId = null;
      }
    };

    const watchdog = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(lastTransientErr || { code: 3, message: '定位逾時' });
    }, hardTimeoutMs);

    try {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          cleanup();
          recordGpsFix(pos.coords.latitude, pos.coords.longitude);
          resolve(pos);
        },
        (err) => {
          if (settled) return;
          // Permission denied (code 1): fail immediately, do not wait
          if (err && err.code === 1) {
            settled = true;
            clearTimeout(watchdog);
            cleanup();
            reject(err);
            return;
          }
          // Transient cold-start GPS errors (code 2/3): remember & keep watching until watchdog expires!
          lastTransientErr = err;
        },
        options
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(watchdog);
        cleanup();
        reject(err);
      }
    }
  });
}

/**
 * Reliable GPS lookup for iOS Safari / PWA:
 * 1) Fast watchPosition (Wi-Fi/Cell/cached lock, absorbs transient cold errors)
 * 2) High-accuracy watchPosition fallback if fast lock times out
 */
async function getCurrentPositionSafe({ allowCached = false } = {}) {
  if (!navigator.geolocation) {
    throw { code: -1, message: '此瀏覽器不支援 GPS 定位' };
  }
  if (!window.isSecureContext) {
    throw { code: -2, message: 'GPS 定位需要 HTTPS 網址（請使用 GitHub Pages 網址開啟）' };
  }
  if (allowCached) {
    const fresh = getFreshGpsFix(120000);
    if (fresh) {
      return { coords: { latitude: fresh.lat, longitude: fresh.lng } };
    }
  }
  try {
    return await watchForFirstPosition(
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 60000 },
      7500
    );
  } catch (err) {
    if (err && err.code === 1) throw err;
    return await watchForFirstPosition(
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 300000 },
      9500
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
    els.nearbySubtitle.textContent = `顯示附近 ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius} 米`} 內的九巴／龍運、港鐵巴士及港鐵站`;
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
    const radiusLabel = state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius} 米`;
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
        <p>可切換至 1 公里範圍或改睇全部類型；若你在海外測試，可點選香港地區試睇：</p>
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
      ? `<button class="load-more-btn" id="btn-nearby-more">顯示更多附近車站（尚餘 ${filtered.length - state.nearbyVisibleCount} 個）</button>`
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
            <span class="stop-seq">${esc(stop.seq)}</span>
            <div class="stop-name-wrap">
              <div class="stop-name">
                ${esc(stop.nameZh)}
                ${renderStopCodeBadge(r.operator, stop.stopId, stop.poleCode)}
                ${dist != null ? `<span class="dist-tag">約 ${dist < 1000 ? `${Math.round(dist)} 米` : `${(dist / 1000).toFixed(1)} 公里`}</span>` : ''}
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
// POINT-TO-POINT ROUTE PLANNER TAB
// =========================
const PLANNER_EXAMPLES = [
  { orig: '元朗廣場', dest: '淺水灣' },
  { orig: '朗豪坊', dest: '銅鑼灣崇光' },
  { orig: '大埔墟站', dest: '旺角' },
];

function renderPlannerEmpty() {
  const btns = PLANNER_EXAMPLES.map(
    (ex) =>
      `<button type="button" class="chip-btn" data-planner-example="${esc(ex.orig)}|${esc(ex.dest)}">${esc(ex.orig)} → ${esc(ex.dest)}</button>`
  ).join('');
  els.plannerResults.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">🧭</div>
      <h3>輸入起點同目的地，即搵最佳 3 條路線</h3>
      <p>支援港鐵（含轉綫）、九巴／龍運、城巴、新大嶼山巴士、港鐵巴士及轉乘＋步行組合；系統嚴格過濾總步行超過 2 公里或 30 分鐘嘅方案。</p>
      <div class="nearby-preset-row">
        <span class="nearby-preset-label">試搵例子：</span>
        ${btns}
      </div>
    </div>
  `;
}

function updatePlannerGpsUi() {
  els.btnPlannerGps.classList.toggle('active', state.plannerUseGps);
  els.btnPlannerGps.textContent = state.plannerUseGps ? '📍 已用 GPS（更新）' : '📍 用 GPS 定位';
}

function renderSuggestDropdown(listEl, items, role) {
  if (!items || items.length === 0) {
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }
  listEl.innerHTML = items
    .map(
      (p, idx) => `
      <button type="button" class="suggest-item" data-pick-role="${role}" data-pick-idx="${idx}">
        <span class="suggest-name">${esc(p.name)}</span>
        ${p.sub ? `<span class="suggest-sub">${esc(p.sub)}</span>` : ''}
      </button>
    `
    )
    .join('');
  listEl.classList.remove('hidden');
}

function buildTransitMapsUrl(origin, dest) {
  return `https://www.google.com/maps/dir/?api=1&origin=${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}&destination=${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}&travelmode=transit`;
}

function renderPlannerResults(origin, dest, resultObj) {
  els.plannerStatus.classList.add('hidden');

  const top3 = resultObj?.top3 || [];
  const allPlans = resultObj?.allPlans || [];
  const fewestTransfers = resultObj?.fewestTransfers || allPlans;
  const fastest = resultObj?.fastest || allPlans;

  if (allPlans.length === 0) {
    const gUrl = buildTransitMapsUrl(origin, dest);
    els.plannerResults.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🚶</div>
        <h3>未搵到符合步行限制嘅路線</h3>
        <p>由「${esc(origin.name)}」到「${esc(dest.name)}」暫未找到總步行 ≤ 2 公里且 ≤ 30 分鐘嘅港鐵／九巴／城巴／嶼巴／港鐵巴士組合。</p>
        <div class="empty-actions">
          <a class="maps-link-btn" href="${esc(gUrl)}" target="_blank" rel="noopener noreferrer">🗺️ 用 Google Maps 查看所有交通路線</a>
        </div>
      </div>
    `;
    return;
  }

  const mtrPlans = allPlans.filter((p) => p.modeGroup === 'mtr' || p.modeGroup === 'mtr_transfer');
  const busPlans = allPlans.filter((p) => p.modeGroup === 'bus' || p.modeGroup === 'bus_transfer');
  const mode = state.plannerModeFilter;

  const shownPlans =
    mode === 'TOP3'
      ? top3
      : mode === 'FEWEST_XFER'
      ? fewestTransfers
      : mode === 'FASTEST'
      ? fastest
      : mode === 'MTR'
      ? mtrPlans
      : mode === 'BUS'
      ? busPlans
      : allPlans;

  const filterBarHtml = `
    <div class="info-banner" style="margin-bottom:4px;">由「<strong>${esc(origin.name)}</strong>」前往「<strong>${esc(dest.name)}</strong>」</div>
    <div class="filter-row" id="planner-mode-filters" style="padding-top:0;margin-bottom:2px;">
      <button type="button" class="filter-pill ${mode === 'TOP3' ? 'active' : ''}" data-plan-filter="TOP3">⭐ 最佳 ${top3.length} 條</button>
      <button type="button" class="filter-pill ${mode === 'FEWEST_XFER' ? 'active' : ''}" data-plan-filter="FEWEST_XFER">🔀 最少轉車</button>
      <button type="button" class="filter-pill ${mode === 'FASTEST' ? 'active' : ''}" data-plan-filter="FASTEST">⚡ 最快到達</button>
      <button type="button" class="filter-pill ${mode === 'ALL' ? 'active' : ''}" data-plan-filter="ALL">全部轉乘 (${allPlans.length})</button>
      ${mtrPlans.length ? `<button type="button" class="filter-pill ${mode === 'MTR' ? 'active' : ''}" data-plan-filter="MTR">🚇 港鐵轉乘 (${mtrPlans.length})</button>` : ''}
      ${busPlans.length ? `<button type="button" class="filter-pill ${mode === 'BUS' ? 'active' : ''}" data-plan-filter="BUS">🚌 巴士方案 (${busPlans.length})</button>` : ''}
    </div>
  `;

  const medals = ['🥇 推薦 1', '🥈 方案 2', '🥉 方案 3'];
  const gUrl = buildTransitMapsUrl(origin, dest);

  const cardsHtml = shownPlans
    .map((plan, idx) => {
      const summaryParts = [];
      for (const leg of plan.legs) {
        if (leg.kind === 'walk') {
          if (leg.meters >= 60) {
            summaryParts.push(`<span>🚶 ${leg.mins}分</span>`);
          }
        } else if (leg.kind === 'bus') {
          summaryParts.push(`<span class="op-badge op-${esc(leg.operator)}">${esc(leg.operatorLabel)} ${esc(leg.route)}</span>`);
        } else if (leg.kind === 'mtr') {
          const info = getMtrLineInfo(leg.line);
          summaryParts.push(`<span class="op-badge" style="background:${info.color};color:#fff;">${esc(info.nameZh)}</span>`);
        }
      }

      const stepsHtml = plan.legs
        .map((leg) => {
          if (leg.kind === 'walk') {
            return `
              <div class="plan-step">
                <span class="plan-step-icon">${leg.isTransfer ? '🔄' : '🚶'}</span>
                <div class="plan-step-body">
                  <div class="plan-step-title">${leg.isTransfer ? '步行轉乘' : '步行'} ${esc(formatDist(leg.meters))}（約 ${leg.mins} 分鐘）</div>
                  <div class="plan-step-sub">前往 ${esc(leg.toName)}</div>
                </div>
              </div>
            `;
          }
          if (leg.kind === 'bus') {
            const poleHtml = leg.fromPole ? `<span class="stop-code-badge pole">${esc(leg.fromPole)}</span>` : leg.operator === 'MTRB' ? `<span class="stop-code-badge mtrb">${esc(leg.fromStop.stopId)}</span>` : '';
            const etaHtml = leg.liveEtaText
              ? `<span class="plan-live-pill">下班車 ${esc(leg.liveEtaText)}${leg.liveEtaClock ? ` (${esc(leg.liveEtaClock)})` : ''}</span>`
              : '';
            return `
              <div class="plan-step">
                <span class="plan-step-icon">🚌</span>
                <div class="plan-step-body">
                  <div class="plan-step-title">
                    <span class="op-badge op-${esc(leg.operator)}">${esc(leg.operatorLabel)} ${esc(leg.route)}</span>
                    <span>往 ${esc(leg.destZh)}</span>
                    ${etaHtml}
                  </div>
                  <div class="plan-step-sub">
                    上車：${esc(leg.fromStop.nameZh)} ${poleHtml} → 下車：${esc(leg.toStop.nameZh)}（${leg.stops} 個站 · 約 ${leg.mins} 分鐘）
                  </div>
                </div>
              </div>
            `;
          }
          if (leg.kind === 'mtr') {
            const info = getMtrLineInfo(leg.line);
            const etaHtml = leg.liveEtaText
              ? `<span class="plan-live-pill">下班車 ${esc(leg.liveEtaText)}${leg.livePlat ? ` · ${esc(leg.livePlat)}號月台` : ''}</span>`
              : '';
            return `
              <div class="plan-step">
                <span class="plan-step-icon">🚇</span>
                <div class="plan-step-body">
                  <div class="plan-step-title">
                    <span class="op-badge" style="background:${info.color};color:#fff;">${esc(info.nameZh)}</span>
                    <span>${esc(getMtrStationZh(leg.fromSta))}站 → ${esc(getMtrStationZh(leg.toSta))}站</span>
                    ${etaHtml}
                  </div>
                  <div class="plan-step-sub">${leg.stops} 個站 · 約 ${leg.mins} 分鐘</div>
                </div>
              </div>
            `;
          }
          return '';
        })
        .join('');

      return `
        <article class="plan-card ${idx === 0 ? 'best' : ''}">
          <div class="plan-head">
            <div class="plan-badges">
              <span class="plan-rank">${medals[idx] || `方案 ${idx + 1}`}</span>
              <span class="plan-cat">${esc(plan.category)}</span>
              <span class="plan-cat">${plan.transfers === 0 ? '免轉車' : `轉乘 ${plan.transfers} 次`}</span>
            </div>
            <div class="plan-time-col">
              <div class="plan-total-min">約 ${plan.totalMins} 分鐘</div>
              <div class="plan-walk-meta">🚶 總步行 ${esc(formatDist(plan.totalWalkMeters))} · 約 ${plan.totalWalkMins} 分鐘</div>
            </div>
          </div>
          <div class="plan-summary-strip">${summaryParts.join('<span class="plan-arrow">→</span>')}</div>
          <div class="plan-steps">${stepsHtml}</div>
          <div class="plan-footer">
            <span class="eta-clock">✓ 符合步行 ≤ 2 公里 / 30 分鐘</span>
            <a class="maps-link-btn" href="${esc(gUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Google Maps 路線</a>
          </div>
        </article>
      `;
    })
    .join('');

  els.plannerResults.innerHTML = filterBarHtml + cardsHtml;
}

let origSuggestTimer = null;
let destSuggestTimer = null;
let origSuggestSeq = 0;
let destSuggestSeq = 0;

async function runRoutePlanner() {
  clearTimeout(origSuggestTimer);
  clearTimeout(destSuggestTimer);
  origSuggestSeq += 1;
  destSuggestSeq += 1;

  const origText = els.plannerOriginInput.value.replace(/^📍\s*/, '').trim();
  const destText = els.plannerDestInput.value.replace(/^📍\s*/, '').trim();

  if (!state.plannerUseGps && !origText) {
    showToast('請輸入出發地點，或按「📍 用 GPS 定位」');
    els.plannerOriginInput.focus();
    return;
  }
  if (!destText) {
    showToast('請輸入你想去嘅目的地');
    els.plannerDestInput.focus();
    return;
  }

  document.activeElement?.blur?.();
  els.plannerOriginSuggest.classList.add('hidden');
  els.plannerDestSuggest.classList.add('hidden');
  state.plannerLoading = true;
  els.btnPlannerGo.disabled = true;
  els.btnPlannerGo.textContent = '計算最佳路線中...';
  els.plannerStatus.textContent = '正在解析起點與目的地座標...';
  els.plannerStatus.classList.remove('hidden');
  els.plannerResults.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';

  try {
    // Resolve Origin and Destination in parallel if user typed manually without picking dropdown
    const needOriginLookup =
      !state.plannerUseGps &&
      (!state.plannerOrigin || state.plannerOrigin.name.trim() !== origText);
    const needDestLookup =
      !state.plannerDest || state.plannerDest.name.trim() !== destText;

    const [origHits, destHits] = await Promise.all([
      needOriginLookup ? searchHkPlaces(origText) : Promise.resolve(null),
      needDestLookup ? searchHkPlaces(destText) : Promise.resolve(null),
    ]);

    let origin = state.plannerOrigin;
    if (needOriginLookup) {
      if (!origHits || !origHits.length) {
        throw new Error(`搵唔到出發地點「${origText}」，請試輸入較完整嘅香港大廈、商場、街名或港鐵站名`);
      }
      origin = origHits[0];
      state.plannerOrigin = origin;
      els.plannerOriginInput.value = origin.name;
      els.plannerOriginClear.classList.remove('hidden');
    }

    let dest = state.plannerDest;
    if (needDestLookup) {
      if (!destHits || !destHits.length) {
        throw new Error(`搵唔到目的地「${destText}」，請試輸入較完整嘅香港大廈、商場、街名或港鐵站名`);
      }
      dest = destHits[0];
      state.plannerDest = dest;
      els.plannerDestInput.value = dest.name;
      els.plannerDestClear.classList.remove('hidden');
    }

    let resultObj = await planTop3Routes(origin, dest, (msg) => {
      els.plannerStatus.textContent = msg;
    });

    // Smart fallback: if top geocoded origin had 0 routes and a 2nd place match exists (e.g. urban center vs remote lot), try it!
    if ((!resultObj.allPlans || resultObj.allPlans.length === 0) && origHits && origHits.length > 1) {
      const altOrigin = origHits[1];
      const altRes = await planTop3Routes(altOrigin, dest, (msg) => {
        els.plannerStatus.textContent = msg;
      });
      if (altRes.allPlans && altRes.allPlans.length > 0) {
        origin = altOrigin;
        state.plannerOrigin = altOrigin;
        els.plannerOriginInput.value = altOrigin.name;
        resultObj = altRes;
      }
    }

    state.plannerModeFilter = 'TOP3';
    state.plannerPlans = resultObj;
    renderPlannerResults(origin, dest, resultObj);
  } catch (err) {
    els.plannerStatus.classList.add('hidden');
    els.plannerResults.innerHTML = `
      <div class="empty-state">
        <h3>搜尋路線未能完成</h3>
        <p>${esc(err.message || '請稍後再試')}</p>
      </div>
    `;
  } finally {
    state.plannerLoading = false;
    els.btnPlannerGo.disabled = false;
    els.btnPlannerGo.textContent = '🔍 搜尋最佳 3 條路線';
  }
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

  els.btnTheme.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = els.themePopover.classList.toggle('hidden');
    els.btnTheme.setAttribute('aria-expanded', String(!isHidden));
  });

  els.themePopover.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-theme]');
    if (!btn) return;
    const key = btn.dataset.pickTheme;
    applyTheme(key);
    els.themePopover.classList.add('hidden');
    els.btnTheme.setAttribute('aria-expanded', 'false');
    showToast(`已切換：${THEME_META[key]?.label || key}`);
  });

  document.addEventListener('click', (e) => {
    if (!els.themePopover.classList.contains('hidden') && !e.target.closest('.theme-menu-wrap')) {
      els.themePopover.classList.add('hidden');
      els.btnTheme.setAttribute('aria-expanded', 'false');
    }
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
      els.nearbySubtitle.textContent = `顯示附近 ${state.nearbyRadius >= 1000 ? '1 公里' : `${state.nearbyRadius} 米`} 內的九巴／龍運、港鐵巴士及港鐵站`;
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

  // Point-to-Point Route Planner interactions
  els.plannerOriginInput.addEventListener('input', (e) => {
    const val = e.target.value;
    if (state.plannerUseGps) {
      state.plannerUseGps = false;
      updatePlannerGpsUi();
    }
    state.plannerOrigin = null;
    els.plannerOriginClear.classList.toggle('hidden', !val);
    clearTimeout(origSuggestTimer);
    const reqSeq = ++origSuggestSeq;
    if (!val.trim()) {
      els.plannerOriginSuggest.classList.add('hidden');
      return;
    }
    origSuggestTimer = setTimeout(async () => {
      const hits = await searchHkPlaces(val);
      if (reqSeq !== origSuggestSeq || els.plannerOriginInput.value !== val || state.plannerLoading) return;
      state.plannerOriginSuggests = hits;
      renderSuggestDropdown(els.plannerOriginSuggest, hits, 'origin');
    }, 280);
  });

  els.plannerDestInput.addEventListener('input', (e) => {
    const val = e.target.value;
    state.plannerDest = null;
    els.plannerDestClear.classList.toggle('hidden', !val);
    clearTimeout(destSuggestTimer);
    const reqSeq = ++destSuggestSeq;
    if (!val.trim()) {
      els.plannerDestSuggest.classList.add('hidden');
      return;
    }
    destSuggestTimer = setTimeout(async () => {
      const hits = await searchHkPlaces(val);
      if (reqSeq !== destSuggestSeq || els.plannerDestInput.value !== val || state.plannerLoading) return;
      state.plannerDestSuggests = hits;
      renderSuggestDropdown(els.plannerDestSuggest, hits, 'dest');
    }, 280);
  });

  els.plannerOriginClear.addEventListener('click', () => {
    clearTimeout(origSuggestTimer);
    origSuggestSeq += 1;
    state.plannerUseGps = false;
    state.plannerOrigin = null;
    updatePlannerGpsUi();
    els.plannerOriginInput.value = '';
    els.plannerOriginClear.classList.add('hidden');
    els.plannerOriginSuggest.classList.add('hidden');
    els.plannerOriginInput.focus();
  });

  els.plannerDestClear.addEventListener('click', () => {
    clearTimeout(destSuggestTimer);
    destSuggestSeq += 1;
    state.plannerDest = null;
    els.plannerDestInput.value = '';
    els.plannerDestClear.classList.add('hidden');
    els.plannerDestSuggest.classList.add('hidden');
    els.plannerDestInput.focus();
  });

  const handleSuggestPick = (e) => {
    const btn = e.target.closest('[data-pick-role]');
    if (!btn) return;
    e.preventDefault();
    const role = btn.dataset.pickRole;
    const idx = Number(btn.dataset.pickIdx);
    if (role === 'origin') {
      const p = state.plannerOriginSuggests[idx];
      if (!p) return;
      clearTimeout(origSuggestTimer);
      origSuggestSeq += 1;
      state.plannerUseGps = false;
      updatePlannerGpsUi();
      state.plannerOrigin = p;
      els.plannerOriginInput.value = p.name;
      els.plannerOriginClear.classList.remove('hidden');
      els.plannerOriginSuggest.classList.add('hidden');
    } else {
      const p = state.plannerDestSuggests[idx];
      if (!p) return;
      clearTimeout(destSuggestTimer);
      destSuggestSeq += 1;
      state.plannerDest = p;
      els.plannerDestInput.value = p.name;
      els.plannerDestClear.classList.remove('hidden');
      els.plannerDestSuggest.classList.add('hidden');
    }
  };
  // Prevent iOS keyboard blur from swallowing the first tap on suggestions
  els.plannerOriginSuggest.addEventListener('pointerdown', handleSuggestPick);
  els.plannerDestSuggest.addEventListener('pointerdown', handleSuggestPick);
  els.plannerOriginSuggest.addEventListener('click', handleSuggestPick);
  els.plannerDestSuggest.addEventListener('click', handleSuggestPick);

  let plannerGpsSeq = 0;
  const triggerPlannerGps = async (e) => {
    if (e) e.preventDefault();
    if (els.btnPlannerGps.disabled) return;
    document.activeElement?.blur?.();
    clearTimeout(origSuggestTimer);
    origSuggestSeq += 1;
    els.plannerOriginSuggest.classList.add('hidden');

    const reqId = ++plannerGpsSeq;

    // Instant 1-tap fill if we already have a fresh GPS fix (< 2 min old from Home or earlier!)
    const fresh = getFreshGpsFix(120000);
    if (fresh) {
      state.plannerUseGps = true;
      state.plannerOrigin = {
        name: '目前位置（GPS）',
        lat: fresh.lat,
        lng: fresh.lng,
      };
      els.plannerOriginInput.value = '📍 目前位置（GPS）';
      els.plannerOriginClear.classList.remove('hidden');
      updatePlannerGpsUi();
      showToast('已即時套用 GPS 目前位置');
      // Quietly refresh GPS in background for higher precision
      getCurrentPositionSafe({ allowCached: false })
        .then((pos) => {
          if (reqId === plannerGpsSeq && state.plannerUseGps) {
            state.plannerOrigin = {
              name: '目前位置（GPS）',
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
            };
          }
        })
        .catch(() => {});
      return;
    }

    els.btnPlannerGps.disabled = true;
    els.btnPlannerGps.textContent = '定位中...';
    showToast('📍 正在取得你嘅現在位置...');
    try {
      const pos = await getCurrentPositionSafe({ allowCached: false });
      if (reqId !== plannerGpsSeq) return;
      state.plannerUseGps = true;
      state.plannerOrigin = {
        name: '目前位置（GPS）',
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
      };
      els.plannerOriginInput.value = '📍 目前位置（GPS）';
      els.plannerOriginClear.classList.remove('hidden');
      els.plannerOriginSuggest.classList.add('hidden');
      showToast('已用 GPS 鎖定出發地點');
    } catch (err) {
      if (reqId !== plannerGpsSeq) return;
      showToast(formatGeoError(err));
    } finally {
      if (reqId === plannerGpsSeq) {
        els.btnPlannerGps.disabled = false;
        updatePlannerGpsUi();
      }
    }
  };
  els.btnPlannerGps.addEventListener('click', triggerPlannerGps);

  els.btnPlannerSwap.addEventListener('click', () => {
    const oldOrig = state.plannerOrigin;
    const oldOrigVal = els.plannerOriginInput.value;
    state.plannerUseGps = false;
    updatePlannerGpsUi();
    state.plannerOrigin = state.plannerDest;
    state.plannerDest = oldOrig;
    els.plannerOriginInput.value = els.plannerDestInput.value;
    els.plannerDestInput.value = oldOrigVal.replace(/^📍\s*/, '');
    els.plannerOriginClear.classList.toggle('hidden', !els.plannerOriginInput.value);
    els.plannerDestClear.classList.toggle('hidden', !els.plannerDestInput.value);
  });

  els.btnPlannerGo.addEventListener('click', runRoutePlanner);

  [els.plannerOriginInput, els.plannerDestInput].forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runRoutePlanner();
      }
    });
  });

  els.plannerResults.addEventListener('click', (e) => {
    const filterBtn = e.target.closest('[data-plan-filter]');
    if (filterBtn && state.plannerPlans && state.plannerOrigin && state.plannerDest) {
      state.plannerModeFilter = filterBtn.dataset.planFilter;
      renderPlannerResults(state.plannerOrigin, state.plannerDest, state.plannerPlans);
      return;
    }

    const exBtn = e.target.closest('[data-planner-example]');
    if (!exBtn) return;
    const [o, d] = exBtn.dataset.plannerExample.split('|');
    state.plannerUseGps = false;
    updatePlannerGpsUi();
    state.plannerOrigin = null;
    state.plannerDest = null;
    els.plannerOriginInput.value = o;
    els.plannerDestInput.value = d;
    els.plannerOriginClear.classList.remove('hidden');
    els.plannerDestClear.classList.remove('hidden');
    runRoutePlanner();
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
