// Unified Hong Kong Transit Open Data API Client
// Sources (Digital Policy Office / DATA.GOV.HK — Zero API Key, CORS Enabled):
// - KMB & LWB: https://data.etabus.gov.hk/v1/transport/kmb/...
// - Citybus:   https://rt.data.gov.hk/v2/transport/citybus/...
// - NLB:       https://rt.data.gov.hk/v2/transport/nlb/...
// - MTR:       https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php

const KMB_BASE = 'https://data.etabus.gov.hk/v1/transport/kmb';
const CTB_BASE = 'https://rt.data.gov.hk/v2/transport/citybus';
const NLB_BASE = 'https://rt.data.gov.hk/v2/transport/nlb';
const MTR_BASE = 'https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php';

const DAY_MS = 12 * 60 * 60 * 1000; // Refresh static route/stop caches every 12h

// In-memory caches
let kmbStopMapPromise = null;
let kmbStopMapMem = null;
const ctbStopMem = new Map();
const ctbStopStoreKey = 'hk_transit_ctb_stops_v1';

// Load persisted CTB stop cache (small incremental dictionary)
try {
  const saved = JSON.parse(localStorage.getItem(ctbStopStoreKey) || '{}');
  for (const [k, v] of Object.entries(saved)) {
    ctbStopMem.set(k, v);
  }
} catch {
  // Ignore corrupted cache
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
 * Load all bus routes across KMB/LWB, Citybus (CTB), and NLB
 * Returns unified route objects
 */
export async function loadAllBusRoutes(onProgress) {
  const results = { KMB: [], CTB: [], NLB: [], errors: [] };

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
  ];

  await Promise.all(tasks);
  return [...results.KMB, ...results.CTB, ...results.NLB];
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
          map.set(s.stop, {
            id: s.stop,
            nameZh: s.name_tc || s.name_en,
            nameEn: s.name_en || '',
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
    const [rsJson, stopMap] = await Promise.all([
      fetchJson(`${KMB_BASE}/route-stop/${encodeURIComponent(routeObj.route)}/${dir}/${encodeURIComponent(routeObj.serviceType)}`),
      getKmbStopMap(),
    ]);
    return (rsJson.data || []).map((item) => {
      const info = stopMap.get(item.stop) || {};
      return {
        seq: Number(item.seq),
        stopId: item.stop,
        nameZh: info.nameZh || `車站 ${item.stop}`,
        nameEn: info.nameEn || '',
        lat: info.lat,
        lng: info.lng,
      };
    });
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
export async function fetchBusEta({ operator, route, routeId, bound, serviceType = '1', stopId, seq }) {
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

  return [];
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
