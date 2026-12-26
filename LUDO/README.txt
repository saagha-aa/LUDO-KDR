LUDO — audio assets
===================

All sound files sit in the SITE ROOT, next to index.html (flat layout: GitHub web upload does
not keep subfolders), and sound-manager.js requests them as e.g. step-1.wav?v=BUILD.
The sounds/ folder only holds the OGG music masters.

Two kinds of files:

1. RECORDED FOLEY (CC0, public domain) — the dice and the plastic/wooden token sounds:
     dice-roll-1..3, dice-bounce-1..2, dice-settle-1..2,
     step-1..3, place, enter, capture, capture-return
2. ORIGINAL SYNTHESIS — chimes, UI ticks, win/lose melodies and both music loops,
   synthesized from scratch by tools/build-audio.mjs (so they are original too).

No file needs crediting. No network or external audio service is used by the game.

DETERMINISTIC PLAYBACK (phone, tablet and PC play the same source)
-------------------------------------------------------------------
- One Web Audio path: one AudioContext (created on the first gesture), one master limiter.
- After the first gesture every WAV and both MP3 music loops are fetched with ?v=BUILD and
decoded once into AudioBuffers at the device's own sample rate (44.1 or 48 kHz). Nothing is
decoded or synthesized during play.
- If a file is missing or fails to decode, its fallback is rendered ONCE at load into an
AudioBuffer with an OfflineAudioContext, tuned to match the recorded sound (step: dry
105 ms wooden tock; dice: dry ~280 ms rattle) and normalised to the same target level.
An event never mixes a file and its fallback.
- Every failure logs a console warning; a summary line "[audio] ready ..." lists the build,
sample rate, file count and fallbacks.
- Open index.html?debug=1 to see a hidden panel: each sound, its source (file or fallback),
duration, the context sample rate, and a Play button for each sound.
- _headers caches /*.wav, /*.mp3 and the logo art for a year (URLs carry ?v=BUILD) and keeps HTML,
CSS, JS and the manifest revalidated on every deploy.

RECORDED FOLEY SOURCES (all CC0 1.0 — public domain, no attribution required)
----------------------------------------------------------------------------
Dice recordings — "2 dice roll (29 throws)" by RPG, OpenGameArt.org
  https://opengameart.org/content/2-dice-roll-29-throws  (CC0)
  Real throws of two plastic dice on a tabletop. Single 44.1 kHz 16-bit mono recordings,
  each trimmed to the first click and a short natural tail:
    dice-roll-1.wav   from throw 24  (0.87 s)   dice-bounce-1.wav  tail of throw 18 (0.28 s)
    dice-roll-2.wav   from throw 5   (0.90 s)   dice-bounce-2.wav  tail of throw 23 (0.28 s)
    dice-roll-3.wav   from throw 22  (0.95 s)   dice-settle-1.wav  tail of throw 3  (0.27 s)
                                                dice-settle-2.wav  tail of throw 20 (0.27 s)

Token / capture clicks — "Casino Audio" by Kenney Vleugels (Kenney.nl), CC0
  https://kenney.nl/assets/casino-audio  (CC0; credit optional)
  Plastic chip clicks, trimmed, pitch-tuned, mono, normalized:
    step-1.wav  from chips-collide-2      place.wav          chip-lay-3 + chips-stack-2
    step-2.wav  from chips-stack-6        enter.wav          chip-lay-1
    step-3.wav  from chips-collide-4      capture.wav        chip-lay-3 + chips-stack-4 + low thump
                                          capture-return.wav chips-collide-1 + chip-lay-2 (pitched down, softer)

FORMAT AND LEVELS
-----------------
Sound effects   WAV, 16-bit mono, 44.1 kHz. Stored with a -2 dBFS peak; the audio manager
                scales each clip to its target peak when it decodes it, so these target
                levels set the balance in the game (they differ from the files on disk).
Music           MP3, stereo, 44.1 kHz, 112 kbps, 1.8 MB total. Rendered with
                circular fold, circular reverb and circular master filters, so the end
                joins the start seamlessly. Rebuilt by tools/build-audio.mjs.

SOUND EFFECTS
-------------
File              Length   Target peak  What it is / when it plays
----------------  -------  -----------  ------------------------------------------------------------
dice-roll-1..3    0.87-0.95 s  -7 dBFS  Real two-dice throw: dry irregular clicks with a natural
                                        slowing clatter. One random variation per roll; the clip
                                        starts on the first click, at the same moment as the roll.
dice-bounce-1..2  0.28 s     -11 dBFS   Real tail clatter for short roll cues (intro splash) and
                                        gaps.
dice-settle-1..2  0.27 s      -7 dBFS   Real final settle clatter; plays on the exact frame the
                                        dice land (1000 ms roll animation).
step-1..3         0.08-0.13 s -9.5 dBFS Plastic token taps, rotated for every square moved.
place             0.20 s     -8.5 dBFS  Fuller placement clack with more body, slightly deeper.
enter             0.11 s     -9.5 dBFS  Crisp light clack when a token comes onto its start square.
home              1.25 s       -12 dBFS Gentle rising chime when a token reaches the home column.
capture           0.42 s      -6.5 dBFS Deeper knock + short low pop when an opponent is captured.
capture-return    0.30 s     -11.5 dBFS Soft lower double click as the captured piece lands in its yard.
prisoner-free     0.36 s     -15.5 dBFS Small positive sound when a captured piece is freed.
six               0.95 s     -15.5 dBFS Short celebratory chime for rolling a 6 (or double 1).
bonus             0.66 s     -16.5 dBFS Extra-turn confirmation when a bonus roll is granted.
your-turn         1.15 s       -17 dBFS Gentle turn notification.
blocked           0.20 s       -17 dBFS Quiet muted wooden knock for an invalid move.
pass              0.16 s     -20.5 dBFS Soft muted tap when a turn passes.
win               3.50 s        -9 dBFS Warm acoustic victory melody (piano, marimba, plucks).
lose              2.20 s     -15.5 dBFS Softer mirror melody when the human loses.
game-start        2.10 s     -12.5 dBFS Pleasant introductory chime when the match begins.
ui-tap            0.09 s       -21 dBFS Very soft UI tick for buttons and tabs.
ui-select         0.09 s       -20 dBFS Soft selection tick for options, chips and swatches.
ui-on             0.16 s       -20 dBFS Positive toggle-on tick.
ui-off            0.16 s       -20 dBFS Negative toggle-off tick.
fan               0.42 s       -20 dBFS Airy card-fan rustle on the home / menu cards.
pulse             0.70 s       -19 dBFS Low, soft swell used by menu / setup transitions.

MUSIC
-----
File            Length   Tempo  Bars  Level           Arrangement
--------------  -------  -----  ----  --------------  ----------------------------------------------
music-game.mp3  83.48 s  92 BPM   32  -27 dBFS RMS   Soft piano + plucked strings (section A), then a
                                      (peak -13)     marimba variation (section B). Seamless loop.
music-menu.mp3  45.71 s  84 BPM   16  -28 dBFS RMS   Same instruments, slower and sparser menu
                                      (peak -15)     arrangement. Seamless loop.

At the default music volume (40 %) the game bed sits at about -35 dBFS RMS, clearly below the
dice clatter and token taps. Opening a match crossfades from the menu track to the game track
(1.2 s out, 1.6 s in); returning to the main menu crossfades back. Big effects duck the music
smoothly (for example win 0.32 for 3.4 s, capture 0.62 for 0.42 s, dice settle 0.68 for 0.28 s).
The menu music starts when the opening video fades into the home screen.

CINEMATICS (drawn live in the browser)
-------------------------------------
The opening intro, the match start (VS), the win and the lose screens are drawn live by the
browser from HTML + CSS + SVG (cineStart and the scene builders in index.html, styles at the
end of style.css). Every screen shape gets its own full-screen scene: wide PC and laptop
screens use a landscape stage, phones and tablets use a portrait stage. Nothing is fetched
from media/, so no animation can fail to load; the old MP4 files in media/ are no longer
requested.
  intro        6.8 s  pawns land, two dice roll in, LUDO pops, confetti, fireworks, light
                     sweep; tap or key skips; holds the last frame and fades into home in
                      0.4 s; plays at 1.6x on a reload in the same session
  match_start  5.4 s  VS slam and the real player names (left/right in landscape,
                     top/bottom in portrait, chips for 3-4 players), then the mini board
                     builds (tiles ripple, centre spins, pieces drop); the HUD is hidden
                     during the scene and fades in at ready_burst
  win          7.0 s  trophy rise, WINNER!, confetti, fireworks, hopping pieces; name, stats
                     and buttons arrive at 2.6 s and 3.4 s; the last frame is held
  lose         5.8 s  rain cloud, sad piece, NICE TRY!; draws use this scene with
                     "Nobody can win"; buttons over the held frame
Sounds are scheduled from the embedded CUES object in cinePlan(); one cue never fires twice.
prefers-reduced-motion shows the final frame of each scene without motion. The four scene
timings and sound cues live in the CUES constant in index.html.

The board is painted once per theme and size as a cached bitmap (canvas.board-static) made
from the inline SVG in index.html: frame (gold rim and border band) underneath, tiles, yards,
center, landmarks and motifs on the same bitmap, and live pieces, highlights and badges as DOM
above it. Each theme has its own look (frame trim, surface pattern, yard card shape, central
emblem, tile and lane style): royal (crowns, gold beads), mandala (lotus, arches, dotted
lanes), garden (rose and leaves, trellis), geometric (hexagons, octagons, cut corners),
kandahar (photo arches: Shrine of the Cloak top-left, Ahmad Shah Durrani mausoleum
top-right, Chilzina stairs bottom-right, Baba Wali Shrine bottom-left), heritage / Afghan
Heritage (photo arches: Blue Mosque of Mazar-i-Sharif top-left, Minaret of Jam top-right,
Darul Aman Palace bottom-right, Band-e-Amir bottom-left), cricket (green outfield, boundary
rope, animated player portraits: Rashid Khan top-left, Mohammad Nabi top-right, Ibrahim
Zadran bottom-right, Rahmanullah Gurbaz bottom-left). Each custom theme loads its photos
and credits from assets/themes/<theme>/ (credits.json lists yard-1..4.jpg in the order
red=top-left, green=top-right, yellow=bottom-right, blue=bottom-left). Kandahar and
heritage embed the photos into the board bitmap inside ornate arch frames (vector art is
only a fallback); invisible houses show the same photo dimmed. Cricket pre-scales each
portrait to 512 px, clips it in a round medallion and shows the nameplate outside the disc.
On the three photo boards the four pawn slots sit in a row at the bottom edge of each base.
In solo and pass-and-play games Player 1 (seat red) always gets the bottom-left house and
keeps the chosen colour; the other houses and the starting player are random. Teammates
in 2v2 always sit across from each other (diagonal corners). Computer players glide their
pieces with the same animation as the local player.
The home screen skyline is drawn inline; the optional flag badge reads
assets/flags/afghanistan (.svg or .png) through the FLAG_PATH constant and the setting hides
itself when the file is absent. The home screen fits the visible viewport and does not scroll.
?perf=1 shows the performance HUD (fps, p95 frame time, long tasks, quality tier).

EVENT MAPPING (in index.html / sound-manager.js)
------------------------------------------------
Roll starts            diceRoll   -> one random real dice-roll recording + real bounces if the
                                     animation is longer; dice-settle plays at landing (1000 ms)
Die shows 6 / double 1 six        -> chime 160 ms after the landing knock
Token leaves yard      enter      -> enter on landing
Token steps            hop        -> step-1..3 per square (260 ms cadence); last square uses place
Token enters home      home       -> home chime on the last step
Capture                capture    -> capture at the capture burst, capture-return 0.52 s later
Prisoner freed         free       -> prisoner-free
Extra roll granted     bonus      -> bonus
Turn starts            turn       -> your-turn
Move not possible      invalid    -> blocked
Block formed           blockade   -> blocked at a lower pitch
Turn passes            pass       -> pass
Cinematic cues         intro / match_start / win / lose timings in CUES -> hop, place, diceRoll,
                                     diceImpact, diceSettle, pulse, fan, enter, blocked, pass,
                                     gameStart and win / lose (see cinePlan in index.html)
Game won / lost        win / lose -> played at the start of the win / lose scene
Match begins           gameStart  -> ready_burst cue of the match_start scene
UI                     tap/select/on/off/fan/pulse -> matching UI files

SETTINGS (stored in localStorage key "ludo_kataar_prefs_v1")
------------------------------------------------------------
sound         "1" / "0"   sound effects on/off (default on)
volume        0..1        sound-effect volume (default 0.95)
music         "1" / "0"   background music on/off (default on, music is subtle)
musicVolume   0..1        music volume (default 0.40)

SFX and music run on two independent buses (only the final limiter is shared), so muting one
never mutes the other. Preferences are restored after reload. Audio unlocks on the first
tap/click/key press, as required by mobile browsers.

REBUILDING THE ASSETS
---------------------
From the project root:

  node tools/build-audio.mjs            rebuild every synthesized SFX and both music loops
  node tools/build-audio.mjs --sfx-only rebuild the synthesized WAV effects only

tools/build-audio.mjs deliberately skips the recorded foley files (dice, steps, placement,
enter, capture, capture-return); they stay as shipped. To replace one, drop in a new mono
WAV of the same name (clean, dry, peak around -3 dBFS) — the manager re-levels it.

The music loops ship as MP3 (music-menu.mp3, music-game.mp3) because Ogg Vorbis does not
decode on many iPhones. The old .ogg files are kept only as source masters; the game never
requests them. To rebuild an MP3 from its OGG master:

  ffmpeg -y -i sounds/music-menu.ogg -codec:a libmp3lame -b:a 112k -ar 44100 -ac 2 music-menu.mp3
  ffmpeg -y -i sounds/music-game.ogg -codec:a libmp3lame -b:a 112k -ar 44100 -ac 2 music-game.mp3

After replacing any sound file, increase BUILD in sound-manager.js so the ?v= query changes.

Target levels and the event map are defined at the top of sound-manager.js (SAMPLE_DB,
SAMPLE_FOR, RATE) and in tools/build-audio.mjs.
