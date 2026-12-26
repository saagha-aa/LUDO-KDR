# Build prompt: Ludo web game (phone, tablet, PC)

## TASK

Build a finished **Ludo** web game as a static site: HTML + CSS + plain JS, no framework, no
build step. Works on iPhone Safari, iPad, Android and desktop, online and from a local folder.
Include: home, setup, 2/3/4 players, computer players, pass-and-play, online rooms, rules,
sound, music, settings, day/night theme, animations, win screen, tests.

Work in the folder. Do not explain process. Final reply: what you built, what you checked,
what you could not check.

## FILES (flat root, no subfolders except `tests/`)

`index.html` (markup, inline SVG sprite, UI logic), `style.css`, `game.js` (rules, pure,
no DOM), `ai.js`, `network.js` (PeerJS allowed), `sound-manager.js`, `manifest.webmanifest`,
`_headers` (Netlify), `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png`, `icon-192.png`,
`icon-512.png`, `ludo-wordmark.svg`, all `*.wav` sounds, `music-menu.mp3`, `music-game.mp3`,
`tests/rules.test.js`, `README.txt`.

All asset URLs: relative `./file`, exact case, `?v=BUILD` (one constant, bump when a cached
file changes).

## RULES (standard Ludo, keep all)

- 15x15 board: 52-square track, 6 home-column squares per color, 4 yard slots per corner,
  center home. 2 players = opposite corners, 3 = three corners, 4 = all. Random corner per
  game.
- Modes: vs computer, pass-and-play, online. Formats: 1v1, 1v1v1, 2v2 (teams = opposite seats).
- 4 tokens per player. Leave yard only on a 6. A 6 gives another roll; three 6s in a row lose
  the turn. Capture, home and freeing a prisoner give a bonus roll.
- Capture = land exactly on one opponent token → it goes to its yard as a prisoner. Safe
  squares (starts, stars) cannot be captured. A prisoner is freed with a 6.
- Blockade: 2 tokens of one color block opponents from passing or landing.
- Home column needs the exact roll (no overshoot). First player/team with 4 tokens home wins.
- Turn: roll, show dice, highlight only legal moves; one legal move = auto-play; none =
  "No move" and pass.
- Rules live in `game.js` as pure functions; test them in `tests/rules.test.js` (start, exit
  on 6, capture, safe, blockade, exact home, bonus, three 6s, teams, win).

## DESIGN

- Palette from one **table color** (settings): drives background, surfaces, theme color.
  One **warm gold accent** for primary buttons and active states. Player colors (red, green,
  yellow, blue) only on board, pieces, chip borders and markers.
- **Clay look** on panels, buttons, chips, docks: soft rounded surfaces with light highlight
  and shade. One border and one shadow style everywhere. Radius: 8 / 14 / 22 / 32 px only.
- Day + night themes, contrast 4.5:1 or more. Home's three mode buttons share one style
  (first = gold).
- Fonts: rounded, body ≥14 px, names ≥15 px, tags ≥11 px; no all-caps under 11 px.
- ALL graphics inline SVG or CSS: 3D clay wordmark, logo, icons, dice, trophy, markers. One
  hidden `<svg>` sprite at top of `<body>` with `<symbol>` + `<svg><use href="#…">`. No `<img>`
  for logos/icons; remaining images need `onerror` fallback.

## LAYOUT

- Viewport meta `width=device-width, initial-scale=1, viewport-fit=cover`, Apple metas,
  manifest. Height `100dvh` (100svh fallback) synced to `visualViewport.height` as `--app-h`,
  safe-area insets, `touch-action: manipulation`, no tap highlight, no overscroll, no select,
  inputs 16 px font.
- **Phone (≤700 px portrait)**: slim 44 px icon-only header → top chips → BOARD → bottom chips
  → one status line. Board = `min(width − 12, free height)`, biggest element; pieces ≥28 px.
  Chips ≈44 px, ≤48 % wide, 28 px avatar, one-line name with ellipsis, 4 dots, one tag
  (YOU/CPU/TEAM) never overlapping, lock icon, "thinking…" = 3 dots, active = gold border +
  glow. Only the active chip expands: dice dock (56 px dice + ROLL) anchored to its chip
  side, ≤96 px tall, smooth swap; others show their last roll inside; idle docks not in DOM.
  Yards: PRISONERS icon + count (word as tooltip), ~22 px tray, 4 slots visible.
  Setup/menus: scrolling content, sticky bottom action bar with safe-area padding. Sound
  prompt: small pulsing round speaker button next to the header sound button until unlock.
  Home: clay wordmark + three mode buttons. Intro splash skips on tap.
- **Tablet portrait (700–1099 px)**: same stack as phone, board ≤640 px.
- **Tablet landscape / PC (≥1000 px wide, landscape)**: three zones — left column (left
  chips + docks next to their yards), board ≈ `min(100dvh − 88, 100vw − 2 cols − 64)` ≤1000 px,
  right column. Column `clamp(208px, 19vw, 290px)`. No scrolling. Setup: form left, live
  preview right.
- Keep every control/text/dice out of the bottom-right Netlify badge corner (~150x40 px).
  Layout must hold at 80–125 % browser zoom.

## ANIMATION

- One `requestAnimationFrame` loop, time-based (same at 60/120/30 Hz). Transform and opacity
  only; `-webkit-` prefixes, `backface-visibility: hidden`, `translateZ(0)`; never animate
  box-shadow, filter, clip-path or big blurs.
- Token: glide + small hop, 260 ms per square, 105 ms tock per square, landing sound on the
  landing frame. Dice roll ~1 s. Adaptive quality: <50 fps for 1 s → lower mode, same timing.
  Pause decorative loops when hidden.

## AUDIO (deterministic)

- One `AudioContext` on first gesture; iOS `navigator.audioSession.type='playback'` + silent
  looping media; recover from `interrupted`.
- Two buses (SFX, music) with mute/volume in localStorage → one master limiter.
- Fetch + decode every file ONCE into buffers; never live oscillators in play. Missing file →
  render fallback ONCE at load with `OfflineAudioContext` (dice dry ~280 ms, step dry
  ~105 ms); never mix file + fallback for one event. Warn in console; log
  `[audio] ready … build, rate, files, fallbacks`.
- Levels: dice ≈ −10 dBFS, steps ≈ −17 dBFS. WAV effects + MP3 music (not Ogg). `?debug=1`
  panel: sound, source, duration, sample rate, Play button.
- Sounds: dice roll/bounce/settle, step ×3, place, enter, home, capture, capture return,
  prisoner free, six, bonus, your turn, blocked, pass, win, lose, game start, intro, UI
  tap/select/on/off, fan, pulse; menu + game music loops (cross-fade, duck on win/lose).

## ONLINE

Short room code (PeerJS). Host is authority; guests send move requests; sync after each
action. Show status, allow join by code, clear error if offline. Offline modes never break.

## QUALITY

Real `<button>`s with `aria-label`, `aria-pressed`, keyboard + Escape, focus ring, respect
`prefers-reduced-motion`, press feedback on taps.

## ORDER

1. `game.js` + tests pass. 2. HTML sprite + CSS tokens. 3. Phone screens. 4. Loop, dice,
tokens. 5. `ai.js`. 6. Audio. 7. Tablet + PC. 8. Online. 9. Polish. 10. Delete temp files.

## CHECK BEFORE DONE

- Screenshots (home, setup 1, setup 2, 2/3/4 players, night, winner) at 360x640, 390x844,
  430x932, 768x1024, 820x1180, 1024x768, 1180x820, 1280x720, 1440x900, 1920x1080; view each
  and fix clipping, overlap, scrollbars, badge-corner hits.
- Script: chip/dock rects never overlap, dock touches its chip, board is largest on phone.
- `node --test`, `node --check`, headless audio run (files load, music plays, blocked file
  falls back with warning, debug panel rows), no console errors or failed requests.
- State what you could not check (e.g. real iPhone audio).
