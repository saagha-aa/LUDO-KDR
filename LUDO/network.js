/* LUDO — online multiplayer with PeerJS. Host is the authority; clients send intents.
   A self-made room key maps to a PeerJS ID, so nobody needs an invite link. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root, require('./game.js'));
  } else if (root) {
    root.LudoNetwork = factory(root, root.LudoEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, E) {
  'use strict';

  const PREFIX = 'ludo-kataar-v1-';
  const LS_HOST = 'ludo_host_snapshot_v1';
  const LS_CLIENT = 'ludo_client_session_v1';
  const HELLO_TIMEOUT = 9000;
  const CONNECT_TIMEOUT = 12000;
  const RETRY_MS = 2000;
  const PEER_OPTIONS = {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
      ]
    }
  };

  /* ---------- storage + helpers ---------- */
  function storageGet(key) {
    try { const raw = root.localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { root.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function storageRemove(key) { try { root.localStorage.removeItem(key); } catch (e) { /* ignore */ } }

  function makeGuestId() {
    return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function normalizeKey(raw) { return String(raw == null ? '' : raw).trim(); }
  function validateRoomKey(raw) {
    const key = normalizeKey(raw);
    if (key.length < 4) return 'Use a room key of 4 to 24 characters.';
    if (key.length > 24) return 'Use a room key of 4 to 24 characters.';
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(key)) return 'Use only letters, numbers and hyphens in the room key.';
    return '';
  }
  function peerIdFor(raw) { return PREFIX + normalizeKey(raw).toLowerCase(); }

  function sanitizeProfile(raw, seat) {
    const def = E.SEAT_DEFS[seat] || E.SEAT_DEFS.red;
    raw = raw || {};
    return {
      name: E.clampName(raw.name, seat.charAt(0).toUpperCase() + seat.slice(1)),
      color: E.normalizeHex(raw.color, def.color),
      bg: E.normalizeHex(raw.bg, def.bg),
      shape: E.SHAPES.indexOf(raw.shape) >= 0 ? raw.shape : def.shape
    };
  }
  function normFormat(f) { return E.FORMAT_SEATS && E.FORMAT_SEATS[f] ? f : '1v1'; }
  function teamFor(format, seat) {
    if (format === '2v2') return E.SEAT_DEFS[seat].team4;
    if (format === '1v1v1') return Math.max(0, E.FORMAT_SEATS[format].indexOf(seat));
    return seat === E.FORMAT_SEATS[format][0] ? 0 : 1;
  }
  function teamLabelFor(format, seat) {
    if (format === '2v2') return E.TEAM_LABELS[E.SEAT_DEFS[seat].team4];
    if (format === '1v1v1') return 'Player ' + (E.FORMAT_SEATS[format].indexOf(seat) + 1);
    return seat === E.FORMAT_SEATS[format][0] ? 'Player 1' : 'Player 2';
  }
  function newSlot(format, seat) {
    return {
      seat: seat, team: teamFor(format, seat), teamLabel: teamLabelFor(format, seat),
      occupied: false, connected: false, guestId: null, profile: null, conn: null
    };
  }
  function safeSend(conn, msg) {
    if (!conn) return false;
    try { conn.send(msg); return true; } catch (e) { return false; }
  }
  function closeQuietly(conn) { if (!conn) return; try { conn.close(); } catch (e) { /* ignore */ } }

  function publicLobby(room) {
    const slots = room.slots.map(function (s) {
      return {
        seat: s.seat, team: s.team, teamLabel: s.teamLabel,
        occupied: !!s.occupied, connected: !!s.connected,
        isHost: s.seat === room.hostSeat,
        profile: s.profile ? { name: s.profile.name, color: s.profile.color, bg: s.profile.bg, shape: s.profile.shape } : null
      };
    });
    const missing = slots.filter(function (s) { return s.occupied && !s.connected; }).map(function (s) { return s.profile ? s.profile.name : s.seat; });
    return {
      roomKey: room.roomKey, format: room.format, boardTexture: room.boardTexture, hostSeat: room.hostSeat,
      slots: slots,
      full: slots.every(function (s) { return s.occupied; }),
      allConnected: slots.every(function (s) { return s.occupied && s.connected; }),
      missing: missing,
      started: !!room.state,
      over: !!(room.state && E.isOverPhase(room.state.phase))
    };
  }

  function makePlayerConfigsFromSlots(room) {
    return room.slots.filter(function (s) { return s.occupied && s.profile; }).map(function (s) {
      return {
        seat: s.seat, name: s.profile.name, color: s.profile.color, bg: s.profile.bg, shape: s.profile.shape,
        isAI: false, aiLevel: null, guestId: s.guestId || null
      };
    });
  }

  function emptyAdapter(extra) {
    return Object.assign({
      sendIntent: function () { return { ok: false, error: 'Not connected.' }; },
      updateProfile: function () { return { ok: false }; },
      setTexture: function () { return { ok: false }; },
      startGame: function () { return { ok: false, error: 'Not connected.' }; },
      rematch: function () { return { ok: false, error: 'Not connected.' }; },
      rematch: function () { return false; },
      leave: function () {}, quit: function () {}, closeRoom: function () {},
      retryNow: function () {}, getLobby: function () { return null; }, getState: function () { return null; }
    }, extra || {});
  }

  function getSavedHost() { const s = storageGet(LS_HOST); return s && s.v === 1 && (!s.state || s.state.v === 2) ? s : null; }
  function getSavedClient() { const s = storageGet(LS_CLIENT); return s && s.v === 1 ? s : null; }
  function clearSavedClient() { storageRemove(LS_CLIENT); }
  function clearSavedHost() { storageRemove(LS_HOST); }

  /* ============================================================
     HOST
     ============================================================ */
  function bootHost(room, hostGuestId, callbacks, PeerCtor, isNew) {
    callbacks = callbacks || {};
    let closed = false;
    let seq = 0;
    let autoEndTimer = null;
    let reconnectTimer = null;
    let peer = null;
    const hostSeat = room.hostSeat;

    function notify(name, a, b) {
      const fn = callbacks[name];
      if (typeof fn === 'function') { try { fn(a, b); } catch (e) { console.error(e); } }
    }
    function hostSlot() { return room.slots.find(function (s) { return s.seat === hostSeat; }); }
    function missingSlots() { return room.slots.filter(function (s) { return s.occupied && !s.connected; }); }
    function lobby() { return publicLobby(room); }

    function snapshot() {
      return {
        v: 1, roomKey: room.roomKey, hostSeat: hostSeat, hostGuestId: hostGuestId,
        format: room.format, boardTexture: room.boardTexture,
        slots: room.slots.map(function (s) {
          return {
            seat: s.seat, team: s.team, teamLabel: s.teamLabel, occupied: !!s.occupied,
            guestId: s.guestId || null, profile: s.profile ? Object.assign({}, s.profile) : null,
            connected: s.seat === hostSeat
          };
        }),
        state: room.state || null,
        opened: !!room.opened, savedAt: Date.now()
      };
    }
    function save() {
      if (closed || !room.opened) return;
      storageSet(LS_HOST, snapshot());
    }
    function emitHost(events, extra) {
      notify('onSync', Object.assign({
        lobby: lobby(), state: room.state || null, events: events || [],
        localSeat: hostSeat, initial: false, roomKey: room.roomKey
      }, extra || {}));
    }
    function broadcast(events, excludeConn) {
      const lob = lobby();
      const msg = { type: 'sync', lobby: lob, state: room.state || null, events: events || [] };
      for (const s of room.slots) {
        if (s.seat === hostSeat || !s.occupied || !s.connected || !s.conn) continue;
        if (excludeConn && s.conn === excludeConn) continue;
        safeSend(s.conn, msg);
      }
    }
    function commit(events, opts) {
      opts = opts || {};
      save();
      if (opts.syncHost !== false) emitHost(events || []);
      if (opts.broadcast !== false) broadcast(events || [], opts.excludeConn || null);
    }

    function scheduleAutoEnd() {
      clearTimeout(autoEndTimer);
      if (closed || !room.state || room.state.phase !== 'moving') return;
      if (missingSlots().length > 0) return;
      if (E.getLegalActions(room.state).length > 0) return;
      const token = seq;
      autoEndTimer = setTimeout(function () {
        if (closed || token !== seq) return;
        if (!room.state || room.state.phase !== 'moving') return;
        if (missingSlots().length > 0) return;
        if (E.getLegalActions(room.state).length !== 0) return;
        hostApplyIntent(room.state.turn, { kind: 'endTurn' });
      }, 1900);
    }

    /* ---------- host intents ---------- */
    function hostApplyIntent(seat, intent) {
      if (closed) return { ok: false, error: 'The room is closed.' };
      if (!room.state) return { ok: false, error: 'The game has not started.' };
      if (E.isOverPhase(room.state.phase)) return { ok: false, error: 'The game is over.' };
      if (missingSlots().length > 0) return { ok: false, error: 'Game is paused while a player reconnects.' };
      if (!room.slots.some(function (s) { return s.seat === seat && s.occupied; })) return { ok: false, error: 'You are not in this game.' };
      if (room.state.turn !== seat) return { ok: false, error: 'It is not your turn.' };
      if (!intent || typeof intent !== 'object') return { ok: false, error: 'Bad request.' };

      let res = null;
      if (intent.kind === 'roll') {
        res = E.rollDice(room.state);
      } else if (intent.kind === 'endTurn') {
        res = E.endTurn(room.state);
      } else if (intent.kind === 'action') {
        const raw = intent.action;
        if (!raw || typeof raw !== 'object') return { ok: false, error: 'Bad action.' };
        const rawForEngine = { type: String(raw.type || ''), dieIndex: Number(raw.dieIndex), pieceId: typeof raw.pieceId === 'string' ? raw.pieceId : '', both: !!raw.both };
        res = E.applyAction(room.state, rawForEngine);
      } else {
        return { ok: false, error: 'Unknown request.' };
      }
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'That move is not legal.' };

      seq++;
      commit(res.events || []);
      scheduleAutoEnd();
      return { ok: true };
    }

    function buildNewGame() {
      const existing = room.slots.filter(function (s) { return s.occupied && s.profile; });
      const players = existing.map(function (s) {
        return {
          seat: s.seat, name: s.profile.name, color: s.profile.color, bg: s.profile.bg, shape: s.profile.shape,
          isAI: false, aiLevel: null, guestId: s.guestId || null
        };
      });
      room.state = E.createGame({
        format: room.format, mode: 'online', boardTexture: room.boardTexture, players: players
      });
    }

    function startGame() {
      if (closed) return { ok: false, error: 'The room is closed.' };
      if (room.state) return { ok: false, error: 'The game has already started.' };
      if (!room.slots.every(function (s) { return s.occupied; })) return { ok: false, error: 'Wait for all seats to fill first.' };
      if (missingSlots().length > 0) return { ok: false, error: 'Wait for every player to connect first.' };
      buildNewGame();
      seq++;
      commit([{ type: 'start' }]);
      scheduleAutoEnd();
      return { ok: true };
    }

    function startRematch() {
      if (closed) return { ok: false, error: 'The room is closed.' };
      if (!room.state) return { ok: false, error: 'The game has not started.' };
      if (!E.isOverPhase(room.state.phase)) return { ok: false, error: 'The game is still in progress.' };
      if (!room.slots.every(function (s) { return s.occupied; })) return { ok: false, error: 'A seat is empty.' };
      if (missingSlots().length > 0) return { ok: false, error: 'Wait for every player to reconnect first.' };
      buildNewGame();
      seq++;
      commit([{ type: 'rematch' }]);
      scheduleAutoEnd();
      return { ok: true };
    }

    /* ---------- incoming connections ---------- */
    function rejectConn(conn, reason, fatal) {
      safeSend(conn, { type: 'reject', reason: reason, fatal: fatal !== false });
      setTimeout(function () { closeQuietly(conn); }, 160);
    }

    function sendWelcome(conn, seat, events) {
      const lob = lobby();
      return safeSend(conn, {
        type: 'welcome', seat: seat, lobby: lob, state: room.state || null,
        events: events || [], hostSeat: hostSeat
      });
    }

    function handleHello(conn, meta, msg) {
      const guestId = msg && typeof msg.guestId === 'string' ? msg.guestId : '';
      if (guestId.length < 4 || guestId.length > 80) { rejectConn(conn, 'Bad player ID. Reload the page and try again.'); return; }
      if (guestId === hostGuestId) { rejectConn(conn, 'This browser is already hosting the room. Use another device or a private window to join.', true); return; }

      const slot = room.slots.find(function (s) { return s.seat !== hostSeat && s.guestId === guestId; });
      if (slot) {
        /* Rejoin (or the same player opening a second connection). */
        const oldConn = slot.conn;
        if (oldConn && oldConn !== conn) {
          safeSend(oldConn, { type: 'reject', reason: 'You joined this room from another tab.', fatal: true });
          setTimeout(function () { closeQuietly(oldConn); }, 160);
        }
        meta.welcomed = true; meta.seat = slot.seat;
        slot.conn = conn; slot.connected = true; slot.occupied = true;
        if (!room.state) {
          /* Lobby profile can still change. In a running game colors and names are locked. */
          slot.profile = sanitizeProfile(msg.profile, slot.seat);
        } else if (!slot.profile) {
          slot.profile = sanitizeProfile(msg.profile, slot.seat);
        }
        seq++;
        const ev = [{ type: 'peer-rejoined', seat: slot.seat, name: slot.profile.name }];
        const lob = lobby();
        sendWelcome(conn, slot.seat, ev);
        notify('onSync', { lobby: lob, state: room.state || null, events: ev, localSeat: hostSeat, initial: false, roomKey: room.roomKey });
        broadcast(ev, conn);
        save();
        scheduleAutoEnd();
        return;
      }

      /* New player: only allowed in the lobby, in join order. */
      if (room.state) { rejectConn(conn, 'This game is already in progress. Only its own players can rejoin with the room key.'); return; }
      const free = room.slots.find(function (s) { return s.seat !== hostSeat && !s.occupied; });
      if (!free) { rejectConn(conn, 'This room is full.'); return; }
      free.occupied = true; free.connected = true; free.guestId = guestId; free.profile = sanitizeProfile(msg.profile, free.seat); free.conn = conn;
      meta.welcomed = true; meta.seat = free.seat;
      const ev = [{ type: 'player-joined', seat: free.seat, name: free.profile.name }];
      const lob = lobby();
      sendWelcome(conn, free.seat, ev);
      notify('onSync', { lobby: lob, state: null, events: ev, localSeat: hostSeat, initial: false, roomKey: room.roomKey });
      broadcast(ev, conn);
      save();
    }

    function handleConnGone(conn, meta) {
      if (closed) return;
      if (!meta.welcomed) { clearTimeout(meta.helloTimer); closeQuietly(conn); return; }
      const slot = room.slots.find(function (s) { return s.seat === meta.seat; });
      if (!slot || slot.conn !== conn) return; /* already replaced or handled */
      if (slot.seat === hostSeat) return;
      slot.conn = null;
      slot.connected = false;
      const ev = [{ type: 'peer-drop', seat: slot.seat, name: slot.profile ? slot.profile.name : slot.seat }];
      seq++;
      commit(ev);
    }

    function handleLeave(conn, meta) {
      const slot = room.slots.find(function (s) { return s.seat === meta.seat; });
      if (!slot || slot.conn !== conn) return;
      if (!room.state) {
        /* Leaving the lobby frees the seat for someone else. */
        const name = slot.profile ? slot.profile.name : slot.seat;
        slot.conn = null; slot.occupied = false; slot.connected = false; slot.guestId = null; slot.profile = null;
        closeQuietly(conn);
        seq++;
        commit([{ type: 'player-left', seat: slot.seat, name: name }]);
      } else {
        /* Leaving during a game keeps the seat and game state so the player can rejoin. */
        slot.conn = null; slot.connected = false;
        closeQuietly(conn);
        seq++;
        commit([{ type: 'peer-drop', seat: slot.seat, name: slot.profile ? slot.profile.name : slot.seat }]);
      }
    }

    function handleMessage(conn, meta, msg) {
      if (closed || !msg || typeof msg !== 'object') return;
      if (!meta.welcomed) {
        clearTimeout(meta.helloTimer);
        if (msg.type !== 'hello') { rejectConn(conn, 'Bad handshake.'); return; }
        meta.helloReceived = true;
        handleHello(conn, meta, msg);
        return;
      }
      switch (msg.type) {
        case 'updateProfile': {
          if (room.state) return; /* locked once the game starts */
          const slot = room.slots.find(function (s) { return s.seat === meta.seat; });
          if (!slot || slot.seat === hostSeat) return;
          slot.profile = sanitizeProfile(msg.profile, slot.seat);
          seq++;
          commit([{ type: 'lobby-update', seat: slot.seat }]);
          break;
        }
        case 'intent': {
          /* A rematch request can arrive as an intent or as its own message type. */
          const r = (msg.intent && msg.intent.kind === 'rematch') ? startRematch() : hostApplyIntent(meta.seat, msg.intent);
          if (!r.ok) safeSend(conn, { type: 'intentError', message: r.error || 'That move was not accepted.' });
          break;
        }
        case 'rematch': {
          const r = startRematch();
          if (!r.ok) safeSend(conn, { type: 'intentError', message: r.error || 'Cannot start a rematch yet.' });
          break;
        }
        case 'leave':
          handleLeave(conn, meta);
          break;
        case 'ping':
          safeSend(conn, { type: 'pong' });
          break;
        default:
          break;
      }
    }

    function handleConnection(conn) {
      if (closed) { closeQuietly(conn); return; }
      const meta = { welcomed: false, seat: null, helloReceived: false, helloTimer: null };
      meta.helloTimer = setTimeout(function () {
        if (!meta.welcomed) closeQuietly(conn);
      }, HELLO_TIMEOUT);
      conn.on('data', function (msg) {
        try { handleMessage(conn, meta, msg); } catch (e) { console.error('Host message error', e); }
      });
      conn.on('close', function () { handleConnGone(conn, meta); });
      conn.on('error', function () { handleConnGone(conn, meta); });
      if (conn.on) conn.on('iceStateChanged', function (st) {
        if (st === 'disconnected' || st === 'failed' || st === 'closed') handleConnGone(conn, meta);
      });
    }

    /* ---------- lifecycle ---------- */
    function fatalHost(message) {
      if (closed) return;
      closed = true; room.closed = true;
      clearTimeout(autoEndTimer); clearTimeout(reconnectTimer);
      notify('onStatus', 'failed', { message: message });
      notify('onError', message, true);
      for (const s of room.slots) { if (s.conn) { closeQuietly(s.conn); s.conn = null; s.connected = false; } }
      try { if (peer) peer.destroy(); } catch (e) { /* ignore */ }
      peer = null;
    }

    function closeRoom(reason) {
      if (closed) return;
      closed = true; room.closed = true; room.opened = false;
      clearTimeout(autoEndTimer); clearTimeout(reconnectTimer);
      for (const s of room.slots) {
        if (s.seat !== hostSeat && s.conn) safeSend(s.conn, { type: 'roomClosed', reason: reason || 'host-left' });
      }
      storageRemove(LS_HOST);
      notify('onStatus', 'closed');
      const p = peer; const conns = room.slots.map(function (s) { return s.conn; }).filter(Boolean);
      room.slots.forEach(function (s) { if (s.seat !== hostSeat) { s.connected = false; s.conn = null; } });
      setTimeout(function () {
        conns.forEach(closeQuietly);
        try { if (p) p.destroy(); } catch (e) { /* ignore */ }
      }, 180);
    }

    /* Initial emit for the host UI (lobby or resumed game, before the peer finishes opening). */
    emitHost([{ type: (isNew ? 'room-created' : 'resumed') }], { initial: true });

    if (!PeerCtor) {
      fatalHost('The multiplayer library did not load. Check your internet connection and reload the page.');
      return emptyAdapter({ closeRoom: closeRoom });
    }
    try {
      peer = new PeerCtor(peerIdFor(room.roomKey), PEER_OPTIONS);
    } catch (e) {
      fatalHost('Could not start the room connection.');
      return emptyAdapter({ closeRoom: closeRoom });
    }

    peer.on('open', function () {
      if (closed) return;
      room.opened = true;
      save();
      notify('onStatus', 'open', { roomKey: room.roomKey, peerId: peerIdFor(room.roomKey) });
    });
    peer.on('connection', handleConnection);
    peer.on('error', function (err) {
      if (closed) return;
      const type = err && err.type;
      if (type === 'unavailable-id') {
        fatalHost('That room key is already in use. Choose another key, or resume your earlier room from the home screen.');
      } else if (type === 'browser-incompatible') {
        fatalHost('This browser cannot use WebRTC connections for online play.');
      } else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
        /* PeerJS server is unreachable; keep the room object and retry signaling. */
        notify('onStatus', 'signaling-retry', { type: type });
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(function () {
          if (closed) return;
          try { peer.reconnect(); } catch (e) { /* ignore */ }
        }, 1600);
      } else {
        notify('onError', 'Connection problem: ' + (type || 'unknown') + '. Players may reconnect automatically.', false);
      }
    });
    peer.on('disconnected', function () {
      if (closed) return;
      notify('onStatus', 'signaling-retry', {});
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(function () {
        if (closed) return;
        try { peer.reconnect(); } catch (e) { /* ignore */ }
      }, 1400);
    });

    function hostUpdateProfile(profile) {
      if (closed) return { ok: false, error: 'The room is closed.' };
      if (room.state) return { ok: false, error: 'Colors and names are locked after the start.' };
      hostSlot().profile = sanitizeProfile(profile, hostSeat);
      seq++;
      commit([{ type: 'lobby-update', seat: hostSeat }]);
      return { ok: true };
    }
    function setTexture(texture) {
      if (closed) return { ok: false, error: 'The room is closed.' };
      if (room.state) return { ok: false, error: 'Board theme is locked after the start.' };
      if (E.THEMES.indexOf(texture) < 0) return { ok: false, error: 'Unknown board theme.' };
      room.boardTexture = texture;
      seq++;
      commit([{ type: 'lobby-update', seat: hostSeat }]);
      return { ok: true };
    }

    /* Wait for the first peer open before allowing actions that need the network? Local actions are safe:
       PeerJS buffers sends until connections open, and no clients can exist before open anyway. */
    return {
      role: 'host',
      roomKey: room.roomKey,
      localSeat: hostSeat,
      sendIntent: function (intent) { return hostApplyIntent(hostSeat, intent); },
      applyIntent: hostApplyIntent,
      updateProfile: hostUpdateProfile,
      setTexture: setTexture,
      startGame: startGame,
      rematch: startRematch,
      leave: function () { closeRoom('host-left'); },
      quit: function () { closeRoom('host-left'); },
      closeRoom: closeRoom,
      retryNow: function () {},
      getLobby: lobby,
      getState: function () { return room.state || null; },
      _room: room
    };
  }

  function createHost(opts) {
    opts = opts || {};
    const callbacks = opts.callbacks || {};
    const keyError = validateRoomKey(opts.roomKey);
    if (keyError) {
      callbacks.onError && callbacks.onError(keyError, true);
      return emptyAdapter({ closeRoom: function () {} });
    }
    if (!opts.guestId) {
      callbacks.onError && callbacks.onError('Missing player ID.', true);
      return emptyAdapter({ closeRoom: function () {} });
    }
    const format = normFormat(opts.format);
    const seats = E.FORMAT_SEATS[format];
    const slots = seats.map(function (seat) { return newSlot(format, seat); });
    const hostSeat = seats[0];
    slots[0].occupied = true; slots[0].connected = true;
    slots[0].guestId = opts.guestId;
    slots[0].profile = sanitizeProfile(opts.profile, hostSeat);
    const room = {
      roomKey: normalizeKey(opts.roomKey), hostSeat: hostSeat, format: format,
      boardTexture: E.THEMES.indexOf(opts.boardTexture) >= 0 ? opts.boardTexture : 'royal',
      slots: slots, state: null, opened: false, closed: false
    };
    const PeerCtor = opts.Peer || (root && root.Peer);
    return bootHost(room, opts.guestId, callbacks, PeerCtor, true);
  }

  function resumeHost(opts) {
    opts = opts || {};
    const callbacks = opts.callbacks || {};
    const saved = opts.saved || getSavedHost();
    const PeerCtor = opts.Peer || (root && root.Peer);
    if (!saved || !saved.roomKey || validateRoomKey(saved.roomKey)) {
      callbacks.onError && callbacks.onError('There is no saved room to resume.', true);
      return emptyAdapter();
    }
    if (!opts.guestId) {
      callbacks.onError && callbacks.onError('Missing player ID.', true);
      return emptyAdapter();
    }
    const format = normFormat(saved.format);
    const seats = E.FORMAT_SEATS[format];
    const hostSeat = seats.indexOf(saved.hostSeat) >= 0 ? saved.hostSeat : seats[0];
    const slots = seats.map(function (seat) {
      const old = (saved.slots || []).find(function (s) { return s.seat === seat; }) || {};
      const slot = newSlot(format, seat);
      slot.occupied = seat === saved.hostSeat || seat === hostSeat ? true : !!old.occupied;
      slot.connected = seat === hostSeat;
      slot.guestId = old.guestId || null;
      slot.profile = old.profile ? sanitizeProfile(old.profile, seat) : null;
      slot.conn = null;
      if (seat === hostSeat) {
        slot.occupied = true; slot.connected = true; slot.guestId = opts.guestId;
        if (!slot.profile) slot.profile = sanitizeProfile(opts.profile, seat);
      }
      if (slot.occupied && !slot.profile) slot.profile = sanitizeProfile(null, seat);
      return slot;
    });
    /* A slot with a profile but no guestId cannot be resumed; free it if it is not the host. */
    slots.forEach(function (s) { if (s.seat !== hostSeat && s.occupied && !s.guestId) { s.occupied = false; } });
    const room = {
      roomKey: normalizeKey(saved.roomKey), hostSeat: hostSeat, format: format,
      boardTexture: E.THEMES.indexOf(saved.boardTexture) >= 0 ? saved.boardTexture : 'royal',
      slots: slots, state: saved.state || null, opened: false, closed: false
    };
    return bootHost(room, opts.guestId, callbacks, PeerCtor, false);
  }

  /* ============================================================
     CLIENT (JOIN / REJOIN)
     ============================================================ */
  function joinRoom(opts) {
    opts = opts || {};
    const callbacks = opts.callbacks || {};
    const PeerCtor = opts.Peer || (root && root.Peer);
    const keyError = validateRoomKey(opts.roomKey);
    const notify = function (name, a, b) { const fn = callbacks[name]; if (typeof fn === 'function') { try { fn(a, b); } catch (e) { console.error(e); } } };

    if (keyError) { notify('onError', keyError, true); notify('onStatus', 'failed'); return emptyAdapter(); }
    if (!opts.guestId) { notify('onError', 'Missing player ID.', true); notify('onStatus', 'failed'); return emptyAdapter(); }
    if (!PeerCtor) {
      notify('onError', 'The multiplayer library did not load. Check your internet connection and reload the page.', true);
      notify('onStatus', 'failed'); return emptyAdapter();
    }

    const roomKey = normalizeKey(opts.roomKey);
    const peerId = peerIdFor(roomKey);
    const guestId = opts.guestId;
    let profile = sanitizeProfile(opts.profile, 'red');
    let destroyed = false;
    let everWelcomed = false;
    let welcomed = false;
    let seat = null;
    let attempt = 0;
    let peer = null;
    let conn = null;
    let connectTimer = null;
    let helloTimer = null;
    let retryTimer = null;
    let lastStatus = 'idle';

    function setStatus(status, detail) {
      lastStatus = status;
      notify('onStatus', status, detail || {});
    }
    function clearTimers() {
      clearTimeout(connectTimer); clearTimeout(helloTimer); clearTimeout(retryTimer);
      connectTimer = helloTimer = retryTimer = null;
    }
    function cleanupCurrent() {
      clearTimeout(connectTimer); clearTimeout(helloTimer);
      connectTimer = helloTimer = null;
      const c = conn, p = peer;
      conn = null; peer = null;
      if (c) { try { c.close(); } catch (e) { /* ignore */ } }
      if (p) { try { p.destroy(); } catch (e) { /* ignore */ } }
    }
    function saveSession() {
      if (!seat) return;
      storageSet(LS_CLIENT, { v: 1, roomKey: roomKey, guestId: guestId, seat: seat, profile: profile, savedAt: Date.now() });
    }
    function permanentFail(message) {
      if (destroyed) return;
      destroyed = true; attempt++;
      clearTimers(); cleanupCurrent();
      notify('onError', message, true);
      setStatus('failed');
    }
    function scheduleRetry(delay) {
      clearTimeout(retryTimer);
      if (destroyed) return;
      retryTimer = setTimeout(function () { if (!destroyed) connect(); }, delay || RETRY_MS);
    }
    function dropped(detail) {
      if (destroyed) return;
      attempt++;
      welcomed = false;
      clearTimeout(connectTimer); clearTimeout(helloTimer);
      cleanupCurrent();
      setStatus('reconnecting', { detail: detail || 'Connection lost.' });
      notify('onDrop', { detail: detail || 'Connection lost.' });
      scheduleRetry(1200);
    }
    function failAttempt(message) {
      if (destroyed) return;
      /* Invalidate handlers of this attempt. */
      attempt++;
      welcomed = false;
      clearTimeout(connectTimer); clearTimeout(helloTimer);
      cleanupCurrent();
      if (everWelcomed) {
        setStatus('waiting', { detail: message, retrying: true });
        scheduleRetry(RETRY_MS + 300);
      } else {
        destroyed = true;
        clearTimers();
        notify('onError', message, true);
        setStatus('failed');
      }
    }
    function handleData(msg, att) {
      if (destroyed || att !== attempt || !msg || typeof msg !== 'object') return;
      if (msg.type === 'welcome') {
        clearTimeout(connectTimer); clearTimeout(helloTimer);
        welcomed = true; everWelcomed = true; seat = msg.seat;
        saveSession();
        setStatus('connected', { seat: seat, resumed: !!msg.state });
        notify('onSync', {
          lobby: msg.lobby, state: msg.state || null, events: msg.events || [],
          localSeat: seat, initial: true, roomKey: roomKey
        });
        return;
      }
      if (msg.type === 'sync') {
        if (!welcomed) return;
        notify('onSync', {
          lobby: msg.lobby, state: msg.state || null, events: msg.events || [],
          localSeat: seat, initial: false, roomKey: roomKey
        });
        return;
      }
      if (msg.type === 'reject') {
        const wasEver = everWelcomed;
        destroyed = true; attempt++; welcomed = false;
        clearTimers(); cleanupCurrent();
        if (wasEver && msg.fatal) storageRemove(LS_CLIENT); /* replaced by another tab: old session is stale */
        notify('onError', msg.reason || 'Could not join that room.', true);
        setStatus('failed');
        return;
      }
      if (msg.type === 'roomClosed') {
        destroyed = true; attempt++; welcomed = false;
        clearTimers(); cleanupCurrent();
        storageRemove(LS_CLIENT);
        notify('onRoomClosed', msg.reason || 'host-left');
        setStatus('closed');
        return;
      }
      if (msg.type === 'intentError') {
        notify('onIntentError', msg.message || 'That move was not accepted.');
        return;
      }
      if (msg.type === 'left') {
        destroyed = true; attempt++; welcomed = false;
        clearTimers(); cleanupCurrent();
        setStatus('closed');
      }
    }

    function connect() {
      if (destroyed) return;
      clearTimeout(retryTimer); retryTimer = null;
      const att = ++attempt;
      cleanupCurrent();
      welcomed = false;
      setStatus(everWelcomed ? 'reconnecting' : 'connecting');
      try {
        peer = new PeerCtor(undefined, PEER_OPTIONS);
      } catch (e) {
        failAttempt('Could not open a connection in this browser.');
        return;
      }

      peer.on('open', function () {
        if (destroyed || att !== attempt) return;
        try {
          conn = peer.connect(peerId, { reliable: true });
        } catch (e) {
          failAttempt('Could not reach that room.');
          return;
        }
        conn.on('open', function () {
          if (destroyed || att !== attempt) return;
          clearTimeout(connectTimer); connectTimer = null;
          safeSend(conn, { type: 'hello', guestId: guestId, profile: profile, resume: everWelcomed });
          clearTimeout(helloTimer);
          helloTimer = setTimeout(function () {
            if (destroyed || att !== attempt || welcomed) return;
            if (everWelcomed) dropped('The room did not answer.'); else failAttempt('The room did not answer. Check the room key.');
          }, HELLO_TIMEOUT);
        });
        conn.on('data', function (msg) { handleData(msg, att); });
        conn.on('close', function () {
          if (destroyed || att !== attempt) return;
          if (welcomed) dropped('Connection closed.'); else failAttempt('Connection closed before joining.');
        });
        conn.on('error', function () {
          if (destroyed || att !== attempt) return;
          if (welcomed) dropped('Connection error.'); else failAttempt('Connection error.');
        });
        if (conn.on) conn.on('iceStateChanged', function (st) {
          if (destroyed || att !== attempt) return;
          if (st === 'disconnected' || st === 'failed' || st === 'closed') {
            if (welcomed) dropped('Connection lost.');
            else if (st === 'failed' || st === 'closed') failAttempt('Connection failed.');
          }
        });
      });
      peer.on('error', function (err) {
        if (destroyed || att !== attempt) return;
        const type = err && err.type;
        if (type === 'peer-unavailable') {
          failAttempt(everWelcomed ? 'The host is offline.' : 'Room not found or the host is offline. Check the room key.');
        } else if (type === 'browser-incompatible') {
          permanentFail('This browser cannot use WebRTC connections for online play.');
        } else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
          failAttempt('Could not reach the connection service.');
        } else {
          failAttempt('Connection error: ' + (type || 'unknown') + '.');
        }
      });
      peer.on('disconnected', function () {
        if (destroyed || att !== attempt) return;
        if (welcomed && conn && conn.open) return; /* data channel still alive; signaling loss alone is harmless */
        if (!welcomed) { /* will time out or error; do nothing extra */ }
      });
      clearTimeout(connectTimer);
      connectTimer = setTimeout(function () {
        if (destroyed || att !== attempt || welcomed) return;
        failAttempt('Connection timed out.');
      }, CONNECT_TIMEOUT);
    }

    function leave(notifyHost) {
      if (destroyed) return;
      const c = conn;
      if (notifyHost !== false && c) safeSend(c, { type: 'leave' });
      destroyed = true; attempt++; welcomed = false;
      clearTimers();
      storageRemove(LS_CLIENT);
      const cc = conn, pp = peer; conn = null; peer = null;
      setTimeout(function () { closeQuietly(cc); try { if (pp) pp.destroy(); } catch (e) { /* ignore */ } }, notifyHost === false ? 0 : 140);
      setStatus('left');
    }

    connect();

    return {
      role: 'client',
      roomKey: roomKey,
      get seat() { return seat; },
      getStatus: function () { return lastStatus; },
      sendIntent: function (intent) {
        if (destroyed || !welcomed || !conn || !conn.open) return false;
        return safeSend(conn, { type: 'intent', intent: intent });
      },
      updateProfile: function (next) {
        profile = sanitizeProfile(next, seat || 'red');
        if (destroyed || !conn || !conn.open) return { ok: false };
        safeSend(conn, { type: 'updateProfile', profile: profile });
        return { ok: true };
      },
      rematch: function () {
        if (destroyed || !welcomed || !conn || !conn.open) return false;
        return safeSend(conn, { type: 'rematch' });
      },
      leave: function () { leave(true); },
      quit: function () { leave(true); },
      retryNow: function () {
        if (destroyed || welcomed) return;
        if (everWelcomed) { clearTimeout(retryTimer); retryTimer = null; connect(); }
      },
      getLobby: function () { return null; },
      getState: function () { return null; },
      _client: function () { return { roomKey: roomKey, peerId: peerId, seat: seat, welcomed: welcomed, everWelcomed: everWelcomed, attempt: attempt }; }
    };
  }

  /* Use a saved client session to rejoin. Same as joinRoom with stored values. */
  function rejoinSaved(saved, callbacks) {
    const s = saved || getSavedClient();
    if (!s || !s.roomKey || !s.guestId) {
      callbacks && callbacks.onError && callbacks.onError('There is no saved room to rejoin.', true);
      return emptyAdapter();
    }
    return joinRoom({ roomKey: s.roomKey, guestId: s.guestId, profile: s.profile, callbacks: callbacks });
  }

  return {
    createHost: createHost,
    resumeHost: resumeHost,
    joinRoom: joinRoom,
    rejoinSaved: rejoinSaved,
    validateRoomKey: validateRoomKey,
    normalizeKey: normalizeKey,
    peerIdFor: peerIdFor,
    makeGuestId: makeGuestId,
    sanitizeProfile: sanitizeProfile,
    getSavedHost: getSavedHost,
    getSavedClient: getSavedClient,
    clearSavedHost: clearSavedHost,
    clearSavedClient: clearSavedClient,
    publicLobby: publicLobby
  };
});
