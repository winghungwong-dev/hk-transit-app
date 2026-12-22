// Unified Hong Kong Transit Open Data API Client
// Sources (Digital Policy Office / DATA.GOV.HK — Zero API Key, CORS Enabled):
// - KMB & LWB: https://data.etabus.gov.hk/v1/transport/kmb/...
// - Citybus:   https://rt.data.gov.hk/v2/transport/citybus/...
// - NLB:       https://rt.data.gov.hk/v2/transport/nlb/...
// - GMB:       https://data.etagmb.gov.hk/...
// - MTR Bus:   https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule
// - MTR:       https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php

import { MTR_STATIONS, MTR_STATION_LINES } from './mtr-data.js?v=20';
import { MTR_BUS_ROUTES } from './mtr-bus-data.js?v=20';

const KMB_BASE = 'https://data.etabus.gov.hk/v1/transport/kmb';
const KMB_WEB_BASE = 'https://search.kmb.hk/KMBWebSite/Function/FunctionRequest.ashx';
const CTB_BASE = 'https://rt.data.gov.hk/v2/transport/citybus';
const NLB_BASE = 'https://rt.data.gov.hk/v2/transport/nlb';
const GMB_BASE = 'https://data.etagmb.gov.hk';
const MTR_BUS_BASE = 'https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule';
const MTR_BASE = 'https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php';

export const GMB_REGION_LABELS = {
  HKI: '港島小巴',
  KLN: '九龍小巴',
  NT: '新界小巴',
};

const DAY_MS = 12 * 60 * 60 * 1000; // Refresh static route/stop caches every 12h

// In-memory caches
let kmbStopMapPromise = null;
let kmbStopMapMem = null;
const ctbStopMem = new Map();
const ctbStopStoreKey = 'hk_transit_ctb_stops_v1';
const gmbStopCoordMem = new Map();
const gmbStopCoordStoreKey = 'hk_transit_gmb_stop_coords_v1';
const kmbPoleMem = new Map();
const kmbPoleStoreKey = 'hk_transit_kmb_poles_v1';

// Load persisted CTB stop cache (small incremental dictionary)
try {
  const saved = JSON.parse(localStorage.getItem(ctbStopStoreKey) || '{}');
  for (const [k, v] of Object.entries(saved)) {
    ctbStopMem.set(k, v);
  }
} catch {
  // Ignore corrupted cache
}

try {
  const savedGmb = JSON.parse(localStorage.getItem(gmbStopCoordStoreKey) || '{}');
  for (const [k, v] of Object.entries(savedGmb)) {
    gmbStopCoordMem.set(k, v);
  }
} catch {
  // Ignore corrupted cache
}

function persistGmbStopCoords() {
  try {
    if (gmbStopCoordMem.size > 1500) return;
    localStorage.setItem(gmbStopCoordStoreKey, JSON.stringify(Object.fromEntries(gmbStopCoordMem.entries())));
  } catch {
    // Quota exceeded is harmless
  }
}

try {
  const savedPoles = JSON.parse(localStorage.getItem(kmbPoleStoreKey) || '{}');
  for (const [k, v] of Object.entries(savedPoles)) {
    kmbPoleMem.set(k, v);
  }
} catch {
  // Ignore corrupted cache
}

function persistKmbPoles() {
  try {
    if (kmbPoleMem.size > 3000) return;
    localStorage.setItem(kmbPoleStoreKey, JSON.stringify(Object.fromEntries(kmbPoleMem.entries())));
  } catch {
    // Quota exceeded is harmless
  }
}

/**
 * Fetch KMB/LWB physical pole codes (e.g. YL280, YL954, KT975), fares, and street locations
 * from KMB's CORS-enabled search endpoint. Safe fallback to empty map on error.
 */
async function fetchKmbWebRouteStops(route, bound, serviceType = '1') {
  try {
    const bNum = bound === 'I' || bound === '2' ? '2' : '1';
    const url = `${KMB_WEB_BASE}?action=getstops&route=${encodeURIComponent(route)}&bound=${bNum}&serviceType=${encodeURIComponent(serviceType)}`;
    const json = await fetchJson(url, 8000);
    const list = json.data?.routeStops || [];
    const bySeq = new Map();
    for (const s of list) {
      const seq1 = Number(s.Seq) + 1;
      const poleCode = extractPoleCode(s.CName || '', s.EName || '');
      const rawFare = parseFloat(s.AirFare);
      bySeq.set(seq1, {
        poleCode,
        locationZh: (s.CLocation || '').trim(),
        fare: Number.isFinite(rawFare) && rawFare > 0 ? rawFare.toFixed(1) : null,
      });
    }
    return bySeq;
  } catch {
    return new Map();
  }
}

/**
 * Resolve & cache physical pole code (e.g. YL280) for a single KMB stop using one of its passing routes
 */
export async function resolveKmbStopPole(stopId, route, bound, serviceType = '1', seq = null) {
  if (kmbPoleMem.has(stopId)) return kmbPoleMem.get(stopId);
  try {
    const dir = bound === 'I' ? 'inbound' : 'outbound';
    const [rsJson, webBySeq] = await Promise.all([
      fetchJson(`${KMB_BASE}/route-stop/${encodeURIComponent(route)}/${dir}/${encodeURIComponent(serviceType)}`, 8000),
      fetchKmbWebRouteStops(route, bound, serviceType),
    ]);
    let changed = false;
    for (const item of rsJson.data || []) {
      const w = webBySeq.get(Number(item.seq));
      if (w && (w.poleCode || w.locationZh)) {
        kmbPoleMem.set(item.stop, { poleCode: w.poleCode || null, locationZh: w.locationZh || '' });
        changed = true;
      }
    }
    if (changed) persistKmbPoles();
    if (kmbPoleMem.has(stopId)) return kmbPoleMem.get(stopId);
    if (seq != null && webBySeq.has(Number(seq))) {
      const w = webBySeq.get(Number(seq));
      return { poleCode: w.poleCode || null, locationZh: w.locationZh || '' };
    }
  } catch {
    // Non-fatal
  }
  return null;
}

export function getCachedKmbPole(stopId) {
  return kmbPoleMem.get(stopId) || null;
}

function persistCtbStops() {
  try {
    // Cap at 1500 stops to keep localStorage lightweight
    if (ctbStopMem.size > 1500) return;
    const obj = Object.fromEntries(ctbStopMem.entries());
    localStorage.setItem(ctbStopStoreKey, JSON.stringify(obj));
  } catch {
    // Quota exceeded is harmless
  }
}

async function fetchJson(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function readCache(key, maxAgeMs = DAY_MS) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.ts > maxAgeMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    // Ignore storage quota errors (e.g. Safari private mode)
  }
}

/**
 * Calculate minutes difference from an ISO/HKT timestamp string
 */
export function calcEtaMinutes(isoOrHktString) {
  if (!isoOrHktString) return null;
  let normalized = isoOrHktString.trim();
  // NLB returns "YYYY-MM-DD HH:MM:SS" without timezone; treat as HKT (+08:00)
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(normalized)) {
    normalized = normalized.replace(' ', 'T') + '+08:00';
  }
  const target = new Date(normalized);
  if (Number.isNaN(target.getTime())) return null;
  const diffMin = Math.floor((target.getTime() - Date.now()) / 60000);
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  return {
    minutes: Math.max(0, diffMin),
    rawMinutes: diffMin,
    clock: `${hh}:${mm}`,
    timestamp: target.getTime(),
  };
}

/**
 * Load all bus & green minibus routes across KMB/LWB, Citybus (CTB), NLB, and GMB
 * Returns unified route objects
 */
export async function loadAllBusRoutes(onProgress) {
  const results = { KMB: [], CTB: [], NLB: [], GMB: [], MTRB: [], errors: [] };

  // MTR Bus & Feeder Bus static routes load instantaneously (0ms)
  results.MTRB = loadMtrBusRoutes();
  onProgress?.('MTRB', results.MTRB);

  const tasks = [
    loadKmbRoutes()
      .then((list) => {
        results.KMB = list;
        onProgress?.('KMB', list);
      })
      .catch((err) => results.errors.push(`九巴載入失敗: ${err.message}`)),

    loadCtbRoutes()
      .then((list) => {
        results.CTB = list;
        onProgress?.('CTB', list);
      })
      .catch((err) => results.errors.push(`城巴載入失敗: ${err.message}`)),

    loadNlbRoutes()
      .then((list) => {
        results.NLB = list;
        onProgress?.('NLB', list);
      })
      .catch((err) => results.errors.push(`嶼巴載入失敗: ${err.message}`)),

    loadGmbRoutes()
      .then((list) => {
        results.GMB = list;
        onProgress?.('GMB', list);
      })
      .catch((err) => results.errors.push(`小巴載入失敗: ${err.message}`)),
  ];

  await Promise.all(tasks);
  return [...results.KMB, ...results.CTB, ...results.MTRB, ...results.NLB, ...results.GMB];
}

export function loadMtrBusRoutes() {
  return MTR_BUS_ROUTES.map((r) => ({
    key: r.key,
    operator: 'MTRB',
    operatorLabel: r.feeder ? '港鐵接駁巴' : '港鐵巴士',
    route: r.route,
    ref: r.ref,
    bound: r.bound,
    serviceType: r.ref !== r.route ? r.ref : '1',
    circular: r.circular,
    origZh: r.origZh,
    destZh: r.destZh,
    origEn: r.origEn,
    destEn: r.destEn,
  }));
}

// Short in-memory cache (15s) for MTR Bus route schedule responses (1 POST returns all stops!)
const mtrBusScheduleCache = new Map();

async function fetchMtrBusRouteSchedule(routeName) {
  const cached = mtrBusScheduleCache.get(routeName);
  if (cached && Date.now() - cached.ts < 15000) {
    return cached.data;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(MTR_BUS_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'zh', routeName: String(routeName) }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    mtrBusScheduleCache.set(routeName, { ts: Date.now(), data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function parseMtrBusStopEntries(scheduleData, stopId) {
  const stopEntry = (scheduleData?.busStop || []).find((s) => s.busStopId === stopId);
  if (!stopEntry) {
    if (scheduleData?.routeStatusRemarkTitle) {
      return [{ minutes: null, clock: null, remark: scheduleData.routeStatusRemarkTitle, isScheduled: false, destZh: '' }];
    }
    return [];
  }
  const buses = stopEntry.bus || [];
  if (buses.length === 0) {
    const rmk = stopEntry.busStopRemark || scheduleData?.routeStatusRemarkTitle || '';
    if (rmk) return [{ minutes: null, clock: null, remark: rmk, isScheduled: false, destZh: '' }];
    return [];
  }
  return buses.slice(0, 3).map((b) => {
    const arrSec = Number(b.arrivalTimeInSecond);
    const depSec = Number(b.departureTimeInSecond);
    const useArr = b.arrivalTimeText && Number.isFinite(arrSec) && arrSec < 86400;
    const sec = useArr ? arrSec : Number.isFinite(depSec) && depSec < 86400 ? depSec : null;
    let clock = null;
    if (sec != null) {
      const t = new Date(Date.now() + sec * 1000);
      clock = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    }
    const isSched = String(b.isScheduled) === '1';
    const rmkParts = [];
    if (b.busRemark) rmkParts.push(b.busRemark);
    if (String(b.isDelayed) === '1') rmkParts.push('延誤');
    if (isSched && !rmkParts.length) rmkParts.push('預定班次');
    return {
      minutes: sec != null ? Math.max(0, Math.floor(sec / 60)) : null,
      clock,
      remark: rmkParts.join(' · '),
      isScheduled: isSched,
      destZh: '',
    };
  });
}

/**
 * Fetch live ETAs for all MTR Bus / Feeder Bus routes serving a grouped nearby physical stop
 */
export async function fetchMtrBusNearbyStopEta(routeRefs) {
  const uniqueRoutes = [...new Set(routeRefs.map((r) => r.route))];
  const scheduleMap = new Map();
  await Promise.all(
    uniqueRoutes.map(async (routeName) => {
      try {
        scheduleMap.set(routeName, await fetchMtrBusRouteSchedule(routeName));
      } catch {
        scheduleMap.set(routeName, null);
      }
    })
  );

  const list = routeRefs.map((r) => {
    const sch = scheduleMap.get(r.route);
    const etas = sch ? parseMtrBusStopEntries(sch, r.stopId) : [];
    return {
      key: `${r.routeKey}:${r.stopId}`,
      operator: 'MTRB',
      operatorLabel: r.operatorLabel,
      route: r.route,
      ref: r.ref,
      bound: r.bound,
      serviceType: r.serviceType,
      stopId: r.stopId,
      seq: r.seq,
      destZh: r.destZh,
      etas,
    };
  });

  list.sort((a, b) => {
    const aHas = a.etas.some((e) => e.minutes != null) ? 0 : 1;
    const bHas = b.etas.some((e) => e.minutes != null) ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    return a.route.localeCompare(b.route, undefined, { numeric: true });
  });
  return list;
}

export async function loadKmbRoutes() {
  const cacheKey = 'hk_transit_kmb_routes_v1';
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const json = await fetchJson(`${KMB_BASE}/route/`);
  const list = (json.data || []).map((r) => ({
    key: `KMB:${r.route}:${r.bound}:${r.service_type}`,
    operator: 'KMB',
    operatorLabel: '九巴',
    route: r.route,
    bound: r.bound, // 'O' | 'I'
    serviceType: String(r.service_type || '1'),
    origZh: r.orig_tc || r.orig_en,
    destZh: r.dest_tc || r.dest_en,
    origEn: r.orig_en || '',
    destEn: r.dest_en || '',
  }));

  writeCache(cacheKey, list);
  return list;
}

export async function loadCtbRoutes() {
  const cacheKey = 'hk_transit_ctb_routes_v1';
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const json = await fetchJson(`${CTB_BASE}/route/CTB`);
  const list = [];
  for (const r of json.data || []) {
    // Expand into Outbound and Inbound cards so users can directly pick direction
    list.push({
      key: `CTB:${r.route}:O`,
      operator: 'CTB',
      operatorLabel: '城巴',
      route: r.route,
      bound: 'O',
      serviceType: '1',
      origZh: r.orig_tc || r.orig_en,
      destZh: r.dest_tc || r.dest_en,
      origEn: r.orig_en || '',
      destEn: r.dest_en || '',
    });
    if (r.orig_tc !== r.dest_tc) {
      list.push({
        key: `CTB:${r.route}:I`,
        operator: 'CTB',
        operatorLabel: '城巴',
        route: r.route,
        bound: 'I',
        serviceType: '1',
        origZh: r.dest_tc || r.dest_en,
        destZh: r.orig_tc || r.orig_en,
        origEn: r.dest_en || '',
        destEn: r.orig_en || '',
      });
    }
  }

  writeCache(cacheKey, list);
  return list;
}

export async function loadNlbRoutes() {
  const cacheKey = 'hk_transit_nlb_routes_v1';
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const json = await fetchJson(`${NLB_BASE}/route.php?action=list`);
  const list = (json.routes || []).map((r) => {
    const partsZh = (r.routeName_c || '').split('>').map((s) => s.trim());
    const partsEn = (r.routeName_e || '').split('>').map((s) => s.trim());
    return {
      key: `NLB:${r.routeId}`,
      operator: 'NLB',
      operatorLabel: '嶼巴',
      route: String(r.routeNo),
      routeId: String(r.routeId),
      bound: 'O',
      serviceType: '1',
      origZh: partsZh[0] || r.routeName_c || '',
      destZh: partsZh[1] || r.routeName_c || '',
      origEn: partsEn[0] || r.routeName_e || '',
      destEn: partsEn[1] || r.routeName_e || '',
      special: Boolean(r.specialRoute),
      overnight: Boolean(r.overnightRoute),
    };
  });

  writeCache(cacheKey, list);
  return list;
}

export async function loadGmbRoutes() {
  const cacheKey = 'hk_transit_gmb_routes_v1';
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const json = await fetchJson(`${GMB_BASE}/route`);
  const regions = json.data?.routes || {};
  const list = [];

  for (const region of ['HKI', 'KLN', 'NT']) {
    const codes = regions[region] || [];
    const regionZh = GMB_REGION_LABELS[region] || '專線小巴';
    for (const code of codes) {
      list.push({
        key: `GMB:${region}:${code}`,
        operator: 'GMB',
        operatorLabel: regionZh,
        region,
        route: String(code),
        bound: '1',
        serviceType: '1',
        origZh: region === 'HKI' ? '香港島' : region === 'KLN' ? '九龍' : '新界',
        destZh: `${regionZh} ${code} 號線（點擊查看方向及車站）`,
        origEn: region,
        destEn: `Green Minibus ${code}`,
      });
    }
  }

  writeCache(cacheKey, list);
  return list;
}

/**
 * Fetch detailed GMB variants & directions for a region + route code
 * Returns flattened array of selectable directions: [{ routeId, routeSeq, descriptionZh, origZh, destZh, origEn, destEn }]
 */
export async function fetchGmbRouteDirections(region, routeCode) {
  const json = await fetchJson(
    `${GMB_BASE}/route/${encodeURIComponent(region)}/${encodeURIComponent(routeCode)}`
  );
  const dirs = [];
  for (const variant of json.data || []) {
    const descZh = variant.description_tc || '';
    for (const d of variant.directions || []) {
      dirs.push({
        routeId: String(variant.route_id),
        routeSeq: String(d.route_seq),
        descriptionZh: descZh,
        origZh: d.orig_tc || d.orig_en || '',
        destZh: d.dest_tc || d.dest_en || '',
        origEn: d.orig_en || '',
        destEn: d.dest_en || '',
        remarksZh: d.remarks_tc || '',
      });
    }
  }
  return dirs;
}

/**
 * Lazily resolve GPS coordinates for GMB stops (used when user taps Nearest Stop)
 */
export async function resolveGmbStopCoords(stops, concurrency = 8) {
  const missing = stops.filter((s) => !gmbStopCoordMem.has(String(s.stopId)));
  if (missing.length > 0) {
    let cursor = 0;
    async function worker() {
      while (cursor < missing.length) {
        const s = missing[cursor++];
        try {
          const json = await fetchJson(`${GMB_BASE}/stop/${encodeURIComponent(s.stopId)}`, 8000);
          const wgs = json.data?.coordinates?.wgs84;
          if (wgs && Number.isFinite(Number(wgs.latitude)) && Number.isFinite(Number(wgs.longitude))) {
            gmbStopCoordMem.set(String(s.stopId), {
              lat: Number(wgs.latitude),
              lng: Number(wgs.longitude),
            });
          }
        } catch {
          // Ignore individual coordinate failure
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()));
    persistGmbStopCoords();
  }

  return stops.map((s) => {
    const c = gmbStopCoordMem.get(String(s.stopId));
    return c ? { ...s, lat: c.lat, lng: c.lng } : s;
  });
}

/**
 * Extract human-readable KMB pole code if embedded in stop name, e.g. "(MK110)" or "(KT215)"
 */
export function extractPoleCode(nameZh = '', nameEn = '') {
  const m =
    String(nameZh).match(/\(([A-Z]{1,3}\d{2,4}[A-Z]?)\)/i) ||
    String(nameEn).match(/\(([A-Z]{1,3}\d{2,4}[A-Z]?)\)/i);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Fetch WGS84 coordinates for a single GMB stop (cached in memory & localStorage)
 */
export async function fetchGmbStopCoord(stopId) {
  const key = String(stopId);
  if (gmbStopCoordMem.has(key)) return gmbStopCoordMem.get(key);
  try {
    const json = await fetchJson(`${GMB_BASE}/stop/${encodeURIComponent(key)}`, 8000);
    const wgs = json.data?.coordinates?.wgs84;
    if (wgs && Number.isFinite(Number(wgs.latitude)) && Number.isFinite(Number(wgs.longitude))) {
      const coord = { lat: Number(wgs.latitude), lng: Number(wgs.longitude) };
      gmbStopCoordMem.set(key, coord);
      persistGmbStopCoords();
      return coord;
    }
  } catch {
    // Fallback gracefully
  }
  return null;
}

/**
 * Load master KMB stop dictionary (6,700+ stops) into memory (and optionally session/local cache)
 */
export async function getKmbStopMap() {
  if (kmbStopMapMem) return kmbStopMapMem;
  if (!kmbStopMapPromise) {
    kmbStopMapPromise = fetchJson(`${KMB_BASE}/stop`, 20000)
      .then((json) => {
        const map = new Map();
        for (const s of json.data || []) {
          const nameZh = s.name_tc || s.name_en;
          const nameEn = s.name_en || '';
          map.set(s.stop, {
            id: s.stop,
            poleCode: extractPoleCode(nameZh, nameEn),
            nameZh,
            nameEn,
            lat: parseFloat(s.lat),
            lng: parseFloat(s.long),
          });
        }
        kmbStopMapMem = map;
        return map;
      })
      .catch((err) => {
        kmbStopMapPromise = null;
        throw err;
      });
  }
  return kmbStopMapPromise;
}

/**
 * Fetch ordered stops for a route across KMB, CTB, or NLB
 */
export async function fetchRouteStops(routeObj) {
  if (routeObj.operator === 'KMB') {
    const dir = routeObj.bound === 'I' ? 'inbound' : 'outbound';
    const [rsJson, stopMap, webBySeq] = await Promise.all([
      fetchJson(`${KMB_BASE}/route-stop/${encodeURIComponent(routeObj.route)}/${dir}/${encodeURIComponent(routeObj.serviceType)}`),
      getKmbStopMap(),
      fetchKmbWebRouteStops(routeObj.route, routeObj.bound, routeObj.serviceType),
    ]);
    let poleUpdated = false;
    const stops = (rsJson.data || []).map((item) => {
      const info = stopMap.get(item.stop) || {};
      const seqNum = Number(item.seq);
      const webInfo = webBySeq.get(seqNum);
      const cachedPole = kmbPoleMem.get(item.stop);
      const poleCode = webInfo?.poleCode || cachedPole?.poleCode || info.poleCode || extractPoleCode(info.nameZh, info.nameEn);
      const locationZh = webInfo?.locationZh || cachedPole?.locationZh || '';
      if (webInfo && (webInfo.poleCode || webInfo.locationZh)) {
        kmbPoleMem.set(item.stop, { poleCode: poleCode || null, locationZh });
        poleUpdated = true;
      }
      return {
        seq: seqNum,
        stopId: item.stop,
        poleCode: poleCode || null,
        locationZh,
        fare: webInfo?.fare || null,
        nameZh: info.nameZh || `車站 ${item.stop}`,
        nameEn: info.nameEn || '',
        lat: info.lat,
        lng: info.lng,
      };
    });
    if (poleUpdated) persistKmbPoles();
    return stops;
  }

  if (routeObj.operator === 'CTB') {
    const dir = routeObj.bound === 'I' ? 'inbound' : 'outbound';
    const rsJson = await fetchJson(
      `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(routeObj.route)}/${dir}`
    );
    const items = rsJson.data || [];
    if (items.length === 0) return [];

    // Resolve stop names in small concurrent batches (cached in localStorage)
    const missingIds = items.map((i) => i.stop).filter((id) => !ctbStopMem.has(id));
    if (missingIds.length > 0) {
      await resolveCtbStopsBatched(missingIds, 8);
      persistCtbStops();
    }

    return items.map((item) => {
      const info = ctbStopMem.get(item.stop) || {};
      return {
        seq: Number(item.seq),
        stopId: item.stop,
        poleCode: info.poleCode || extractPoleCode(info.nameZh, info.nameEn),
        nameZh: info.nameZh || `車站 ${item.stop}`,
        nameEn: info.nameEn || '',
        lat: info.lat,
        lng: info.lng,
      };
    });
  }

  if (routeObj.operator === 'NLB') {
    const json = await fetchJson(
      `${NLB_BASE}/stop.php?action=list&routeId=${encodeURIComponent(routeObj.routeId)}`
    );
    return (json.stops || []).map((s, idx) => ({
      seq: idx + 1,
      stopId: String(s.stopId),
      nameZh: s.stopName_c || s.stopName_e,
      nameEn: s.stopName_e || '',
      locationZh: s.stopLocation_c || '',
      fare: s.fare,
      lat: parseFloat(s.latitude),
      lng: parseFloat(s.longitude),
    }));
  }

  if (routeObj.operator === 'GMB') {
    const json = await fetchJson(
      `${GMB_BASE}/route-stop/${encodeURIComponent(routeObj.routeId)}/${encodeURIComponent(routeObj.routeSeq || '1')}`
    );
    return (json.data?.route_stops || []).map((s) => {
      const coord = gmbStopCoordMem.get(String(s.stop_id));
      return {
        seq: Number(s.stop_seq),
        stopId: String(s.stop_id),
        nameZh: s.name_tc || s.name_en,
        nameEn: s.name_en || '',
        lat: coord?.lat,
        lng: coord?.lng,
      };
    });
  }

  if (routeObj.operator === 'MTRB') {
    const found = MTR_BUS_ROUTES.find((r) => r.key === routeObj.key);
    return (found?.stops || []).map((s) => ({
      seq: s.seq,
      stopId: s.stopId,
      poleCode: s.stopId,
      nameZh: s.nameZh,
      nameEn: s.nameEn,
      lat: s.lat,
      lng: s.lng,
    }));
  }

  return [];
}

async function resolveCtbStopsBatched(stopIds, concurrency = 8) {
  let cursor = 0;
  async function worker() {
    while (cursor < stopIds.length) {
      const id = stopIds[cursor++];
      try {
        const json = await fetchJson(`${CTB_BASE}/stop/${encodeURIComponent(id)}`, 8000);
        const d = json.data;
        if (d && d.stop) {
          ctbStopMem.set(id, {
            id: d.stop,
            nameZh: d.name_tc || d.name_en,
            nameEn: d.name_en || '',
            lat: parseFloat(d.lat),
            lng: parseFloat(d.long),
          });
        }
      } catch {
        // Fallback silently for individual stop lookup failure
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, stopIds.length) }, () => worker());
  await Promise.all(workers);
}

/**
 * Fetch real-time bus ETAs for a single route + stop
 * Returns normalized array: [{ minutes, clock, remark, isScheduled, destZh }]
 */
export async function fetchBusEta({ operator, route, routeId, routeSeq, bound, serviceType = '1', stopId, seq }) {
  if (operator === 'KMB') {
    const json = await fetchJson(
      `${KMB_BASE}/eta/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}/${encodeURIComponent(serviceType)}`
    );
    let rows = (json.data || []).filter((r) => !bound || r.dir === bound);
    // If route visits the same stop twice (loop), narrow to exact seq when available
    if (seq != null) {
      const exactSeq = rows.filter((r) => Number(r.seq) === Number(seq));
      if (exactSeq.length > 0) rows = exactSeq;
    }
    return rows
      .sort((a, b) => (a.eta_seq || 0) - (b.eta_seq || 0))
      .slice(0, 3)
      .map((r) => {
        const parsed = calcEtaMinutes(r.eta);
        const rmk = r.rmk_tc || '';
        return {
          minutes: parsed ? parsed.minutes : null,
          clock: parsed ? parsed.clock : null,
          remark: rmk,
          isScheduled: rmk.includes('原定') || rmk.includes('預定'),
          destZh: r.dest_tc || '',
        };
      });
  }

  if (operator === 'CTB') {
    const json = await fetchJson(
      `${CTB_BASE}/eta/CTB/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}`
    );
    let rows = (json.data || []).filter((r) => !bound || r.dir === bound);
    if (seq != null) {
      const exactSeq = rows.filter((r) => Number(r.seq) === Number(seq));
      if (exactSeq.length > 0) rows = exactSeq;
    }
    return rows
      .sort((a, b) => (a.eta_seq || 0) - (b.eta_seq || 0))
      .slice(0, 3)
      .map((r) => {
        const parsed = calcEtaMinutes(r.eta);
        const rmk = r.rmk_tc || '';
        return {
          minutes: parsed ? parsed.minutes : null,
          clock: parsed ? parsed.clock : null,
          remark: rmk,
          isScheduled: rmk.includes('預定') || rmk.includes('原定'),
          destZh: r.dest_tc || '',
        };
      });
  }

  if (operator === 'NLB') {
    const json = await fetchJson(
      `${NLB_BASE}/stop.php?action=estimatedArrivals&routeId=${encodeURIComponent(routeId)}&stopId=${encodeURIComponent(stopId)}&language=zh`
    );
    return (json.estimatedArrivals || []).slice(0, 3).map((r) => {
      const parsed = calcEtaMinutes(r.estimatedArrivalTime);
      const isSched = Number(r.noGPS) === 1;
      return {
        minutes: parsed ? parsed.minutes : null,
        clock: parsed ? parsed.clock : null,
        remark: isSched ? '預定班次' : (r.routeVariantName || ''),
        isScheduled: isSched,
        destZh: '',
      };
    });
  }

  if (operator === 'GMB') {
    const json = await fetchJson(
      `${GMB_BASE}/eta/route-stop/${encodeURIComponent(routeId)}/${encodeURIComponent(routeSeq || bound || '1')}/${encodeURIComponent(seq)}`
    );
    const d = json.data;
    if (!d || d.enabled === false) {
      if (d?.description_tc) {
        return [{ minutes: null, clock: null, remark: d.description_tc, isScheduled: false, destZh: '' }];
      }
      return [];
    }
    return (d.eta || []).slice(0, 3).map((r) => {
      const parsed = calcEtaMinutes(r.timestamp);
      const rmk = r.remarks_tc || '';
      const isSched = rmk.includes('未開出') || (r.remarks_en || '').toLowerCase().includes('scheduled');
      return {
        minutes: Number.isFinite(Number(r.diff)) ? Math.max(0, Number(r.diff)) : parsed ? parsed.minutes : null,
        clock: parsed ? parsed.clock : null,
        remark: rmk,
        isScheduled: isSched,
        destZh: '',
      };
    });
  }

  if (operator === 'MTRB') {
    const data = await fetchMtrBusRouteSchedule(route);
    return parseMtrBusStopEntries(data, stopId);
  }

  return [];
}

/**
 * Fetch ALL routes arriving at a single KMB/LWB stop in one call
 * Returns grouped array: [{ operator, operatorLabel, route, bound, serviceType, seq, destZh, etas }]
 */
export async function fetchKmbStopEta(stopId) {
  const json = await fetchJson(`${KMB_BASE}/stop-eta/${encodeURIComponent(stopId)}`);
  const groups = new Map();

  for (const r of json.data || []) {
    const key = `${r.route}:${r.dir}:${r.service_type}:${r.seq}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        operator: 'KMB',
        operatorLabel: r.co === 'LWB' ? '龍運' : '九巴',
        route: r.route,
        bound: r.dir,
        serviceType: String(r.service_type || '1'),
        seq: Number(r.seq),
        destZh: r.dest_tc || r.dest_en || '',
        etas: [],
      });
    }
    const parsed = calcEtaMinutes(r.eta);
    const rmk = r.rmk_tc || '';
    if (parsed || rmk) {
      groups.get(key).etas.push({
        etaSeq: Number(r.eta_seq || 99),
        minutes: parsed ? parsed.minutes : null,
        clock: parsed ? parsed.clock : null,
        remark: rmk,
        isScheduled: rmk.includes('原定') || rmk.includes('預定'),
      });
    }
  }

  const list = Array.from(groups.values()).map((g) => {
    g.etas.sort((a, b) => a.etaSeq - b.etaSeq);
    g.etas = g.etas.slice(0, 3);
    return g;
  });

  // Sort: routes with an actual imminent ETA first, then naturally by route number
  list.sort((a, b) => {
    const aHas = a.etas.some((e) => e.minutes != null) ? 0 : 1;
    const bHas = b.etas.some((e) => e.minutes != null) ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    return a.route.localeCompare(b.route, undefined, { numeric: true });
  });

  return list;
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

/**
 * Find all KMB/LWB bus stops and MTR stations within radiusMeters (default 1000m)
 */
export async function findNearbyStops(lat, lng, radiusMeters = 1000) {
  const kmbMap = await getKmbStopMap();
  const nearby = [];

  // 1. All KMB / LWB stops
  for (const s of kmbMap.values()) {
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    // Fast bounding-box pre-filter (~0.011 deg ≈ 1.2km)
    if (Math.abs(s.lat - lat) > 0.015 || Math.abs(s.lng - lng) > 0.015) continue;
    const dist = haversineMeters(lat, lng, s.lat, s.lng);
    if (dist <= radiusMeters) {
      const cachedPole = kmbPoleMem.get(s.id);
      nearby.push({
        id: `KMB_STOP:${s.id}`,
        kind: 'kmb_stop',
        stopId: s.id,
        poleCode: cachedPole?.poleCode || s.poleCode || null,
        locationZh: cachedPole?.locationZh || '',
        nameZh: s.nameZh,
        nameEn: s.nameEn,
        lat: s.lat,
        lng: s.lng,
        dist,
      });
    }
  }

  // 2. All MTR Bus & Feeder Bus stops (grouped by physical location + name so multiple routes share 1 card)
  const mtrbGroups = new Map();
  for (const r of MTR_BUS_ROUTES) {
    for (const s of r.stops) {
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
      if (Math.abs(s.lat - lat) > 0.015 || Math.abs(s.lng - lng) > 0.015) continue;
      const dist = haversineMeters(lat, lng, s.lat, s.lng);
      if (dist > radiusMeters) continue;
      const gKey = `${s.nameZh}|${s.lat.toFixed(4)}|${s.lng.toFixed(4)}`;
      if (!mtrbGroups.has(gKey)) {
        mtrbGroups.set(gKey, {
          id: `MTRB_STOP:${s.stopId}`,
          kind: 'mtrb_stop',
          stopId: s.stopId,
          poleCode: s.stopId,
          nameZh: s.nameZh,
          nameEn: s.nameEn,
          lat: s.lat,
          lng: s.lng,
          dist,
          routeRefs: [],
        });
      }
      const grp = mtrbGroups.get(gKey);
      if (dist < grp.dist) grp.dist = dist;
      grp.routeRefs.push({
        routeKey: r.key,
        route: r.route,
        ref: r.ref,
        bound: r.bound,
        serviceType: r.ref !== r.route ? r.ref : '1',
        operatorLabel: r.feeder ? '港鐵接駁巴' : '港鐵巴士',
        destZh: r.destZh,
        stopId: s.stopId,
        seq: s.seq,
      });
    }
  }
  for (const grp of mtrbGroups.values()) {
    nearby.push(grp);
  }

  // 3. All MTR stations
  for (const [code, info] of Object.entries(MTR_STATIONS)) {
    if (!Number.isFinite(info.lat) || !Number.isFinite(info.lng)) continue;
    if (Math.abs(info.lat - lat) > 0.015 || Math.abs(info.lng - lng) > 0.015) continue;
    const dist = haversineMeters(lat, lng, info.lat, info.lng);
    if (dist <= radiusMeters) {
      nearby.push({
        id: `MTR_STA:${code}`,
        kind: 'mtr_station',
        sta: code,
        lines: MTR_STATION_LINES[code] || [],
        nameZh: `${info.zh}站`,
        nameEn: info.en,
        lat: info.lat,
        lng: info.lng,
        dist,
      });
    }
  }

  nearby.sort((a, b) => a.dist - b.dist);
  return nearby;
}

/**
 * Fetch real-time MTR Next Train schedule
 */
export async function fetchMtrSchedule(line, sta) {
  const json = await fetchJson(`${MTR_BASE}?line=${encodeURIComponent(line)}&sta=${encodeURIComponent(sta)}`);
  if (json.status === 0) {
    return {
      ok: false,
      isDelay: true,
      message: json.message || '港鐵暫時未能提供此站實時列車資訊',
      up: [],
      down: [],
      currTime: json.curr_time || '',
    };
  }
  const key = `${line}-${sta}`;
  const entry = json.data?.[key] || {};
  const mapTrain = (t) => ({
    seq: Number(t.seq || 0),
    dest: t.dest,
    plat: t.plat,
    ttnt: Number(t.ttnt),
    time: (t.time || '').slice(11, 16),
    valid: t.valid !== 'N',
  });
  return {
    ok: true,
    isDelay: json.isdelay === 'Y',
    message: json.message || '',
    currTime: entry.curr_time || json.curr_time || '',
    up: (entry.UP || []).map(mapTrain),
    down: (entry.DOWN || []).map(mapTrain),
  };
}
