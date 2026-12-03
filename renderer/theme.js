// Applies the saved appearance before the page paints (the page's CSP allows no inline script).
// Mode: data-theme="light" | "dark", or none to follow the system. Colour theme: data-accent, and for
// "custom" a <style id="accent-custom"> made from the picked colour.
// Accessibility (Settings › Accessibility) sets data-text, data-contrast, data-motion, data-bold,
// data-focus, data-links, data-font (Settings › Appearance › Font), data-zoom (app zoom), data-buttons (button size) and data-icons
// (icon-only buttons, src/iconbuttons.js); the styles for them are at the end of index.html.
(function () {
  var root = document.documentElement;
  var get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };

  // ---------- colour theme ----------
  // The five named themes are CSS in index.html. "custom" is made here from one colour the person picked
  // (andromon.accentColor): the same tokens the named themes set, for light and dark. Each shade is
  // nudged lighter or darker until the text that sits on it stays readable, whatever colour was picked.
  var HEX = /^#[0-9a-f]{6}$/i;
  function rgb(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); }); }
  function toHex(c) { return "#" + c.map(function (v) { return ("0" + Math.round(v).toString(16)).slice(-2); }).join(""); }
  function toHsl(hex) {
    var c = rgb(hex).map(function (v) { return v / 255; });
    var max = Math.max.apply(null, c), min = Math.min.apply(null, c), l = (max + min) / 2, d = max - min, h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = max === c[0] ? ((c[1] - c[2]) / d) % 6 : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    return [h, s * 100, l * 100];
  }
  function hsl(h, s, l) {
    s = Math.max(0, Math.min(100, s)) / 100; l = Math.max(0, Math.min(100, l)) / 100;
    var k = function (n) { return (n + h / 30) % 12; }, a = s * Math.min(l, 1 - l);
    return toHex([0, 8, 4].map(function (n) { return 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))); }));
  }
  function lum(hex) {
    var c = rgb(hex).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // Start at lightness l and step (+ lighter, − darker) until `on` reads at `min`:1 or better.
  function fit(h, s, l, step, on, min) {
    var c = hsl(h, s, l);
    while (contrast(c, on) < min && l > 0 && l < 100) { l += step; c = hsl(h, s, l); }
    return c;
  }
  var INK = "#292a2c", INK_DARK = "#f2f2f0";
  function palette(hex) {
    var c = toHsl(hex), h = c[0], s = Math.min(c[1], 92), green = hsl(h, s, Math.max(42, Math.min(62, c[2])));
    return {
      light: { lime: fit(h, s, 86, 1, INK, 9), soft: hsl(h, s * 0.75, 94), green: green, magenta: fit(h, s, 40, -1, "#ffffff", 4.5), good: "#2f8f6e",
        hero: [fit(h, s, 91, 1, INK, 11), fit(h, s, 79, 1, INK, 8), fit(h, s, 67, 1, INK, 6)] },
      dark: { lime: fit(h, s * 0.5, 22, -1, INK_DARK, 9), soft: hsl(h, s * 0.35, 16), green: green, magenta: hsl(h, s * 0.9, 76), good: "#7fdcc0",
        hero: [fit(h, s * 0.55, 31, -1, INK_DARK, 6), fit(h, s * 0.55, 26, -1, INK_DARK, 7), fit(h, s * 0.55, 21, -1, INK_DARK, 9)] },
    };
  }
  function tokens(p) {
    return "--lime: " + p.lime + "; --brand: " + p.lime + "; --lime-soft: " + p.soft + "; --green: " + p.green + "; --good-dot: " + p.green +
      "; --magenta: " + p.magenta + "; --good: " + p.good + "; --hero-grad: linear-gradient(135deg, " + p.hero[0] + ", " + p.hero[1] + " 55%, " + p.hero[2] + ");";
  }
  function applyAccent() {
    var accent = get("andromon.accent"), color = get("andromon.accentColor");
    if (accent === "custom" && !HEX.test(color || "")) accent = "lime";
    if (accent && accent !== "lime" && /^[a-z]+$/.test(accent)) root.setAttribute("data-accent", accent); else root.removeAttribute("data-accent");
    var style = document.getElementById("accent-custom");
    if (accent !== "custom") { if (style) style.remove(); return; }
    var p = palette(color), sel = ':root[data-accent="custom"]';
    if (!style) { style = document.createElement("style"); style.id = "accent-custom"; document.head.appendChild(style); }
    style.textContent = sel + " { " + tokens(p.light) + " }\n" +
      "@media (prefers-color-scheme: dark) { " + sel + ':not([data-theme="light"]) { ' + tokens(p.dark) + " } }\n" +
      sel + '[data-theme="dark"] { ' + tokens(p.dark) + " }";
  }
  // Settings › Appearance uses these to preview and apply a custom colour (src/settings.js).
  window.ddAccent = { apply: applyAccent, palette: palette, valid: function (c) { return HEX.test(c || ""); } };
  try {
    var mode = get("andromon.theme");
    if (mode === "light" || mode === "dark") root.setAttribute("data-theme", mode);
    applyAccent();
    // Settings › Accessibility › Blur personal data (src/privacyblur.js), before paint so nothing shows unblurred.
    if (get("andromon.privacy.blur") === "1") root.setAttribute("data-pii-blur", "");
  } catch (e) {}

  var SIZES = ["100", "115", "130", "150"];
  var ZOOMS = ["67", "75", "80", "90", "100", "110", "125", "150", "175", "200"];
  var media = function (q) { try { return window.matchMedia(q); } catch (e) { return null; } };
  var moreContrast = media("(prefers-contrast: more)"), lessMotion = media("(prefers-reduced-motion: reduce)");
  // "system" (or nothing saved) follows the computer's own setting.
  var follows = function (key, m) { var v = get(key); return v === "on" || (v !== "off" && !!(m && m.matches)); };
  var flag = function (name, on, value) { if (on) root.setAttribute(name, value); else root.removeAttribute(name); };
  function apply() {
    var size = get("andromon.a11y.text");
    flag("data-text", SIZES.indexOf(size) > 0, size);
    flag("data-contrast", follows("andromon.a11y.contrast", moreContrast), "more");
    flag("data-motion", follows("andromon.a11y.motion", lessMotion), "reduce");
    flag("data-bold", get("andromon.a11y.bold") === "on", "");
    flag("data-focus", get("andromon.a11y.focus") === "on", "strong");
    flag("data-links", get("andromon.a11y.links") === "on", "underline");
    // The app's one font: Poppins (default), DM Sans, or SF Pro / the system font ("plain" was the old switch).
    var font = get("andromon.font") || (get("andromon.a11y.font") === "plain" ? "sf" : "");
    flag("data-font", font === "dmsans" || font === "sf", font);
    var zoom = get("andromon.a11y.zoom"), buttons = get("andromon.a11y.buttons");
    flag("data-zoom", ZOOMS.indexOf(zoom) >= 0 && zoom !== "100", zoom);
    flag("data-buttons", buttons === "small" || buttons === "smallest", buttons);
    var icons = get("andromon.a11y.icons") === "on";
    flag("data-icons", icons, "");
    if (window.ddIconButtons) window.ddIconButtons(icons); // set by the app once it has loaded
  }
  apply();
  [moreContrast, lessMotion].forEach(function (m) { if (m && m.addEventListener) m.addEventListener("change", apply); });
  window.ddA11y = { apply: apply, SIZES: SIZES, ZOOMS: ZOOMS };
})();
