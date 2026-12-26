/* LUDO — rules engine (shared by browser and Node tests) */
(function (root, factory) {
  const engine = factory();
  if (typeof module === 'object' && module.exports) module.exports = engine;
  if (root) root.LudoEngine = engine;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRACK_LEN = 52;
  const LAP_END_DIST = 50; /* steps from a seat's start square to the last main-track square (its entry square) */
  const PIECES_PER_PLAYER = 4;
  const SHAPES = ['pawn', 'peg', 'meeple', 'pin', 'queen', 'king', 'gem', 'star'];
  const THEMES = ['royal', 'mandala', 'garden', 'geometric', 'kandahar', 'heritage', 'cricket'];
  const TEXTURES = THEMES; /* old name kept for callers that still use it */
  const FORMATS = ['1v1', '1v1v1', '2v2'];
  const CORNERS = ['red', 'green', 'yellow', 'blue']; /* clockwise from top-left */
  const DIAGONALS = [['red', 'yellow'], ['green', 'blue']];

  /* ---------- unbiased randomness (crypto when present, Math.random fallback) ---------- */
  function randInt(n) {
    if (!(n > 0)) return 0;
    try {
      if (typeof crypto !== 'undefined' && crypto && crypto.getRandomValues) {
        const limit = Math.floor(0x100000000 / n) * n;
        const buf = new Uint32Array(1);
        let v = 0;
        do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= limit);
        return v % n;
      }
    } catch (e) { /* fall through */ }
    return Math.floor(Math.random() * n);
  }
  function shuffleWith(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = typeof rng === 'function' ? Math.min(i, Math.floor(rng() * (i + 1))) : randInt(i + 1);
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  /* Random seating: player seat (identity) -> board corner (geometry).
     When pinned is given (the local human player), that player always gets the bottom-left house
     ('blue' corner). Teammates always sit across from each other (diagonal corners); the other
     seats are still drawn at random around the pinned player. */
  function makeSeating(format, seats, rng, pinned) {
    const map = {};
    if (pinned && seats.indexOf(pinned) >= 0) {
      map[pinned] = 'blue';
      const others = seats.filter(function (s) { return s !== pinned; });
      if (format === '2v2') {
        const mine = SEAT_DEFS[pinned].team4;
        const mate = others.find(function (s) { return SEAT_DEFS[s].team4 === mine; });
        if (mate) map[mate] = 'green'; /* across the board: diagonal of blue */
        const opp = others.filter(function (s) { return s !== mate; });
        const oc = shuffleWith(['red', 'yellow'], rng);
        opp.forEach(function (s, i) { map[s] = oc[i % oc.length]; });
        return map;
      }
      if (format === '1v1v1') {
        const cs = shuffleWith(['red', 'green', 'yellow'], rng);
        others.forEach(function (s, i) { map[s] = cs[i % cs.length]; });
        return map;
      }
      others.forEach(function (s) { map[s] = 'green'; }); /* 1v1: opposite corner (top-right) */
      return map;
    }
    if (format === '2v2') {
      const teams = [];
      seats.forEach(function (s) { const t = SEAT_DEFS[s].team4; if (teams.indexOf(t) < 0) teams.push(t); });
      const diags = shuffleWith(DIAGONALS, rng);
      teams.forEach(function (t, ti) {
        const members = shuffleWith(seats.filter(function (s) { return SEAT_DEFS[s].team4 === t; }), rng);
        const cs = shuffleWith(diags[ti % diags.length], rng);
        members.forEach(function (s, i) { map[s] = cs[i % cs.length]; });
      });
    } else if (format === '1v1v1') {
      const cs = shuffleWith(CORNERS, rng).slice(0, 3);
      const ps = shuffleWith(seats, rng);
      ps.forEach(function (s, i) { map[s] = cs[i]; });
    } else {
      const diag = DIAGONALS[typeof rng === 'function' ? Math.min(1, Math.floor(rng() * 2)) : randInt(2)];
      const cs = shuffleWith(diag, rng);
      const ps = shuffleWith(seats, rng);
      ps.forEach(function (s, i) { map[s] = cs[i]; });
    }
    return map;
  }
  function cornerClockwise(corner) { const i = CORNERS.indexOf(corner); return i < 0 ? 0 : i; }

  /* Main track, clockwise. Rotated so RED is top-left, GREEN top-right, YELLOW bottom-right, BLUE bottom-left. */
  const TRACK_PATH = [
    [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
    [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
    [7, 14], [8, 14],
    [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
    [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
    [14, 7], [14, 6],
    [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
    [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
    [7, 0], [6, 0],
    [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
    [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
    [0, 7], [0, 8]
  ];

  const SEAT_DEFS = {
    red: {
      key: 'red', order: 0, startIndex: 39, entryIndex: 37,
      base: { r: 0, c: 0 }, team4: 0,
      lane: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
      color: '#ff2d2d', bg: '#fffdf9', shape: 'pawn'
    },
    green: {
      key: 'green', order: 1, startIndex: 0, entryIndex: 50,
      base: { r: 0, c: 9 }, team4: 1,
      lane: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
      color: '#12b34a', bg: '#fffdf9', shape: 'pawn'
    },
    yellow: {
      key: 'yellow', order: 2, startIndex: 13, entryIndex: 11,
      base: { r: 9, c: 9 }, team4: 0,
      lane: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
      color: '#ffd400', bg: '#fffdf9', shape: 'pawn'
    },
    blue: {
      key: 'blue', order: 3, startIndex: 26, entryIndex: 24,
      base: { r: 9, c: 0 }, team4: 1,
      lane: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
      color: '#1f8fff', bg: '#fffdf9', shape: 'pawn'
    }
  };

  const YARD_SLOTS = [[1.12, 1.12], [1.12, 3.88], [2.92, 1.12], [2.92, 3.88]];
  const FORMAT_SEATS = { '1v1': ['red', 'yellow'], '1v1v1': ['red', 'green', 'yellow'], '2v2': ['red', 'green', 'yellow', 'blue'] };
  const TEAM_LABELS = ['Team A', 'Team B'];
  const HOME_CELL = [7, 7];
  /* Two border squares per colour, both on that colour's own arm:
     the start square, and the square across the home column one step further in. */
  const BORDERS = {};
  const BORDER_MAP = {};
  Object.keys(SEAT_DEFS).forEach(function (seat) {
    const d = SEAT_DEFS[seat];
    /* Moving 5 squares back from the start lands on the other row of the same arm. */
    const oppositeIndex = (d.startIndex + TRACK_LEN - 5) % TRACK_LEN;
    BORDERS[seat] = {
      seat: seat, startIndex: d.startIndex, oppositeIndex: oppositeIndex,
      start: TRACK_PATH[d.startIndex].slice(), opposite: TRACK_PATH[oppositeIndex].slice()
    };
    BORDER_MAP[d.startIndex] = { seat: seat, kind: 'start', index: d.startIndex };
    BORDER_MAP[oppositeIndex] = { seat: seat, kind: 'opposite', index: oppositeIndex };
  });
  function borderAt(trackIdx) { return BORDER_MAP[trackIdx] || null; }
  function isBorderIndex(trackIdx) { return !!BORDER_MAP[trackIdx]; }
  /* Every border square is a safe square: no capture can land there. This includes the two border
     marks of a house that is not playing in this match (extra safe spots in 1v1 and 1v1v1). */
  function isBorderIndexFor(state, trackIdx) {
    return isBorderIndex(trackIdx);
  }
  function borderAtFor(state, trackIdx) {
    const b = BORDER_MAP[trackIdx];
    return (b && state && state.cornerSeat && state.cornerSeat[b.seat]) ? b : null;
  }

  /* ---------- tiny utilities ---------- */
  function makeId() {
    return 'g' + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  }
  function normalizeHex(value, fallback) {
    if (typeof value === 'string') {
      let v = value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
      if (/^#[0-9a-fA-F]{3}$/.test(v)) {
        return ('#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase();
      }
    }
    return fallback;
  }
  function clampName(name, fallback) {
    const clean = String(name == null ? '' : name).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 18);
    return clean || fallback;
  }
  function cloneState(state) { return JSON.parse(JSON.stringify(state)); }
  function isGameOver(state) {
    return !!state && (state.phase === 'game-over' || state.phase === 'stalemate');
  }
  function isOverPhase(phase) { return phase === 'game-over' || phase === 'stalemate'; }
  function actionKey(a) {
    if (!a) return '';
    return String(a.type) + ':' + (a.both ? 'both' : String(a.dieIndex)) + ':' + String(a.pieceId || '');
  }
  function fixedRng(a, b) {
    const seq = [a, b];
    return function () {
      const v = seq.length ? seq.shift() : 1;
      return (Math.max(1, Math.min(6, v)) - 0.5) / 6;
    };
  }
  /* Shared rule for the 6 + 4 "bring all four out" opening: only valid while NO piece of ANY
     player has ever left a yard in this game. Works for every mode (solo, local, online, all formats). */
  function canBringAllOut(state, dice) {
    if (!state || state.anyPieceHasEverLeftAYard) return false;
    if (!dice || dice.length < 2) return false;
    const a = dice[0], b = dice[1];
    return (a === 6 && b === 4) || (a === 4 && b === 6);
  }
  /* Per-player "has exited before" flag. It turns true the first time that player brings ANY
     piece out of the yard and never goes back to false (not even after a capture or a free).
     hasExitedBefore is the canonical map; firstExitDone is kept as a synced alias for older saves. */
  function hasExitedBefore(state, seat) {
    if (!state || !seat) return false;
    if (state.hasExitedBefore && state.hasExitedBefore[seat]) return true;
    if (state.firstExitDone && state.firstExitDone[seat]) return true;
    return false;
  }
  function markExitedBefore(state, seat) {
    if (!state.hasExitedBefore) state.hasExitedBefore = {};
    if (!state.firstExitDone) state.firstExitDone = {};
    state.hasExitedBefore[seat] = true;
    state.firstExitDone[seat] = true;
    state.anyPieceHasEverLeftAYard = true;
  }

  /* ---------- game setup ---------- */
  function createGame(config) {
    config = config || {};
    const format = FORMATS.indexOf(config.format) >= 0 ? config.format : '1v1';
    const seats = FORMAT_SEATS[format].slice();
    const teamMode = format === '2v2';
    const supplied = Array.isArray(config.players) ? config.players : [];
    const players = {};
    const rng = typeof config.rng === 'function' ? config.rng : null;

    /* Random corners every game; tests and replays may pin them with config.seating.
       config.localSeat pins the local human player to the bottom-right house. */
    let seating = makeSeating(format, seats, rng, config.localSeat);
    if (config.seating && typeof config.seating === 'object') {
      const used = {};
      seats.forEach(function (s) { if (CORNERS.indexOf(config.seating[s]) >= 0 && !used[config.seating[s]]) { seating[s] = config.seating[s]; used[config.seating[s]] = true; } });
    }
    const cornerSeat = {};
    seats.forEach(function (s) { cornerSeat[seating[s]] = s; });

    seats.forEach(function (seat, idx) {
      const def = SEAT_DEFS[seat];
      const src = supplied.find(function (p) { return p && (p.seat === seat || (!p.seat && p.index === idx)); }) || {};
      const isAI = !!src.isAI;
      const level = ['easy', 'hard', 'expert'].indexOf(src.aiLevel) >= 0 ? src.aiLevel : (isAI ? 'hard' : null);
      players[seat] = {
        seat: seat,
        corner: seating[seat],
        name: clampName(src.name, isAI ? aiName(src.aiLevel, idx) : (seat.charAt(0).toUpperCase() + seat.slice(1))),
        color: normalizeHex(src.color, def.color),
        bg: normalizeHex(src.bg, def.bg),
        shape: SHAPES.indexOf(src.shape) >= 0 ? src.shape : def.shape,
        isAI: isAI,
        aiLevel: level,
        team: teamMode ? def.team4 : (format === '1v1v1' ? idx : (seat === seats[0] ? 0 : 1)),
        guestId: typeof src.guestId === 'string' ? src.guestId : null
      };
    });

    /* Random starting player; turns then go clockwise from that player's corner. */
    const starter = (typeof config.starter === 'string' && seats.indexOf(config.starter) >= 0)
      ? config.starter
      : seats[typeof rng === 'function' ? Math.min(seats.length - 1, Math.floor(rng() * seats.length)) : randInt(seats.length)];
    const startClock = cornerClockwise(seating[starter]);
    const order = seats.slice().sort(function (a, b) {
      return ((cornerClockwise(seating[a]) - startClock + 4) % 4) - ((cornerClockwise(seating[b]) - startClock + 4) % 4);
    });

    const state = {
      v: 2,
      id: makeId(),
      mode: config.mode || 'local',
      format: format,
      teamMode: teamMode,
      boardTexture: THEMES.indexOf(config.boardTexture) >= 0 ? config.boardTexture : 'royal',
      seats: seats,
      order: order,
      corners: seating,
      cornerSeat: cornerSeat,
      players: players,
      pieces: {},
      hasCaptured: {},
      hasExitedBefore: {},
      firstExitDone: {},
      anyPieceHasEverLeftAYard: false,
      out: {},
      earlyEnd: null,
      turn: starter,
      helperUnlocked: false,
      phase: 'pre-roll',
      dice: [null, null],
      diceUsed: [false, false],
      turnCtx: null,
      winner: null,
      stalemate: false,
      notice: null,
      turnCount: 0,
      moveCount: 0,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      lastAction: null,
      neutralSeats: CORNERS.filter(function (c) { return !cornerSeat[c]; }),
      stats: {}
    };

    seats.forEach(function (seat) {
      state.pieces[seat] = [];
      state.hasCaptured[seat] = false;
      state.hasExitedBefore[seat] = false;
      state.firstExitDone[seat] = false;
      state.stats[seat] = { rolls: 0, captures: 0, freed: 0, homes: 0 };
      for (let i = 0; i < PIECES_PER_PLAYER; i++) {
        state.pieces[seat].push({
          id: seat + '-' + i, owner: seat, corner: seating[seat], index: i,
          status: 'yard', zone: null, laneStep: null, dist: 0, holder: null
        });
      }
    });

    const events = [];
    settleTurn(state, events, false);
    return state;
  }

  function aiName(level, idx) {
    const names = ['Rex', 'Nova', 'Milo', 'Ivy', 'Zed', 'Luna', 'Otto', 'Pip'];
    const tags = { easy: 'Easy', hard: 'Hard', expert: 'Expert' };
    return names[idx % names.length] + ' (' + (tags[level] || 'AI') + ')';
  }

  /* ---------- queries ---------- */
  function getPiece(state, pieceId) {
    if (!pieceId) return null;
    const cut = pieceId.lastIndexOf('-');
    if (cut < 0) return null;
    const seat = pieceId.slice(0, cut);
    const idx = Number(pieceId.slice(cut + 1));
    const arr = state.pieces[seat];
    return arr && arr[idx] ? arr[idx] : null;
  }
  function allPieces(state) {
    const out = [];
    for (const seat of state.order) {
      const arr = state.pieces[seat];
      for (let i = 0; i < arr.length; i++) out.push(arr[i]);
    }
    return out;
  }
  function isOpponent(state, a, b) {
    return state.players[a].team !== state.players[b].team;
  }
  function teammateOf(state, seat) {
    if (!state.teamMode) return null;
    for (const s of state.order) {
      if (s !== seat && state.players[s].team === state.players[seat].team) return s;
    }
    return null;
  }
  function allHome(state, seat) {
    const arr = state.pieces[seat];
    for (let i = 0; i < arr.length; i++) if (arr[i].status !== 'home') return false;
    return true;
  }
  function trackIndexOf(piece) {
    const def = SEAT_DEFS[piece.corner || piece.owner];
    let raw = def.startIndex + piece.dist;
    while (raw >= TRACK_LEN) raw -= TRACK_LEN;
    while (raw < 0) raw += TRACK_LEN;
    return raw;
  }
  /* True when a piece is waiting at the end of its one lap because its player has not captured yet. */
  function pieceWaitingAtLapEnd(state, piece) {
    return !!(state && piece && piece.status === 'board' && piece.zone === 'track' &&
      state.hasCaptured && !state.hasCaptured[piece.owner] && piece.dist >= LAP_END_DIST);
  }
  function cornerOf(state, seat) { return (state && state.players && state.players[seat] && state.players[seat].corner) || seat; }
  function seatAtCorner(state, corner) { return (state && state.cornerSeat && state.cornerSeat[corner]) || null; }
  function activeOrder(state) {
    if (!state || !state.order) return [];
    if (!state.out) return state.order.slice();
    return state.order.filter(function (s) { return !state.out[s]; });
  }
  function noMoveText(state, seat) {
    const own = (state && state.pieces && state.pieces[seat]) || [];
    let board = 0, waiting = 0;
    for (let i = 0; i < own.length; i++) {
      if (own[i].status !== 'board') continue;
      board++;
      if (pieceWaitingAtLapEnd(state, own[i])) waiting++;
    }
    if (board > 0 && waiting === board) return 'Waiting at the end of the lap — capture a piece to unlock home.';
    return 'Blocked, waiting for the border to clear.';
  }
  function ownerCountAtTrack(state, trackIdx, owner) {
    let count = 0;
    const arr = state.pieces[owner];
    if (!arr) return 0;
    for (let i = 0; i < arr.length; i++) {
      const p = arr[i];
      if (p.status === 'board' && p.zone === 'track' && trackIndexOf(p) === trackIdx) count++;
    }
    return count;
  }
  /* Only the two border squares of a colour can be active. A border is active while its owner has 2+ pieces on it. */
  function hasEnemyBlockadeAt(state, trackIdx, owner) {
    const b = BORDER_MAP[trackIdx];
    if (!b) return false;
    const ownerSeat = seatAtCorner(state, b.seat);
    if (!ownerSeat || !isOpponent(state, owner, ownerSeat)) return false;
    return ownerCountAtTrack(state, trackIdx, ownerSeat) >= 2;
  }
  function canExitAt(state, owner) { return true; }
  function enemyPiecesAt(state, trackIdx, owner) {
    const out = [];
    for (const seat of state.order) {
      if (!isOpponent(state, owner, seat)) continue;
      const arr = state.pieces[seat];
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (p.status === 'board' && p.zone === 'track' && trackIndexOf(p) === trackIdx) out.push(p);
      }
    }
    return out;
  }
  function piecesAtTrack(state, trackIdx) {
    const out = [];
    for (const seat of state.order) {
      const arr = state.pieces[seat];
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (p.status === 'board' && p.zone === 'track' && trackIndexOf(p) === trackIdx) out.push(p);
      }
    }
    return out;
  }
  function startIndexFor(seat, state) { return SEAT_DEFS[state ? cornerOf(state, seat) : seat].startIndex; }
  function ownerName(state, seat) {
    return state.players[seat] ? state.players[seat].name : seat;
  }
  function neighbors(state, seat) {
    const order = activeOrder(state);
    if (!order.length) return { prev: seat, next: seat };
    const i = order.indexOf(seat);
    if (i < 0) return { prev: order[order.length - 1], next: order[0] };
    return { prev: order[(i - 1 + order.length) % order.length], next: order[(i + 1) % order.length] };
  }
  function cellOfPiece(piece) {
    if (piece.status !== 'board') return piece.status === 'home' ? HOME_CELL.slice() : null;
    if (piece.zone === 'lane') return SEAT_DEFS[piece.corner || piece.owner].lane[piece.laneStep].slice();
    return TRACK_PATH[trackIndexOf(piece)].slice();
  }
  /* Distance pips still needed to reach home; null while a capture is still needed. */
  function pipsToHome(state, piece) {
    if (piece.status === 'home') return 0;
    if (piece.status !== 'board') return null;
    const owner = piece.owner;
    if (piece.zone === 'lane') return 5 - piece.laneStep;
    const remain = Math.max(0, LAP_END_DIST - piece.dist);
    if (!state.hasCaptured[owner]) return null;
    return remain + 6;
  }

  /* ---------- turn context ---------- */
  /* A player with all four pieces home helps the teammate, but only on a turn
     whose roll contains a 6 (a 6 die, or a double 1 which counts as 6 + 6).
     helperPending: all home, needs a 6 before anything can be played.
     helper: the current roll is being played on the teammate's pieces. */
  function makeTurnCtx(state, keepHelp) {
    const current = state.turn;
    const teammate = teammateOf(state, current);
    const wantsHelp = !!(state.teamMode && teammate && allHome(state, current));
    const unlocked = wantsHelp && (keepHelp === true || state.helperUnlocked === true);
    const helper = unlocked;
    const helperPending = wantsHelp && !unlocked;
    const controller = helper ? teammate : current;
    return {
      controller: controller,
      helper: helper,
      helperPending: helperPending,
      teammate: teammate,
      actionsDone: 0,
      records: [],
      homeThisRoll: false
    };
  }

  function simulateMove(state, piece, value, withPath) {
    if (!piece || piece.status !== 'board') return null;
    if (!(value > 0)) return null;
    const def = SEAT_DEFS[cornerOf(state, piece.owner)];
    const owner = piece.owner;
    let zone = piece.zone;
    let idx = zone === 'track' ? trackIndexOf(piece) : null;
    let laneStep = zone === 'lane' ? piece.laneStep : null;
    let dist = piece.dist;
    const path = withPath ? [] : null;
    const homeDist = LAP_END_DIST + 6;

    /* One lap only. A piece without a capture can never pass its last main-track square,
       and no die may carry any piece past the centre. */
    if (zone === 'track' || zone === 'lane') {
      const limit = state.hasCaptured[owner] ? homeDist : LAP_END_DIST;
      if (dist + value > limit) return null;
    }

    for (let step = 0; step < value; step++) {
      if (zone === 'home') return null; /* overshot home */
      if (zone === 'track') {
        if (idx === def.entryIndex && state.hasCaptured[owner]) {
          zone = 'lane';
          laneStep = 0;
          dist++;
        } else {
          if (!state.hasCaptured[owner] && dist >= LAP_END_DIST) return null; /* no second lap */
          const next = idx + 1 >= TRACK_LEN ? 0 : idx + 1;
          if (hasEnemyBlockadeAt(state, next, owner)) return null;
          idx = next;
          dist++;
        }
      } else { /* lane */
        if (laneStep === 4) {
          zone = 'home';
          laneStep = null;
        } else {
          laneStep++;
        }
        dist++;
      }
      if (path) {
        if (zone === 'track') path.push(TRACK_PATH[idx].slice());
        else if (zone === 'lane') path.push(def.lane[laneStep].slice());
        else path.push(HOME_CELL.slice());
      }
    }

    let captures = [];
    let toCell = null;
    if (zone === 'track') {
      toCell = TRACK_PATH[idx].slice();
      /* No captures on a border/start square of a playing seat. */
      captures = isBorderIndexFor(state, idx) ? [] : enemyPiecesAt(state, idx, owner).map(function (p) { return p.id; });
    } else if (zone === 'lane') {
      toCell = def.lane[laneStep].slice();
    }
    return {
      zone: zone, laneStep: laneStep, dist: dist,
      trackIndex: zone === 'track' ? idx : null,
      toCell: toCell, captures: captures, home: zone === 'home',
      path: path || []
    };
  }

  /* Every legal action from the current (possibly half-finished) turn.
     Every die is a choice: move a piece, use both dice on one piece, spend a 6
     to bring one piece out, or free one of the roller's own prisoners.
     A double 1 counts as two real 6s. Nothing is forced. */
  function getLegalActions(state) {
    if (!state || state.phase !== 'moving' || !state.dice || !state.turnCtx) return [];
    const ctx = state.turnCtx;
    const actions = [];
    if (ctx.helperPending) return actions; /* no 6 yet: nothing can be played */
    const controller = ctx.controller;
    const own = state.pieces[controller] || [];
    const yard = [];
    const boardPieces = [];
    for (let i = 0; i < own.length; i++) {
      if (own[i].status === 'yard') yard.push(own[i]);
      else if (own[i].status === 'board') boardPieces.push(own[i]);
    }

    function push(a) { a.key = actionKey(a); actions.push(a); }

    const d0 = state.dice[0], d1 = state.dice[1];
    const u0 = !state.diceUsed[0], u1 = !state.diceUsed[1];
    const bothUnused = u0 && u1;
    const isDoubleSix = d0 === 6 && d1 === 6;
    const isDoubleOne = d0 === 1 && d1 === 1;
    const isDoubleSixLike = isDoubleSix || isDoubleOne;
    /* Each die of a double 1 counts as a real 6. */
    function dieValue(di) { return isDoubleOne ? 6 : state.dice[di]; }
    const v0 = dieValue(0), v1 = dieValue(1);
    const has6 = v0 === 6 || v1 === 6;
    const has4 = v0 === 4 || v1 === 4;
    const yardExists = yard.length > 0;
    const firstSeat = state.order[0];
    const startIdx = startIndexFor(controller, state);
    const startCell = TRACK_PATH[startIdx].slice();
    /* True while this player has never brought a piece out of the yard in this game. */
    const firstExitEver = !hasExitedBefore(state, controller);

    /* For equal dice, one die index stands for both single-die choices.
       After that die is spent, the other one is offered. */
    const singleDice = [];
    if (bothUnused && d0 === d1) singleDice.push(0);
    else { if (u0) singleDice.push(0); if (u1) singleDice.push(1); }
    /* Always try the larger die first; the smaller die is only the fallback. */
    singleDice.sort(function (a, b) { return dieValue(b) - dieValue(a); });
    const sixDice = singleDice.filter(function (di) { return dieValue(di) === 6; });

    /* 6 + 4 opening while no piece of any player has ever left a yard: all four out and one piece moves 4. */
    if (yardExists && bothUnused && canBringAllOut(state, state.dice)) {
      const virtualPiece = { owner: controller, corner: cornerOf(state, controller), status: 'board', zone: 'track', dist: 0 };
      const sim4 = simulateMove(state, virtualPiece, 4);
      if (sim4) {
        const ids = yard.slice(0, 4).map(function (p) { return p.id; });
        push({
          type: 'exitAll', both: true, dieIndex: 0, dieValue: 4, pieceId: ids[0], pieceIds: ids,
          moveZone: sim4.zone, moveLaneStep: sim4.laneStep, moveDist: sim4.dist,
          moveTrackIndex: sim4.trackIndex, moveToCell: sim4.toCell,
          captures: sim4.captures.slice(), home: sim4.home, toCell: sim4.toCell
        });
      }
    }

    /* Leaving the yard on a double 6 or a double 1 (which counts as 6 + 6).
       ONLY a player's first exit ever gets the combined "6 + 6" three-piece bring-out.
       After that the double has no bring-out bonus: it is simply two separate 6s, and each 6
       is spent on its own (one piece out, a 6-square move, or freeing one prisoner). */
    if (yardExists && bothUnused && isDoubleSixLike && firstExitEver) {
      const ids = yard.slice(0, 3).map(function (p) { return p.id; });
      push({
        type: 'exitThree', both: true, dieIndex: 0, dieValue: 6, triple: true,
        pieceId: ids[0], pieceIds: ids, captures: [], toCell: startCell
      });
    }

    /* Leaving the yard with one 6.
       A player's first exit ever with a single 6 (a 6 with another number) brings TWO pieces out.
       Every exit after that (flag true) brings exactly ONE piece per 6 spent. */
    if (yardExists && sixDice.length && !(firstExitEver && isDoubleSixLike)) {
      if (firstExitEver) {
        for (const di of sixDice) {
          const ids = yard.slice(0, 2).map(function (p) { return p.id; });
          push({
            type: 'exitTwo', both: false, dieIndex: di, dieValue: 6,
            pieceId: ids[0], pieceIds: ids, captures: [], toCell: startCell
          });
        }
      } else {
        for (const di of sixDice) {
          push({
            type: 'exitOne', both: false, dieIndex: di, dieValue: 6,
            pieceId: yard[0].id, pieceIds: [yard[0].id], captures: [], toCell: startCell
          });
        }
      }
    }

    /* Each unused 6 (including each 6 of a double 1) can free one prisoner of the
       player whose pieces are being played: your own, or the teammate's while helping. */
    {
      const mine = state.pieces[controller] || [];
      const prisoners = mine.filter(function (p) { return p.status === 'prison'; });
      if (prisoners.length) {
        for (const di of sixDice) {
          for (const pr of prisoners) {
            push({ type: 'request', both: false, dieIndex: di, dieValue: 6, pieceId: pr.id, holder: pr.holder });
          }
        }
      }
    }

    /* One die on one piece. */
    for (const di of singleDice) {
      const v = dieValue(di);
      for (const p of boardPieces) {
        const sim = simulateMove(state, p, v);
        if (!sim) continue;
        push({
          type: 'move', both: false, dieIndex: di, dieValue: v, pieceId: p.id,
          zone: sim.zone, laneStep: sim.laneStep, dist: sim.dist,
          trackIndex: sim.trackIndex, toCell: sim.toCell,
          captures: sim.captures.slice(), home: sim.home
        });
      }
    }

    /* Both dice on the same piece (the sum), whenever both dice are unused. */
    if (bothUnused) {
      const total = v0 + v1;
      for (const p of boardPieces) {
        const sim = simulateMove(state, p, total);
        if (!sim) continue;
        push({
          type: 'move', both: true, dieIndex: 0, dieValue: total, values: [v0, v1], pieceId: p.id,
          zone: sim.zone, laneStep: sim.laneStep, dist: sim.dist,
          trackIndex: sim.trackIndex, toCell: sim.toCell,
          captures: sim.captures.slice(), home: sim.home
        });
      }
    }
    return actions;
  }

  function legalKeys(state) {
    return getLegalActions(state).map(function (a) { return a.key; });
  }

  /* ---------- capture / placement helpers ---------- */
  function captureList(state, ids, captor) {
    const captured = [];
    for (const id of ids) {
      const p = getPiece(state, id);
      if (!p || p.status !== 'board' || !isOpponent(state, p.owner, captor)) continue;
      p.status = 'prison';
      p.holder = captor;
      p.zone = null;
      p.laneStep = null;
      p.dist = 0;
      captured.push(p.id);
    }
    return captured;
  }
  function makeBoardAtStart(p) {
    p.status = 'board';
    p.zone = 'track';
    p.laneStep = null;
    p.dist = 0;
    p.holder = null;
  }

  function determineWinner(state) {
    if (state.teamMode) {
      const teams = Array.from(new Set(state.order.map(function (s) { return state.players[s].team; })));
      for (const team of teams) {
        const seats = state.order.filter(function (s) { return state.players[s].team === team; });
        if (seats.length && seats.every(function (s) { return allHome(state, s); })) {
          return {
            type: 'team', team: team, seats: seats, names: seats.map(function (s) { return state.players[s].name; }),
            label: (TEAM_LABELS[team] || ('Team ' + (team + 1))) + ' (' + seats.map(function (s) { return state.players[s].name; }).join(' & ') + ')'
          };
        }
      }
    } else {
      for (const seat of state.order) {
        if (allHome(state, seat)) {
          return { type: 'player', team: state.players[seat].team, seats: [seat], names: [state.players[seat].name], label: state.players[seat].name };
        }
      }
    }
    return null;
  }

  function finishIfWon(state, events) {
    const winner = determineWinner(state);
    if (!winner) return false;
    state.winner = winner;
    state.phase = 'game-over';
    state.turnCtx = null;
    state.dice = [null, null];
    state.diceUsed = [false, false];
    state.updatedAt = Date.now();
    events.push({ type: 'win', winner: winner, seat: state.turn });
    return true;
  }

  /* ---------- early end: a player who can never capture again cannot win ----------
     Pure check: true when the player can still land on at least one capturable square
     where an opponent piece can still be or still arrive. Conservative: when unsure, true. */
  function reachableTrackSquares(piece, out) {
    const def = SEAT_DEFS[piece.corner || piece.owner];
    let from;
    if (piece.status === 'yard') from = 0;
    else if (piece.status === 'board' && piece.zone === 'track') from = Math.max(0, Math.min(LAP_END_DIST, piece.dist || 0));
    else return out; /* home column, home and prisoners contribute nothing */
    for (let d = from; d <= LAP_END_DIST; d++) out.push((def.startIndex + d) % TRACK_LEN);
    return out;
  }
  function isCapturePossible(state, playerId) {
    if (!state || !state.players || !state.players[playerId]) return true;
    if (state.out && state.out[playerId]) return true;
    if (state.hasCaptured && state.hasCaptured[playerId]) return true; /* already captured once: never ended by this rule */
    const mine = {};
    const own = state.pieces[playerId] || [];
    for (let i = 0; i < own.length; i++) {
      const sq = reachableTrackSquares(own[i], []);
      for (let k = 0; k < sq.length; k++) if (!isBorderIndex(sq[k])) mine[sq[k]] = true;
    }
    if (!Object.keys(mine).length) return false;
    for (let s = 0; s < state.order.length; s++) {
      const op = state.order[s];
      if (op === playerId || (state.out && state.out[op]) || !isOpponent(state, playerId, op)) continue;
      const arr = state.pieces[op] || [];
      for (let i = 0; i < arr.length; i++) {
        const sq = reachableTrackSquares(arr[i], []);
        for (let k = 0; k < sq.length; k++) if (mine[sq[k]]) return true;
      }
    }
    return false;
  }
  function earlyNames(state, seats) {
    return seats.map(function (s) { return ownerName(state, s); }).join(' and ');
  }
  function winsPhrase(label) { return label === 'You' ? 'You win!' : label + ' wins!'; }
  function winnerForSeats(state, winnerSeats) {
    if (state.teamMode) {
      const seats = state.order.filter(function (s) { return winnerSeats.indexOf(s) >= 0; });
      const team = state.players[seats[0]].team;
      const names = seats.map(function (s) { return state.players[s].name; });
      return { type: 'team', team: team, seats: seats, names: names, label: (TEAM_LABELS[team] || ('Team ' + (team + 1))) + ' (' + names.join(' & ') + ')' };
    }
    const seat = winnerSeats[0];
    return { type: 'player', team: state.players[seat].team, seats: [seat], names: [state.players[seat].name], label: state.players[seat].name };
  }
  function setEarlyWinner(state, winner, events, text, outSeats) {
    state.winner = winner;
    state.phase = 'game-over';
    state.stalemate = false;
    state.turnCtx = null;
    state.dice = [null, null];
    state.diceUsed = [false, false];
    state.notice = null;
    state.earlyEnd = { text: text, early: true, draw: false, out: outSeats || [], winnerSeats: winner.seats.slice() };
    state.updatedAt = Date.now();
    events.push({ type: 'earlyEnd', winner: winner, text: text, out: outSeats || [], draw: false });
  }
  function setEarlyDraw(state, events, text, outSeats) {
    state.winner = null;
    state.phase = 'game-over';
    state.stalemate = false;
    state.turnCtx = null;
    state.dice = [null, null];
    state.diceUsed = [false, false];
    state.notice = null;
    state.earlyEnd = { text: text, early: true, draw: true, out: outSeats || [], winnerSeats: [] };
    state.updatedAt = Date.now();
    events.push({ type: 'earlyEnd', winner: null, text: text, out: outSeats || [], draw: true });
  }
  /* Runs after every completed action / turn change. Returns { ended } or { ended:false, out }. */
  function evaluateEarlyEnd(state, events) {
    if (!state || !state.players || isOverPhase(state.phase)) return null;
    if (!state.out) state.out = {};
    const active = activeOrder(state);
    const newOut = [];
    active.forEach(function (s) {
      if (!state.hasCaptured[s] && !isCapturePossible(state, s)) newOut.push(s);
    });
    if (!newOut.length) return null;
    if (state.teamMode) {
      const teams = [];
      state.order.forEach(function (s) { const t = state.players[s].team; if (teams.indexOf(t) < 0) teams.push(t); });
      const doomed = teams.filter(function (t) { return newOut.some(function (s) { return state.players[s].team === t; }); });
      const ok = teams.filter(function (t) { return doomed.indexOf(t) < 0; });
      if (ok.length === 1) {
        const win = winnerForSeats(state, state.order.filter(function (s) { return state.players[s].team === ok[0]; }));
        const text = earlyNames(state, newOut) + " can't capture anymore, so their team can't get all eight pieces home. " + winsPhrase(win.label);
        setEarlyWinner(state, win, events, text, newOut);
        return { ended: true };
      }
      const text = 'Nobody can win. ' + earlyNames(state, newOut) + " can't capture anymore.";
      setEarlyDraw(state, events, text, newOut);
      return { ended: true };
    }
    newOut.forEach(function (s) { state.out[s] = true; });
    const remaining = activeOrder(state);
    if (!remaining.length) {
      const text = 'Nobody can win. ' + earlyNames(state, newOut) + " can't capture anymore.";
      setEarlyDraw(state, events, text, newOut);
      return { ended: true };
    }
    if (remaining.length === 1) {
      const win = winnerForSeats(state, [remaining[0]]);
      const names = earlyNames(state, newOut);
      const text = newOut.length === 1
        ? names + " can't capture anymore, so " + names + " can't get home. " + winsPhrase(win.label)
        : names + " can't capture anymore, so they can't get home. " + winsPhrase(win.label);
      setEarlyWinner(state, win, events, text, newOut);
      newOut.forEach(function (s) { events.push({ type: 'out', seat: s, name: ownerName(state, s), silent: true }); });
      return { ended: true };
    }
    newOut.forEach(function (s) {
      const nm = ownerName(state, s);
      events.push({ type: 'out', seat: s, name: nm, text: nm + " can't capture anymore, so " + nm + " can't get home. " + nm + ' is out.' });
    });
    return { ended: false, out: newOut };
  }

  /* ---------- applying an action ---------- */
  function applyAction(state, raw) {
    if (!state || state.phase !== 'moving') return { ok: false, error: 'No turn is in progress.' };
    const legal = getLegalActions(state);
    const key = raw && raw.key ? raw.key : actionKey(raw);
    const action = legal.find(function (a) { return a.key === key; });
    if (!action) return { ok: false, error: 'That move is not legal.' };

    const ctx = state.turnCtx;
    const events = [];
    const controller = ctx.controller;
    const actor = state.turn;
    state.notice = null;

    if (action.type === 'move') {
      const p = getPiece(state, action.pieceId);
      const from = { zone: p.zone, laneStep: p.laneStep, cell: cellOfPiece(p) };
      const simPath = simulateMove(state, p, action.both ? (action.values[0] + action.values[1]) : action.dieValue, true);
      p.zone = action.zone;
      p.laneStep = action.laneStep;
      p.dist = action.dist;
      if (action.zone === 'home') p.status = 'home';
      const captured = captureList(state, action.captures, p.owner);
      if (captured.length) { state.hasCaptured[p.owner] = true; if (state.stats && state.stats[p.owner]) state.stats[p.owner].captures += captured.length; }
      if (action.zone === 'home' && state.stats && state.stats[p.owner]) state.stats[p.owner].homes += 1;
      if (action.both) { state.diceUsed[0] = true; state.diceUsed[1] = true; }
      else state.diceUsed[action.dieIndex] = true;
      ctx.actionsDone++;
      ctx.records.push({ kind: 'move', dice: action.both ? [0, 1] : [action.dieIndex], pieceIds: [p.id] });
      if (action.zone === 'home') ctx.homeThisRoll = true;
      events.push({
        type: 'move', seat: actor, owner: p.owner, pieceId: p.id,
        dieIndex: action.both ? -1 : action.dieIndex, dieValue: action.dieValue, both: !!action.both,
        from: from, to: { zone: p.zone, laneStep: p.laneStep, cell: cellOfPiece(p), home: action.zone === 'home' },
        path: simPath ? simPath.path : [],
        captures: captured, enteredLane: from.zone === 'track' && p.zone === 'lane', home: action.zone === 'home'
      });
      if (p.zone === 'lane' && from.zone === 'track') events.push({ type: 'lane', owner: p.owner, pieceId: p.id });
      if (captured.length) events.push({ type: 'capture', by: p.owner, pieces: captured, dieIndex: action.dieIndex, cell: p.zone === 'home' ? null : cellOfPiece(p) });
      if (action.zone === 'home') events.push({ type: 'home', owner: p.owner, pieceId: p.id });
      state.lastAction = {
        type: 'move', seat: actor, owner: p.owner, pieceId: p.id, dieIndex: action.dieIndex, dieValue: action.dieValue, both: !!action.both,
        from: from.cell, to: cellOfPiece(p), captures: captured, home: action.zone === 'home'
      };
    } else if (action.type === 'exitOne' || action.type === 'exitTwo' || action.type === 'exitThree') {
      const ids = action.pieceIds.slice();
      const pieces = ids.map(function (id) { return getPiece(state, id); });
      for (const p of pieces) makeBoardAtStart(p);
      const wasFirst = !hasExitedBefore(state, controller);
      markExitedBefore(state, controller);
      if (action.type === 'exitThree' || action.both) { state.diceUsed[0] = true; state.diceUsed[1] = true; }
      else state.diceUsed[action.dieIndex] = true;
      ctx.actionsDone++;
      ctx.records.push({ kind: 'exit', dice: action.both ? [0, 1] : [action.dieIndex], pieceIds: ids.slice() });
      events.push({
        type: 'exit', seat: actor, owner: controller, pieces: ids, count: ids.length,
        firstExit: wasFirst, bonus: ids.length > 1, triple: action.type === 'exitThree',
        dieIndex: action.dieIndex, dieValue: 6, captures: [], toCell: action.toCell
      });
      if (ids.length > 1) events.push({ type: 'bonusExit', owner: controller, pieces: ids.slice(1), dieIndex: action.dieIndex });
      if (action.type === 'exitThree') events.push({ type: 'exitAll', seat: actor, owner: controller, pieces: ids, captures: [] });
      state.lastAction = { type: action.type, seat: actor, owner: controller, pieces: ids, captures: [], dieIndex: action.dieIndex };
    } else if (action.type === 'exitAll') {
      const ids = action.pieceIds.slice();
      const pieces = ids.map(function (id) { return getPiece(state, id); });
      for (const p of pieces) makeBoardAtStart(p);
      markExitedBefore(state, controller);
      const primary = getPiece(state, ids[0]);
      const startCell = cellOfPiece(primary);
      const startSim = simulateMove(state, primary, 4, true);
      primary.zone = action.moveZone;
      primary.laneStep = action.moveLaneStep;
      primary.dist = action.moveDist;
      if (action.home) primary.status = 'home';
      const captured = captureList(state, action.captures, controller);
      if (captured.length) { state.hasCaptured[controller] = true; if (state.stats && state.stats[controller]) state.stats[controller].captures += captured.length; }
      if (action.home && state.stats && state.stats[controller]) state.stats[controller].homes += 1;
      state.diceUsed[0] = true;
      state.diceUsed[1] = true;
      ctx.actionsDone++;
      ctx.records.push({ kind: 'exitAll', dice: [0, 1], pieceIds: ids.slice() });
      if (action.home) ctx.homeThisRoll = true;
      events.push({
        type: 'exitAll', seat: actor, owner: controller, pieces: ids, movedPieceId: primary.id,
        captures: captured, dieIndex: action.dieIndex, toCell: cellOfPiece(primary),
        fromCell: startCell, path: startSim ? startSim.path : []
      });
      if (captured.length) events.push({ type: 'capture', by: controller, pieces: captured, dieIndex: action.dieIndex, cell: cellOfPiece(primary) });
      if (action.home) events.push({ type: 'home', owner: controller, pieceId: primary.id });
      state.lastAction = { type: 'exitAll', seat: actor, owner: controller, pieces: ids, captures: captured };
    } else if (action.type === 'request') {
      const p = getPiece(state, action.pieceId);
      const from = p.holder;
      p.status = 'yard';
      p.zone = null;
      p.laneStep = null;
      p.dist = 0;
      p.holder = null;
      if (action.both) { state.diceUsed[0] = true; state.diceUsed[1] = true; }
      else state.diceUsed[action.dieIndex] = true;
      ctx.actionsDone++;
      ctx.records.push({ kind: 'request', dice: action.both ? [0, 1] : [action.dieIndex], pieceIds: [p.id] });
      if (state.stats && state.stats[p.owner]) state.stats[p.owner].freed += 1;
      events.push({
        type: 'request', seat: actor, owner: p.owner, pieceId: p.id, from: from, dieIndex: action.dieIndex, dieValue: 6
      });
      state.lastAction = { type: 'request', seat: actor, owner: p.owner, pieceId: p.id, from: from };
    } else {
      return { ok: false, error: 'Unknown action.' };
    }

    state.moveCount++;
    state.updatedAt = Date.now();
    if (!finishIfWon(state, events)) {
      const early = evaluateEarlyEnd(state, events);
      /* A player who just went out (1v1v1) loses the rest of their turn at once. */
      if (early && !early.ended && state.phase === 'moving' && state.out && state.out[state.turn]) {
        settleTurn(state, events, true);
      }
    }
    return { ok: true, action: action, events: events };
  }

  /* ---------- rolling, passing and turn flow ---------- */
  /* A player can roll if a piece is in the yard (a 6 always brings it out) or any board piece can move 1-6. */
  function hasPotentialMove(state) {
    if (!state || isOverPhase(state.phase)) return false;
    if (state.out && state.out[state.turn]) return false;
    /* A player with all four pieces home must always be allowed to roll:
       the roll is what unlocks teammate help (a 6), or wins the game. */
    const teammate = teammateOf(state, state.turn);
    if (state.teamMode && teammate && allHome(state, state.turn)) return true;
    const own = state.pieces[state.turn] || [];
    for (let i = 0; i < own.length; i++) {
      const p = own[i];
      if (p.status === 'yard') return true;
      if (p.status === 'prison') return true;
      if (p.status !== 'board') continue;
      for (let v = 1; v <= 6; v++) if (simulateMove(state, p, v)) return true;
    }
    return false;
  }

  function resetTurnState(state, keepHelp) {
    state.phase = 'pre-roll';
    state.dice = [null, null];
    state.diceUsed = [false, false];
    state.helperUnlocked = keepHelp === true;
    state.turnCtx = makeTurnCtx(state, keepHelp === true);
  }

  /* Advance until a player can roll. Players with no possible move are auto-passed. */
  function settleTurn(state, events, advanceFirst) {
    let checked = 0;
    const passed = [];
    if (advanceFirst) { state.turn = neighbors(state, state.turn).next; state.helperUnlocked = false; }
    if (state.out && state.out[state.turn]) state.turn = neighbors(state, state.turn).next;
    const active = activeOrder(state);
    if (!active.length) {
      state.phase = 'stalemate'; state.stalemate = true; state.turnCtx = null; state.dice = [null, null]; state.diceUsed = [false, false];
      state.notice = { kind: 'stalemate', text: 'Every player is stuck. No piece can move. The game is a stalemate.' };
      state.updatedAt = Date.now(); events.push({ type: 'stalemate' });
      return { passed: passed, stalemate: true };
    }
    while (checked < active.length) {
      state.helperUnlocked = false;
      resetTurnState(state);
      if (hasPotentialMove(state)) {
        if (passed.length) {
          state.notice = { kind: 'auto-pass', seats: passed.slice(), text: noMoveText(state, passed[0]) };
        } else {
          state.notice = null;
        }
        return { passed: passed, stalemate: false };
      }
      const stuckText = noMoveText(state, state.turn);
      passed.push(state.turn);
      events.push({ type: 'autoPass', seat: state.turn, name: ownerName(state, state.turn), text: stuckText });
      state.turnCount++;
      checked++;
      if (checked >= active.length) {
        state.phase = 'stalemate';
        state.stalemate = true;
        state.turnCtx = null;
        state.dice = [null, null];
        state.diceUsed = [false, false];
        state.notice = { kind: 'stalemate', text: 'Every player is stuck. No piece can move. The game is a stalemate.' };
        state.updatedAt = Date.now();
        events.push({ type: 'stalemate' });
        return { passed: passed, stalemate: true };
      }
      state.turn = neighbors(state, state.turn).next;
    }
    return { passed: passed, stalemate: false };
  }

  function rollDice(state, rng) {
    if (!state) return { ok: false, error: 'No game.' };
    if (state.phase === 'game-over' || state.phase === 'stalemate') return { ok: false, error: 'The game is over.' };
    if (state.phase !== 'pre-roll') return { ok: false, error: 'The dice are already rolled.' };
    if (!state.turnCtx) state.turnCtx = makeTurnCtx(state);
    if (!hasPotentialMove(state)) return { ok: false, error: noMoveText(state, state.turn) };
    const rand = typeof rng === 'function' ? rng : Math.random;
    const a = 1 + Math.floor(rand() * 6);
    const b = 1 + Math.floor(rand() * 6);
    state.dice = [Math.max(1, Math.min(6, a)), Math.max(1, Math.min(6, b))];
    state.diceUsed = [false, false];
    state.turnCtx = makeTurnCtx(state, state.helperUnlocked === true);
    state.turnCtx.homeThisRoll = false;
    state.phase = 'moving';
    state.notice = null;
    state.updatedAt = Date.now();
    const rolled = state.dice.slice();
    if (state.stats && state.stats[state.turn]) state.stats[state.turn].rolls += 1;
    const rollEvents = [{ type: 'roll', seat: state.turn, dice: rolled }];

    /* Teammate help needs a 6: a die showing 6, or a double 1 (6 + 6). */
    if (state.turnCtx.helperPending) {
      const hasSix = state.dice[0] === 6 || state.dice[1] === 6 || (state.dice[0] === 1 && state.dice[1] === 1);
      if (!hasSix) {
        /* Nothing is played. The turn passes automatically with a short message. */
        state.notice = { kind: 'help', text: "No 6, can't help yet." };
        return { ok: true, dice: rolled, events: rollEvents, actions: [] };
      }
      /* The whole roll now belongs to the teammate; bonus rolls stay with the teammate. */
      state.helperUnlocked = true;
      state.turnCtx = makeTurnCtx(state, true);
      state.turnCtx.homeThisRoll = false;
      /* All eight pieces already home: this 6 is the winning roll. */
      if (state.turnCtx.teammate && allHome(state, state.turnCtx.teammate)) {
        finishIfWon(state, rollEvents);
      }
      return { ok: true, dice: rolled, events: rollEvents, actions: getLegalActions(state) };
    }
    return { ok: true, dice: rolled, events: rollEvents, actions: getLegalActions(state) };
  }

  function bonusReason(state) {
    if (state.dice && state.dice[0] === 6 && state.dice[1] === 6) return 'double-six';
    if (state.dice && state.dice[0] === 1 && state.dice[1] === 1) return 'double-one';
    if (state.turnCtx && state.turnCtx.homeThisRoll) return 'home';
    return null;
  }

  function endTurn(state) {
    if (!state || state.phase !== 'moving') return { ok: false, error: 'There is no turn to end.' };
    if (getLegalActions(state).length > 0) return { ok: false, error: 'You still have a legal move to use.' };
    const finished = state.turn;
    const events = [{ type: 'endTurn', seat: finished }];
    state.updatedAt = Date.now();
    const bonus = bonusReason(state);
    if (bonus) {
      const text = bonus === 'double-six' ? 'Double 6 — roll again.' : bonus === 'double-one' ? 'Double 1 — roll again.' : 'Piece reached home — roll again.';
      const keepHelp = !!(state.turnCtx && state.turnCtx.helper && state.helperUnlocked);
      resetTurnState(state, keepHelp);
      state.notice = { kind: 'bonus', text: text };
      events.push({ type: 'bonusRoll', seat: finished, reason: bonus, text: text });
      return { ok: true, events: events, bonus: true, passed: [], stalemate: false };
    }
    state.notice = null;
    const settled = settleTurn(state, events, true);
    if (!settled.stalemate) evaluateEarlyEnd(state, events);
    return { ok: true, events: events, bonus: false, passed: settled.passed, stalemate: settled.stalemate };
  }

  /* Convenience for AI/tests: roll exact values. */
  function rollFixed(state, a, b) {
    return rollDice(state, fixedRng(a, b));
  }

  return {
    TRACK_LEN: TRACK_LEN, LAP_END_DIST: LAP_END_DIST, PIECES_PER_PLAYER: PIECES_PER_PLAYER,
    SHAPES: SHAPES, THEMES: THEMES, TEXTURES: TEXTURES, FORMATS: FORMATS, FORMAT_SEATS: FORMAT_SEATS,
    TRACK_PATH: TRACK_PATH, SEAT_DEFS: SEAT_DEFS, YARD_SLOTS: YARD_SLOTS,
    BORDERS: BORDERS, borderAt: borderAt, isBorderIndex: isBorderIndex, isBorderIndexFor: isBorderIndexFor, borderAtFor: borderAtFor,
    TEAM_LABELS: TEAM_LABELS, HOME_CELL: HOME_CELL,
    createGame: createGame,
    getPiece: getPiece, allPieces: allPieces, isOpponent: isOpponent, teammateOf: teammateOf,
    allHome: allHome, trackIndexOf: trackIndexOf, pieceWaitingAtLapEnd: pieceWaitingAtLapEnd, noMoveText: noMoveText,
    cornerOf: cornerOf, seatAtCorner: seatAtCorner, activeOrder: activeOrder, CORNERS: CORNERS,
    isCapturePossible: isCapturePossible, evaluateEarlyEnd: evaluateEarlyEnd,
    randomInt: randInt, shuffleWith: shuffleWith,
    ownerCountAtTrack: ownerCountAtTrack,
    hasEnemyBlockadeAt: hasEnemyBlockadeAt, enemyPiecesAt: enemyPiecesAt, piecesAtTrack: piecesAtTrack,
    canExitAt: canExitAt, canBringAllOut: canBringAllOut, hasExitedBefore: hasExitedBefore, cellOfPiece: cellOfPiece, pipsToHome: pipsToHome, neighbors: neighbors,
    getLegalActions: getLegalActions, legalKeys: legalKeys, hasPotentialMove: hasPotentialMove,
    simulateMove: simulateMove, applyAction: applyAction, rollDice: rollDice, rollFixed: rollFixed,
    endTurn: endTurn, bonusReason: bonusReason, cloneState: cloneState, actionKey: actionKey, fixedRng: fixedRng,
    determineWinner: determineWinner, isGameOver: isGameOver, isOverPhase: isOverPhase,
    normalizeHex: normalizeHex, clampName: clampName, ownerName: ownerName
  };
});
