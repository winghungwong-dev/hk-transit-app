// Hong Kong Multi-Modal Point-to-Point Route Planner
// Covers: MTR (10 lines) + KMB/LWB + Citybus (CTB) + NLB + MTR Bus/Feeder Bus + Walking
// Strict walking cap: total walk <= 2000m AND <= 30 minutes

import { MTR_LINES, MTR_LINE_MAP, MTR_STATIONS, getStationName } from './mtr-data.js?v=20';
import { MTR_BUS_ROUTES } from './mtr-bus-data.js?v=20';
import { TD_BUS_STOPS, TD_BUS_ROUTES } from './ctb-nlb-data.js?v=20';
import {
  getKmbStopMap,
  loadKmbRoutes,
  fetchBusEta,
  fetchMtrSchedule,
  getCachedKmbPole,
} from './api.js?v=20';

const KMB_ALL_ROUTESTOPS_URL = 'https://data.etabus.gov.hk/v1/transport/kmb/route-stop';
const HK_GEO_SEARCH_URL = 'https://www.map.gov.hk/gs/api/v1.0.0/locationSearch';
const PHOTON_SEARCH_URL = 'https://photon.komoot.io/api/';
const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

export const MAX_WALK_METERS = 2000;
export const MAX_WALK_MINUTES = 30;
const WALK_SPEED_MPM = 70; // ~4.2 km/h realistic HK street pace
const STREET_FACTOR = 1.24; // Straight-line to realistic street walking distance

/**
 * Official HK1980 Grid (EPSG:2326) -> WGS84 (lat, lng) conversion (< 2m accuracy across HK)
 */
export function hk80ToWgs84(E, N) {
  const a = 6378388.0;
  const f = 1.0 / 297.0;
  const e2 = 2 * f - f * f;
  const e4 = e2 * e2;
  const m0 = 1.0;
  const E0 = 836694.05;
  const N0 = 819069.80;
  const phi0 = ((22 + 18 / 60 + 43.68 / 3600) * Math.PI) / 180;
  const lam0 = ((114 + 10 / 60 + 42.80 / 3600) * Math.PI) / 180;

  const A0 = 1 - e2 / 4 - (3 * e4) / 64;
  const A2 = (3 / 8) * (e2 + e4 / 4);
  const A4 = (15 / 256) * e4;

  const M0 = a * (A0 * phi0 - A2 * Math.sin(2 * phi0) + A4 * Math.sin(4 * phi0));
  const M = (N - N0 + M0) / m0;

  let phiP = M / (a * A0);
  for (let i = 0; i < 6; i++) {
    const fVal = a * (A0 * phiP - A2 * Math.sin(2 * phiP) + A4 * Math.sin(4 * phiP)) - M;
    const dfVal = a * (A0 - 2 * A2 * Math.cos(2 * phiP) + 4 * A4 * Math.cos(4 * phiP));
    phiP -= fVal / dfVal;
  }

  const sinP = Math.sin(phiP);
  const cosP = Math.cos(phiP);
  const tanP = Math.tan(phiP);
  const nu = a / Math.sqrt(1 - e2 * sinP * sinP);
  const rho = (a * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
  const psi = nu / rho;
  const dE = E - E0;

  const latHk = phiP - (tanP / (m0 * rho)) * ((dE * dE) / (2 * m0 * nu));
  const lamHk =
    lam0 +
    (1 / cosP) *
      (dE / (m0 * nu) - (Math.pow(dE, 3) / (6 * Math.pow(m0 * nu, 3))) * (psi + 2 * tanP * tanP));

  return {
    lat: (latHk * 180) / Math.PI - 5.5 / 3600,
    lng: (lamHk * 180) / Math.PI + 8.8 / 3600,
  };
}

export function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateWalk(lat1, lng1, lat2, lng2) {
  const straight = haversineM(lat1, lng1, lat2, lng2);
  const meters = Math.round(straight * STREET_FACTOR);
  const mins = Math.max(1, Math.ceil(meters / WALK_SPEED_MPM));
  return { meters, mins };
}

/**
 * Search Hong Kong places:
 * 1) Instant local MTR stations + 3,600+ bundled CTB/NLB/MTR Bus stops + KMB stops (if loaded)
 * 2) Official HK Lands Department GeoInfo API (map.gov.hk)
 * 3) Photon OSM (strictly bounded to Hong Kong bbox)
 * 4) Nominatim OSM HK fallback
 * Returns ranked [{ name, sub, lat, lng, source }]
 */
export async function searchHkPlaces(query) {
  const q = (query || '').replace(/^📍\s*/, '').trim();
  if (!q) return [];
  const qLow = q.toLowerCase();
  const qCompact = qLow.replace(/\s+/g, '');

  const scored = [];
  const seen = new Set();
  const pushUnique = (item, score = 50) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
    // Keep strictly inside Hong Kong bounding box
    if (item.lat < 22.12 || item.lat > 22.58 || item.lng < 113.80 || item.lng > 114.48) return;
    const key = `${item.name}|${item.lat.toFixed(3)}|${item.lng.toFixed(3)}`;
    if (seen.has(key)) return;
    seen.add(key);
    scored.push({ item, score });
  };

  // 1A. Instant local match on MTR stations (highest priority for exact station/district names like Central, 旺角, 元朗)
  for (const [code, s] of Object.entries(MTR_STATIONS)) {
    const zh = s.zh.toLowerCase();
    const zhStation = `${zh}站`;
    const zhMtr = `${zh}港鐵站`;
    const en = s.en.toLowerCase();
    const cLow = code.toLowerCase();
    let sc = 0;
    if (qLow === zh || qLow === zhStation || qLow === zhMtr || qLow === en || qLow === cLow) {
      sc = 110;
    } else if (zhStation.startsWith(qLow) || en.startsWith(qLow)) {
      sc = 85;
    } else if (`${zh} ${zhStation} ${en} ${cLow}`.includes(qLow)) {
      sc = 65;
    }
    if (sc > 0) {
      pushUnique(
        {
          name: `${s.zh}港鐵站`,
          sub: `${s.en} MTR Station (${code})`,
          lat: s.lat,
          lng: s.lng,
          source: 'MTR',
        },
        sc
      );
    }
  }

  // 1B. Instant local match on bundled CTB/NLB/MTR Bus stop names (covers estates, malls, beaches, termini!)
  let localBusHits = 0;
  for (const [, info] of Object.entries(TD_BUS_STOPS)) {
    const [lat, lng, nameZh] = info;
    const nLow = (nameZh || '').toLowerCase();
    if (!nLow) continue;
    let sc = 0;
    if (nLow === qLow) sc = 96;
    else if (nLow.startsWith(qLow)) sc = 76;
    else if (nLow.includes(qLow) || nLow.replace(/\s+/g, '').includes(qCompact)) sc = 56;
    if (sc > 0) {
      pushUnique({ name: nameZh, sub: '香港巴士站', lat, lng, source: 'STOP' }, sc);
      if (++localBusHits >= 8) break;
    }
  }

  if (localBusHits < 5) {
    for (const r of MTR_BUS_ROUTES) {
      for (const s of r.stops) {
        const hay = `${s.nameZh} ${s.nameEn}`.toLowerCase();
        if (hay.includes(qLow)) {
          const exact = s.nameZh.toLowerCase() === qLow || s.nameEn.toLowerCase() === qLow;
          pushUnique(
            { name: s.nameZh, sub: `港鐵巴士站 · ${s.nameEn}`, lat: s.lat, lng: s.lng, source: 'STOP' },
            exact ? 94 : 60
          );
          if (++localBusHits >= 8) break;
        }
      }
      if (localBusHits >= 8) break;
    }
  }

  // 1C. Also search KMB master stop map if already in memory (0ms)
  if (transitGraphMem?.allBusStops && localBusHits < 8) {
    for (const s of transitGraphMem.allBusStops.values()) {
      const nLow = (s.nameZh || '').toLowerCase();
      if (nLow === qLow || nLow.includes(qLow)) {
        pushUnique(
          { name: s.nameZh, sub: '香港巴士站', lat: s.lat, lng: s.lng, source: 'STOP' },
          nLow === qLow ? 95 : 58
        );
        if (++localBusHits >= 10) break;
      }
    }
  }

  // 2 & 3. Query HK Lands Dept (map.gov.hk) and Photon (HK bbox) in parallel so one slow service never stalls search!
  const hkGeoTask = (async () => {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5500);
      const res = await fetch(`${HK_GEO_SEARCH_URL}?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return [];
      const arr = await res.json();
      if (!Array.isArray(arr)) return [];
      const out = [];
      for (let i = 0; i < Math.min(arr.length, 10); i++) {
        const row = arr[i];
        if (Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y))) {
          const { lat, lng } = hk80ToWgs84(Number(row.x), Number(row.y));
          const name = (row.nameZH || row.nameEN || row.addressZH || q).trim();
          const nameLow = name.toLowerCase();
          const enLow = (row.nameEN || '').toLowerCase();
          const sub = [row.districtZH, row.addressZH || row.addressEN].filter(Boolean).join(' · ');
          let sc = 80 - i * 2;
          if (nameLow === qLow || enLow === qLow) sc = 104 - i;
          else if (nameLow.startsWith(qLow) || enLow.startsWith(qLow)) sc = 90 - i;
          out.push({ item: { name, sub, lat, lng, source: 'HKGEO' }, score: sc });
        }
      }
      return out;
    } catch {
      return [];
    }
  })();

  const photonTask = (async () => {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4500);
      const res = await fetch(
        `${PHOTON_SEARCH_URL}?q=${encodeURIComponent(q)}&bbox=113.80,22.12,114.48,22.58&lat=22.3193&lon=114.1694&limit=6`,
        { signal: ctrl.signal }
      );
      clearTimeout(t);
      if (!res.ok) return [];
      const json = await res.json();
      const out = [];
      for (const f of json.features || []) {
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        const [lng, lat] = coords;
        const p = f.properties || {};
        const name = (p.name || p.street || q).trim();
        const sub = [p.district, p.locality, p.street].filter(Boolean).join(' · ');
        const exact = name.toLowerCase() === qLow;
        out.push({ item: { name, sub, lat, lng, source: 'OSM' }, score: exact ? 92 : 62 });
      }
      return out;
    } catch {
      return [];
    }
  })();

  const [geoHits, photonHits] = await Promise.all([hkGeoTask, photonTask]);
  for (const h of geoHits) pushUnique(h.item, h.score);
  for (const h of photonHits) pushUnique(h.item, h.score);

  // 4. Final fallback to Nominatim HK if still zero results
  if (scored.length === 0) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(
        `${NOMINATIM_SEARCH_URL}?format=json&countrycodes=hk&limit=5&accept-language=zh-HK&q=${encodeURIComponent(q)}`,
        { signal: ctrl.signal }
      );
      clearTimeout(t);
      if (res.ok) {
        const arr = await res.json();
        for (const r of arr || []) {
          const lat = parseFloat(r.lat);
          const lng = parseFloat(r.lon);
          const display = (r.display_name || q).split(',')[0].trim();
          pushUnique({ name: display, sub: r.display_name || '', lat, lng, source: 'NOM' }, 55);
        }
      }
    } catch {
      // Ignore fallback error
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 8).map((s) => s.item);
}

// =========================
// TRANSIT GRAPH CACHE
// =========================
let transitGraphPromise = null;
let transitGraphMem = null;

/**
 * Build unified in-memory transit graph (MTR + KMB/LWB + MTR Bus/Feeder Bus)
 * Runs once per session (~0.5s on mobile), reused instantaneously thereafter.
 */
async function getTransitGraph(onStatus) {
  if (transitGraphMem) return transitGraphMem;
  if (!transitGraphPromise) {
    transitGraphPromise = (async () => {
      onStatus?.('正在載入全港巴士及港鐵路網資料...');
      const [kmbStops, kmbRoutes, kmbRsJson] = await Promise.all([
        getKmbStopMap(),
        loadKmbRoutes(),
        fetch(KMB_ALL_ROUTESTOPS_URL).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        }),
      ]);

      // Build lookup for KMB route metadata (only normal service_type === '1' + fallback if only non-1)
      const kmbRouteMeta = new Map();
      for (const r of kmbRoutes) {
        const k = `${r.route}|${r.bound}|${r.serviceType}`;
        kmbRouteMeta.set(k, r);
      }

      // Group KMB route-stops into ordered route sequences
      const kmbSeqMap = new Map();
      for (const item of kmbRsJson.data || []) {
        // Prefer regular service_type '1' for clean realistic routing (avoids rare 1-trip-a-day special departures)
        if (String(item.service_type) !== '1') continue;
        const k = `${item.route}|${item.bound}|${item.service_type}`;
        if (!kmbSeqMap.has(k)) kmbSeqMap.set(k, []);
        kmbSeqMap.get(k).push({ seq: Number(item.seq), stopId: item.stop });
      }

      // Unified Bus Routes list: KMB + MTR Bus
      // Each route: { id, operator, operatorLabel, route, bound, serviceType, origZh, destZh, stops: [{ seq, stopId, nameZh, lat, lng }] }
      const busRoutes = [];
      const stopToRoutes = new Map(); // stopKey -> [{ routeIdx, pos }]
      const allBusStops = new Map(); // stopKey -> { stopKey, operator, stopId, nameZh, lat, lng }
      const spatialGrid = new Map(); // "latBin|lngBin" -> array of stopKeys (~220m grid)

      const addBusStop = (stopKey, operator, stopId, nameZh, lat, lng) => {
        if (!allBusStops.has(stopKey)) {
          allBusStops.set(stopKey, { stopKey, operator, stopId, nameZh, lat, lng });
          const gx = Math.floor(lat / 0.002);
          const gy = Math.floor(lng / 0.002);
          const gk = `${gx}|${gy}`;
          if (!spatialGrid.has(gk)) spatialGrid.set(gk, []);
          spatialGrid.get(gk).push(stopKey);
        }
      };

      // 1. Add KMB routes
      for (const [k, rawStops] of kmbSeqMap.entries()) {
        const meta = kmbRouteMeta.get(k);
        if (!meta) continue;
        rawStops.sort((a, b) => a.seq - b.seq);
        const stops = [];
        for (const s of rawStops) {
          const info = kmbStops.get(s.stopId);
          if (!info || !Number.isFinite(info.lat) || !Number.isFinite(info.lng)) continue;
          const stopKey = `KMB:${s.stopId}`;
          addBusStop(stopKey, 'KMB', s.stopId, info.nameZh, info.lat, info.lng);
          stops.push({ seq: s.seq, stopKey, stopId: s.stopId, nameZh: info.nameZh, lat: info.lat, lng: info.lng });
        }
        if (stops.length < 2) continue;
        const routeIdx = busRoutes.length;
        busRoutes.push({
          id: meta.key,
          operator: 'KMB',
          operatorLabel: '九巴',
          route: meta.route,
          bound: meta.bound,
          serviceType: meta.serviceType,
          origZh: meta.origZh,
          destZh: meta.destZh,
          stops,
        });
        for (let pos = 0; pos < stops.length; pos++) {
          const sk = stops[pos].stopKey;
          if (!stopToRoutes.has(sk)) stopToRoutes.set(sk, []);
          stopToRoutes.get(sk).push({ routeIdx, pos });
        }
      }

      // 2. Add Citybus (CTB) & New Lantao Bus (NLB) routes from official TD graph
      for (const entry of TD_BUS_ROUTES) {
        const [op, routeNo, bound, origZh, destZh, jt, stopIds] = entry;
        const stops = [];
        for (let i = 0; i < stopIds.length; i++) {
          const sid = stopIds[i];
          const info = TD_BUS_STOPS[sid];
          if (!info) continue;
          const [lat, lng, nameZh] = info;
          const stopKey = `${op}:${sid}`;
          addBusStop(stopKey, op, sid, nameZh, lat, lng);
          stops.push({ seq: i + 1, stopKey, stopId: sid, isTdStop: true, nameZh, lat, lng });
        }
        if (stops.length < 2) continue;
        const routeIdx = busRoutes.length;
        busRoutes.push({
          id: `${op}:${routeNo}:${bound}`,
          operator: op,
          operatorLabel: op === 'CTB' ? '城巴' : '嶼巴',
          route: routeNo,
          bound,
          serviceType: '1',
          journeyTime: jt || 0,
          origZh,
          destZh,
          stops,
        });
        for (let pos = 0; pos < stops.length; pos++) {
          const sk = stops[pos].stopKey;
          if (!stopToRoutes.has(sk)) stopToRoutes.set(sk, []);
          stopToRoutes.get(sk).push({ routeIdx, pos });
        }
      }

      // 3. Add MTR Bus & Feeder Bus routes
      for (const r of MTR_BUS_ROUTES) {
        const stops = [];
        for (const s of r.stops) {
          if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
          const stopKey = `MTRB:${s.stopId}`;
          addBusStop(stopKey, 'MTRB', s.stopId, s.nameZh, s.lat, s.lng);
          stops.push({ seq: s.seq, stopKey, stopId: s.stopId, nameZh: s.nameZh, lat: s.lat, lng: s.lng });
        }
        if (stops.length < 2) continue;
        const routeIdx = busRoutes.length;
        busRoutes.push({
          id: r.key,
          operator: 'MTRB',
          operatorLabel: r.feeder ? '港鐵接駁巴' : '港鐵巴士',
          route: r.route,
          bound: r.bound,
          serviceType: r.ref !== r.route ? r.ref : '1',
          origZh: r.origZh,
          destZh: r.destZh,
          stops,
        });
        for (let pos = 0; pos < stops.length; pos++) {
          const sk = stops[pos].stopKey;
          if (!stopToRoutes.has(sk)) stopToRoutes.set(sk, []);
          stopToRoutes.get(sk).push({ routeIdx, pos });
        }
      }

      // 3. Build MTR Weighted Graph (nodes: "LINE:STA")
      const mtrAdj = new Map();
      const addMtrEdge = (u, v, mins, kind, line) => {
        if (!mtrAdj.has(u)) mtrAdj.set(u, []);
        mtrAdj.get(u).push({ to: v, mins, kind, line });
      };
      const staToNodes = new Map();

      for (const line of MTR_LINES) {
        const stas = line.stations;
        for (let i = 0; i < stas.length; i++) {
          const code = stas[i];
          const node = `${line.code}:${code}`;
          if (!staToNodes.has(code)) staToNodes.set(code, []);
          staToNodes.get(code).push(node);

          if (i + 1 < stas.length) {
            const nextCode = stas[i + 1];
            const nextNode = `${line.code}:${nextCode}`;
            const s1 = MTR_STATIONS[code];
            const s2 = MTR_STATIONS[nextCode];
            const dKm = haversineM(s1.lat, s1.lng, s2.lat, s2.lng) / 1000;
            // Realistic MTR inter-station travel time (~45 km/h average incl. dwell)
            const segMin = Math.max(1.8, Math.min(8, dKm / 0.72 + 0.7));
            addMtrEdge(node, nextNode, segMin, 'rail', line.code);
            addMtrEdge(nextNode, node, segMin, 'rail', line.code);
          }
        }
      }

      // Same-station interchanges + known pedestrian walkway links (CEN<->HOK, TST<->ETS)
      for (const [, nodes] of staToNodes.entries()) {
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            addMtrEdge(nodes[i], nodes[j], 3.5, 'interchange', null);
            addMtrEdge(nodes[j], nodes[i], 3.5, 'interchange', null);
          }
        }
      }
      for (const [a, b] of [['CEN', 'HOK'], ['TST', 'ETS']]) {
        for (const na of staToNodes.get(a) || []) {
          for (const nb of staToNodes.get(b) || []) {
            addMtrEdge(na, nb, 5.5, 'interchange_walk', null);
            addMtrEdge(nb, na, 5.5, 'interchange_walk', null);
          }
        }
      }

      // Precompute MTR stations near each bus stop (within 320m straight-line) for fast Bus<->MTR transfers
      const mtrToNearbyBusStops = new Map(); // staCode -> [{ stopKey, walkMeters, walkMins }]
      for (const [staCode, staInfo] of Object.entries(MTR_STATIONS)) {
        const near = findNearbyStopsFromGrid(spatialGrid, allBusStops, staInfo.lat, staInfo.lng, 320);
        mtrToNearbyBusStops.set(staCode, near);
      }

      transitGraphMem = {
        busRoutes,
        stopToRoutes,
        allBusStops,
        spatialGrid,
        mtrAdj,
        staToNodes,
        mtrToNearbyBusStops,
      };
      return transitGraphMem;
    })().catch((err) => {
      transitGraphPromise = null;
      throw err;
    });
  }
  return transitGraphPromise;
}

function findNearbyStopsFromGrid(spatialGrid, allBusStops, lat, lng, maxStraightM) {
  const cellRadius = Math.ceil(maxStraightM / 200) + 1;
  const gx0 = Math.floor(lat / 0.002);
  const gy0 = Math.floor(lng / 0.002);
  const hits = [];

  for (let dx = -cellRadius; dx <= cellRadius; dx++) {
    for (let dy = -cellRadius; dy <= cellRadius; dy++) {
      const bucket = spatialGrid.get(`${gx0 + dx}|${gy0 + dy}`);
      if (!bucket) continue;
      for (const sk of bucket) {
        const s = allBusStops.get(sk);
        const straight = haversineM(lat, lng, s.lat, s.lng);
        if (straight <= maxStraightM) {
          const walkMeters = Math.round(straight * STREET_FACTOR);
          const walkMins = Math.max(1, Math.ceil(walkMeters / WALK_SPEED_MPM));
          hits.push({ stopKey: sk, stop: s, straight, walkMeters, walkMins });
        }
      }
    }
  }
  hits.sort((a, b) => a.straight - b.straight);
  return hits;
}

/**
 * Shortest path between two MTR stations using Dijkstra on MTR graph
 */
function findMtrPath(graph, startSta, endSta) {
  if (startSta === endSta) return null;
  const startNodes = graph.staToNodes.get(startSta) || [];
  const endNodes = new Set(graph.staToNodes.get(endSta) || []);
  if (!startNodes.length || !endNodes.size) return null;

  const dist = new Map();
  const prev = new Map();
  const visited = new Set();
  const pq = [];

  for (const sn of startNodes) {
    dist.set(sn, 0);
    pq.push({ node: sn, cost: 0 });
  }

  let bestEnd = null;
  let bestCost = Infinity;

  while (pq.length > 0) {
    pq.sort((a, b) => a.cost - b.cost);
    const { node, cost } = pq.shift();
    if (visited.has(node)) continue;
    visited.add(node);

    if (endNodes.has(node)) {
      bestEnd = node;
      bestCost = cost;
      break;
    }

    for (const edge of graph.mtrAdj.get(node) || []) {
      const nc = cost + edge.mins;
      if (nc < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nc);
        prev.set(edge.to, { from: node, edge });
        pq.push({ node: edge.to, cost: nc });
      }
    }
  }

  if (!bestEnd) return null;

  // Reconstruct segments grouped by MTR line
  const rawSteps = [];
  let cur = bestEnd;
  while (prev.has(cur)) {
    const p = prev.get(cur);
    rawSteps.push({ from: p.from, to: cur, edge: p.edge });
    cur = p.from;
  }
  rawSteps.reverse();

  const legs = [];
  let interchangeWalkM = 0;
  let interchangeCount = 0;

  for (const step of rawSteps) {
    if (step.edge.kind === 'rail') {
      const [line, fromSta] = step.from.split(':');
      const [, toSta] = step.to.split(':');
      const last = legs[legs.length - 1];
      if (last && last.line === line) {
        last.toSta = toSta;
        last.stops += 1;
        last.mins += step.edge.mins;
      } else {
        legs.push({
          kind: 'mtr',
          line,
          fromSta,
          toSta,
          stops: 1,
          mins: step.edge.mins,
        });
      }
    } else {
      interchangeCount += 1;
      interchangeWalkM += step.edge.kind === 'interchange_walk' ? 240 : 90;
    }
  }

  // Filter out empty or > 2 interchanges
  if (!legs.length || interchangeCount > 2) return null;

  return {
    legs: legs.map((l) => ({ ...l, mins: Math.max(2, Math.round(l.mins)) })),
    totalRailMins: Math.round(bestCost),
    interchangeCount,
    interchangeWalkM,
  };
}

function estimateBusRideMins(route, fromPos, toPos) {
  let distM = 0;
  for (let i = fromPos; i < toPos; i++) {
    const a = route.stops[i];
    const b = route.stops[i + 1];
    distM += haversineM(a.lat, a.lng, b.lat, b.lng);
  }
  const stopCount = toPos - fromPos;
  // Realistic HK bus speed (~21 km/h average + 0.65 min/stop dwell)
  const mins = Math.max(2, Math.round((distM / 1000) / 0.35 + stopCount * 0.62));
  return { mins, stopCount, distM };
}

/**
 * Compute Top 3 Best Door-to-Door Routes (Direct / Transfer + Walk)
 * Strictly enforces: totalWalkMeters <= 2000 AND totalWalkMins <= 30
 */
export async function planTop3Routes(origin, dest, onStatus) {
  const graph = await getTransitGraph(onStatus);
  onStatus?.('正在計算最佳轉乘與步行路線...');

  const candidates = [];

  const isWalkValid = (walkMeters) => {
    const walkMins = walkMeters === 0 ? 0 : Math.max(1, Math.ceil(walkMeters / WALK_SPEED_MPM));
    return walkMeters <= MAX_WALK_METERS && walkMins <= MAX_WALK_MINUTES;
  };

  // Helper to push valid candidate
  const hourNow = new Date().getHours();
  const isLateNight = hourNow >= 0 && hourNow < 5;
  const routePenalty = (legs) => {
    let pen = 0;
    for (const l of legs) {
      if (l.kind !== 'bus') continue;
      // Sightseeing open-top routes (H1-H4, H2K, etc.) or overnight N-routes during daytime
      if (/^H\d/i.test(l.route)) pen += 35;
      if (!isLateNight && /^N[A-Z]?\d/i.test(l.route)) pen += 40;
    }
    return pen;
  };

  const addCandidate = (cand) => {
    const walkMins = cand.totalWalkMeters === 0 ? 0 : Math.max(1, Math.ceil(cand.totalWalkMeters / WALK_SPEED_MPM));
    if (cand.totalWalkMeters > MAX_WALK_METERS || walkMins > MAX_WALK_MINUTES) return;
    cand.totalWalkMins = walkMins;
    // Ranking score balances total time, transfer friction, walking comfort, and regular daytime service
    cand.score =
      cand.totalMins +
      cand.transfers * 4.5 +
      routePenalty(cand.legs) +
      (walkMins > 18 ? (walkMins - 18) * 0.6 : 0);
    candidates.push(cand);
  };

  // 0. Direct Walk option (only if comfortable <= 1600m street walk)
  const directWalk = estimateWalk(origin.lat, origin.lng, dest.lat, dest.lng);
  if (directWalk.meters <= 1600 && isWalkValid(directWalk.meters)) {
    addCandidate({
      signature: 'WALK_ONLY',
      modeGroup: 'direct',
      category: '步行直達',
      totalMins: directWalk.mins,
      totalWalkMeters: directWalk.meters,
      transfers: 0,
      legs: [
        {
          kind: 'walk',
          meters: directWalk.meters,
          mins: directWalk.mins,
          toName: dest.name,
          lat: dest.lat,
          lng: dest.lng,
        },
      ],
    });
  }

  // Nearby MTR stations (up to 1.4km straight-line -> ~1.73km walk, filtered later by total <= 2km)
  const nearMtr = (pt, maxStraightM = 1350, limit = 4) =>
    Object.entries(MTR_STATIONS)
      .map(([code, s]) => {
        const straight = haversineM(pt.lat, pt.lng, s.lat, s.lng);
        const walkMeters = Math.round(straight * STREET_FACTOR);
        const walkMins = Math.max(1, Math.ceil(walkMeters / WALK_SPEED_MPM));
        return { code, s, straight, walkMeters, walkMins };
      })
      .filter((x) => x.straight <= maxStraightM)
      .sort((a, b) => a.straight - b.straight)
      .slice(0, limit);

  const origMtrs = nearMtr(origin, 1350, 4);
  const destMtrs = nearMtr(dest, 1350, 4);

  // 1. Pure MTR (Direct or MTR-to-MTR interchange)
  for (const om of origMtrs) {
    for (const dm of destMtrs) {
      if (om.code === dm.code) continue;
      const mtrPath = findMtrPath(graph, om.code, dm.code);
      if (!mtrPath) continue;
      const totalWalkM = om.walkMeters + mtrPath.interchangeWalkM + dm.walkMeters;
      if (!isWalkValid(totalWalkM)) continue;

      const waitMins = 3;
      const totalMins = om.walkMins + waitMins + mtrPath.totalRailMins + dm.walkMins;
      const legs = [
        { kind: 'walk', meters: om.walkMeters, mins: om.walkMins, toName: `${om.s.zh}港鐵站`, lat: om.s.lat, lng: om.s.lng },
        ...mtrPath.legs,
        { kind: 'walk', meters: dm.walkMeters, mins: dm.walkMins, toName: dest.name, lat: dest.lat, lng: dest.lng },
      ];
      addCandidate({
        signature: `MTR:${mtrPath.legs.map((l) => l.line).join('+')}`,
        modeGroup: 'mtr',
        category: mtrPath.interchangeCount === 0 ? '港鐵直達' : `港鐵轉乘 ${mtrPath.interchangeCount} 次`,
        totalMins,
        totalWalkMeters: totalWalkM,
        transfers: mtrPath.interchangeCount,
        legs,
      });
    }
  }

  // Nearby Bus stops around Origin and Destination (max 1100m straight -> ~1360m walk)
  const origBusStops = findNearbyStopsFromGrid(graph.spatialGrid, graph.allBusStops, origin.lat, origin.lng, 1100).slice(0, 120);
  const destBusStops = findNearbyStopsFromGrid(graph.spatialGrid, graph.allBusStops, dest.lat, dest.lng, 1100).slice(0, 120);

  // Map routeIdx -> best boarding stop near origin & best alighting stop near destination
  const origRouteBest = new Map(); // routeIdx -> { pos, stopHit }
  for (const hit of origBusStops) {
    for (const ref of graph.stopToRoutes.get(hit.stopKey) || []) {
      const existing = origRouteBest.get(ref.routeIdx);
      if (!existing || hit.walkMeters < existing.stopHit.walkMeters) {
        origRouteBest.set(ref.routeIdx, { pos: ref.pos, stopHit: hit });
      }
    }
  }

  const destRouteBest = new Map(); // routeIdx -> { pos, stopHit }
  for (const hit of destBusStops) {
    for (const ref of graph.stopToRoutes.get(hit.stopKey) || []) {
      const existing = destRouteBest.get(ref.routeIdx);
      if (!existing || hit.walkMeters < existing.stopHit.walkMeters) {
        destRouteBest.set(ref.routeIdx, { pos: ref.pos, stopHit: hit });
      }
    }
  }

  // 2. Direct Bus (KMB / LWB / MTR Bus)
  for (const [routeIdx, ob] of origRouteBest.entries()) {
    const db = destRouteBest.get(routeIdx);
    if (!db || db.pos <= ob.pos) continue;
    const totalWalkM = ob.stopHit.walkMeters + db.stopHit.walkMeters;
    if (!isWalkValid(totalWalkM)) continue;

    const r = graph.busRoutes[routeIdx];
    const ride = estimateBusRideMins(r, ob.pos, db.pos);
    const waitMins = 5;
    const totalMins = ob.stopHit.walkMins + waitMins + ride.mins + db.stopHit.walkMins;

    addCandidate({
      signature: `BUS:${r.operator}:${r.route}`,
      modeGroup: 'bus',
      category: '巴士直達',
      totalMins,
      totalWalkMeters: totalWalkM,
      transfers: 0,
      legs: [
        {
          kind: 'walk',
          meters: ob.stopHit.walkMeters,
          mins: ob.stopHit.walkMins,
          toName: ob.stopHit.stop.nameZh,
          lat: ob.stopHit.stop.lat,
          lng: ob.stopHit.stop.lng,
        },
        {
          kind: 'bus',
          operator: r.operator,
          operatorLabel: r.operatorLabel,
          route: r.route,
          bound: r.bound,
          serviceType: r.serviceType,
          destZh: r.destZh,
          fromStop: r.stops[ob.pos],
          toStop: r.stops[db.pos],
          stops: ride.stopCount,
          mins: ride.mins,
        },
        {
          kind: 'walk',
          meters: db.stopHit.walkMeters,
          mins: db.stopHit.walkMins,
          toName: dest.name,
          lat: dest.lat,
          lng: dest.lng,
        },
      ],
    });
  }

  // 3A. Bus -> MTR Transfer (Bus near origin -> MTR station -> MTR to destination)
  // Also record best origin-bus -> MTR station legs for 3C (Bus -> MTR -> Bus)!
  const origBusToMtr = new Map(); // staCode -> best { r, ob, pos, st, xferWalkM, xferWalkMins, ride, totalWalkM, totalMins }
  {
    const topOrigRoutes = Array.from(origRouteBest.entries())
      .sort((a, b) => a[1].stopHit.walkMeters - b[1].stopHit.walkMeters)
      .slice(0, 95);

    const bestBusMtrByCombo = new Map();
    for (const [routeIdx, ob] of topOrigRoutes) {
      const r = graph.busRoutes[routeIdx];
      // Check downstream stops on this bus route that lie near an MTR station
      for (let pos = ob.pos + 1; pos < r.stops.length; pos++) {
        const st = r.stops[pos];
        for (const [staCode, staInfo] of Object.entries(MTR_STATIONS)) {
          if (Math.abs(st.lat - staInfo.lat) > 0.0036 || Math.abs(st.lng - staInfo.lng) > 0.0036) continue;
          const xferStraight = haversineM(st.lat, st.lng, staInfo.lat, staInfo.lng);
          if (xferStraight > 340) continue;
          const xferWalkM = Math.round(xferStraight * STREET_FACTOR);
          const xferWalkMins = Math.max(2, Math.ceil(xferWalkM / WALK_SPEED_MPM));
          const ride = estimateBusRideMins(r, ob.pos, pos);
          const legWalkM = ob.stopHit.walkMeters + xferWalkM;
          const legMins = ob.stopHit.walkMins + 5 + ride.mins + xferWalkMins;

          // Keep fastest feeder bus to this MTR station (for Bus -> MTR -> Bus)
          if (legWalkM <= 1200) {
            const prevFeed = origBusToMtr.get(staCode);
            if (!prevFeed || legMins < prevFeed.legMins) {
              origBusToMtr.set(staCode, { r, ob, pos, st, staCode, staInfo, xferWalkM, xferWalkMins, ride, legWalkM, legMins });
            }
          }

          for (const dm of destMtrs) {
            if (dm.code === staCode) continue;
            const mtrPath = findMtrPath(graph, staCode, dm.code);
            if (!mtrPath || mtrPath.interchangeCount > 2) continue;
            const totalWalkM = ob.stopHit.walkMeters + xferWalkM + mtrPath.interchangeWalkM + dm.walkMeters;
            if (!isWalkValid(totalWalkM)) continue;

            const totalMins = legMins + 3 + mtrPath.totalRailMins + dm.walkMins;
            const comboKey = `B2M:${r.operator}:${r.route}:${staCode}:${dm.code}`;
            const prev = bestBusMtrByCombo.get(comboKey);
            if (prev && prev.totalMins <= totalMins) continue;

            bestBusMtrByCombo.set(comboKey, {
              signature: `B2M:${r.route}@${staCode}->${mtrPath.legs[0].line}`,
              modeGroup: 'mtr_transfer',
              category: '巴士轉港鐵',
              totalMins,
              totalWalkMeters: totalWalkM,
              transfers: 1 + mtrPath.interchangeCount,
              legs: [
                { kind: 'walk', meters: ob.stopHit.walkMeters, mins: ob.stopHit.walkMins, toName: ob.stopHit.stop.nameZh, lat: ob.stopHit.stop.lat, lng: ob.stopHit.stop.lng },
                {
                  kind: 'bus',
                  operator: r.operator,
                  operatorLabel: r.operatorLabel,
                  route: r.route,
                  bound: r.bound,
                  serviceType: r.serviceType,
                  destZh: r.destZh,
                  fromStop: r.stops[ob.pos],
                  toStop: st,
                  stops: ride.stopCount,
                  mins: ride.mins,
                },
                { kind: 'walk', meters: xferWalkM, mins: xferWalkMins, toName: `${staInfo.zh}港鐵站（轉乘）`, lat: staInfo.lat, lng: staInfo.lng, isTransfer: true },
                ...mtrPath.legs,
                { kind: 'walk', meters: dm.walkMeters, mins: dm.walkMins, toName: dest.name, lat: dest.lat, lng: dest.lng },
              ],
            });
          }
        }
      }
    }
    for (const c of bestBusMtrByCombo.values()) addCandidate(c);
  }

  // 3B. MTR -> Bus Transfer (MTR near origin -> MTR station -> Bus to destination)
  // Also record best MTR station -> destination-bus legs for 3C (Bus -> MTR -> Bus)!
  const mtrToDestBus = new Map(); // staCode -> array of top 3 { r, db, pos, st, xferWalkM, xferWalkMins, ride, legWalkM, legMins }
  {
    const topDestRoutes = Array.from(destRouteBest.entries())
      .sort((a, b) => a[1].stopHit.walkMeters - b[1].stopHit.walkMeters)
      .slice(0, 95);

    const bestMtrBusByCombo = new Map();
    const mtrToDestByRoute = new Map(); // "staCode|op|route" -> best leg
    for (const [routeIdx, db] of topDestRoutes) {
      const r = graph.busRoutes[routeIdx];
      for (let pos = 0; pos < db.pos; pos++) {
        const st = r.stops[pos];
        for (const [staCode, staInfo] of Object.entries(MTR_STATIONS)) {
          if (Math.abs(st.lat - staInfo.lat) > 0.0036 || Math.abs(st.lng - staInfo.lng) > 0.0036) continue;
          const xferStraight = haversineM(st.lat, st.lng, staInfo.lat, staInfo.lng);
          if (xferStraight > 340) continue;
          const xferWalkM = Math.round(xferStraight * STREET_FACTOR);
          const xferWalkMins = Math.max(2, Math.ceil(xferWalkM / WALK_SPEED_MPM));
          const ride = estimateBusRideMins(r, pos, db.pos);
          const legWalkM = xferWalkM + db.stopHit.walkMeters;
          const legMins = xferWalkMins + 5 + ride.mins + db.stopHit.walkMins;

          if (legWalkM <= 1300) {
            const rk = `${staCode}|${r.operator}|${r.route}`;
            const prevEgress = mtrToDestByRoute.get(rk);
            if (!prevEgress || legMins < prevEgress.legMins) {
              mtrToDestByRoute.set(rk, { r, db, pos, st, staCode, staInfo, xferWalkM, xferWalkMins, ride, legWalkM, legMins });
            }
          }

          for (const om of origMtrs) {
            if (om.code === staCode) continue;
            const mtrPath = findMtrPath(graph, om.code, staCode);
            if (!mtrPath || mtrPath.interchangeCount > 2) continue;
            const totalWalkM = om.walkMeters + mtrPath.interchangeWalkM + xferWalkM + db.stopHit.walkMeters;
            if (!isWalkValid(totalWalkM)) continue;

            const totalMins = om.walkMins + 3 + mtrPath.totalRailMins + legMins;
            const comboKey = `M2B:${om.code}:${staCode}:${r.operator}:${r.route}`;
            const prev = bestMtrBusByCombo.get(comboKey);
            if (prev && prev.totalMins <= totalMins) continue;

            bestMtrBusByCombo.set(comboKey, {
              signature: `M2B:${mtrPath.legs[0].line}@${staCode}->${r.operator}:${r.route}`,
              modeGroup: 'mtr_transfer',
              category: '港鐵轉巴士',
              totalMins,
              totalWalkMeters: totalWalkM,
              transfers: 1 + mtrPath.interchangeCount,
              legs: [
                { kind: 'walk', meters: om.walkMeters, mins: om.walkMins, toName: `${om.s.zh}港鐵站`, lat: om.s.lat, lng: om.s.lng },
                ...mtrPath.legs,
                { kind: 'walk', meters: xferWalkM, mins: xferWalkMins, toName: `${st.nameZh}（轉乘）`, lat: st.lat, lng: st.lng, isTransfer: true },
                {
                  kind: 'bus',
                  operator: r.operator,
                  operatorLabel: r.operatorLabel,
                  route: r.route,
                  bound: r.bound,
                  serviceType: r.serviceType,
                  destZh: r.destZh,
                  fromStop: st,
                  toStop: r.stops[db.pos],
                  stops: ride.stopCount,
                  mins: ride.mins,
                },
                { kind: 'walk', meters: db.stopHit.walkMeters, mins: db.stopHit.walkMins, toName: dest.name, lat: dest.lat, lng: dest.lng },
              ],
            });
          }
        }
      }
    }
    for (const c of bestMtrBusByCombo.values()) addCandidate(c);

    // Group top 3 egress bus routes per MTR station for 3C (Bus -> MTR -> Bus)
    for (const eg of mtrToDestByRoute.values()) {
      if (!mtrToDestBus.has(eg.staCode)) mtrToDestBus.set(eg.staCode, []);
      mtrToDestBus.get(eg.staCode).push(eg);
    }
    for (const [sc, arr] of mtrToDestBus.entries()) {
      arr.sort((a, b) => a.legMins - b.legMins);
      mtrToDestBus.set(sc, arr.slice(0, 3));
    }
  }

  // 3C. Bus -> MTR -> Bus Transfer (Feeder Bus -> MTR -> Egress Bus, e.g. NT estates -> MTR -> South HK Island!)
  const topOriginMtrFeeders = Array.from(origBusToMtr.values())
    .sort((a, b) => a.legMins - b.legMins)
    .slice(0, 6);
  const topDestMtrEgress = Array.from(mtrToDestBus.entries())
    .map(([staCode, arr]) => ({ staCode, best: arr[0], arr }))
    .sort((a, b) => a.best.legMins - b.best.legMins)
    .slice(0, 8);

  const bestBmb = new Map();
  for (const f of topOriginMtrFeeders) {
    for (const d of topDestMtrEgress) {
      if (f.staCode === d.staCode) continue;
      const mtrPath = findMtrPath(graph, f.staCode, d.staCode);
      if (!mtrPath || mtrPath.interchangeCount > 2) continue;

      for (const eg of d.arr) {
        if (eg.r.route === f.r.route && eg.r.operator === f.r.operator) continue;
        const totalWalkM = f.legWalkM + mtrPath.interchangeWalkM + eg.legWalkM;
        if (!isWalkValid(totalWalkM)) continue;

        const totalMins = f.legMins + 3 + mtrPath.totalRailMins + eg.legMins;
        const key = `BMB:${f.r.route}@${f.staCode}->${d.staCode}->${eg.r.route}`;
        const prev = bestBmb.get(key);
        if (prev && prev.totalMins <= totalMins) continue;

        bestBmb.set(key, {
          signature: key,
          modeGroup: 'mtr_transfer',
          category: '巴士轉港鐵轉巴士',
          totalMins,
          totalWalkMeters: totalWalkM,
          transfers: 2 + mtrPath.interchangeCount,
          legs: [
            { kind: 'walk', meters: f.ob.stopHit.walkMeters, mins: f.ob.stopHit.walkMins, toName: f.ob.stopHit.stop.nameZh, lat: f.ob.stopHit.stop.lat, lng: f.ob.stopHit.stop.lng },
            {
              kind: 'bus',
              operator: f.r.operator,
              operatorLabel: f.r.operatorLabel,
              route: f.r.route,
              bound: f.r.bound,
              serviceType: f.r.serviceType,
              destZh: f.r.destZh,
              fromStop: f.r.stops[f.ob.pos],
              toStop: f.st,
              stops: f.ride.stopCount,
              mins: f.ride.mins,
            },
            { kind: 'walk', meters: f.xferWalkM, mins: f.xferWalkMins, toName: `${f.staInfo.zh}港鐵站（轉乘）`, lat: f.staInfo.lat, lng: f.staInfo.lng, isTransfer: true },
            ...mtrPath.legs,
            { kind: 'walk', meters: eg.xferWalkM, mins: eg.xferWalkMins, toName: `${eg.st.nameZh}（轉乘）`, lat: eg.st.lat, lng: eg.st.lng, isTransfer: true },
            {
              kind: 'bus',
              operator: eg.r.operator,
              operatorLabel: eg.r.operatorLabel,
              route: eg.r.route,
              bound: eg.r.bound,
              serviceType: eg.r.serviceType,
              destZh: eg.r.destZh,
              fromStop: eg.st,
              toStop: eg.r.stops[eg.db.pos],
              stops: eg.ride.stopCount,
              mins: eg.ride.mins,
            },
            { kind: 'walk', meters: eg.db.stopHit.walkMeters, mins: eg.db.stopHit.walkMins, toName: dest.name, lat: dest.lat, lng: dest.lng },
          ],
        });
      }
    }
  }
  for (const c of bestBmb.values()) addCandidate(c);

  // 4. Bus -> Bus 1-Transfer (covers KMB <-> CTB, KMB <-> KMB, CTB <-> CTB, MTRB <-> KMB/CTB!)
  // Index grid cells visited by top 95 destination bus routes (upstream stops before destination)
  const destCells = new Map(); // "gx|gy" -> [{ r2Idx, pos2, s2, db }]
  const topDestBusForXfer = Array.from(destRouteBest.entries())
    .sort((a, b) => a[1].stopHit.walkMeters - b[1].stopHit.walkMeters)
    .slice(0, 95);

  for (const [r2Idx, db] of topDestBusForXfer) {
    const r2 = graph.busRoutes[r2Idx];
    for (let pos2 = 0; pos2 < db.pos; pos2++) {
      const s2 = r2.stops[pos2];
      const gx = Math.floor(s2.lat / 0.002);
      const gy = Math.floor(s2.lng / 0.002);
      const gk = `${gx}|${gy}`;
      if (!destCells.has(gk)) destCells.set(gk, []);
      destCells.get(gk).push({ r2Idx, pos2, s2, db });
    }
  }

  const topOrigBusForXfer = Array.from(origRouteBest.entries())
    .sort((a, b) => a[1].stopHit.walkMeters - b[1].stopHit.walkMeters)
    .slice(0, 95);

  const bestBusBus = new Map();
  for (const [r1Idx, ob] of topOrigBusForXfer) {
    const r1 = graph.busRoutes[r1Idx];
    for (let pos1 = ob.pos + 1; pos1 < r1.stops.length; pos1++) {
      const s1 = r1.stops[pos1];
      const gx0 = Math.floor(s1.lat / 0.002);
      const gy0 = Math.floor(s1.lng / 0.002);

      // Search 3x3 neighboring grid cells so stops across cell boundaries (e.g. Connaught Rd -> Exchange Sq) always connect!
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const hits = destCells.get(`${gx0 + dx}|${gy0 + dy}`);
          if (!hits) continue;

          for (const h of hits) {
            if (h.r2Idx === r1Idx) continue;
            const r2 = graph.busRoutes[h.r2Idx];
            if (r2.route === r1.route && r2.operator === r1.operator) continue;
            const xferStraight = haversineM(s1.lat, s1.lng, h.s2.lat, h.s2.lng);
            if (xferStraight > 240) continue;

            const xferWalkM = xferStraight < 25 ? 0 : Math.round(xferStraight * STREET_FACTOR);
            const xferWalkMins = xferWalkM === 0 ? 1 : Math.max(1, Math.ceil(xferWalkM / WALK_SPEED_MPM));
            const totalWalkM = ob.stopHit.walkMeters + xferWalkM + h.db.stopHit.walkMeters;
            if (!isWalkValid(totalWalkM)) continue;

            const ride1 = estimateBusRideMins(r1, ob.pos, pos1);
            const ride2 = estimateBusRideMins(r2, h.pos2, h.db.pos);
            const totalMins = ob.stopHit.walkMins + 5 + ride1.mins + xferWalkMins + 5 + ride2.mins + h.db.stopHit.walkMins;

            const key = `B2B:${r1.operator}:${r1.route}->${r2.operator}:${r2.route}`;
            const prev = bestBusBus.get(key);
            if (prev && prev.totalMins <= totalMins) continue;

            const legs = [
              { kind: 'walk', meters: ob.stopHit.walkMeters, mins: ob.stopHit.walkMins, toName: ob.stopHit.stop.nameZh, lat: ob.stopHit.stop.lat, lng: ob.stopHit.stop.lng },
              {
                kind: 'bus',
                operator: r1.operator,
                operatorLabel: r1.operatorLabel,
                route: r1.route,
                bound: r1.bound,
                serviceType: r1.serviceType,
                destZh: r1.destZh,
                fromStop: r1.stops[ob.pos],
                toStop: s1,
                stops: ride1.stopCount,
                mins: ride1.mins,
              },
            ];
            if (xferWalkM > 0) {
              legs.push({ kind: 'walk', meters: xferWalkM, mins: xferWalkMins, toName: `${h.s2.nameZh}（轉乘）`, lat: h.s2.lat, lng: h.s2.lng, isTransfer: true });
            }
            legs.push(
              {
                kind: 'bus',
                operator: r2.operator,
                operatorLabel: r2.operatorLabel,
                route: r2.route,
                bound: r2.bound,
                serviceType: r2.serviceType,
                destZh: r2.destZh,
                fromStop: h.s2,
                toStop: r2.stops[h.db.pos],
                stops: ride2.stopCount,
                mins: ride2.mins,
              },
              { kind: 'walk', meters: h.db.stopHit.walkMeters, mins: h.db.stopHit.walkMins, toName: dest.name, lat: dest.lat, lng: dest.lng }
            );

            bestBusBus.set(key, {
              signature: key,
              modeGroup: 'bus_transfer',
              category: '巴士轉乘',
              totalMins,
              totalWalkMeters: totalWalkM,
              transfers: 1,
              legs,
            });
          }
        }
      }
    }
  }
  for (const c of bestBusBus.values()) addCandidate(c);

  // Sort all valid candidates by score
  candidates.sort((a, b) => a.score - b.score);

  // Deduplicate into a rich, diverse list of ALL feasible transfer methods (up to 15)
  const allPlans = [];
  const usedAllSigs = new Set();
  const modeCounts = {};
  for (const c of candidates) {
    if (usedAllSigs.has(c.signature)) continue;
    const catKey = c.category;
    // Allow up to 5 options per category so every feasible transfer method is well represented
    if ((modeCounts[catKey] || 0) >= 5) continue;
    usedAllSigs.add(c.signature);
    modeCounts[catKey] = (modeCounts[catKey] || 0) + 1;
    allPlans.push(c);
    if (allPlans.length >= 15) break;
  }

  // Pick Top 3 with guaranteed modal diversity:
  // 1) Overall fastest / best route
  // 2) Best route from a DIFFERENT mode group (so if #1 is Bus->Bus, #2 guarantees MTR transfer if feasible!)
  // 3) Best distinct third option (preferring a 3rd category or different trunk route)
  const top3 = [];
  const usedTop = new Set();

  // Slot 1: overall best
  if (allPlans.length > 0) {
    top3.push(allPlans[0]);
    usedTop.add(allPlans[0].signature);
  }

  // Slot 2: ensure MTR / MTR-transfer is represented if feasible and not already in Slot 1
  const hasMtrInTop = () => top3.some((p) => p.modeGroup === 'mtr' || p.modeGroup === 'mtr_transfer');
  if (!hasMtrInTop()) {
    const bestMtr = allPlans.find((p) => (p.modeGroup === 'mtr' || p.modeGroup === 'mtr_transfer') && !usedTop.has(p.signature));
    // Include best MTR option in Top 3 as long as it is reasonably competitive (within +35 min of #1)
    if (bestMtr && (!top3[0] || bestMtr.totalMins <= top3[0].totalMins + 35)) {
      top3.push(bestMtr);
      usedTop.add(bestMtr.signature);
    }
  }

  // Slot 2/3: prefer a distinct category / distinct first leg route
  for (const c of allPlans) {
    if (top3.length >= 3) break;
    if (usedTop.has(c.signature)) continue;
    const sameCatCount = top3.filter((p) => p.category === c.category).length;
    if (sameCatCount >= 2) continue;
    top3.push(c);
    usedTop.add(c.signature);
  }
  for (const c of allPlans) {
    if (top3.length >= 3) break;
    if (usedTop.has(c.signature)) continue;
    top3.push(c);
    usedTop.add(c.signature);
  }

  // Build dedicated sorted views from full deduplicated candidates:
  // 1) Fewest transfers (transfers asc -> totalMins asc -> totalWalkMeters asc)
  // 2) Fastest arrival (totalMins asc -> transfers asc -> totalWalkMeters asc)
  const dedupBySig = (list, limit = 15) => {
    const out = [];
    const seen = new Set();
    for (const c of list) {
      if (seen.has(c.signature)) continue;
      seen.add(c.signature);
      out.push(c);
      if (out.length >= limit) break;
    }
    return out;
  };

  const fewestTransfers = dedupBySig(
    [...candidates].sort(
      (a, b) =>
        a.transfers - b.transfers ||
        a.totalMins - b.totalMins ||
        a.totalWalkMeters - b.totalWalkMeters
    ),
    12
  );

  const fastest = dedupBySig(
    [...candidates].sort(
      (a, b) =>
        a.totalMins - b.totalMins ||
        a.transfers - b.transfers ||
        a.totalWalkMeters - b.totalWalkMeters
    ),
    12
  );

  // Enrich first transit leg with LIVE real-time ETA across top3, fewestTransfers, fastest, and top allPlans
  onStatus?.('正在查詢實時班次...');
  const toEnrich = [
    ...new Set([
      ...top3,
      ...fewestTransfers.slice(0, 5),
      ...fastest.slice(0, 5),
      ...allPlans.slice(0, 8),
    ]),
  ];
  await Promise.all(
    toEnrich.map(async (plan) => {
      const firstTransit = plan.legs.find((l) => l.kind === 'bus' || l.kind === 'mtr');
      if (!firstTransit) return;
      try {
        if (firstTransit.kind === 'bus' && !firstTransit.fromStop?.isTdStop) {
          const etas = await fetchBusEta({
            operator: firstTransit.operator,
            route: firstTransit.route,
            bound: firstTransit.bound,
            serviceType: firstTransit.serviceType,
            stopId: firstTransit.fromStop.stopId,
            seq: firstTransit.fromStop.seq,
          });
          const valid = etas.find((e) => e.minutes != null);
          if (valid) {
            firstTransit.liveEtaText = valid.minutes <= 0 ? '即將到達' : `${valid.minutes} 分鐘`;
            firstTransit.liveEtaClock = valid.clock;
          }
          if (firstTransit.operator === 'KMB') {
            firstTransit.fromPole = getCachedKmbPole(firstTransit.fromStop.stopId)?.poleCode || null;
          }
        } else if (firstTransit.kind === 'mtr') {
          const sch = await fetchMtrSchedule(firstTransit.line, firstTransit.fromSta);
          if (sch.ok) {
            const lineInfo = MTR_LINE_MAP[firstTransit.line];
            const idxFrom = lineInfo.stations.indexOf(firstTransit.fromSta);
            const idxTo = lineInfo.stations.indexOf(firstTransit.toSta);
            const trains = idxTo > idxFrom ? sch.up : sch.down;
            const next = trains?.[0];
            if (next) {
              firstTransit.liveEtaText = next.ttnt <= 0 ? '即將到達' : `${next.ttnt} 分鐘`;
              firstTransit.livePlat = next.plat;
            }
          }
        }
      } catch {
        // Live ETA enrichment is optional; never break route result
      }
    })
  );

  return { top3, allPlans, fewestTransfers, fastest };
}

export function getMtrLineInfo(code) {
  return MTR_LINE_MAP[code] || { nameZh: code, color: '#64748b' };
}

export function getMtrStationZh(code) {
  return getStationName(code);
}
