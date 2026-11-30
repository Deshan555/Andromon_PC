# Andromon desktop: design guide

How the desktop app looks, behaves and reads, and how to build a page that fits. Everything here describes what the code does today: the stylesheet at the top of `renderer/index.html`, `renderer/theme.js`, the feature stylesheets (`renderer/pdata.css`, `renderer/wifiradar.css`, `renderer/dev/*.css`, `renderer/qa/*.css`) and the helpers in `src/app.js`. Where the code and this guide disagree, fix one of them.

The desktop app copies the phone companion's look (see `../android/DESIGN_GUIDE.md`). Keep the two apps in step: a change to a colour, the font or a rule in one should be made in the other.

**Contents**

1. [Principles](#1-principles)
2. [Colour](#2-colour)
3. [Colour themes and modes](#3-colour-themes-and-modes)
4. [Typography](#4-typography)
5. [Layout](#5-layout)
6. [Spacing](#6-spacing)
7. [Shape and depth](#7-shape-and-depth)
8. [Icons](#8-icons)
9. [Motion](#9-motion)
10. [Components](#10-components)
11. [Data display](#11-data-display)
12. [States: loading, empty, error, unavailable](#12-states-loading-empty-error-unavailable)
13. [Confirmation, toasts and modals](#13-confirmation-toasts-and-modals)
14. [Writing](#14-writing)
15. [Accessibility](#15-accessibility)
16. [Privacy blur](#16-privacy-blur)
17. [CSS conventions](#17-css-conventions)
18. [Review checklist](#18-review-checklist)
19. [Known gaps](#19-known-gaps)

---

## 1. Principles

1. **One headline per page.** Each page answers one question. The answer goes in the single hero card (the lime gradient), as a big figure or status. Everything else is supporting detail on plain cards.
2. **Calm and flat.** A grey page, off-white cards, dark ink text, a dark sidebar. Layers are told apart by tone, not by shadows. Lime is the only brand colour, and it marks the headline, not the frame.
3. **Big numbers, light type.** Headings and hero figures are set in Light (300). Weight is never used above SemiBold (600).
4. **Everything is rounded.** Buttons, inputs, menus and chips are full pills; cards are 28px.
5. **Say what is true.** If something can't work on this phone, say why in place. If a figure is an estimate, label it.
6. **No blocking dialogs.** No `alert()`, `confirm()` or `prompt()`. Confirm in place with a two-click button (see [Confirmation](#13-confirmation-toasts-and-modals)).

---

## 2. Colour

All colours are CSS custom properties on `:root` in `renderer/index.html`. **Never write a hex value in a page's CSS or JS**: use a token, so dark mode, the colour themes and More contrast work without extra code.

### Brand palette

| Name | Hex | Role |
|---|---|---|
| Lime | `#E3F786` | Brand colour, strong accent tint |
| Green | `#9CD237` | Charts, status dots, gradient end tones |
| Ink | `#292A2C` | Text, icons, primary buttons, sidebar |
| White | `#FFFFFF` | Text on ink, the open sidebar item |

### Core tokens

| Token | Light | Dark | Use for |
|---|---|---|---|
| `--bg` | `#E6E6E4` | `#151617` | Window and page background |
| `--surface` | `#F5F5F3` | `#212224` | Solid card, menus, modals |
| `--text` | `#292A2C` | `#F2F2F0` | All body text |
| `--ink` | `#292A2C` | `#F2F2F0` | Primary button fill, chosen states, focus rings, bars |
| `--on-ink` | `#FFFFFF` | `#151617` | Text and icons on `--ink` |
| `--muted` | `#6C6D70` | `#A4A5A7` | Secondary text, captions, table headers |
| `--faint` | `#A4A5A7` | `#66676A` | Placeholders, unchecked box outlines. **Not for text you need to read.** |
| `--border` | `#DCDCD9` | `#2E2F32` | Hairline edge on buttons and inputs, row dividers in Settings |
| `--chip` | black 6% | white 10% | Small tiles, segmented-control track, table row lines and hover, inline `code` |
| `--glass` | white 65% | white 7% | Translucent card on a tinted page |
| `--glass-strong` | white 90% | white 12% | Icon chips, step rows, cards on tool pages |

### Sidebar tokens

| Token | Light | Dark | Use for |
|---|---|---|---|
| `--nav-bg` | `#292A2C` | `#26272A` | Sidebar |
| `--nav-icon` | `#B9BABC` | `#A4A5A7` | Sidebar items at rest |
| `--nav-active-bg` | `#FFFFFF` | `#F2F2F0` | Pill behind the open page |
| `--nav-active` | `#292A2C` | `#151617` | Text and icon of the open page |

The sidebar is dark in both modes, so text and icons on it are white or `--nav-icon`, never `--text`.

### Accent and status tokens

| Token | Light | Dark | Use for |
|---|---|---|---|
| `--lime` / `--brand` | `#E3F786` | `#3A4A18` | Strong tint |
| `--lime-soft` | `#EEF6CF` | `#2A3020` | Soft tint |
| `--green` | `#9CD237` | `#9CD237` | Chart fills |
| `--hero-grad` | `#EAF9A8 → #C6EC50 → #A3D63B` | `#55691F → #43561A → #334414` | The hero card only, `linear-gradient(135deg, …)` with the middle stop at 55% |
| `--magenta` | `#6FA51B` | `#B7E356` | Count badges (`.nbadge`) and unread dots. The name is historical; it is a green. |
| `--good` | `#5F8F12` | `#B7E356` | Positive status text and icons |
| `--good-dot` | `#9CD237` | `#9CD237` | Status dots |
| `--good-soft` | = `--lime` | = `--lime` | Fill behind a positive status |
| `--danger` | `#D9443F` | `#F08A86` | Destructive labels, failures |
| `--danger-soft` | `#FBE1DF` | `#4A2F2D` | Error notice and danger badge fill |
| `--warn-soft` | `#FCEDB8` | `#52461C` | Warning notice fill |
| `--warn-ink` | `#6B5200` | `#F2CB5C` | Warning notice text |

### Aliases (don't use in new code)

These exist so older CSS keeps working. New CSS uses the token on the right.

| Alias | Points at |
|---|---|
| `--salmon`, `--peach`, `--coral`, `--pink`, `--cream` | `--lime-soft` |
| `--lavender`, `--mint`, `--yellow`, `--olive`, `--sky` | `--lime` |
| `--panel` | `--surface` |
| `--panel-2` | `--bg` (inputs, stats and rows *inside* a card) |
| `--accent` / `--accent-ink` / `--accent-soft` | `--ink` / `--on-ink` / `--lime-soft` |

### Page-level tokens

| Token | Default | Meaning |
|---|---|---|
| `--page` | `--bg` | Background of `<main>`; also paints sticky bars so content scrolling under them is hidden |
| `--card` | `--surface` | What `.card` fills with |

On every page except Overview and Shell, `main` sets `--card: var(--glass-strong)` and `--panel-2: var(--glass)`, so cards read as glass. Controls (light theme only) puts `--card` back to `--surface`. Use `var(--card)` and `var(--panel-2)` in page CSS, not `--surface` and `--bg`, so a page picks this up.

### Category colours: file types

File lists show a Lucide icon in a tinted tile (`.ficon`, `src/fileicons.js`). Each kind sets `--fk` to an RGB triple; the tile is that colour at 16% with the glyph at full strength. This is the **only** place the app uses colours outside the palette, and it stays the same in light and dark.

| Class | RGB | Class | RGB |
|---|---|---|---|
| `fk-folder` | 233, 168, 32 | `fk-sheet` | 48, 164, 108 |
| `fk-image` | 60, 170, 110 | `fk-slides` | 236, 130, 60 |
| `fk-video` | 226, 92, 92 | `fk-code` | 96, 150, 236 |
| `fk-audio` | 180, 106, 230 | `fk-data` | 110, 176, 196 |
| `fk-archive` | 196, 142, 62 | `fk-text` | 140, 146, 160 |
| `fk-apk` | 122, 184, 40 | `fk-script` | 90, 190, 170 |
| `fk-pdf` | 224, 78, 78 | `fk-font` | 200, 120, 190 |
| `fk-doc` | 76, 140, 240 | `fk-db` | 104, 132, 226 |
| `fk-secure` | 214, 160, 60 | `fk-system` | 128, 132, 142 |
| `fk-link` | 110, 160, 220 | `fk-file` | 140, 146, 160 |

### Rules

- **One hero card per page.** Never two gradients on one page, and never a gradient on a button.
- **Text on the hero is `--text`.** Secondary text there may drop to 75% opacity (`.hero .sub`), no lower.
- **Red means danger or failure only.** Not "important", not "new". Count badges use `--magenta`.
- **Green means good or measured.** Don't colour neutral values green.
- **Status is never colour alone.** Pair a dot or tint with a word.
- **Ink is the interactive colour.** Chosen tabs, ticked boxes, switches that are on, focus rings, the range slider and progress bars all use `--ink`.

### Measured contrast (WCAG 2)

| Pair | Light | Dark | Verdict |
|---|---|---|---|
| `--text` on `--bg` | 11.5:1 | 16.2:1 | Any text |
| `--text` on `--surface` | 13.2:1 | 14.2:1 | Any text |
| `--text` on hero gradient | 8.4 to 12.7:1 | 5.5 to 9.5:1 | Any text |
| `--muted` on `--surface` | 4.7:1 | 6.5:1 | Any text |
| `--muted` on `--bg` | 4.1:1 | 7.3:1 | Light: 18px+ only. Put small secondary text on a card. |
| `--faint` on `--surface` | 2.3:1 | 2.8:1 | Never text |
| `--good` on `--surface` | 3.5:1 | 10.7:1 | Light: icons and 18px+ text only |
| `--danger` on `--surface` | 4.0:1 | 6.6:1 | Light: icons, 18px+ text, or 14px Medium labels |
| `--warn-ink` on `--warn-soft` | 6.3:1 | 6.0:1 | Any text |
| `--nav-icon` on `--nav-bg` | 7.4:1 | 6.1:1 | Any text |

See [Known gaps](#19-known-gaps) for pairs in use today that fall short.

---

## 3. Colour themes and modes

`renderer/theme.js` runs before first paint (the page's CSP allows no inline script) and sets attributes on `<html>` from `localStorage`.

### Light, dark, system

| Setting | Attribute | `localStorage` key |
|---|---|---|
| Follow the computer | none (uses `prefers-color-scheme`) | `andromon.theme` unset or `system` |
| Light | `data-theme="light"` | `andromon.theme = light` |
| Dark | `data-theme="dark"` | `andromon.theme = dark` |

Every dark override is written **twice**: once in `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { … } }` and once in `:root[data-theme="dark"] { … }`. Do the same for anything new, or the explicit choice and the system setting will disagree.

### Colour themes (accents)

Settings › Colour theme sets `data-accent` (`andromon.accent`). Lime is the default and sets nothing. Each accent swaps only `--lime`, `--lime-soft`, `--green`, `--brand`, `--hero-grad`, `--magenta`, `--good-dot` and `--good`; ink, greys and danger stay.

| Accent | Strong tint (light) | Gradient (light) |
|---|---|---|
| `lime` (default) | `#E3F786` | `#EAF9A8 → #C6EC50 → #A3D63B` |
| `ocean` | `#BFE0FB` | `#D6ECFF → #9FD0FB → #6FB6F4` |
| `sunset` | `#FFD2B8` | `#FFE3CF → #FFC19C → #FF9F73` |
| `violet` | `#DCD3FB` | `#EBE4FF → #CFC2FB → #B3A0F6` |
| `graphite` | `#DCDCD8` | `#F2F2EE → #DEDEDA → #C9C9C4` |

| `custom` | Made from the picked colour | Made from the picked colour |

**Custom** (`andromon.accent = custom`, colour in `andromon.accentColor`) has no CSS in `index.html`. `renderer/theme.js` works out the same tokens from the one picked colour, for light and dark, and writes them into `<style id="accent-custom">` before first paint. Each shade is moved lighter or darker until the text on it reads well: `--text` on `--lime` at 9:1, on the hero gradient at 6:1 or more, and white on `--magenta` (count badges) at 4.5:1. `window.ddAccent.palette(hex)` returns the colours; `window.ddAccent.apply()` applies the saved choice.

Because of this, **never hard-code lime**: use `--lime`, `--lime-soft` and `--hero-grad` so the accent follows the setting.

---

## 4. Typography

### Fonts

| Token | Stack |
|---|---|
| `--font` | `"Poppins", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` |
| `--mono` | `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` |

Poppins is bundled in `renderer/fonts/` (OFL, licence in `OFL.txt`) and loaded with `@font-face`:

| Weight | File | Use |
|---|---|---|
| 300 Light | `poppins_light.ttf` | `h1`, `h2`, hero figures |
| 400 Regular | `poppins_regular.ttf` | Body |
| 500 Medium | `poppins_medium.ttf` | Buttons, `b`, `strong`, `th`, the open sidebar item, values |
| 600 SemiBold | `poppins_semibold.ttf` (also serves 700) | Count badges, the playing row, sparingly |

A Light italic file ships but **the look has no italics**: `h1 i` is reset to `font-style: normal` (the title "Connect *your phone*" keeps the `<i>` for meaning only).

Settings › Accessibility › Font › Plain sets `data-font="plain"`, which swaps `--font` for the computer's own system font.

### Base

`body { font: 14px/1.5 var(--font); -webkit-font-smoothing: antialiased; }`. Buttons, inputs, selects and textareas inherit the font.

### Scale

| Role | Size | Weight | Tracking | Where |
|---|---|---|---|---|
| Hero figure | 52px, line height 1 | 300 | -0.03em | `.hero .big`; its unit in `<small>` at 20px |
| Page title | 32px (30px under 760px), line height 1.05 | 300 | -0.03em | `h1#title` in the page header |
| Intro heading | 26px | 300 | -0.02em | `#intro h2` |
| Section heading | 20px | 300 | -0.02em | `h2`, 14px below |
| Large app name | 20px | 500 | 0 | `.appident.lg .appname` |
| Ring value | 19px | 400 | 0 | `.ring b` |
| Hero label, stat value | 15px | 500 | 0 | `.hero .what`, `.stat .v` |
| Body, button | 14px | 400 / 500 | 0 | Everything by default |
| Small button, seg, hint | 13px | 400 / 500 | 0 | `.btn.sm`, `.seg button`, `.set-text .sub`, `.activity` |
| Caption, mono | 12.5px | 400 | 0 | `.stat .k`, `.pg-meta`, `.mono`, inline `code`, `pre.out`, sidebar items |
| Small | 12px | 400 / 500 | 0 | `th`, `.sub`, `.dev-lbl`, dropdown group labels |
| Badge, app package | 11 to 11.5px | 500 | 0 | `.badge`, `.appsub`, `.ring span`, `.side-foot` |

### Rules

- **Light is for 20px and up.** Below that use Regular.
- **Medium (500) is the bold.** `b`, `strong` and `th` are 500, not 700. SemiBold is for count badges and one-off emphasis.
- **Numbers that line up use `font-variant-numeric: tabular-nums`** (table number columns, progress meta, timers).
- **Monospace** (`--mono` or `.mono`) only for things a person might copy: package names, paths, commands, IDs, shell output.
- **11px is the floor**, and only for badges and package lines. Body text is never below 12px.
- **Units** in a hero figure go in `<small>` at about 40% of the figure.
- **Long strings**: `overflow-wrap: anywhere` for paths and IDs, `text-overflow: ellipsis` with `white-space: nowrap` for single-line labels in rows.

---

## 5. Layout

### The frame

```
┌─────────┬───────────────────────────────────────────┐
│         │ header.top  (sticky: h1 + actions)        │
│ aside   ├───────────────────────────────────────────┤
│ (nav)   │ main  (cards)                             │
│ 236px   │                                           │
│ fixed   │                                           │
└─────────┴───────────────────────────────────────────┘
```

| Part | Spec |
|---|---|
| `.app` | `display: grid; grid-template-columns: 236px 1fr; gap: 12px; padding: 12px` (left padding 0 above 760px) |
| `aside` | `--nav-bg`, pinned to the window's left edge (`position: fixed`), corners `0 20px 20px 0`, padding `20px 12px 16px`, scrollbar hidden |
| `main` | `--page`, radius 32px, padding `26px 32px 32px`, `min-width: 0` |
| `header.top` | Sticky at `top: 12px`, `z-index: 30`, flex row with the title on the left and actions on the right (`align-items: flex-end`, wraps). It pulls itself to the edges of `main` with negative margins and paints `--page`; a `box-shadow: 0 -12px 0 12px var(--bg)` hides content scrolling through the gap above it |
| `--head-h` | The header's height, kept current by `src/app.js`. Anything else sticky sits at `top: calc(var(--head-h, 96px) + 12px)` |

### Sidebar

- Items: `nav button`, 12.5px, `--nav-icon`, padding `8px 14px`, radius 12px, 12px gap between a 19px icon and the label.
- Hover: white text on white 8%.
- Open page: `--nav-active-bg` pill, `--nav-active` text, weight 500.
- Groups (`.ngroup`) fold when their heading (`.nhead`) is clicked; the heading is the same size as its items, set apart by weight 500 and a small chevron. A folded group that holds the open page shows its heading in white; one hiding a badge shows a `--magenta` dot.
- Settings and the collapse button stick to the bottom (`.nav-end`).
- **Rail** (`.app.rail`, Settings or Ctrl/⌘ + B): 64px wide, icons only, group headings become 1px dividers, badges become 8px dots.

### Page sections

Each page is a `<section data-panel="name">` in `main`, shown by `show(name)` in `src/app.js`; the rest are `hidden`. `.app[data-view="name"]` is set on the frame, so page-specific CSS can hang off it.

### Responsive

| Width | What changes |
|---|---|
| ≤ 1080px | Two-column page layouts (Overview columns, Files with side panel) stack |
| ≤ 980px / 900px | Mirror side panel, test automation and Repair grids stack |
| ≤ 760px | The sidebar becomes a wrapping row of icon buttons at the top (only the open item keeps its label; group headings and the footer hide). `.app` padding and gap drop to 8px, `main` padding to `18px 16px`, radii to 24px, `h1` to 30px. `.hide-sm` hides. The rail button hides. |

Grids of tiles use `repeat(auto-fill, minmax(200px, 1fr))` (stats) or `minmax(260px, 1fr)` (controls, permissions) so they reflow without media queries. The hero row uses `auto-fit, minmax(280px, 1fr)`.

---

## 6. Spacing

There is no spacing scale variable; values are written in px. Keep to these.

| Between | Gap |
|---|---|
| Window edge and frame | 12px (8px narrow) |
| Sidebar and `main` | 12px |
| Card and next card | 16px (`.card { margin-bottom: 16px }`) |
| Hero cards side by side | 16px |
| Tiles in a grid | 12px (controls 10px, permissions 8px) |
| Buttons in a toolbar or header | 8px |
| Toolbar and the content below | 14px |
| `h2` and its content | 14px |
| Icon and label | 10 to 12px |
| Title and subtitle | 2px |
| Settings rows | 12px top and bottom, 18px between text and control |

### Inside components

| Component | Padding |
|---|---|
| `main` | 26px 32px 32px |
| `.card` | 22px 24px |
| `#intro` card | 28px 30px |
| `.stat` | 14px 18px |
| `.ctl` row | 12px 16px, min height 56px |
| `.notice` | 14px 18px |
| `.btn` | 9px 18px |
| `.btn.sm` | 6px 14px |
| Inputs, selects, dropdown button | 7px 14px (search field 9px 18px) |
| Table cell | 10px 12px |
| Dropdown menu | 6px; items 8px 34px 8px 12px |
| Toast | 12px 22px |
| Modal backdrop | 48px 16px |

---

## 7. Shape and depth

### Corner radii

| Radius | Used on |
|---|---|
| 999px (pill) | `.btn`, inputs, `select`, `.seg` and its buttons, search fields, toast, badges, `.activity`, breadcrumbs, button groups |
| 32px | `main`, top of `header.top` |
| 28px | `.card`, drop zone, sidebar on narrow screens (24px) |
| 22px | Screenshots, `pre.out` |
| 20px | `.stat`, `.ctl`, `.notice`, `ol.steps li`, QR code, sidebar outer corners |
| 16px | Dropdown menu, full-size MMS picture |
| 15px | `.switch` track |
| 14px | Large app icon, colour-theme swatch |
| 12px | Sidebar items, `.iconhint`, theme swatch button |
| 11px / 8px | `.ficon` / `.ficon.sm` |
| 10px | `.appicon`, dropdown items |
| 6px | Checkbox, inline `code` |
| 50% | Icon buttons (`.dl-btn`), radio, ring, numbered step circles, status dots |

A shape inside another gets a smaller radius than its container.

### Depth

- **No drop shadows on cards.** Layers are separated by tone: window `--bg`, `main` `--page`, card `--card`, inner tile `--panel-2` or `--chip`.
- **Hairline edges** are an inset shadow, not a `border`: `box-shadow: inset 0 0 0 1px var(--border)`. Used on secondary buttons, inputs, selects, the dropdown button, icon buttons and button groups.
- **Real shadows** only on things that float above the page: the dropdown menu (`0 14px 40px`), tooltips (`0 4px 14px rgba(0,0,0,.18)`) and the switch knob (`0 1px 3px rgba(0,0,0,.25)`).
- **Modal backdrop**: `rgba(10,10,12,.45)` with `backdrop-filter: blur(4px)`.
- **Dividers**: `1px solid var(--chip)` between table rows and list rows; `1px solid var(--border)` between Settings rows.

### Z-index

| Layer | z-index |
|---|---|
| Sticky action bars (`.fx-top`, `.stick-top`) | 4 to 6 |
| Sidebar | 5 |
| `header.top` | 30 |
| `.modal` | 40 |
| `.toast` | 60 |
| Dropdown menu | 1000 |
| Icon-button tooltip | 10000 |

---

## 8. Icons

- **Set:** [Lucide](https://lucide.dev) (ISC). Inline `<svg viewBox="0 0 24 24" aria-hidden="true">` with `<path>` children; no icon font, no image files.
- **Style:** `fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round`. File-type icons use stroke 1.9.
- **Colour:** inherits `currentColor`, so it follows the text it sits in. Give it `--danger` or `--good` only when the icon carries that status.

| Where | Box | Glyph |
|---|---|---|
| Sidebar item | — | 19px |
| Header icon button (`.dl-btn`) | 40px circle | 18px |
| Hero label chip | 34px circle, `--glass-strong`, padding 8px | 18px |
| File-type tile (`.ficon`) | 34px, radius 11px | 18px |
| File-type tile small | 24px, radius 8px | 14px |
| Button group (`.fx-gb`) | 46 × 38px | 17px |
| Icon-only `.btn` (Icon buttons on) | 36px (`--ib`) | 17px (`--ii`) |
| Icon-only `.btn.sm` | 30px (`--ib-sm`) | 15px (`--ii-sm`) |

Chevrons on folding groups and dropdowns are CSS borders (6 × 6px, 1.5px, rotated), not icons. The checkbox tick is an SVG mask so it takes `--on-ink` in every theme.

**Every icon-only button has `aria-label` and `title`** naming the action ("Downloads", "Disconnect the phone"), not the picture.

---

## 9. Motion

Motion only explains a change: something appearing, a value moving, work in progress.

| What | How |
|---|---|
| Hover on buttons and nav | `transition: background .15s, filter .15s` |
| Checkbox, radio | `.12s` fade and scale of the tick |
| Switch knob | `left .15s` |
| Folding chevrons | `transform .15s` |
| Page background change | `background .25s` |
| Progress bar fill | `width .25s ease-out` |
| Toast | Slides up 8px and fades in, `.2s`; stays 2.6s |
| Privacy blur | `filter .15s` |
| Spinner (`.spin`) | One turn per `.75s`, linear |
| Indeterminate bar (`.bar.indet`) | 30% block sliding across, 1.3s, ease-in-out, looping |
| Switching pages | Instant, no transition |

Rules for anything new:

- 120 to 250ms for small state changes, ease-out.
- No looping animation except a busy indicator, and stop it when the work ends.
- **Reduce motion** (`data-motion="reduce"`, or the system setting): every animation and transition is cut to 0.01ms. Spinners keep turning at 1.6s so work still shows; indeterminate bars become a still 35% bar. Nothing new needs code for this unless it animates with JS, in which case check `document.documentElement.dataset.motion === "reduce"`.

---

## 10. Components

### Page header

```html
<header class="top">
  <h1 id="title">Page title</h1>
  <div>
    <span class="activity" role="status" hidden><span class="spin" aria-hidden="true"></span>Working…</span>
    <button class="dl-btn hd-connect" aria-label="Connect phone" title="Connect phone (USB cable)">…svg…</button>
    <div class="hd-group" role="group" aria-label="Quick actions">…icon buttons…</div>
  </div>
</header>
```

- The title is the page name, one line, Light 32px.
- The header holds global actions only. Page actions go in a toolbar at the top of the page.
- **Connect phone** is the header's one filled button (`.dl-btn.hd-connect`).
- `.activity`: a muted pill with a spinner that shows while the phone is busy.

### Buttons

| Class | Look | Use for |
|---|---|---|
| `.btn` | `--surface`, hairline edge, `--text`, weight 500 | Secondary actions |
| `.btn.primary` | `--ink` fill, `--on-ink` text, no edge; hover drops to 88% opacity | **The one main action** on a page or card |
| `.btn.danger` | `--danger` text | Destructive action, before confirmation |
| `.btn.danger.armed` | `--danger` fill, white text | The action button of a destructive confirmation dialog |
| `.btn.sm` | 13px, padding 6px 14px | Actions in a card header, table rows, toolbars |
| `.btn:disabled` | 45% opacity, `not-allowed` cursor | |
| `.link` | Plain text, underline on hover | A text action inside a sentence or table |
| `.dl-btn` | 40px circle, `--surface`, hairline edge | Icon-only header actions. `[aria-expanded="true"]` fills with ink. `.dl-busy` draws a progress ring (`--dl` = percent). |
| `.fx-group` + `.fx-gb` | Icon buttons joined into one pill, 46 × 38px each, 1px `--border` between | Tool bars with several related icon actions (Files) |

Rules:

- **At most one `.primary` visible** in a card or toolbar.
- **A busy button** shows a `.spin` before its label and is disabled; change the label to say what it is doing ("Installing…").
- **Hover on a plain `.btn`** is `filter: brightness(.96)`. Don't add colour on hover.
- Buttons don't wrap (`white-space: nowrap`); keep labels short.

### Inputs

| Control | Spec |
|---|---|
| Text, number | Pill, padding 7px 14px, `--panel-2` fill, hairline edge |
| Search in a toolbar | Pill, padding 9px 18px, no edge; focus is `box-shadow: 0 0 0 2px var(--ink)` |
| Placeholder | `--faint` |
| `select` | Replaced by the app's own dropdown (`src/dropdown.js`): `.dd-btn` pill with a chevron, menu `.dd-menu` on `--surface`, radius 16px, items radius 10px, the chosen item Medium with a tick, keyboard-highlighted item on `--chip`. The native `<select>` stays in the DOM (`.dd-native`, hidden) as the source of truth. |
| Checkbox | 18px, radius 6px, `--panel-2` with a 1.5px `--faint` ring; ticked fills `--ink` with an `--on-ink` tick. Indeterminate shows a dash. |
| Radio | Same, round, with a dot |
| `.switch` | 52 × 30px track, radius 15px, `--chip` when off, `--ink` when on; 24px knob. A `<button role="switch" aria-checked>`. |
| Range | `accent-color: var(--ink)` |
| Segmented (`.seg`) | Pill track on `--chip`, padding 3px; options 13px `--muted`, chosen one `--ink` fill, `--on-ink`, weight 500 |

Every input has a visible label or an `aria-label`. Focus always shows: `2px` `--ink` ring or outline.

### Containers

| Class | Spec | Use for |
|---|---|---|
| `.card` | `--card`, radius 28px, padding 22px 24px, 16px below | The default container |
| `.hero` > `.card:first-child` | `--hero-grad` | The page's headline (Overview). The other hero cards in the row are `--surface`. |
| `.hero .what` | 15px Medium with a 34px icon chip | Label above the hero figure |
| `.hero .big` | 52px Light | The figure |
| `.stat` | `--panel-2`, radius 20px, `.k` caption 12.5px `--muted`, `.v` value 15px Medium | Key-value tiles in a `.grid` |
| `.ctl` | `--panel-2`, radius 20px, min height 56px, label left and control right | A setting or control in a `.ctl-grid` |
| `.set-row` | Text left (`.set-text` with `.sub`), control right, dividers between | Settings pages |
| `.notice` | `--warn-soft` / `--warn-ink`, radius 20px | A warning about the whole page |
| `.notice.err` | `--danger-soft` / `--danger` | An error about the whole page |
| `.iconhint` | `--chip`, radius 12px, 13px `--muted` | A quiet tip |
| `.drop` | 2px dashed `--faint`, radius 28px, `--glass`; `.over` turns the edge `--ink` | Drag-and-drop target |
| `ol.steps` | Each step on `--glass-strong`, radius 20px, with a 30px `--ink` numbered circle | How-to steps (Connect, Wi‑Fi pairing) |
| `.modal` | Backdrop + a `.card` up to 640px on `--surface` | A task that needs the whole attention |

### Badges and labels

| Class | Spec | Use for |
|---|---|---|
| `.nbadge` | `--magenta` fill, white, 11px SemiBold, min 20px, radius 10px | A count (unread, downloads). In the sidebar it flips to `--nav-active` on the open item. |
| `.badge` | 11px Medium pill on `--danger-soft` / `--danger` | A warning label on a row ("System", "Disabled") |
| `.badge.neutral` | `--chip` / `--muted` | A neutral label |
| `.activity` | `--chip` pill, 13px `--muted` with a spinner | "Working…" |

Use a badge only for a state the row's text doesn't already say.

### App identity

`.appident` = `.appicon` (36px, radius 10px; `.lg` 52px, radius 14px; a letter on `--chip` until the real icon loads) + `.appname` (Medium) + `.appsub` (11.5px `--muted`, the package). Use it wherever an app is listed.

### Overlays

| Element | Spec |
|---|---|
| `.toast` | Bottom centre, 24px from the edge, `--ink` pill, `--on-ink`, max 460px. Call `toast("…")` in `src/app.js`. |
| `.ico-tip` | Tooltip for icon buttons: `--ink`, 12px, radius 8px, max 280px, a bold title and an optional 82% opacity line |
| `.dd-menu` | See Inputs |
| Drawers | The command guide (Shell) and the knowledge drawer (`src/knowledge.js`) slide in from the right over the page |

---

## 11. Data display

### Tables

- Full width, collapsed borders, cells `10px 12px`, rows divided by `1px solid var(--chip)`, the last row without a line.
- Header `th`: 12px Medium `--muted`.
- Row hover: `--chip` fill.
- `td.num`: right-aligned, `tabular-nums`, `--muted`, no wrap.
- `td.act`: right-aligned actions, `.btn.sm` with 6px between.
- `.hide-sm` on columns that can go under 760px.
- A playing or current row (`tr.playing`) is SemiBold with a 3px `--ink` bar on its left.

### Progress

| Element | Spec |
|---|---|
| `.bar` | 6px track on `--chip`, radius 3px; fill `> i` in `--ink` |
| `.bar.indet` | Unknown length: a 30% block sliding |
| `.pg` | `src/progress.js`: a line with the label (ellipsised) and meta (12.5px `--muted`, tabular) above a `.bar` |
| `.ring` | 136px gauge: `conic-gradient(var(--ink) calc(var(--p) * 1turn), var(--chip) 0)` masked to a ring; value 19px, label 11px. Set `--p` from 0 to 1. |
| `.dl-btn.dl-busy` | A progress ring around an icon button |

### Code and output

- Inline `code`: `--mono` 12.5px on `--chip`, padding 1px 6px, radius 6px.
- `pre.out`: always dark (`#121216` / `#E6E6EC`) in both modes, radius 22px, `--mono` 12.5px, max 60vh, wraps.
- Breadcrumbs (`.crumbs`): `--mono` 13px, each part a pill button with `--chip` on hover.

### Numbers and units

- Sizes: one decimal above 1 GB ("1.2 GB"), with a space before the unit.
- No space before `%`.
- Counts with their noun and the right plural ("1 file", "12 files").

---

## 12. States: loading, empty, error, unavailable

Every page and card that loads data handles all of these.

| State | What to show |
|---|---|
| **Loading a list** | A row with a spinner and what is loading: `loadingRow(cols, "Reading apps…")` in `src/app.js` (a `.empty` cell with `.spin`). |
| **Working** | The button that started it shows `.spin`, a new label and is disabled. Long work also shows `.activity` in the header. |
| **Progress known** | `.pg` with a `.bar`, the item name and "3 of 12 · 40 MB/s". |
| **Empty** | `.empty`: centred `--muted` text, padding 30px, one sentence saying what is true ("No apps match."). The stylesheet puts the robot with its empty box (`renderer/img/empty-robot.webp`, 210px wide; 130px in tight lists and short windows) above the words by itself; it is the app's only illustration. It is left out on loading lines (a `.empty` holding `.spin`) and on notes that aren't empty states: add `.no-art` ("Showing the first 600…"). |
| **Not connected** | The page explains that a phone is needed; the actions that need one are disabled. |
| **Failed** | `showError(e)` puts a plain-language message in the error box; for errors about part of a page, say it in place. Name the cause and the next step. `--danger` for the message only. |
| **Unavailable on this phone** | Keep the control, disable it, and say why below it ("Needs Android 11 or newer"). |
| **Needs access** | Say what is missing and add a button that grants it or explains how. |

---

## 13. Confirmation, toasts and modals

### Confirmation

There are **no `confirm()` dialogs** (they block the window). Everything asks in the app's own dialog, `confirmDialog()` in `src/confirm.js`: a question, what will happen, an optional list of what it applies to (the first 8, then "and N more"), and two buttons, the action as a verb ("Delete 3", "Uninstall", "Save changes") and **Cancel**.

```js
if (await confirmDialog({ title: "Delete 3 files?", body: "Andromon can't bring them back.", details: names, confirm: "Delete 3", danger: true })) …
```

- **A button that asks:** `armedClick(btn, action, ask)` (passed to every page). `ask` is the question, or a function that makes it on click when a count can change. The name is older than the dialog.
- **`danger: true`** fills the action button red and puts the keyboard on **Cancel**, so a stray Enter never destroys anything. Without it the action is `.btn.primary` and has the focus.
- **Escape, Cancel or a click outside** all mean no. Tab moves between the two buttons only. Focus goes back to the button that opened it.
- It sits above everything (`z-index: 90`), including Search and pages' own dialogs.

**Ask before:** deleting, removing, uninstalling, disabling apps, clearing data, sending a text, calling, restarting or turning off the phone, wiping, restoring over existing data, and saving changes to something that already exists (a contact, a file's name, an automation rule; show before and after in `details`).

**Don't ask for:** switches, filters, starting a scan, and creating something new. They're easy to undo, and asking every time teaches people to click through.

**Wording:** the title is the action as a question with its object ("Uninstall Spotify?", "Delete 12 files from the phone?"). The body says the consequence in one or two sentences, including whether it can be undone. The button repeats the verb; never "Yes", "OK" or "Confirm".

### Toasts

`toast("Copied")`. Only for a brief result of something the person just did, when the page doesn't already show it. Never for errors that need action, never as the only record of a failure.

### Modals

`.modal` with one `.card` inside. Use for a focused task (Connect over Wi‑Fi, feedback, a password) that the page can't show inline. Close on Escape, on the backdrop and with a visible Close or Cancel button. Move focus into the modal on open and back to the opener on close.

---

## 14. Writing

**Voice:** plain, direct, calm. Written for someone who has never heard of ADB.

| Do | Don't |
|---|---|
| "Connect phone" | "Initialize ADB session" |
| "The USB connection to the phone was interrupted. Usually another program took the phone over…" | "Error: transferIn failed" |
| "Needs Android 11 or newer" | "Unsupported API level" |
| "They can't be recovered." | "This action is irreversible!" |
| "No apps match." | "0 results" |

Rules:

- **Sentence case** everywhere: titles, buttons, menu items, column headers. Only proper names get capitals (Andromon, Shizuku, Wi‑Fi, F-Droid, ReVanced).
- **Buttons are verbs**, two or three words: "Install", "Take screenshot", "Back up now".
- **No exclamation marks**, no "please", no "oops", no "successfully".
- **Ellipsis for work in progress** ("Installing…"), using the single character `…`.
- **Say why** when something is limited, and the way forward.
- **Wi‑Fi** is written with a non-breaking hyphen (U+2011) so it never splits across lines.
- **Names stay the same everywhere.** The app is "Andromon". The phone app is "the companion". The phone receives files over "Wi‑Fi receive".
- **Tooltips** (`title`) on icon buttons say the action and, if useful, a short detail: "Connect over Wi‑Fi (Wireless debugging, Android 11+)".
- **Keyboard shortcuts** are written "Ctrl/⌘ + B".

---

## 15. Accessibility

### Settings › Accessibility

`theme.js` applies these before paint; the CSS is at the end of the stylesheet in `index.html`. Anything new must still look right under each.

| Setting | Attribute | Effect |
|---|---|---|
| Text size 115 / 130 / 150% | `data-text` | Zooms the whole page (`zoom`), so text, icons and spacing grow together |
| App zoom 67 to 200% | `data-zoom` | Zooms the window on top of text size; also Ctrl/⌘ + − / + / 0 |
| More contrast (or the system's) | `data-contrast="more"` | Black text, darker `--muted` and `--faint`, solid white cards, a visible `--border` edge on cards, buttons and inputs, a black sidebar |
| Reduce motion (or the system's) | `data-motion="reduce"` | See [Motion](#9-motion) |
| Bold text | `data-bold` | Body 500, headings and buttons 600 |
| Strong focus | `data-focus="strong"` | A 3px focus ring in `#1557D6` (light) or `#FFD23F` (dark) on everything |
| Underline links | `data-links="underline"` | Underlines every `<a>` |
| Plain font | `data-font="plain"` | System font instead of Poppins |
| Button size small / smallest | `data-buttons` | Smaller `.btn` padding and icon-button sizes |
| Icon buttons | `data-icons` | `.btn[data-ico]` shows only its icon (`--ico` mask); the words stay for screen readers and in a tooltip |
| Blur personal data | `data-pii-blur` | See [Privacy blur](#16-privacy-blur) |

### Rules

- **Keyboard:** everything works with Tab, Enter, Space and Escape. Focus is always visible (`:focus-visible` with a 2px `--ink` outline or ring). Never remove an outline without replacing it.
- **Native elements first:** `<button type="button">` for actions, `<a>` for links, real `<input>`s. Custom controls get the right role (`role="switch"`, `aria-checked`, `aria-expanded`, `aria-haspopup`).
- **Names:** every icon-only control has `aria-label` (and `title`). Decorative SVGs get `aria-hidden="true"`.
- **Live regions:** status that changes on its own uses `role="status"` (the activity pill) or `role="alertdialog"` with `aria-live="assertive"` for things that need an answer (incoming call).
- **Contrast:** follow the table in [Colour](#2-colour). Small text is `--text`, or `--muted` on a card.
- **Colour independence:** every status has words; every chart segment has a legend.
- **Zoom:** test at text size 150% and at 760px wide. Rows wrap, labels ellipsise, numbers stay whole.

---

## 16. Privacy blur

Settings › Accessibility › Blur personal data (Ctrl/⌘ + Shift + P, `src/privacyblur.js`) sets `data-pii-blur`. Personal data gets `filter: blur(6px)` and comes back on hover or keyboard focus of the item or its row.

When you add a page or element that shows personal data (names, numbers, message text, addresses, photos of people, locations), mark it so the blur covers it:

- add `data-pii` to the element, or
- add its selector to the list under `/* privacy blur */` in `index.html`, together with its row in the hover rule below it.

The scanner also marks what it finds (`.pii-auto`, `.pii-span`).

---

## 17. CSS conventions

- **Where styles live:** shared styles in the `<style>` block of `renderer/index.html`. A feature with a lot of its own CSS gets its own file in `renderer/` (`pdata.css`, `wifiradar.css`) or `renderer/dev/`, `renderer/qa/`, linked in the `<head>` after `theme.js`.
- **Comment headings:** start a section with `/* ---------- name (src/file.js) ---------- */` and say which source file uses it.
- **Prefixes:** each feature uses a short class prefix so names don't collide: `fx-` Files, `dd-` dropdown, `pg-` progress, `bk-` backup, `mm-` memory, `fs-` folder sync, `rp-` repair, `ov-` overview, `dl-` downloads, `wadb-` Wi‑Fi ADB, `cal-` calendar, `dev-` developer tab, `at-` test automation.
- **Tokens only:** colours through `var(--…)`. The only exceptions are the file-type RGB triples, the always-dark `pre.out` and full-screen viewer, and the `rgba(127,127,127,…)` greys used on top of unknown backgrounds.
- **Inside a card, use `--panel-2`** for nested tiles and inputs, and `--card` for the card itself, so glass pages work.
- **Show and hide with `hidden`**, not inline `style.display`. Components that set their own `display` must add `.x[hidden] { display: none; }`.
- **Sticky things** use `top: calc(var(--head-h, 96px) + 12px)` and paint `var(--page)` behind themselves.
- **Logical properties** are not used yet; the app is left-to-right only.
- **No external resources:** the CSP allows `'self'` only (plus OpenStreetMap tiles and the update check). Fonts, icons and images are bundled or inline.
- **Build:** `src/*.js` is bundled by esbuild into `renderer/app.js` (`npm run build:renderer`). CSS is not bundled; it is read as written.

---

## 18. Review checklist

Before merging a new page or component:

- [ ] Uses tokens for every colour; no hex in page CSS or JS
- [ ] Looks right in light, dark, each colour theme and More contrast
- [ ] At most one hero gradient and one `.primary` button in view
- [ ] Type sizes and weights come from the scale; no italics; nothing under 12px except badges
- [ ] Corners and spacing match the tables above
- [ ] Icons are Lucide, 2px round stroke, `currentColor`; icon-only buttons have `aria-label` and `title`
- [ ] Loading, empty, error, not-connected and unavailable states are all handled
- [ ] Destructive actions use `armedClick` or a modal; nothing uses `alert`/`confirm`/`prompt`
- [ ] Labels in sentence case, buttons are verbs, errors say what to do
- [ ] Works by keyboard with a visible focus
- [ ] Works at 760px wide, at text size 150%, and with Reduce motion
- [ ] Personal data is covered by the privacy blur
- [ ] The same change is made in the companion if it touches the shared look

---

## 19. Known gaps

Things the code does today that don't meet this guide. Fix them when you are in that part of the code.

| Gap | Where | Fix |
|---|---|---|
| `--danger` on `--danger-soft` is 3.5:1 in light theme, below 4.5:1 for 14px text | `.notice.err`, `.badge` | Darken the text (`#B3221D` gives about 5:1) or make the label Medium 14px+ |
| White on `--danger` is 4.3:1 | `.btn.danger.armed` | Darken `--danger` slightly or use `#B3221D` for the armed fill |
| Hero `.sub` at 75% opacity on the darkest end of the dark gradient is 3.9:1 | `.hero .sub` in dark theme | Use 85% opacity or full `--text` at 13px |
| `--muted` on `--bg` is 4.1:1 in light theme | Captions placed straight on the page | Put small secondary text on a card |
| Secondary buttons and inputs have a 1px edge; the companion guide says "no borders" | `.btn`, inputs, `.dd-btn` | Accepted on desktop: a pointer needs a clearer target. Keep it as an inset shadow, never a `border`. |
| Card radius is 28px here and 26dp in the companion | `.card` | Leave; the desktop's larger cards read better with the larger radius |
| Many pages set `--page: var(--bg)` one by one (left from per-page pastels) | `.app[data-view=…]` rules | Remove the rules; `--page` already defaults to `--bg` |
| Pastel alias names are still used in places (`--lavender`, `--mint`) | `#intro`, `#wadbIntro`, `::selection` | Replace with `--lime` / `--lime-soft` |
