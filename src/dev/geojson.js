// GeoJSON for Developer › Fake location: reading a file into routes, and moving along a route.
// Pure functions (no page, no phone). Used by ./route.js.
//
// A route is a list of positions to move along: a line in the file, all its lines one after another,
// the outline of an area, or its places (points) in order. Movement is measured along the route's
// "axis": metres in "distance" mode, or seconds in "time" mode when the file recorded when each
// position was passed.
//
// Everything in the file is untrusted: names stay plain strings and are shown with textContent.

export const MAX_POSITIONS = 200000;

const EARTH = 6371008.8; // mean radius, metres
const RAD = Math.PI / 180;
const GEOMETRIES = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"]);

/** Longitude back into -180…180 (routes keep it continuous across the date line). */
export const wrapLng = (x) => (x >= -180 && x <= 180 ? x : ((((x + 180) % 360) + 360) % 360) - 180);

/** Metres between two { lat, lng }, along the Earth's surface. */
export function distance(a, b) {
  const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lng - a.lng) * RAD) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass direction from a to b, in degrees (0 = north, 90 = east). */
export function bearing(a, b) {
  const dl = (b.lng - a.lng) * RAD;
  const y = Math.sin(dl) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

// ---------- reading ----------
const label = (...tries) => {
  for (const v of tries) if ((typeof v === "string" && v.trim()) || typeof v === "number") return String(v).trim().slice(0, 80);
  return "";
};

/** A time in milliseconds from an ISO date, or from seconds or milliseconds as a number. */
function parseTime(v) {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? (v < 1e11 ? v * 1000 : v) : null;
  if (typeof v !== "string" || !v.trim()) return null;
  if (/^\d+(\.\d+)?$/.test(v.trim())) return parseTime(Number(v));
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * Reads GeoJSON text into { lines, points, areas, skipped }:
 * lines [{ name, pts: [{lat, lng}], times: [ms] | null }], points [{ name, lat, lng, time }],
 * areas [{ name, rings: [[{lat, lng}]] }]. Throws an Error worded for the person.
 */
export function parseGeoJSON(text) {
  let doc;
  try { doc = JSON.parse(String(text).replace(/^﻿/, "")); }
  catch { throw new Error("This file isn't valid JSON, so it can't be read as GeoJSON."); }
  const type = doc?.type;
  if (type !== "FeatureCollection" && type !== "Feature" && !GEOMETRIES.has(type))
    throw new Error("This isn't GeoJSON: it should be a FeatureCollection, a Feature or a geometry such as a LineString.");

  const out = { lines: [], points: [], areas: [], skipped: 0 };
  let count = 0, swapped = 0;

  // [longitude, latitude, …] as GeoJSON writes it, or null.
  function position(c) {
    if (++count > MAX_POSITIONS) throw new Error(`This file has more than ${MAX_POSITIONS.toLocaleString("en")} positions. Simplify it or split it, then open it again.`);
    const lng = Array.isArray(c) ? c[0] : null, lat = Array.isArray(c) ? c[1] : null;
    if (typeof lng !== "number" || typeof lat !== "number" || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 360)) {
      if (Math.abs(lng) <= 90 && Math.abs(lat) > 90 && Math.abs(lat) <= 180) swapped++;
      out.skipped++;
      return null;
    }
    return { lat, lng: wrapLng(lng) };
  }
  function point(c, name, time) {
    const p = position(c);
    if (p) out.points.push({ ...p, name, time: parseTime(time) });
  }
  function line(coords, name, times) {
    if (!Array.isArray(coords)) { out.skipped++; return; }
    const timed = Array.isArray(times) && times.length === coords.length;
    const pts = [], at = [];
    coords.forEach((c, i) => {
      const p = position(c);
      if (p) { pts.push(p); at.push(timed ? parseTime(times[i]) : null); }
    });
    if (pts.length === 1) out.points.push({ ...pts[0], name, time: at[0] });
    else if (pts.length) out.lines.push({ name, pts, times: usableTimes(at) });
  }
  function area(rings, name) {
    if (!Array.isArray(rings)) { out.skipped++; return; }
    const read = rings.map((r) => (Array.isArray(r) ? r.map(position).filter(Boolean) : [])).filter((r) => r.length > 2);
    if (read.length) out.areas.push({ name, rings: read });
  }
  function walk(node, props, id, depth) {
    if (!node || typeof node !== "object" || depth > 8) return;
    const name = label(props.name, props.title, props.Name, props.NAME, id);
    const times = props.coordTimes ?? props.coordinateProperties?.times ?? props.times;
    const c = node.coordinates, each = (v) => (Array.isArray(v) ? v : []);
    switch (node.type) {
      case "FeatureCollection": for (const f of each(node.features)) walk(f, {}, undefined, depth + 1); break;
      case "Feature": walk(node.geometry, node.properties && typeof node.properties === "object" ? node.properties : {}, node.id, depth + 1); break;
      case "GeometryCollection": for (const g of each(node.geometries)) walk(g, props, id, depth + 1); break;
      case "Point": point(c, name, props.time ?? props.timestamp ?? props.datetime ?? props.when); break;
      case "MultiPoint": each(c).forEach((p, i) => point(p, name && `${name} ${i + 1}`, Array.isArray(times) ? times[i] : null)); break;
      case "LineString": line(c, name, times); break;
      case "MultiLineString": each(c).forEach((part, i) => line(part, name && (c.length > 1 ? `${name}, part ${i + 1}` : name), times?.[i])); break;
      case "Polygon": area(c, name); break;
      case "MultiPolygon": each(c).forEach((poly, i) => area(poly, name && (c.length > 1 ? `${name}, part ${i + 1}` : name))); break;
      default: if (node.type) out.skipped++; // a Feature without a geometry is allowed
    }
  }
  walk(doc, {}, undefined, 0);

  if (!out.lines.length && !out.points.length && !out.areas.length) {
    if (swapped) throw new Error("The coordinates look swapped: GeoJSON writes longitude first, then latitude, as in [79.8612, 6.9271].");
    if (out.skipped) throw new Error("None of the positions in this file are latitude and longitude. GeoJSON needs WGS 84 degrees, as in [79.8612, 6.9271].");
    throw new Error("This GeoJSON has no points, lines or areas in it.");
  }
  return out;
}

// Times are only used when every position has one, they never go back, and they aren't all the same.
function usableTimes(times) {
  if (!times.length || times.some((t) => t == null)) return null;
  for (let i = 1; i < times.length; i++) if (times[i] < times[i - 1]) return null;
  return times[times.length - 1] > times[0] ? times : null;
}

// ---------- routes ----------
/** A route ready to move along, or null when there is nowhere to go. */
export function makeTrack(positions, times = null) {
  if (positions.length < 2) return null;
  const pts = [];
  const dist = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    let { lat, lng } = positions[i];
    // The short way round: a step over the date line continues past 180 instead of crossing the world.
    if (i) { const prev = pts[i - 1].lng; lng += Math.round((prev - lng) / 360) * 360; }
    pts.push({ lat, lng });
    if (i) dist[i] = dist[i - 1] + distance(pts[i - 1], pts[i]);
  }
  const length = dist[dist.length - 1];
  if (!(length > 0)) return null;
  const time = times ? Float64Array.from(times, (t) => (t - times[0]) / 1000) : null;
  return { pts, dist, time, length, duration: time ? time[time.length - 1] : 0 };
}

/**
 * The routes a parsed file offers: [{ id, label, kind: "line"|"lines"|"area"|"places", track }], and
 * `preferred`, the id to start with.
 */
export function buildRoutes(data) {
  const routes = [];
  const add = (id, kind, text, positions, times) => {
    const track = makeTrack(positions, times);
    if (track) routes.push({ id, kind, label: text, track });
    return !!track;
  };
  data.lines.forEach((l, i) => add(`line${i}`, "line", l.name || (data.lines.length > 1 ? `Line ${i + 1}` : "The line"), l.pts, l.times));
  // Lines that start where the one before ends are the legs of one trip.
  let legs = false;
  if (data.lines.length > 1) {
    const pts = data.lines.flatMap((l) => l.pts);
    const times = data.lines.every((l) => l.times) ? usableTimes(data.lines.flatMap((l) => l.times)) : null;
    legs = data.lines.every((l, i) => !i || distance(data.lines[i - 1].pts.at(-1), l.pts[0]) < 100);
    legs = add("lines", "lines", `All ${data.lines.length} lines, one after another`, pts, times) && legs;
  }
  data.areas.forEach((a, i) => add(`area${i}`, "area", `Outline of ${a.name || (data.areas.length > 1 ? `area ${i + 1}` : "the area")}`, a.rings[0], null));
  if (data.points.length > 1) {
    let places = data.points;
    // Points that all say when they were recorded are followed in that order.
    if (places.every((p) => p.time != null)) places = [...places].sort((a, b) => a.time - b.time);
    add("places", "places", `All ${places.length.toLocaleString("en")} places, in order`, places,
      places.every((p) => p.time != null) ? usableTimes(places.map((p) => p.time)) : null);
  }
  return { routes, preferred: (legs ? "lines" : routes[0]?.id) || "" };
}

// The last index whose value is <= v (values never go down).
function lastAtOrBefore(values, v) {
  let lo = 0, hi = values.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (values[mid] <= v) lo = mid; else hi = mid - 1; }
  return lo;
}

const axisOf = (track, mode) => (mode === "time" && track.time ? track.time : track.dist);
export const axisLength = (track, mode) => (mode === "time" && track.time ? track.duration : track.length);

// The direction of the segment at i, or of the nearest one that goes somewhere.
function headingAt(pts, i) {
  const goes = (j) => j >= 0 && j < pts.length - 1 && (pts[j].lat !== pts[j + 1].lat || pts[j].lng !== pts[j + 1].lng);
  for (let k = 0; k < pts.length; k++) {
    if (goes(i + k)) return bearing(pts[i + k], pts[i + k + 1]);
    if (goes(i - k)) return bearing(pts[i - k], pts[i - k + 1]);
  }
  return 0;
}

/** Where `s` along the route is: { lat, lng (continuous), heading, dist, time, index }. */
export function positionAt(track, mode, s) {
  const axis = axisOf(track, mode), n = track.pts.length;
  const at = Math.max(0, Math.min(axis[n - 1], s));
  const i = Math.min(n - 2, lastAtOrBefore(axis, at));
  const span = axis[i + 1] - axis[i];
  const f = span > 0 ? Math.max(0, Math.min(1, (at - axis[i]) / span)) : 1;
  const a = track.pts[i], b = track.pts[i + 1];
  const mix = (x, y) => x + (y - x) * f;
  return {
    lat: mix(a.lat, b.lat), lng: mix(a.lng, b.lng), heading: headingAt(track.pts, i), index: i,
    dist: mix(track.dist[i], track.dist[i + 1]), time: track.time ? mix(track.time[i], track.time[i + 1]) : 0,
  };
}

/**
 * Moves `delta` further along. repeat: "once" stops at the end, "loop" starts over, "bounce" turns
 * round at each end. Returns { s, dir (1 forwards, -1 backwards), done }.
 */
export function advance(s, dir, delta, length, repeat) {
  if (!(length > 0)) return { s: 0, dir: 1, done: true };
  if (repeat === "loop") return { s: (s + delta) % length, dir: 1, done: false };
  if (repeat === "bounce") {
    let u = ((dir > 0 ? s : 2 * length - s) + delta) % (2 * length);
    return u < length ? { s: u, dir: 1, done: false } : { s: 2 * length - u, dir: -1, done: false };
  }
  const next = s + delta;
  return next >= length ? { s: length, dir: 1, done: true } : { s: next, dir: 1, done: false };
}

/**
 * The points ⏮ and ⏭ jump between: every place of a places route; otherwise the route's own points,
 * thinned on long recordings so there are about 50 steps from end to end. Indexes into track.pts.
 */
export function stopsOf(track, kind) {
  const n = track.pts.length;
  if (kind === "places") return track.pts.map((_, i) => i);
  const gap = track.length / 50, stops = [0];
  for (let i = 1; i < n - 1; i++) if (track.dist[i] - track.dist[stops.at(-1)] >= gap && track.length - track.dist[i] >= gap / 2) stops.push(i);
  stops.push(n - 1);
  return stops;
}

/** The axis value of the next stop after `s` (way = 1) or before it (way = -1); `slack` is skipped over. */
export function nextStop(track, stops, mode, s, way, slack = 0) {
  const axis = axisOf(track, mode), length = axisLength(track, mode), eps = length * 1e-9;
  if (way > 0) { for (const i of stops) if (axis[i] > s + eps) return axis[i]; return length; }
  for (let k = stops.length - 1; k >= 0; k--) if (axis[stops[k]] < s - slack - eps) return axis[stops[k]];
  return 0;
}

/** The point of the route closest to { lat, lng }: the axis value there. */
export function nearestOn(track, mode, to) {
  const axis = axisOf(track, mode), kx = Math.cos(to.lat * RAD);
  let best = Infinity, value = 0;
  for (let i = 0; i < track.pts.length - 1; i++) {
    const a = track.pts[i], b = track.pts[i + 1];
    const turn = Math.round((a.lng - to.lng) / 360) * 360; // compare on the same side of the date line
    const ax = (a.lng - turn - to.lng) * kx, ay = a.lat - to.lat, dx = (b.lng - a.lng) * kx, dy = b.lat - a.lat;
    const len = dx * dx + dy * dy;
    const f = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    const d = (ax + dx * f) ** 2 + (ay + dy * f) ** 2;
    if (d < best) { best = d; value = axis[i] + (axis[i + 1] - axis[i]) * f; }
  }
  return value;
}

// ---------- words ----------
export const fmtMetres = (m) => (m < 1000 ? `${Math.round(m)} m` : m < 100000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m / 1000).toLocaleString("en")} km`);
export function fmtDuration(sec) {
  const t = Math.max(0, Math.round(sec)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
