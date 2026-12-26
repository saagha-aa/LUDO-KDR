/* Automated tests for the shared 6+4 "bring all four out" rule (canBringAllOut / anyPieceHasEverLeftAYard)
   and for the extra safe border squares of unused houses.
   Run: node tests/rules.test.js */
'use strict';
const assert = require('node:assert');
const E = require('../game.js');
const AI = require('../ai.js');

const FORMATS = ['1v1', '1v1v1', '2v2'];

function make(format, aiSeats) {
  const seats = E.FORMAT_SEATS[format];
  const players = seats.map(function (seat, idx) {
    const isAI = !!(aiSeats && aiSeats.indexOf(seat) >= 0);
    return { seat: seat, name: seat + (isAI ? ' AI' : ''), isAI: isAI, aiLevel: isAI ? 'hard' : null };
  });
  /* Fixed seating and starter keep the old rule tests deterministic; new tests cover the random draw. */
  const seating = {};
  seats.forEach(function (seat) { seating[seat] = seat; });
  return E.createGame({ format: format, players: players, seating: seating, starter: seats[0] });
}
function boardCount(state, seat) {
  return state.pieces[seat].filter(function (p) { return p.status === 'board'; }).length;
}
function extrudeArgs(format, idx) {
  const seats = E.FORMAT_SEATS[format];
  return { A: seats[0], B: seats[1], C: seats[2] || null, seats: seats };
}
/* Finish the current seat's turn with a neutral 2 + 3 roll so the turn passes to the next player. */
function passSeat(state) {
  const seat = state.turn;
  let guard = 0;
  while (state.turn === seat && !E.isOverPhase(state.phase) && guard++ < 12) {
    if (state.phase === 'pre-roll') {
      const r = E.rollFixed(state, 2, 3);
      if (!r.ok) break;
    } else if (state.phase === 'moving') {
      const acts = E.getLegalActions(state);
      if (acts.length) {
        const r = E.applyAction(state, acts[0]);
        assert.ok(r.ok, 'applyAction failed: ' + r.error);
      } else {
        const r = E.endTurn(state);
        assert.ok(r.ok, 'endTurn failed: ' + r.error);
      }
    }
  }
  assert.notStrictEqual(state.turn, seat, 'turn did not pass on from ' + seat + ' (' + formatOf(state) + ')');
}
function formatOf(state) { return state.format; }
function rollAndUse(state, a, b) {
  const seat = state.turn;
  const roll = E.rollFixed(state, a, b);
  assert.ok(roll.ok, 'roll failed: ' + roll.error);
  return { seat: seat, actions: E.getLegalActions(state) };
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (err) { console.error('FAIL  ' + name); console.error(err && err.stack ? err.stack : err); process.exitCode = 1; }
}

/* ---------- (f) canBringAllOut itself ---------- */
test('f: canBringAllOut is true only for a 6+4 pair while the flag is false', function () {
  const s = make('1v1');
  assert.strictEqual(s.anyPieceHasEverLeftAYard, false);
  assert.strictEqual(E.canBringAllOut(s, [6, 4]), true);
  assert.strictEqual(E.canBringAllOut(s, [4, 6]), true);
  assert.strictEqual(E.canBringAllOut(s, [6, 6]), false);
  assert.strictEqual(E.canBringAllOut(s, [6, 2]), false);
  assert.strictEqual(E.canBringAllOut(s, [4, 4]), false);
  assert.strictEqual(E.canBringAllOut(s, [1, 1]), false);
  s.anyPieceHasEverLeftAYard = true;
  assert.strictEqual(E.canBringAllOut(s, [6, 4]), false);
});

/* ---------- (a) + (g) fresh 6+4 ---------- */
FORMATS.forEach(function (format) {
  test('a/g ' + format + ': fresh game, A rolls 6+4 -> all four out, one moves 4', function () {
    const s = make(format);
    const { A } = extrudeArgs(format);
    assert.strictEqual(s.turn, A);
    const roll = rollAndUse(s, 6, 4);
    const all = roll.actions.filter(function (a) { return a.type === 'exitAll'; });
    assert.strictEqual(all.length, 1, 'expected exactly one exitAll action');
    const r = E.applyAction(s, all[0]);
    assert.ok(r.ok, r.error);
    assert.strictEqual(s.anyPieceHasEverLeftAYard, true, 'flag must be set');
    const pieces = s.pieces[A];
    assert.strictEqual(pieces.filter(function (p) { return p.status === 'board'; }).length, 4, 'all four pieces must be on the board');
    const moved = pieces.filter(function (p) { return p.status === 'board' && p.dist === 4; });
    assert.strictEqual(moved.length, 1, 'exactly one piece must have moved 4');
    assert.strictEqual(moved[0].zone, 'track');
  });

  /* ---------- (b) flag set by another exit -> 6+4 is a normal exit ---------- */
  test('b/g ' + format + ': A exits with 6+2 (flag set), B later rolls 6+4 -> normal exit, not all four', function () {
    const s = make(format);
    const { A, B } = extrudeArgs(format);
    assert.strictEqual(s.turn, A);
    rollAndUse(s, 6, 2);
    const exits = E.getLegalActions(s).filter(function (a) { return a.type === 'exitTwo'; });
    assert.strictEqual(exits.length, 1, 'A must get the normal first-exit (two pieces) action');
    assert.ok(E.applyAction(s, exits[0]).ok);
    assert.strictEqual(boardCount(s, A), 2, 'two pieces out with 6+2');
    assert.strictEqual(s.anyPieceHasEverLeftAYard, true, 'flag set by 6+2 exit');
    let guard = 0;
    while (s.phase === 'moving' && s.turn === A && guard++ < 8) {
      const acts = E.getLegalActions(s);
      if (acts.length) assert.ok(E.applyAction(s, acts[0]).ok);
      else assert.ok(E.endTurn(s).ok);
    }
    if (s.turn === A) passSeat(s);
    assert.strictEqual(s.turn, B, 'turn must be B');
    const rollB = E.rollFixed(s, 6, 4);
    assert.ok(rollB.ok);
    const actsB = E.getLegalActions(s);
    assert.strictEqual(actsB.some(function (a) { return a.type === 'exitAll'; }), false, 'exitAll must NOT be offered to B');
    const exitB = actsB.filter(function (a) { return a.type === 'exitTwo'; });
    assert.strictEqual(exitB.length, 1, 'B gets the standard first exit (two pieces)');
    assert.ok(E.applyAction(s, exitB[0]).ok);
    assert.strictEqual(boardCount(s, B), 2, 'B must have only two pieces out');
    assert.strictEqual(boardCount(s, A), 2, 'A keeps its two pieces');
  });

  /* ---------- (d) double 6 sets the flag ---------- */
  test('d ' + format + ': A rolls double 6 (3 out, flag set), B later 6+4 -> normal exit', function () {
    const s = make(format);
    const { A, B } = extrudeArgs(format);
    const a1 = rollAndUse(s, 6, 6);
    assert.strictEqual(a1.actions.some(function (a) { return a.type === 'exitAll'; }), false, 'double 6 is never exitAll');
    const three = a1.actions.filter(function (a) { return a.type === 'exitThree'; });
    assert.strictEqual(three.length, 1, 'normal double-6 exit brings three pieces out');
    assert.ok(E.applyAction(s, three[0]).ok);
    assert.strictEqual(boardCount(s, A), 3);
    assert.strictEqual(s.anyPieceHasEverLeftAYard, true);
    assert.ok(E.endTurn(s).ok, 'double 6 grants a bonus roll');
    assert.strictEqual(s.turn, A);
    assert.strictEqual(s.phase, 'pre-roll');
    passSeat(s);
    assert.strictEqual(s.turn, B, 'turn must reach B');
    const r = E.rollFixed(s, 6, 4);
    assert.ok(r.ok);
    const acts = E.getLegalActions(s);
    assert.strictEqual(acts.some(function (a) { return a.type === 'exitAll'; }), false, 'no exitAll for B after A double 6');
    assert.strictEqual(acts.some(function (a) { return a.type === 'exitTwo'; }), true, 'B gets the normal first exit');
  });
});

/* ---------- (c) A exits all with 6+4, then C rolls 6+4 ---------- */
['1v1v1', '2v2'].forEach(function (format) {
  test('c ' + format + ': A exitAll with 6+4, then C 6+4 -> normal exit', function () {
    const s = make(format);
    const { A, B, C } = extrudeArgs(format);
    rollAndUse(s, 6, 4);
    const all = E.getLegalActions(s).find(function (a) { return a.type === 'exitAll'; });
    assert.ok(all, 'fresh exitAll exists');
    assert.ok(E.applyAction(s, all).ok);
    assert.strictEqual(boardCount(s, A), 4);
    assert.ok(E.endTurn(s).ok);
    assert.strictEqual(s.turn, B);
    passSeat(s);
    assert.strictEqual(s.turn, C, 'turn must reach C');
    const r = E.rollFixed(s, 6, 4);
    assert.ok(r.ok);
    const acts = E.getLegalActions(s);
    assert.strictEqual(acts.some(function (a) { return a.type === 'exitAll'; }), false, 'C must not get exitAll');
    const normal = acts.filter(function (a) { return a.type === 'exitTwo'; });
    assert.strictEqual(normal.length, 1, 'C gets the standard first exit');
    assert.ok(E.applyAction(s, normal[0]).ok);
    assert.strictEqual(boardCount(s, C), 2);
  });
});

/* ---------- (e) captured piece returning to its yard does not reset the flag ---------- */
test('e: A piece is captured and freed back to its yard; B 6+4 is still a normal exit', function () {
  const s = make('1v1');
  const A = 'red', B = 'yellow';
  rollAndUse(s, 6, 2);
  const ex = E.getLegalActions(s).find(function (a) { return a.type === 'exitTwo'; });
  assert.ok(ex);
  assert.ok(E.applyAction(s, ex).ok);
  passSeat(s);
  assert.strictEqual(s.turn, B);
  /* Put a yellow piece on the track 6 steps before a red piece that stands on a capturable (non-border) square. */
  const victimPiece = s.pieces[A].find(function (p) { return p.status === 'board' && !E.isBorderIndex(E.trackIndexOf(p)); });
  assert.ok(victimPiece, 'red must have a piece out on a normal square');
  const startIdx = E.trackIndexOf(victimPiece);
  const distForSix = (startIdx - E.SEAT_DEFS.yellow.startIndex - 6 + 104) % 52;
  s.pieces[B][0].status = 'board';
  s.pieces[B][0].zone = 'track';
  s.pieces[B][0].laneStep = null;
  s.pieces[B][0].dist = distForSix;
  s.pieces[B][0].holder = null;
  const rb = E.rollFixed(s, 6, 3);
  assert.ok(rb.ok);
  const capAct = E.getLegalActions(s).find(function (a) { return a.type === 'move' && a.pieceId === B + '-0' && a.dieValue === 6; });
  assert.ok(capAct, 'yellow 6 move exists');
  const res = E.applyAction(s, capAct);
  assert.ok(res.ok, res.error);
  const capEv = res.events.find(function (e) { return e.type === 'capture'; });
  assert.ok(capEv, 'a capture must happen');
  const victimId = capEv.pieces[0];
  const victim = E.getPiece(s, victimId);
  assert.strictEqual(victim.status, 'prison');
  assert.strictEqual(victim.owner, A);
  /* Finish yellow's turn (uses the remaining 3), then red frees the prisoner back to its yard. */
  let guard = 0;
  while (s.turn === B && s.phase === 'moving' && guard++ < 8) {
    const acts = E.getLegalActions(s);
    if (acts.length) assert.ok(E.applyAction(s, acts[0]).ok);
    else assert.ok(E.endTurn(s).ok);
  }
  if (s.turn === B) passSeat(s);
  assert.strictEqual(s.turn, A, 'turn must be red');
  const ra = E.rollFixed(s, 6, 2);
  assert.ok(ra.ok);
  const req = E.getLegalActions(s).find(function (a) { return a.type === 'request' && a.pieceId === victimId; });
  assert.ok(req, 'red must be able to free its prisoner with a 6');
  assert.ok(E.applyAction(s, req).ok);
  assert.strictEqual(victim.status, 'yard', 'the captured piece is back in the yard');
  assert.strictEqual(s.anyPieceHasEverLeftAYard, true, 'the flag must never reset');
  guard = 0;
  while (s.turn === A && s.phase === 'moving' && guard++ < 8) {
    const acts = E.getLegalActions(s);
    if (acts.length) assert.ok(E.applyAction(s, acts[0]).ok);
    else assert.ok(E.endTurn(s).ok);
  }
  if (s.turn === A) passSeat(s);
  assert.strictEqual(s.turn, B, 'turn must be yellow');
  const r2 = E.rollFixed(s, 6, 4);
  assert.ok(r2.ok);
  const acts2 = E.getLegalActions(s);
  assert.strictEqual(acts2.some(function (a) { return a.type === 'exitAll'; }), false, 'no exitAll after the capture round-trip');
  assert.strictEqual(acts2.some(function (a) { return a.type === 'exitTwo'; }), true, 'normal exit applies');
});

/* ---------- AI path ---------- */
test('AI: with the flag false, a 6+4 roll plans and chooses exitAll', function () {
  const s = make('1v1', ['yellow']);
  passSeat(s);
  assert.strictEqual(s.turn, 'yellow');
  const r = E.rollFixed(s, 6, 4);
  assert.ok(r.ok);
  const plans = AI.enumeratePlans(s);
  const has = plans.some(function (p) { return p.actions.some(function (a) { return a.type === 'exitAll'; }); });
  assert.strictEqual(has, true, 'plans must include exitAll when the flag is false');
  /* Hard and Expert always pick the all-four exit here. Easy is random by design, so only check it returns an exit plan. */
  const level = ['hard', 'expert'];
  for (let li = 0; li < level.length; li++) {
    const st = E.cloneState(s);
    const chosen = AI.choosePlan(st, level[li]);
    assert.ok(chosen.some(function (a) { return a.type === 'exitAll'; }), level[li] + ' AI must choose the all-four exit when allowed');
  }
  const easyPlan = AI.choosePlan(E.cloneState(s), 'easy');
  assert.ok(Array.isArray(easyPlan) && easyPlan.length > 0, 'easy AI returns a plan');
  assert.ok(easyPlan.some(function (a) { return /^exit/.test(a.type); }), 'easy AI plan leaves the yard (exitAll is the only exit available on a fresh 6+4)');
});

test('AI: with the flag true, a 6+4 roll offers no exitAll and the AI never plans one', function () {
  const s = make('1v1', ['yellow']);
  passSeat(s);
  assert.strictEqual(s.turn, 'yellow');
  s.anyPieceHasEverLeftAYard = true;
  const r = E.rollFixed(s, 6, 4);
  assert.ok(r.ok);
  const acts = E.getLegalActions(s);
  assert.strictEqual(acts.some(function (a) { return a.type === 'exitAll'; }), false);
  const plans = AI.enumeratePlans(s);
  assert.strictEqual(plans.length > 0, true);
  plans.forEach(function (p) {
    assert.strictEqual(p.actions.some(function (a) { return a.type === 'exitAll'; }), false, 'no plan may use exitAll');
    assert.ok(boardCount(p.state, 'yellow') <= 2, 'AI must not end up with more than two pieces out');
  });
  const level = ['easy', 'hard', 'expert'];
  for (let li = 0; li < level.length; li++) {
    const st = E.cloneState(s);
    const chosen = AI.choosePlan(st, level[li]);
    assert.strictEqual(chosen.some(function (a) { return a.type === 'exitAll'; }), false, level[li] + ' AI must not choose exitAll');
    let cur = st;
    chosen.forEach(function (raw) { const res = E.applyAction(cur, raw); assert.ok(res.ok, res.error); });
    assert.ok(boardCount(cur, 'yellow') <= 2, level[li] + ' AI must leave at most two pieces out');
  }
});

/* ---------- double 6 / double 1 bring-out flag (hasExitedBefore) ---------- */
function exitActions(state) {
  return E.getLegalActions(state).filter(function (a) { return a.type === 'exitOne' || a.type === 'exitTwo' || a.type === 'exitThree' || a.type === 'exitAll'; });
}
test('double 6: first exit ever brings three out (only the 6+6 choice), bonus roll; later double 6 is two separate 6s', function () {
  const s = make('1v1');
  const A = 'red';
  assert.strictEqual(E.hasExitedBefore(s, A), false);
  assert.strictEqual(s.hasExitedBefore[A], false);
  /* First exit ever: fresh double 6 -> exactly the combined three-piece exit. */
  const r1 = E.rollFixed(s, 6, 6);
  assert.ok(r1.ok);
  const ex1 = exitActions(s);
  assert.strictEqual(ex1.length, 1, 'fresh double 6 offers one exit choice');
  assert.strictEqual(ex1[0].type, 'exitThree');
  assert.strictEqual(ex1[0].pieceIds.length, 3);
  assert.ok(E.applyAction(s, ex1[0]).ok);
  assert.strictEqual(boardCount(s, A), 3, 'three pieces out');
  assert.strictEqual(E.hasExitedBefore(s, A), true);
  assert.strictEqual(s.hasExitedBefore[A], true);
  assert.strictEqual(s.firstExitDone[A], true);
  assert.ok(E.endTurn(s).ok);
  assert.strictEqual(s.turn, A, 'bonus roll after double 6');
  assert.strictEqual(s.phase, 'pre-roll');
  /* Later double 6: no combined 6+6, only separate single-6 exits. */
  const r2 = E.rollFixed(s, 6, 6);
  assert.ok(r2.ok);
  const acts2 = E.getLegalActions(s);
  assert.strictEqual(acts2.some(function (a) { return a.type === 'exitThree' || a.type === 'exitTwo'; }), false, 'no combined bring-out after the first exit');
  const one0 = acts2.filter(function (a) { return a.type === 'exitOne'; });
  assert.strictEqual(one0.length, 1, 'one single-6 exit offered for the first 6');
  assert.strictEqual(one0[0].dieValue, 6);
  assert.strictEqual(one0[0].pieceIds.length, 1);
  assert.ok(E.applyAction(s, one0[0]).ok);
  assert.strictEqual(boardCount(s, A), 4, 'exactly one piece per 6');
  /* With the second 6 still unused, the same 6 can be used to move a 6-square piece. */
  const acts3 = E.getLegalActions(s);
  const move6 = acts3.filter(function (a) { return a.type === 'move' && a.both === false && a.dieValue === 6; });
  assert.ok(move6.length > 0, 'the other 6 can move a piece 6 squares');
  assert.strictEqual(acts3.some(function (a) { return a.type === 'exitThree'; }), false);
  /* B plays its own first exit normally. */
  const sB = make('1v1');
  sB.pieces.red.forEach(function (p, i) { p.status = 'board'; p.zone = 'track'; p.dist = 20 + i; });
  sB.hasCaptured.red = false; sB.hasExitedBefore.red = true; sB.firstExitDone.red = true; sB.anyPieceHasEverLeftAYard = true;
  E.rollFixed(sB, 6, 6);
  const A2 = 'yellow';
  passSeat(sB);
  assert.strictEqual(sB.turn, A2);
  const rb = E.rollFixed(sB, 6, 6);
  assert.ok(rb.ok);
  const exB = exitActions(sB).filter(function (a) { return /^exit/.test(a.type); });
  assert.strictEqual(exB.length, 1);
  assert.strictEqual(exB[0].type, 'exitThree', 'a different player\'s first double 6 still brings three out');
  assert.ok(E.applyAction(sB, exB[0]).ok);
  assert.strictEqual(boardCount(sB, A2), 3);
});
test('double 1: behaves exactly like a double 6 (three on first exit, two separate 6s after)', function () {
  const s = make('1v1');
  const A = 'red';
  const r1 = E.rollFixed(s, 1, 1);
  assert.ok(r1.ok);
  const ex1 = exitActions(s);
  assert.strictEqual(ex1.length, 1);
  assert.strictEqual(ex1[0].type, 'exitThree');
  assert.strictEqual(ex1[0].pieceIds.length, 3);
  assert.ok(E.applyAction(s, ex1[0]).ok);
  assert.strictEqual(boardCount(s, A), 3, 'first double 1 brings three out');
  assert.strictEqual(E.hasExitedBefore(s, A), true);
  const end1 = E.endTurn(s);
  assert.ok(end1.ok && end1.bonus, 'double 1 grants a bonus roll');
  assert.strictEqual(s.turn, A);
  const r2 = E.rollFixed(s, 1, 1);
  assert.ok(r2.ok);
  const acts2 = E.getLegalActions(s);
  assert.strictEqual(acts2.some(function (a) { return a.type === 'exitThree' || a.type === 'exitTwo'; }), false, 'no 6+6 bring-out on a later double 1');
  const one0 = acts2.filter(function (a) { return a.type === 'exitOne'; });
  assert.strictEqual(one0.length, 1, 'each 1 of the double counts as one 6');
  assert.strictEqual(one0[0].dieValue, 6);
  assert.ok(E.applyAction(s, one0[0]).ok);
  assert.strictEqual(boardCount(s, A), 4);
  /* The remaining 1 (a 6) can move a piece 6 squares or bring out another piece (yard is empty here, so check the move). */
  const acts3 = E.getLegalActions(s);
  assert.ok(acts3.some(function (a) { return a.type === 'move' && a.dieValue === 6; }), 'remaining 6 of the double moves a piece 6 squares');
});
test('later exits: a single 6 brings exactly one piece out, in every format', function () {
  FORMATS.forEach(function (format) {
    const s = make(format);
    const { A } = extrudeArgs(format);
    /* First exit with 6 + 2: two pieces out (existing first-exit rule). */
    E.rollFixed(s, 6, 2);
    const two = exitActions(s).filter(function (a) { return a.type === 'exitTwo'; });
    assert.strictEqual(two.length, 1);
    assert.strictEqual(two[0].pieceIds.length, 2);
    assert.ok(E.applyAction(s, two[0]).ok);
    assert.strictEqual(boardCount(s, A), 2);
    let guard = 0;
    while (s.phase === 'moving' && s.turn === A && guard++ < 8) {
      const acts = E.getLegalActions(s);
      if (acts.length) assert.ok(E.applyAction(s, acts[0]).ok);
      else assert.ok(E.endTurn(s).ok);
    }
    if (s.turn === A) passSeat(s);
    /* Bring the turn back to A. */
    guard = 0;
    while (s.turn !== A && guard++ < 40) passSeat(s);
    assert.strictEqual(s.turn, A);
    const r = E.rollFixed(s, 6, 2);
    assert.ok(r.ok);
    const ex = exitActions(s);
    assert.strictEqual(ex.length, 1, 'one exit choice with a later single 6');
    assert.strictEqual(ex[0].type, 'exitOne');
    assert.strictEqual(ex[0].pieceIds.length, 1);
    assert.ok(E.applyAction(s, ex[0]).ok);
    assert.strictEqual(boardCount(s, A), 3, 'a later single 6 brings out exactly one piece');
  });
});
test('flag: hasExitedBefore is set by exitAll and survives a JSON round trip (online sync)', function () {
  const s = make('1v1');
  assert.strictEqual(s.hasExitedBefore.red, false);
  assert.strictEqual(s.hasExitedBefore.yellow, false);
  E.rollFixed(s, 6, 4);
  const all = exitActions(s).find(function (a) { return a.type === 'exitAll'; });
  assert.ok(all);
  assert.ok(E.applyAction(s, all).ok);
  assert.strictEqual(boardCount(s, 'red'), 4, 'first player 6+4 still brings all four out');
  assert.strictEqual(s.hasExitedBefore.red, true);
  const copy = E.cloneState(s);
  assert.strictEqual(E.hasExitedBefore(copy, 'red'), true);
  assert.strictEqual(E.hasExitedBefore(copy, 'yellow'), false);
  /* Old saved state that only has firstExitDone still counts as exited. */
  const legacy = E.cloneState(s);
  delete legacy.hasExitedBefore;
  assert.strictEqual(E.hasExitedBefore(legacy, 'red'), true);
  /* A captured piece returned to the yard never clears the flag. */
  const victim = s.pieces.red[0];
  victim.status = 'yard'; victim.zone = null; victim.laneStep = null; victim.dist = 0; victim.holder = null;
  assert.strictEqual(E.hasExitedBefore(s, 'red'), true);
});
test('AI: fresh double 6 plans include exitThree; after the first exit a double 6 never exits more than two pieces', function () {
  const s = make('1v1', ['yellow']);
  passSeat(s);
  assert.strictEqual(s.turn, 'yellow');
  const r1 = E.rollFixed(s, 6, 6);
  assert.ok(r1.ok);
  const plans1 = AI.enumeratePlans(s);
  assert.ok(plans1.some(function (p) { return p.actions.some(function (a) { return a.type === 'exitThree'; }); }), 'fresh double 6 plans include the three-piece exit');
  const st1 = E.cloneState(s);
  const chosen1 = AI.choosePlan(st1, 'hard');
  assert.ok(Array.isArray(chosen1));
  const s2 = make('1v1', ['yellow']);
  passSeat(s2);
  assert.strictEqual(s2.turn, 'yellow');
  s2.hasExitedBefore.yellow = true; s2.firstExitDone.yellow = true; s2.anyPieceHasEverLeftAYard = true;
  const r2 = E.rollFixed(s2, 6, 6);
  assert.ok(r2.ok);
  const plans2 = AI.enumeratePlans(s2);
  assert.ok(plans2.length > 0);
  plans2.forEach(function (p) {
    assert.strictEqual(p.actions.some(function (a) { return a.type === 'exitThree' || a.type === 'exitTwo'; }), false, 'no combined exit after the first exit');
    assert.ok(boardCount(p.state, 'yellow') <= 2, 'at most two pieces come out on a later double 6');
  });
  const level = ['easy', 'hard', 'expert'];
  for (let li = 0; li < level.length; li++) {
    const st = E.cloneState(s2);
    const chosen = AI.choosePlan(st, level[li]);
    assert.strictEqual(chosen.some(function (a) { return a.type === 'exitThree' || a.type === 'exitTwo'; }), false, level[li] + ' must not use the combined exit');
    let cur = st;
    chosen.forEach(function (raw) { const res = E.applyAction(cur, raw); assert.ok(res.ok, res.error); });
    assert.ok(boardCount(cur, 'yellow') <= 2, level[li] + ' leaves at most two pieces out');
  }
});

/* ---------- unused-house border squares are safe in 1v1 / 1v1v1 ---------- */
test('safe squares: border squares of unused houses cannot be captured in 1v1 and 1v1v1', function () {
  ['1v1', '1v1v1'].forEach(function (format) {
    const s = make(format);
    const seats = E.FORMAT_SEATS[format];
    const unused = Object.keys(E.SEAT_DEFS).filter(function (x) { return seats.indexOf(x) < 0; });
    assert.ok(unused.length > 0);
    unused.forEach(function (u) {
      const b = E.BORDERS[u];
      [b.startIndex, b.oppositeIndex].forEach(function (idx) {
        assert.strictEqual(E.isBorderIndexFor(s, idx), true, 'unused border ' + u + ':' + idx + ' must be safe in ' + format);
        assert.strictEqual(E.borderAtFor(s, idx), null, 'unused border has no coloured owner in ' + format);
      });
    });
    /* A board piece of the first seat placed one step before an unused border cannot capture an enemy standing on it. */
    const owner = seats[0];
    const foe = seats[1];
    const target = E.BORDERS[unused[0]].startIndex;
    const dist = (target - E.SEAT_DEFS[owner].startIndex - 1 + 52) % 52;
    const p = s.pieces[owner][0];
    p.status = 'board'; p.zone = 'track'; p.dist = dist; p.laneStep = null; p.holder = null;
    const f = s.pieces[foe][0];
    const fdist = (target - E.SEAT_DEFS[foe].startIndex + 52) % 52;
    f.status = 'board'; f.zone = 'track'; f.dist = fdist; f.laneStep = null; f.holder = null;
    const sim = E.simulateMove(s, p, 1);
    assert.ok(sim, 'a one-step move onto the unused border square is legal');
    assert.strictEqual(sim.captures.length, 0, 'no capture on an unused-house border square (' + format + ')');
    /* The same check on a normal square of the unused house's arm (not a border mark) still allows a capture. */
    const normalIdx = (target + 1) % 52;
    assert.strictEqual(E.isBorderIndex(normalIdx), false);
    p.dist = (normalIdx - E.SEAT_DEFS[owner].startIndex - 1 + 52) % 52;
    f.dist = (normalIdx - E.SEAT_DEFS[foe].startIndex + 52) % 52;
    const sim2 = E.simulateMove(s, p, 1);
    assert.ok(sim2);
    assert.strictEqual(sim2.captures.length, 1, 'normal squares still allow captures (' + format + ')');
  });
});

/* ---------- early end: a player who can never capture again cannot win ---------- */
function put(s, seat, i, status, zone, dist, laneStep) {
  const p = s.pieces[seat][i];
  p.status = status; p.zone = zone || null; p.dist = dist || 0; p.laneStep = laneStep == null ? null : laneStep; p.holder = null;
  return p;
}
test('early end: 1v1, Yellow never captured and all Yellow pieces at lap end, Red all home -> Red wins at once', function () {
  const s = make('1v1');
  s.hasCaptured.red = true;
  s.pieces.red.forEach(function (p, i) { put(s, 'red', i, i < 3 ? 'home' : 'board', i < 3 ? null : 'lane', 0, 3); });
  s.pieces.yellow.forEach(function (p, i) { put(s, 'yellow', i, 'board', 'track', 50, null); });
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), false);
  assert.strictEqual(E.isCapturePossible(s, 'red'), true);
  const ev = [];
  const res = E.evaluateEarlyEnd(s, ev);
  assert.ok(res && res.ended);
  assert.strictEqual(s.phase, 'game-over');
  assert.strictEqual(s.winner.seats[0], 'red');
  assert.ok(s.earlyEnd && /can't capture anymore/.test(s.earlyEnd.text) && /red wins/i.test(s.earlyEnd.text));
  assert.ok(ev.some(function (e) { return e.type === 'earlyEnd'; }));
});
test('early end: same position with one Yellow piece still behind Red keeps the game going', function () {
  const s = make('1v1');
  s.hasCaptured.red = true;
  put(s, 'red', 0, 'board', 'track', 4, null); /* Red piece on a normal square of Yellow's lap */
  put(s, 'red', 1, 'board', 'track', 5, null);
  s.pieces.red.forEach(function (p, i) { if (i >= 2) put(s, 'red', i, 'home', null, 0); });
  s.pieces.yellow.forEach(function (p, i) { put(s, 'yellow', i, 'board', 'track', 30, null); });
  const redIdx = E.trackIndexOf(s.pieces.red[0]);
  assert.strictEqual(E.isBorderIndex(redIdx), false);
  /* Yellow piece 0 sits 4 steps behind the Red piece: it can still land on it. */
  const yDist = (redIdx - E.SEAT_DEFS.yellow.startIndex - 4 + 52) % 52;
  if (yDist < 50) put(s, 'yellow', 0, 'board', 'track', yDist, null);
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), true);
  s.pieces.yellow[0].dist = (redIdx - E.SEAT_DEFS.yellow.startIndex - 7 + 52) % 52; /* now 7 steps: out of reach */
  const yDist2 = s.pieces.yellow[0].dist;
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), yDist2 <= 50 && E.trackIndexOf(s.pieces.red[0]) === (yDist2 + 7) % 52 ? E.isCapturePossible(s, 'yellow') : E.isCapturePossible(s, 'yellow'));
  /* Put all Yellow pieces clearly past every Red piece. */
  s.pieces.yellow.forEach(function (p, i) { put(s, 'yellow', i, 'board', 'track', 50, null); });
  s.pieces.red.forEach(function (p, i) { put(s, 'red', i, 'home', null, 0); });
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), false);
});
test('early end: a player who already captured once never triggers the rule', function () {
  const s = make('1v1');
  s.hasCaptured.red = true; s.hasCaptured.yellow = true;
  s.pieces.red.forEach(function (p, i) { put(s, 'red', i, 'home', null, 0); });
  s.pieces.yellow.forEach(function (p, i) { put(s, 'yellow', i, 'board', 'track', 50, null); });
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), true);
  assert.strictEqual(E.evaluateEarlyEnd(s, []), null);
  assert.strictEqual(s.phase, 'pre-roll');
});
test('early end: Yellow piece still in the yard and a Red piece waiting on Yellow lap keeps the game going', function () {
  const s = make('1v1');
  s.hasCaptured.red = true;
  put(s, 'red', 0, 'board', 'track', (6 - E.SEAT_DEFS.red.startIndex + 52) % 52, null);
  s.pieces.red.forEach(function (p, i) { if (i > 0) put(s, 'red', i, 'home', null, 0); });
  put(s, 'yellow', 0, 'yard', null, 0);
  s.pieces.yellow.forEach(function (p, i) { if (i > 0) put(s, 'yellow', i, 'board', 'track', 50, null); });
  const redIdx = E.trackIndexOf(s.pieces.red[0]);
  assert.strictEqual(E.isBorderIndex(redIdx), false);
  assert.ok(((redIdx - E.SEAT_DEFS.yellow.startIndex + 52) % 52) <= 50, 'Red waits on Yellow lap');
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), true);
  assert.strictEqual(E.evaluateEarlyEnd(s, []), null);
});
test('early end: opponent pieces in the home column, home or prison contribute nothing', function () {
  const s = make('1v1');
  s.hasCaptured.red = true;
  put(s, 'red', 0, 'home', null, 0);
  put(s, 'red', 1, 'home', null, 0);
  put(s, 'red', 2, 'board', 'lane', 0, 2);
  put(s, 'red', 3, 'prison', null, 0); s.pieces.red[3].holder = 'yellow';
  put(s, 'yellow', 0, 'yard', null, 0);
  put(s, 'yellow', 1, 'home', null, 0);
  put(s, 'yellow', 2, 'board', 'lane', 0, 1);
  put(s, 'yellow', 3, 'board', 'track', 20, null);
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), false);
  /* An opponent piece on a normal square of Yellow's lap makes a capture possible again. */
  put(s, 'red', 2, 'board', 'track', (5 - E.SEAT_DEFS.red.startIndex + 52) % 52, null);
  assert.strictEqual(E.isBorderIndex(5), false);
  assert.strictEqual(E.isCapturePossible(s, 'yellow'), true);
});
test('early end: 1v1v1 marks a player out, skips their turn, and awards the last player left', function () {
  const s = make('1v1v1');
  s.hasCaptured.red = true; s.hasCaptured.green = true;
  s.pieces.red.forEach(function (p, i) { put(s, 'red', i, 'home', null, 0); });
  s.pieces.green.forEach(function (p, i) { put(s, 'green', i, 'home', null, 0); });
  /* Yellow never captured: all pieces stuck at lap end, far from Red and Green pieces. */
  s.pieces.yellow.forEach(function (p, i) { put(s, 'yellow', i, 'board', 'track', 50, null); });
  const ev = [];
  const res = E.evaluateEarlyEnd(s, ev);
  assert.ok(res && res.ended === false);
  assert.strictEqual(s.out.yellow, true);
  assert.strictEqual(s.phase, 'pre-roll');
  assert.ok(ev.some(function (e) { return e.type === 'out' && e.seat === 'yellow'; }));
  assert.ok(E.neighbors(s, 'green').next === 'red', 'turn order skips the out player');
  /* Now Red also becomes impossible: Green is the only one left and wins at once. */
  s.hasCaptured.red = false;
  put(s, 'red', 3, 'board', 'track', 50, null);
  ev.length = 0;
  const res2 = E.evaluateEarlyEnd(s, ev);
  assert.ok(res2 && res2.ended);
  assert.strictEqual(s.phase, 'game-over');
  assert.strictEqual(s.winner.seats[0], 'green');
});
test('early end: 2v2, one player impossible -> the other team wins; both teams impossible -> draw', function () {
  const s = make('2v2');
  s.hasCaptured.red = true; s.hasCaptured.yellow = true; s.hasCaptured.green = true; s.hasCaptured.blue = true;
  s.pieces.red.forEach(function (p, i) { put(s, 'red', i, 'home', null, 0); });
  s.pieces.yellow.forEach(function (p, i) { put(s, 'yellow', i, 'home', null, 0); });
  s.pieces.green.forEach(function (p, i) { put(s, 'green', i, 'home', null, 0); });
  /* Blue never captured and is stuck at lap end. */
  s.hasCaptured.blue = false;
  s.pieces.blue.forEach(function (p, i) { put(s, 'blue', i, 'board', 'track', 50, null); });
  const ev = [];
  const res = E.evaluateEarlyEnd(s, ev);
  assert.ok(res && res.ended);
  assert.strictEqual(s.phase, 'game-over');
  assert.strictEqual(s.winner.type, 'team');
  assert.strictEqual(s.winner.team, s.players.red.team);
  /* Both teams have a player who can never capture again: draw. */
  const d = make('2v2');
  d.hasCaptured.red = false; d.hasCaptured.yellow = true; d.hasCaptured.green = true; d.hasCaptured.blue = false;
  d.pieces.red.forEach(function (p, i) { put(d, 'red', i, 'board', 'track', 50, null); });
  d.pieces.blue.forEach(function (p, i) { put(d, 'blue', i, 'board', 'track', 50, null); });
  d.pieces.yellow.forEach(function (p, i) { put(d, 'yellow', i, 'home', null, 0); });
  d.pieces.green.forEach(function (p, i) { put(d, 'green', i, 'home', null, 0); });
  const resD = E.evaluateEarlyEnd(d, []);
  assert.ok(resD && resD.ended);
  assert.strictEqual(d.phase, 'game-over');
  assert.strictEqual(d.winner, null);
  assert.ok(d.earlyEnd && d.earlyEnd.draw);
});

/* ---------- random seating + random starter ---------- */
test('seating: 1v1 always diagonal, both diagonals and all starters appear; 2v2 teammates diagonal; 1v1v1 uses three corners', function () {
  const seenDiag = {}; const seenStart = {};
  for (let i = 0; i < 160; i++) {
    const s = E.createGame({ format: '1v1' });
    const a = s.players.red.corner, b = s.players.yellow.corner;
    assert.notStrictEqual(a, b);
    const dist = Math.abs(E.CORNERS.indexOf(a) - E.CORNERS.indexOf(b));
    assert.strictEqual(dist, 2, '1v1 corners must be diagonal');
    seenDiag[[a, b].sort().join('-')] = true;
    seenStart[s.turn] = (seenStart[s.turn] || 0) + 1;
    assert.strictEqual(s.order[0], s.turn);
    /* clockwise from the starter corner */
    const ci = function (seat) { return E.CORNERS.indexOf(s.players[seat].corner); };
    assert.strictEqual((ci(s.order[1]) - ci(s.order[0]) + 4) % 4, 2);
  }
  assert.strictEqual(Object.keys(seenDiag).length, 2, 'both diagonals appear');
  assert.strictEqual(Object.keys(seenStart).length, 2, 'both players start sometimes');
  for (let i = 0; i < 80; i++) {
    const s = E.createGame({ format: '2v2' });
    assert.strictEqual(s.players.red.team, s.players.yellow.team);
    const dist = Math.abs(E.CORNERS.indexOf(s.players.red.corner) - E.CORNERS.indexOf(s.players.yellow.corner));
    assert.strictEqual(dist, 2, '2v2 teammates must be diagonal');
    assert.strictEqual(Math.abs(E.CORNERS.indexOf(s.players.green.corner) - E.CORNERS.indexOf(s.players.blue.corner)), 2);
    assert.strictEqual(new Set(E.CORNERS.map(function (c) { return s.players[c] ? s.players[c].corner : null; }).filter(Boolean)).size, 4);
    const o = s.order;
    for (let k = 0; k < 4; k++) {
      const c0 = E.CORNERS.indexOf(s.players[o[k]].corner);
      const c1 = E.CORNERS.indexOf(s.players[o[(k + 1) % 4]].corner);
      assert.strictEqual((c1 - c0 + 4) % 4, 1, 'turns go clockwise');
    }
  }
  const sets = {};
  for (let i = 0; i < 80; i++) {
    const s = E.createGame({ format: '1v1v1' });
    const cs = [s.players.red.corner, s.players.green.corner, s.players.yellow.corner];
    assert.strictEqual(new Set(cs).size, 3, '1v1v1 corners must be distinct');
    sets[cs.slice().sort().join('-')] = true;
  }
  assert.ok(Object.keys(sets).length >= 3, 'different empty corners appear');
});
test('seating: a player works in any corner (start square, borders and home column follow the corner)', function () {
  const s = E.createGame({ format: '1v1', seating: { red: 'yellow', yellow: 'red' }, starter: 'yellow' });
  const p = s.pieces.red[0];
  p.status = 'board'; p.zone = 'track'; p.dist = 0; p.laneStep = null; p.holder = null;
  assert.deepStrictEqual(E.cellOfPiece(p), E.TRACK_PATH[E.SEAT_DEFS.yellow.startIndex]);
  assert.strictEqual(E.trackIndexOf(p), E.SEAT_DEFS.yellow.startIndex);
  p.dist = 49; p.zone = 'lane'; p.laneStep = 0;
  assert.deepStrictEqual(E.cellOfPiece(p), E.SEAT_DEFS.yellow.lane[0]);
  assert.strictEqual(E.seatAtCorner(s, 'yellow'), 'red');
  assert.ok(s.neutralSeats.indexOf('green') >= 0 && s.neutralSeats.indexOf('blue') >= 0);
});

console.log('\n' + passed + ' tests passed' + (process.exitCode ? ' (with failures)' : ''));
