// Developer › Fake location › GeoJSON routes: open a file, see it on the map, and move the phone's fake
// location along it: play and pause, walking to motorway speeds or the file's own recorded timing,
// stop / start again / back and forth at the end, a slider, jumps between points, and clicking the line.
//
// Until "Play" is pressed, only the marker on this computer's map moves. From then on the route drives
// the phone (one position a second, as a GPS receiver reports) until "Stop faking", "Set location",
// or Disconnect. ./location.js owns the phone side and passes it in as `phone`.
//
// The file stays on this computer; the last one opened (up to 1 MB) is remembered here.
// Names in the file are untrusted: they go in with textContent, never innerHTML.

import * as L from "leaflet";
import { icon } from "../fileicons.js";
import { tipFor } from "../iconbtn.js";
import { advance, axisLength, buildRoutes, fmtDuration, fmtMetres, nearestOn, nextStop, parseGeoJSON, positionAt, stopsOf, wrapLng } from "./geojson.js";

const MAX_FILE = 20 * 1024 * 1024; // bytes
const REMEMBER = 1024 * 1024; // characters
const MAX_PLACES = 600; // markers drawn for a file's points (a route still goes through all of them)
const SPEEDS = [["5", "Walking · 5 km/h"], ["10", "Running · 10 km/h"], ["18", "Cycling · 18 km/h"], ["50", "City driving · 50 km/h"], ["100", "Motorway · 100 km/h"]];
const RATES = [1, 2, 5, 10, 30, 60];
const ARROW_SVG = '<svg viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="12"/><path d="M15 7l6 13-6-3.4L9 20z"/></svg>';

/**
 * `phone`: { begin(): takes over the fake location (throws if the phone won't), move(lat, lng),
 * hold(): stay at the last spot sent, as an ordinary fake location, failed(error) }.
 * Returns { openButton, input, panel, attach(map), release() }.
 */
export function routePlayer(ctx, { phone, toPin, mapBox, dropTarget }) {
  const { el, store } = ctx;
  const opts = { speed: "50", kmh: 50, rate: 1, repeat: "once", follow: true, ...store.get("routeOpts", {}) };
  const keep = () => store.set("routeOpts", opts);

  let data = null, fileName = "", routes = [], route = null, stops = [];
  let s = 0, dir = 1; // how far along the route's axis, and which way (see ./geojson.js)
  let driving = false, playing = false, starting = false, finished = false;
  let session = 0; // goes up when the phone is let go, so late answers are ignored
  let last = 0, timer = null, frame = 0, sending = false, again = false, scrubbing = false, followed = 0;
  let map = null, layer = null, marker = null, doneLine = null, zooming = false;

  // ---------- the controls ----------
  const input = el("input", { type: "file", accept: ".geojson,.json,application/geo+json,application/json", hidden: true });
  const openButton = el("button", { className: "btn sm", type: "button", textContent: "Open GeoJSON…", title: "Open a .geojson file and move the phone along it. You can also drop the file on this page." });
  openButton.onclick = () => input.click();
  input.onchange = () => { const f = input.files[0]; input.value = ""; if (f) openFile(f); };

  const nameLabel = el("strong", { className: "loc-rt-name" });
  const summary = el("span", { className: "dev-lbl loc-rt-sum" });
  const fitButton = el("button", { className: "btn sm", type: "button", textContent: "Show whole route" });
  const removeButton = el("button", { className: "btn sm", type: "button", textContent: "Remove file" });
  const routeSelect = el("select", { className: "loc-rt-route", ariaLabel: "Route to follow" });
  const speedSelect = el("select", { ariaLabel: "Speed" });
  const kmhBox = el("input", { type: "number", className: "loc-kmh", min: 0.5, max: 2000, step: "any", value: opts.kmh, ariaLabel: "Speed in kilometres an hour" });
  const kmhUnit = el("span", { className: "dev-lbl", textContent: "km/h" });
  const rateSelect = el("select", { ariaLabel: "Replay speed" }, ...RATES.map((r) => el("option", { value: String(r), textContent: `${r}× recorded` })));
  const repeatSelect = el("select", { ariaLabel: "At the end of the route" },
    el("option", { value: "once", textContent: "Stop at the end" }),
    el("option", { value: "loop", textContent: "Start again" }),
    el("option", { value: "bounce", textContent: "Go back and forth" }));
  rateSelect.value = String(opts.rate); repeatSelect.value = opts.repeat;
  const prevButton = tipFor(el("button", { className: "fx-ib", type: "button" }, icon("skip-back")), "Previous point");
  const playButton = el("button", { className: "btn primary sm loc-play", type: "button", textContent: "Play" });
  const nextButton = tipFor(el("button", { className: "fx-ib", type: "button" }, icon("skip-forward")), "Next point");
  const slider = el("input", { type: "range", className: "loc-slider", min: 0, max: 10000, step: 1, value: 0, ariaLabel: "Position along the route" });
  const progress = el("span", { className: "loc-progress" });
  const followBox = el("input", { type: "checkbox", checked: !!opts.follow });
  const hint = el("span", { className: "dev-lbl" });
  const controls = el("div", {},
    el("div", { className: "dev-row" }, routeSelect, speedSelect, kmhBox, kmhUnit, rateSelect, repeatSelect),
    el("div", { className: "dev-row loc-transport" }, prevButton, playButton, nextButton, slider, progress),
    el("div", { className: "loc-rt-foot" }, el("label", { className: "loc-follow" }, followBox, "Keep the map on the position"), hint));
  const panel = el("div", { className: "loc-route", hidden: true },
    el("div", { className: "loc-rt-head" }, nameLabel, summary, fitButton, removeButton),
    controls);

  // ---------- where along the route ----------
  const mode = () => (opts.speed === "recorded" && route?.track.time ? "time" : "distance");
  const length = () => axisLength(route.track, mode());
  const here = () => positionAt(route.track, mode(), s);
  const perSecond = () => (mode() === "time" ? Number(opts.rate) : opts.kmh / 3.6);

  // Moves on by the time that has really passed, so a late tick doesn't slow the journey.
  function catchUp() {
    const now = performance.now();
    if (playing) {
      const step = advance(s, dir, (Math.min(30000, now - last) / 1000) * perSecond(), length(), opts.repeat);
      s = step.s; dir = step.dir;
      if (step.done) { playing = false; finished = true; last = now; render(true); send(); }
    }
    last = now;
  }

  // One position at a time: while one is on its way, only the newest waits.
  async function send() {
    if (!driving) return;
    if (sending) { again = true; return; }
    sending = true;
    const mine = session;
    try {
      do { again = false; const p = here(); await phone.move(p.lat, wrapLng(p.lng)); } while (again && mine === session);
    } catch (e) {
      if (mine === session) { release(); phone.failed(e); }
    } finally { sending = false; }
  }

  function tick() { catchUp(); render(true); follow(); send(); }
  function animate() {
    cancelAnimationFrame(frame);
    if (!playing) return;
    frame = requestAnimationFrame(() => { catchUp(); render(); follow(); animate(); });
  }

  async function play() {
    if (!route || starting) return;
    if (finished || (opts.repeat === "once" && s >= length())) { s = 0; dir = 1; }
    if (!driving) {
      const mine = session;
      starting = true; renderControls();
      try { await phone.begin(); } catch (e) { ctx.showError(e); return; } finally { starting = false; renderControls(); }
      if (mine !== session || !route) return; // stopped or disconnected meanwhile
      driving = true; timer = setInterval(tick, 1000);
    }
    ctx.clearError();
    playing = true; finished = false; last = performance.now();
    if (followBox.checked && map && mapBox.clientWidth) map.setView(here(), Math.max(map.getZoom(), 15), { animate: false });
    render(true); follow(); send(); animate();
  }
  function pause() {
    if (!route) return;
    catchUp(); playing = false; cancelAnimationFrame(frame);
    render(true); send();
  }
  /** Something else sets the phone's location now (or it's gone): stop sending, keep the file. */
  function release() {
    session++; driving = false; again = false; // first, so nothing more is sent
    if (route && playing) catchUp();
    playing = false;
    clearInterval(timer); cancelAnimationFrame(frame);
    if (route) render(true);
  }

  function seek(value) {
    catchUp();
    s = Math.max(0, Math.min(length(), value)); finished = false;
    render(true); reveal(); send();
  }
  function jump(way) {
    catchUp();
    // While moving, "previous" means the point before the one just left.
    seek(nextStop(route.track, stops, mode(), s, way, way < 0 && playing ? perSecond() * 2 : 0));
  }

  playButton.onclick = () => (playing ? pause() : play());
  prevButton.onclick = () => jump(-1);
  nextButton.onclick = () => jump(1);
  slider.addEventListener("pointerdown", () => { scrubbing = true; });
  addEventListener("pointerup", () => { scrubbing = false; });
  addEventListener("pointercancel", () => { scrubbing = false; });
  slider.addEventListener("input", () => seek((Number(slider.value) / 10000) * length()));

  // ---------- settings ----------
  function change(apply) {
    if (route) catchUp();
    const before = route ? mode() : "";
    apply(); keep();
    if (!route) return;
    if (mode() !== before) { const p = positionAt(route.track, before, s); s = mode() === "time" ? p.time : p.dist; }
    if (opts.repeat !== "bounce") dir = 1;
    finished = false;
    render(true);
  }
  speedSelect.addEventListener("change", () => change(() => {
    opts.speed = speedSelect.value;
    if (SPEEDS.some(([v]) => v === opts.speed)) kmhBox.value = opts.kmh = Number(opts.speed);
    if (opts.speed === "custom") setTimeout(() => kmhBox.select(), 0);
  }));
  kmhBox.addEventListener("change", () => change(() => {
    opts.kmh = kmhBox.value = Math.max(0.5, Math.min(2000, Number(kmhBox.value) || 5));
    opts.speed = SPEEDS.some(([v]) => Number(v) === opts.kmh) ? String(opts.kmh) : "custom";
    speedSelect.value = opts.speed;
  }));
  rateSelect.addEventListener("change", () => change(() => { opts.rate = Number(rateSelect.value); }));
  repeatSelect.addEventListener("change", () => change(() => { opts.repeat = repeatSelect.value; }));
  followBox.addEventListener("change", () => { opts.follow = followBox.checked; keep(); if (route) reveal(); });
  routeSelect.addEventListener("change", () => { pause(); select(routeSelect.value); send(); fit(); });
  fitButton.onclick = () => { followBox.checked = opts.follow = false; keep(); fit(); };
  removeButton.onclick = () => {
    const was = driving;
    release();
    if (was) phone.hold(); // the phone stays where the route left it
    data = null; route = null; routes = [];
    store.set("route", null);
    draw(); renderControls();
  };

  // ---------- showing it ----------
  // This runs on every frame, so only what changes is written.
  const hide = (node, yes) => { if (node.hidden !== yes) node.hidden = yes; };
  function renderControls() {
    hide(panel, !data);
    if (!data) return;
    hide(controls, !route);
    if (!route) return;
    const timed = mode() === "time";
    hide(kmhBox, timed); hide(kmhUnit, timed); hide(rateSelect, !timed);
    if (starting !== (playButton.getAttribute("aria-busy") === "true")) ctx.busy(playButton, starting, "Starting…");
    const label = playing ? "Pause" : finished ? "Play again" : "Play";
    if (!starting && playButton.textContent !== label) playButton.textContent = label;
    const words = playing ? "The phone is moving along the route." : driving ? (finished ? "Arrived. The phone stays at the end." : "Paused. The phone stays at the marker.")
      : "Press Play to move the phone. Click the line to start somewhere else.";
    if (hint.textContent !== words) hint.textContent = words;
  }

  // While moving, the map scrolls with the marker, by whole pixels (parts of one show seams between
  // the tiles). Redrawing a very long route takes a moment, so then it is done less often.
  function follow() {
    if (!playing || !followBox.checked || !map || zooming || !mapBox.clientWidth) return;
    if (route.track.pts.length > 20000 && performance.now() - followed < 250) return;
    const off = map.latLngToContainerPoint(here()).subtract(map.getSize().divideBy(2)).round();
    if (!off.x && !off.y) return;
    followed = performance.now();
    map.panBy(off, { animate: false, noMoveStart: true });
  }
  // After a jump: bring the marker back into view.
  function reveal() {
    if (!followBox.checked || !map || !mapBox.clientWidth) return;
    const p = here();
    if (!map.getBounds().pad(-0.15).contains(p)) map.panTo(p, { animate: false });
    follow();
  }

  function render(line = false) {
    if (!route) return renderControls();
    const p = here(), total = length(), timed = mode() === "time";
    if (!scrubbing) slider.value = String(Math.round((s / total) * 10000));
    const text = timed
      ? `${fmtDuration(s)} of ${fmtDuration(total)} · ${fmtMetres(p.dist)}`
      : `${fmtMetres(s)} of ${fmtMetres(total)} · ${fmtDuration((dir > 0 ? total - s : s) / perSecond())} left`;
    if (progress.textContent !== text) progress.textContent = text;
    renderControls();
    if (!marker) return;
    marker.setLatLng([p.lat, p.lng]);
    const arrow = marker.getElement()?.firstElementChild;
    if (arrow) arrow.style.transform = `rotate(${Math.round(p.heading + (dir < 0 ? 180 : 0))}deg)`;
    marker.getElement()?.classList.toggle("live", driving);
    // The part already covered. Long routes only redraw it once a second.
    if (doneLine && (line || route.track.pts.length < 2000)) doneLine.setLatLngs([...route.track.pts.slice(0, p.index + 1), p]);
  }

  function draw() {
    if (!map) return;
    layer?.remove(); marker = doneLine = null;
    layer = L.layerGroup().addTo(map);
    if (!data) return;
    const path = (points, className, more = {}) => L.polyline(points, { className, interactive: false, ...more }).addTo(layer);
    for (const a of data.areas) L.polygon(a.rings, { className: "loc-area", interactive: false }).addTo(layer);
    for (const r of routes) if (r !== route && r.kind === "line") path(r.track.pts, "loc-other");
    if (route) {
      const { pts } = route.track;
      path(pts, "loc-casing"); path(pts, "loc-line");
      doneLine = path([], "loc-done");
      const hit = L.polyline(pts, { className: "loc-hit", weight: 18, opacity: 0, bubblingMouseEvents: false }).addTo(layer);
      hit.bindTooltip("Click to jump here", { sticky: true });
      hit.on("click", (e) => seek(nearestOn(route.track, mode(), e.latlng)));
      for (const end of [pts[0], pts.at(-1)]) L.circleMarker(end, { radius: 5, className: "loc-end", interactive: false }).addTo(layer);
    }
    for (const place of data.points.slice(0, MAX_PLACES)) {
      const dot = L.circleMarker(place, { radius: 6, className: "loc-place", bubblingMouseEvents: false }).addTo(layer);
      if (place.name) dot.bindTooltip(el("span", { textContent: place.name }));
      dot.on("click", () => toPin(place.lat, place.lng, place.name));
    }
    if (route) {
      marker = L.marker(route.track.pts[0], { interactive: false, keyboard: false, zIndexOffset: 1000,
        icon: L.divIcon({ className: "loc-runner", html: ARROW_SVG, iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(layer);
      render(true);
    }
  }

  function fit() {
    if (!map || !data || !mapBox.clientWidth) return;
    const all = route ? route.track.pts : [...data.points, ...data.areas.flatMap((a) => a.rings[0]), ...data.lines.flatMap((l) => l.pts)];
    if (all.length) map.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 17, animate: false });
  }

  function select(id) {
    route = routes.find((r) => r.id === id) || null;
    s = 0; dir = 1; finished = false;
    if (route) {
      routeSelect.value = route.id;
      stops = stopsOf(route.track, route.kind);
      speedSelect.replaceChildren(
        ...(route.track.time ? [el("option", { value: "recorded", textContent: "As recorded in the file" })] : []),
        ...SPEEDS.map(([value, textContent]) => el("option", { value, textContent })),
        el("option", { value: "custom", textContent: "Custom speed" }));
      // A file without times can't replay them: the chosen km/h is used, and the choice is kept.
      speedSelect.value = opts.speed === "recorded" && !route.track.time ? (SPEEDS.some(([v]) => Number(v) === opts.kmh) ? String(opts.kmh) : "custom") : opts.speed;
    }
    draw(); render(true);
  }

  // ---------- opening ----------
  function use(text, name) {
    const parsed = parseGeoJSON(text), built = buildRoutes(parsed); // throws before anything changes
    if (route) pause();
    data = parsed; fileName = name; routes = built.routes;
    nameLabel.textContent = fileName; nameLabel.title = fileName;
    const count = (n, one) => (n ? `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}` : "");
    summary.textContent = [count(data.lines.length, "line"), count(data.points.length, "place"), count(data.areas.length, "area"),
      data.skipped ? `${count(data.skipped, "unreadable item")} skipped` : ""].filter(Boolean).join(" · ");
    routeSelect.replaceChildren(...routes.map((r) => el("option", { value: r.id, textContent: `${r.label} · ${fmtMetres(r.track.length)}` })));
    select(built.preferred);
    if (!route && driving) release(); // nothing to follow in this file
    else send();
    fit();
  }
  async function openFile(file) {
    try {
      if (file.size > MAX_FILE) throw new Error(`${file.name} is too big (${ctx.fmtSize(file.size)}). Open a GeoJSON file under 20 MB.`);
      const text = await file.text();
      const wasDriving = driving;
      use(text, file.name);
      store.set("route", text.length <= REMEMBER ? { name: file.name, text } : null);
      ctx.clearError();
      if (!route) {
        if (wasDriving) phone.hold();
        const only = data.points[0];
        if (only) toPin(only.lat, only.lng, only.name);
        ctx.toast(only ? "One place in the file: the pin is on it" : "The file has nothing to move along");
      }
    } catch (e) { ctx.showError(e); }
  }

  // ---------- dropping a file on the page ----------
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  dropTarget.addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; dropTarget.classList.add("loc-dropping"); });
  dropTarget.addEventListener("dragleave", (e) => { if (!dropTarget.contains(e.relatedTarget)) dropTarget.classList.remove("loc-dropping"); });
  dropTarget.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation(); dropTarget.classList.remove("loc-dropping");
    const f = e.dataTransfer.files[0];
    if (f) openFile(f);
  });

  const saved = store.get("route", null);
  if (saved?.text) { try { use(saved.text, String(saved.name || "route.geojson")); } catch { store.set("route", null); } }

  return {
    openButton, input, panel, release,
    attach(m) {
      map = m;
      // Looking elsewhere on the map lets go of the marker.
      map.on("dragstart", () => { if (followBox.checked && playing) { followBox.checked = opts.follow = false; keep(); } });
      map.on("zoomstart", () => { zooming = true; });
      map.on("zoomend", () => { zooming = false; });
      draw(); fit();
    },
  };
}
