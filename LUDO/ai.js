/* LUDO — computer players (Easy, Hard, Expert). Every choice comes from engine.getLegalActions. */
(function (root, factory) {
  let engine = root && root.LudoEngine;
  if (typeof module === 'object' && module.exports) {
    engine = require('./game.js');
    module.exports = factory(engine);
  }
  if (root) root.LudoAI = factory(engine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (E) {
  'use strict';

  const WIN = 1000000000;
  const ROLL_OUTCOMES = (function () {
    const out = [];
    for (let a = 1; a <= 6; a++) {
      for (let b = a; b <= 6; b++) out.push([a, b, a === b ? 1 : 2]);
    }
    return out; /* 21 unordered pairs, weights total 36 */
  })();

  function rawOf(a) {
    return { type: a.type, dieIndex: a.dieIndex, pieceId: a.pieceId, both: !!a.both };
  }

  /* Every complete turn the dice allow (one or two actions, or the 6+4 combo). */
  function enumeratePlans(state, maxPlans) {
    const limit = maxPlans || 700;
    const plans = [];
    if (!state || state.phase !== 'moving') return plans;

    function dfs(s, seq) {
      if (plans.length >= limit) return;
      const acts = E.getLegalActions(s);
      if (acts.length === 0) {
        plans.push({ actions: seq, state: s });
        return;
      }
      for (let i = 0; i < acts.length; i++) {
        if (plans.length >= limit) return;
        const raw = rawOf(acts[i]);
        const next = E.cloneState(s);
        const res = E.applyAction(next, raw);
        if (!res.ok) continue;
        const seq2 = seq.concat([raw]);
        if (next.phase === 'game-over') {
          plans.push({ actions: seq2, state: next });
        } else {
          dfs(next, seq2);
        }
      }
    }
    dfs(E.cloneState(state), []);
    return plans;
  }

  function winnerIs(state, seat) {
    if (state.phase !== 'game-over' || !state.winner) return false;
    if (state.winner.seats.indexOf(seat) >= 0) return true;
    return !!(state.teamMode && state.winner.seats.some(function (s) { return state.players[s].team === state.players[seat].team; }));
  }

  function teamSeats(state, seat) {
    if (!state.teamMode) return [seat];
    const team = state.players[seat].team;
    return state.order.filter(function (s) { return state.players[s].team === team; });
  }

  function pieceValue(state, seat, p) {
    if (p.status === 'home') return 160;
    if (p.status === 'prison') return -24;
    if (p.status === 'yard') return 2;
    if (p.zone === 'lane') {
      return 80 + p.laneStep * 10 + (p.laneStep >= 2 ? 4 : 0);
    }
    /* One lap only: p.dist is the step count from the start square (0..50). */
    const toEntry = Math.max(0, E.LAP_END_DIST - p.dist);
    if (state.hasCaptured[seat]) {
      let v = 38 + (50 - toEntry) * 0.74;
      if (toEntry === 0) v += 12;
      else if (toEntry <= 6) v += 6;
      return v;
    }
    let v = 16 + (50 - toEntry) * 0.22;
    if (toEntry <= 6) v += 3;
    return v;
  }

  /* Static position score from one seat's point of view. */
  function evaluate(state, seat, level) {
    if (!state) return 0;
    if (state.phase === 'game-over') return winnerIs(state, seat) ? WIN : -WIN;
    if (state.phase === 'stalemate') return 0;

    level = level || 'hard';
    const teamMode = state.teamMode;
    const myTeam = state.players[seat].team;
    const friends = teamMode ? state.order.filter(function (s) { return state.players[s].team === myTeam; }) : [seat];
    const foes = state.order.filter(function (s) { return friends.indexOf(s) === -1; });

    const counts = {};
    const trackPieces = [];
    for (const s of state.order) {
      counts[s] = new Array(52).fill(0);
      const arr = state.pieces[s];
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (p.status === 'board' && p.zone === 'track') {
          const idx = E.trackIndexOf(p);
          counts[s][idx]++;
          trackPieces.push({ p: p, seat: s, idx: idx });
        }
      }
    }

    const held = {};
    for (const s of state.order) held[s] = 0;
    for (const s of state.order) {
      const arr = state.pieces[s];
      for (let i = 0; i < arr.length; i++) {
        if (arr[i].status === 'prison' && arr[i].holder && held[arr[i].holder] != null) held[arr[i].holder]++;
      }
    }

    function seatValue(s) {
      let v = 0;
      const arr = state.pieces[s];
      for (let i = 0; i < arr.length; i++) v += pieceValue(state, s, arr[i]);
      v += state.hasCaptured[s] ? 30 : -8;
      v += held[s] * 16;
      return v;
    }

    const partnerWeight = level === 'expert' ? 0.92 : 0.84;
    let score = 0;
    for (const s of friends) score += seatValue(s) * (s === seat ? 1 : partnerWeight);
    for (const s of foes) score -= seatValue(s) * 0.94;

    /* Borders: only two coloured border squares per seat can block, and only with 2+ owner pieces. */
    function eachBorder(s) {
      const b = E.BORDERS[E.cornerOf(state, s)];
      return [b.startIndex, b.oppositeIndex];
    }
    for (const s of friends) {
      for (const idx of eachBorder(s)) {
        if (counts[s][idx] < 2) continue;
        let b = level === 'expert' ? 15 : 10;
        for (const t of trackPieces) {
          if (friends.indexOf(t.seat) >= 0) continue;
          const d = (idx - t.idx + 52) % 52;
          if (d === 1) b += (level === 'expert' ? 10 : 4);
          else if (d >= 2 && d <= 6) b += (level === 'expert' ? 4 : 1.5);
        }
        score += b;
      }
    }
    /* Our own pieces waiting behind an enemy active border lose value. */
    for (const f of foes) {
      for (const idx of eachBorder(f)) {
        if (counts[f][idx] < 2) continue;
        for (const t of trackPieces) {
          if (friends.indexOf(t.seat) === -1) continue;
          const d = (idx - t.idx + 52) % 52;
          if (d >= 1 && d <= 6) score -= (level === 'expert' ? 7 : 3) * (1 - (d - 1) / 8);
        }
      }
    }

    /* A border square is safe from capture, so only pieces on normal track squares take risk. */
    const riskMul = level === 'expert' ? 1.15 : 1.0;
    for (const friend of friends) {
      for (const t of trackPieces) {
        if (t.seat !== friend) continue;
        if (E.isBorderIndex(t.idx)) continue; /* borders and start squares cannot be captured */
        let attackers = 0;
        for (const e of trackPieces) {
          if (foes.indexOf(e.seat) === -1) continue;
          const d = (t.idx - e.idx + 52) % 52;
          if (d >= 1 && d <= 6) attackers++;
        }
        if (attackers > 0) {
          const pv = pieceValue(state, friend, t.p);
          score -= riskMul * (12 + pv * 0.16) * Math.min(1.7, 0.8 + 0.3 * attackers);
        }
      }
    }

    /* Expert: a trapped enemy (no possible roll) is worth extra. */
    if (level === 'expert') {
      for (const f of foes) {
        const oldTurn = state.turn;
        state.turn = f;
        let canMove = true;
        try { canMove = E.hasPotentialMove(state); } catch (err) { canMove = true; }
        state.turn = oldTurn;
        if (!canMove) score += 48;
      }
    }

    return score;
  }

  /* State after ending the turn represented by a plan leaf (used to find whose turn is next). */
  function stateAfterTurn(plan) {
    const s = E.cloneState(plan.state);
    if (s.phase !== 'moving') return s;
    const r = E.endTurn(s);
    return r.ok ? s : plan.state;
  }

  function staticScore(plan, seat, level) {
    return evaluate(plan.state, seat, level);
  }

  function bestHard(state, seat, rng, level) {
    const plans = enumeratePlans(state);
    if (!plans.length) return { actions: [], plans: plans, score: -Infinity };
    const won = plans.find(function (p) { return p.state.phase === 'game-over' && winnerIs(p.state, seat); });
    if (won) return { actions: won.actions, plans: plans, score: WIN };
    let best = null, bestScore = -Infinity;
    for (const p of plans) {
      const s = staticScore(p, seat, level || 'hard') + (rng ? rng() * 0.0001 : 0);
      if (s > bestScore) { bestScore = s; best = p; }
    }
    return { actions: best.actions, plans: plans, score: bestScore };
  }

  function bestEasy(state, seat, rng) {
    const rand = rng || Math.random;
    const plans = enumeratePlans(state);
    if (!plans.length) return { actions: [], plans: plans };
    const won = plans.find(function (p) { return p.state.phase === 'game-over' && winnerIs(p.state, seat); });
    if (won) return { actions: won.actions, plans: plans };
    /* Mostly random legal moves. Occasionally take the best-looking plan so Easy
       still forms a blockade or hunts a capture now and then. */
    if (rand() < 0.84) {
      return { actions: plans[Math.floor(rand() * plans.length)].actions, plans: plans };
    }
    let best = plans[0], bestScore = -Infinity;
    for (const p of plans) {
      const s = evaluate(p.state, seat, 'hard') * 0.55 + rand() * 30;
      if (s > bestScore) { bestScore = s; best = p; }
    }
    return { actions: best.actions, plans: plans };
  }

  /* Expert: pick among the best static plans, then play out the opponent's reply for every dice pair. */
  function bestExpert(state, seat, rng) {
    const rand = rng || Math.random;
    const plans = enumeratePlans(state);
    if (!plans.length) return { actions: [], plans: plans };
    const won = plans.find(function (p) { return p.state.phase === 'game-over' && winnerIs(p.state, seat); });
    if (won) return { actions: won.actions, plans: plans };

    const scored = plans.map(function (p, i) {
      return { plan: p, i: i, stat: evaluate(p.state, seat, 'expert') };
    });
    scored.sort(function (a, b) { return b.stat - a.stat; });
    const top = scored.slice(0, 6);
    const friends = teamSeats(state, seat);
    const started = Date.now();
    const budgetMs = 520;

    let bestPlan = top[0].plan, bestTotal = -Infinity;

    for (let ci = 0; ci < top.length; ci++) {
      const cand = top[ci];
      const after = stateAfterTurn(cand.plan);
      let total;

      if (after.phase === 'game-over') {
        total = evaluate(after, seat, 'expert');
      } else if (after.phase === 'stalemate') {
        total = 0;
      } else if (friends.indexOf(after.turn) >= 0) {
        /* Our turn or partner's turn comes next (for example a short-handed skip). */
        total = evaluate(after, seat, 'expert');
      } else if (Date.now() - started >= budgetMs) {
        total = cand.stat; /* time guard: fall back to static value for later candidates */
      } else {
        let sum = 0, weight = 0, used = 0;
        for (let oi = 0; oi < ROLL_OUTCOMES.length; oi++) {
          if (Date.now() - started > budgetMs + 320) break;
          const o = ROLL_OUTCOMES[oi];
          const sim = E.cloneState(after);
          const rr = E.rollFixed(sim, o[0], o[1]);
          let replyValue;
          if (!rr.ok) {
            replyValue = evaluate(sim, seat, 'expert');
          } else {
            const replies = enumeratePlans(sim, 260);
            if (!replies.length) {
              replyValue = evaluate(sim, seat, 'expert');
            } else {
              let bestReply = null, bestReplyScore = -Infinity;
              for (const rp of replies) {
                let rs;
                if (rp.state.phase === 'game-over') rs = winnerIs(rp.state, after.turn) ? WIN : -WIN;
                else rs = evaluate(rp.state, after.turn, 'hard');
                if (rs > bestReplyScore) { bestReplyScore = rs; bestReply = rp; }
                if (rs >= WIN) break;
              }
              replyValue = evaluate(bestReply.state, seat, 'expert');
            }
          }
          sum += replyValue * o[2];
          weight += o[2];
          used++;
        }
        total = used > 0 ? (sum / weight) + cand.stat * 0.06 : cand.stat;
      }

      total += rand() * 0.001;
      if (total > bestTotal) { bestTotal = total; bestPlan = cand.plan; }
    }

    return { actions: bestPlan.actions, plans: plans, score: bestTotal };
  }

  /* Main entry: state must be in the 'moving' phase (dice already rolled). */
  function choosePlan(state, level, rng) {
    if (!state || state.phase !== 'moving') return [];
    const rand = rng || Math.random;
    if (level === 'easy') return bestEasy(state, seatOfTurn(state), rand).actions;
    if (level === 'expert') return bestExpert(state, seatOfTurn(state), rand).actions;
    return bestHard(state, seatOfTurn(state), rand, 'hard').actions;
  }

  function seatOfTurn(state) { return state.turn; }

  return {
    choosePlan: choosePlan,
    enumeratePlans: enumeratePlans,
    evaluate: evaluate,
    stateAfterTurn: stateAfterTurn,
    winnerIs: winnerIs,
    ROLL_OUTCOMES: ROLL_OUTCOMES
  };
});
