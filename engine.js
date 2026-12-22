/* Spiel-Engine: läuft im Browser des großen Bildschirms (Spielleitung).
   Gleiche Regeln wie laptop-version/server.py. */
const Engine = (() => {
  const COLORS = ['#FF453A', '#FF9F0A', '#FFD60A', '#30D158', '#64D2FF', '#0A84FF', '#BF5AF2', '#FF375F', '#AC8E68', '#5E5CE6', '#66D4CF', '#FF6482'];
  const defaultSettings = () => ({ coins: 10000, sb: 10, every: 4, rounds: 10, time: 60, endless: false, showAll: false, custom: '', onlyCustom: false });
  const fresh = () => ({ phase: 'lobby', settings: defaultSettings(), players: [], deck: [], qi: -1, dealer: -1, sbi: -1, bbi: -1, cb: 0, minr: 0, cur: -1, stage: 0, result: null, intro: -1, introStart: false, introDone: false, estEnd: 0, events: [], seq: 0, nextId: 1, used: [] });
  const INTRO_STEPS = 6;   // Seiten der Erklärung für Anfänger
  let S = fresh(), HISTORY = [], autoT = null;
  const seen = {};
  const E = { url: '', onAuto: () => { } };

  const P = () => S.players;
  const clone = o => JSON.parse(JSON.stringify(o));
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const nf = n => Number(n).toLocaleString('de-DE', { maximumFractionDigits: 2 });

  function parseNum(s) {
    s = String(s ?? '').trim().replace(/[\s\u00a0]/g, '');
    if (!s) return null;
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
    const v = Number(s.replace(',', '.'));
    if (!isFinite(v) || Math.abs(v) > 1e15) return null;
    return v;
  }
  function parseCustom(t) {
    return String(t || '').split('\n').map(l => l.split('|').map(x => x.trim()))
      .filter(p => p.length >= 4 && p[0] && parseNum(p[3]) != null)
      .map(p => ({ q: p[0], h1: p[1] || 'Kein Hinweis', h2: p[2] || 'Kein Hinweis', a: parseNum(p[3]), u: p[4] || '' }));
  }
  function blinds() {
    const st = S.settings, f = 2 ** Math.floor(Math.max(S.qi, 0) / Math.max(1, +st.every || 4));
    const sb = Math.max(1, +st.sb || 10) * f;
    return [sb, sb * 2];
  }
  function nextIdx(from, ok) {
    const n = P().length;
    for (let k = 1; k <= n; k++) { const i = ((from + k) % n + n) % n; if (ok(P()[i])) return i; }
    return -1;
  }
  const canAct = p => !p.folded && !p.allin && !p.out;
  function event(type, pid = null, text = '', extra = {}) {
    S.seq++;
    S.events = [...S.events, { seq: S.seq, type, pid, text, ...extra }].slice(-10);
  }
  function snapshot() { HISTORY.push(clone(S)); if (HISTORY.length > 60) HISTORY.shift(); }
  const online = pid => Date.now() - (seen[pid] || 0) < 25000;
  const byToken = tok => tok ? P().find(p => p.token === tok) : null;

  /* ---------- Ablauf ---------- */
  function addPlayer(name, token) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Gast';
    const base = name; let k = 2;
    while (P().some(p => p.name.toLowerCase() === name.toLowerCase())) name = `${base} ${k++}`;
    const id = S.nextId++, inGame = !['lobby', 'end'].includes(S.phase);
    const p = { id, name, color: COLORS[(id - 1) % COLORS.length], token, coins: +S.settings.coins, bet: 0, total: 0,
      folded: inGame && S.phase !== 'estimate', allin: false, est: null, acted: false, out: false, left: false,
      host: !P().some(q => q.host && !q.left) };
    P().push(p);
    event('join', id, `${name} ist dabei`);
    return p;
  }
  /* Bunte Mischung: reihum aus allen Kategorien, Weihnachten ist immer dabei.
     Fragen aus früheren Runden kommen erst wieder, wenn der Vorrat leer ist. */
  function pickBuiltin(n) {
    if (n <= 0) return [];
    let pool = QUESTIONS.filter(q => !S.used.includes(q.q));
    if (pool.length < n) { S.used = []; pool = QUESTIONS.slice(); }
    const by = {};
    shuffle(pool.slice()).forEach(q => (by[q.c || ''] = by[q.c || ''] || []).push(q));
    const cats = shuffle(Object.keys(by)).sort((a, b) => (b === 'Weihnachten') - (a === 'Weihnachten')), out = [];
    while (out.length < n && cats.some(c => by[c].length)) for (const c of cats) if (out.length < n && by[c].length) out.push(by[c].pop());
    return out;
  }
  function startGame() {
    const st = S.settings;
    S.players = P().filter(p => !p.left);
    if (P().length < 2) return 'Ihr braucht mindestens 2 Mitspieler.';
    const custom = shuffle(parseCustom(st.custom)), only = st.onlyCustom && custom.length;
    const rounds = Math.max(1, Math.min(st.endless ? 60 : +st.rounds || 10, custom.length + (only ? 0 : QUESTIONS.length)));
    const own = custom.slice(0, rounds);
    S.deck = shuffle([...own, ...(only ? [] : pickBuiltin(rounds - own.length))]);
    P().forEach(p => p.coins = Math.max(10, +st.coins || 10000));
    S.qi = -1; S.dealer = -1; S.intro = -1;
    event('start', null, 'Das Spiel beginnt!');
    startHand();
    return null;
  }
  /* Bedenkzeit: bei der ersten Frage doppelt so lang */
  function startClock() { const t = +S.settings.time || 0; S.estEnd = t > 0 ? Date.now() + t * 1000 * (S.qi === 0 ? 2 : 1) : 0; }
  function startHand() {
    P().forEach(p => p.out = p.coins <= 0 || p.left);
    if (S.qi + 1 >= S.deck.length || P().filter(p => !p.out).length < 2) { S.phase = 'end'; event('end', null, 'Das Spiel ist vorbei!'); return; }
    S.qi++; S.used.push(S.deck[S.qi].q); Object.assign(S, { stage: 0, result: null, cur: -1, sbi: -1, bbi: -1 });
    P().forEach(p => Object.assign(p, { bet: 0, total: 0, folded: p.out, allin: false, est: null, acted: false }));
    S.dealer = nextIdx(S.dealer, p => !p.out);
    S.phase = 'estimate'; startClock();
    event('question', null, `Frage ${S.qi + 1}`);
  }
  const allEstimated = () => P().every(p => p.folded || p.est != null);
  function put(i, amount) {
    const p = P()[i], a = Math.max(0, Math.min(Math.floor(amount), p.coins));
    p.coins -= a; p.bet += a; p.total += a;
    if (p.coins === 0) p.allin = true;
    return a;
  }
  function startBetting() {
    const [sb, bb] = blinds(), inn = p => !p.out && !p.folded;
    const live = P().map((p, i) => i).filter(i => inn(P()[i]));
    if (live.length < 2) { S.phase = 'bet'; S.cb = 0; S.minr = bb; pickNext(); return; }
    let sbi, bbi;
    if (live.length === 2) { sbi = live.includes(S.dealer) ? S.dealer : live[0]; bbi = nextIdx(sbi, inn); }
    else { sbi = nextIdx(S.dealer, inn); bbi = nextIdx(sbi, inn); }
    S.sbi = sbi; S.bbi = bbi;
    const a1 = put(sbi, sb), a2 = put(bbi, bb);
    S.cb = Math.max(P()[sbi].bet, P()[bbi].bet); S.minr = bb; S.phase = 'bet';
    event('blinds', null, `${P()[sbi].name} setzt ${nf(a1)}, ${P()[bbi].name} setzt ${nf(a2)}`, { pids: [P()[sbi].id, P()[bbi].id] });
    S.cur = bbi;
    pickNext();
  }
  function pickNext() {
    if (P().filter(p => !p.folded).length <= 1) { endStreet(true); return; }
    const ca = P().filter(canAct), pend = ca.filter(p => !p.acted || p.bet < S.cb);
    if (!pend.length || (ca.length === 1 && ca[0].bet >= S.cb)) { endStreet(false); return; }
    S.cur = nextIdx(S.cur, p => canAct(p) && (!p.acted || p.bet < S.cb));
  }
  function act(i, kind, to) {
    const p = P()[i], name = p.name;
    if (kind === 'fold') { p.folded = true; event('fold', p.id, `${name} steigt aus`); }
    else if (kind === 'call') {
      const need = S.cb - p.bet, a = put(i, need);
      if (need <= 0) event('check', p.id, `${name} schiebt`);
      else event('call', p.id, `${name} geht mit` + (p.allin ? ' – all-in!' : ` (${nf(a)})`), { amount: a });
    } else {
      const before = p.bet;
      if (kind === 'allin') put(i, p.coins); else put(i, to - p.bet);
      if (p.bet > S.cb) {
        const r = p.bet - S.cb;
        if (r >= S.minr) S.minr = r;
        S.cb = p.bet;
        P().forEach((q, j) => { if (j !== i) q.acted = false; });
      }
      const amount = p.bet - before;
      if (p.allin) event('allin', p.id, `${name} geht all-in!`, { amount });
      else event('raise', p.id, `${name} erhöht auf ${nf(p.bet)}`, { amount });
    }
    p.acted = true;
    pickNext();
  }
  function endStreet(foldWin) {
    P().forEach(p => { p.bet = 0; p.acted = false; });
    S.cb = 0; S.minr = blinds()[1];
    if (foldWin || S.stage >= 3) { showdown(foldWin); return; }
    S.stage++;
    event('hint', null, ['', 'Hinweis 1 ist da', 'Hinweis 2 ist da', 'Die Antwort ist da'][S.stage], { stage: S.stage });
    if (P().filter(canAct).length < 2) { S.cur = -1; scheduleAuto(); return; }
    // In jeder Setzrunde beginnt dieselbe Person: die nach dem Big Blind
    S.cur = nextIdx(S.bbi >= 0 ? S.bbi : S.dealer, canAct);
  }
  function scheduleAuto() {
    const qi = S.qi, stage = S.stage;
    clearTimeout(autoT);
    autoT = setTimeout(() => {
      if (S.qi === qi && S.stage === stage && S.phase === 'bet' && S.cur === -1) { endStreet(false); E.onAuto(); }
    }, 4000);
  }
  function showdown(foldWin) {
    const Q = S.deck[S.qi], pl = P();
    const inHand = pl.map((p, i) => i).filter(i => !pl[i].folded);
    const dist = i => pl[i].est == null ? Infinity : Math.abs(pl[i].est - Q.a);
    // Einsatz, den niemand mitgehen konnte, geht zurück
    const tot = pl.map(p => p.total), top = Math.max(...tot), ti = tot.indexOf(top), second = Math.max(0, ...tot.filter((_, i) => i !== ti));
    if (top > second && !pl[ti].folded) { pl[ti].coins += top - second; pl[ti].total = second; }
    const win = pl.map(() => 0);
    const levels = [...new Set(pl.map(p => p.total).filter(t => t > 0))].sort((a, b) => a - b);
    let prev = 0;
    for (const lv of levels) {
      const amt = pl.reduce((s, p) => s + Math.max(0, Math.min(p.total, lv) - prev), 0);
      let el = inHand.filter(i => pl[i].total >= lv); if (!el.length) el = inHand;
      const best = Math.min(...el.map(dist)), ws = el.filter(i => dist(i) === best);
      const share = Math.floor(amt / ws.length);
      ws.forEach((i, k) => win[i] += share + (k === 0 ? amt - share * ws.length : 0));
      prev = lv;
    }
    win.forEach((w, i) => pl[i].coins += w);
    const W = {}; win.forEach((w, i) => { if (w) W[pl[i].id] = w; });
    S.result = { win: W, foldWin: !!foldWin, pot: pl.reduce((s, p) => s + p.total, 0) };
    S.phase = 'showdown'; S.stage = 3; S.cur = -1;
    event('showdown', null, pl.filter((p, i) => win[i]).map(p => p.name).join(' & ') + ' gewinnt!');
  }

  /* Kennung des aktuellen Zugs: verspätete oder doppelte Tipps zählen nicht für den nächsten Zug */
  const turnKey = () => [S.qi, S.stage, S.cb, P()[S.cur] ? P()[S.cur].bet : 0, P().reduce((s, p) => s + p.total, 0)].join('.');

  /* ---------- Ansichten ---------- */
  function view(pid, local) {
    const pl = P(), ph = S.phase;
    let q = null;
    if (S.deck.length && S.qi >= 0 && S.qi < S.deck.length && ph !== 'lobby') {
      const Q = S.deck[S.qi], st = ['showdown', 'end'].includes(ph) ? 3 : S.stage;
      q = { q: Q.q, u: Q.u || '', h1: st >= 1 ? Q.h1 : null, h2: st >= 2 ? Q.h2 : null, a: st >= 3 ? Q.a : null };
    }
    const idof = i => i >= 0 && i < pl.length ? pl[i].id : null;
    const pot = pl.reduce((s, p) => s + p.total, 0);
    const v = {
      phase: ph, intro: ph === 'lobby' ? S.intro : -1, introStart: S.introStart, seq: S.seq, events: S.events, q, qi: S.qi, deckLen: S.deck.length, endless: !!S.settings.endless, showAll: !!S.settings.showAll, estEnd: ph === 'estimate' ? S.estEnd : 0, stage: S.stage, cb: S.cb, pot,
      cur: ph === 'bet' ? idof(S.cur) : null, dealer: idof(S.dealer), sb: idof(S.sbi), bb: idof(S.bbi), blinds: blinds(),
      result: S.result, url: E.url, canUndo: HISTORY.length > 0,
      players: pl.map(p => ({ id: p.id, name: p.name, color: p.color, coins: p.coins, bet: p.bet, total: p.total, folded: p.folded,
        allin: p.allin, out: p.out, left: p.left, hasEst: p.est != null, online: online(p.id), host: p.host, est: ph === 'showdown' && (S.settings.showAll || !p.folded) ? p.est : null }))
    };
    const me = pid != null ? pl.find(p => p.id === pid) : null;
    v.isHost = !!(local || (me && me.host));
    v.isLocal = !!local;
    if (v.isHost) { v.settings = S.settings; v.builtin = QUESTIONS.length; v.customCount = parseCustom(S.settings.custom).length; }
    if (me) {
      const i = pl.indexOf(me);
      const m = { id: me.id, name: me.name, color: me.color, coins: me.coins, est: me.est, folded: me.folded, out: me.out, bet: me.bet, total: me.total, allin: me.allin };
      if (ph === 'bet' && S.cur === i) {
        const need = S.cb - me.bet, maxTo = me.bet + me.coins, minTo = Math.min(maxTo, S.cb + S.minr);
        m.turn = { need, minTo, maxTo, pot, canRaise: me.coins > need && maxTo > minTo, bb: blinds()[1], k: turnKey() };
      }
      v.me = m;
    }
    return v;
  }

  /* ---------- Aktionen ----------
     Rückgabe: { error, changed, gone: [tokens] } */
  const HOST = new Set(['start', 'intro', 'introEnd', 'next', 'settings', 'kick', 'undo', 'force', 'actFor', 'skipq', 'end', 'lobby', 'reset', 'host', 'continue']);
  function handle(body, local) {
    const r = { error: null, changed: true, gone: [] };
    let snapped = false;
    const err = m => { if (snapped) HISTORY.pop(); r.error = m; return r; };
    const t = body.type, me = byToken(body.token);
    if (me) seen[me.id] = Date.now();
    if (t === 'ping') { r.changed = false; return r; }
    if (t === 'join') {
      if (typeof body.token !== 'string' || body.token.length < 8) return err('Ungültige Anmeldung.');
      if (me) return r;
      if (P().filter(p => !p.left).length >= 12) return err('Es sind schon 12 Mitspieler dabei.');
      const p = addPlayer(body.name, body.token); seen[p.id] = Date.now();
      return r;
    }
    if (t === 'rejoin') {
      const p = P().find(x => x.id === body.id && !x.left);
      if (!p) return err('Diesen Spieler gibt es nicht mehr.');
      if (online(p.id)) return err(`${p.name} ist gerade schon verbunden.`);
      if (typeof body.token !== 'string' || body.token.length < 8) return err('Ungültige Anmeldung.');
      if (p.token) r.gone.push(p.token);
      p.token = body.token; seen[p.id] = Date.now();
      return r;
    }
    if (t === 'estimate') {
      if (!me) return err('Du bist nicht im Spiel.');
      if (S.phase !== 'estimate' || me.folded || me.out) return err('Gerade kann nicht geschätzt werden.');
      const v = parseNum(body.value);
      if (v == null) return err('Bitte gib eine Zahl ein.');
      const first = me.est == null;
      if (first && P().every(p => p === me || p.folded || p.est != null)) snapshot();
      me.est = v;
      if (first) event('est', me.id, `${me.name} hat geschätzt`);
      if (allEstimated()) startBetting();
      return r;
    }
    if (['fold', 'call', 'raise', 'allin'].includes(t)) {
      if (!me) return err('Du bist nicht im Spiel.');
      const i = P().indexOf(me);
      if (S.phase !== 'bet' || S.cur !== i) return err('Du bist gerade nicht dran.');
      if (body.k != null && body.k !== turnKey()) return err('Das hat sich überschnitten. Bitte nochmal tippen.');
      let kind = t, to = null;
      if (t === 'raise') {
        to = parseNum(body.to);
        const maxTo = me.bet + me.coins, minTo = Math.min(maxTo, S.cb + S.minr);
        if (to == null || Math.floor(to) < minTo) return err(`Du musst auf mindestens ${nf(minTo)} erhöhen.`);
        to = Math.floor(to);
        if (to >= maxTo) kind = 'allin';
      }
      snapshot(); act(i, kind, to);
      return r;
    }
    if (t === 'gift') {
      const to = P().find(p => p.id === body.to && !p.left), a = Math.floor(parseNum(body.amount) || 0);
      if (!me) return err('Du bist nicht im Spiel.');
      if (S.phase !== 'showdown') return err('Verschenken geht nur zwischen zwei Fragen.');
      if (!to || to === me) return err('Bitte wähle jemanden aus.');
      if (a < 1 || a > me.coins) return err(`Du kannst 1 bis ${nf(me.coins)} Coins verschenken.`);
      snapshot(); me.coins -= a; to.coins += a;
      event('gift', me.id, `${me.name} schenkt ${to.name} ${nf(a)} Coins`, { to: to.id });
      return r;
    }
    if (!HOST.has(t)) return err('Unbekannte Aktion.');
    if (!(local || (me && me.host))) return err('Das darf nur die Spielleitung.');
    const ph = S.phase;
    if (t === 'settings') {
      if (ph !== 'lobby') return err('Einstellungen gehen nur vor dem Spiel.');
      const st = S.settings, n = body.settings || {};
      for (const k of ['coins', 'sb', 'every', 'rounds']) if (k in n) { const v = parseNum(n[k]); if (v != null && v >= 1) st[k] = Math.floor(v); }
      if ('time' in n) { const v = parseNum(n.time); if (v != null && v >= 0) st.time = Math.min(3600, Math.floor(v)); }
      for (const k of ['endless', 'showAll']) if (k in n) st[k] = !!n[k];
      if ('custom' in n) st.custom = String(n.custom).slice(0, 20000);
      if ('onlyCustom' in n) st.onlyCustom = !!n.onlyCustom;
      return r;
    }
    if (t === 'undo') {
      if (!HISTORY.length) return err('Nichts zum Rückgängigmachen.');
      const seq = S.seq, old = HISTORY.pop(), known = new Set(old.players.map(p => p.id));
      P().forEach(p => { if (!known.has(p.id)) old.players.push({ ...p, folded: true, bet: 0, total: 0 }); });
      // aktuelle Anmeldungen behalten
      old.players.forEach(p => { const now = P().find(x => x.id === p.id); if (now) p.token = now.token; });
      old.nextId = Math.max(old.nextId, S.nextId);
      S = old; S.seq = seq;
      if (S.phase === 'estimate') startClock();
      event('undo', null, 'Rückgängig gemacht');
      return r;
    }
    /* Erklärung für Anfänger: kommt einmal vor dem ersten Spiel, danach nur noch auf Wunsch */
    if (t === 'intro') {
      if (ph !== 'lobby') return err('Die Erklärung gibt es nur vor dem Spiel.');
      if (S.intro < 0) S.introStart = false;
      S.intro = Math.max(-1, Math.min(INTRO_STEPS - 1, Math.floor(+body.step || 0)));
      return r;
    }
    if (t === 'start' && ph === 'lobby' && !S.introDone && S.intro < 0 && P().filter(p => !p.left).length >= 2) { S.intro = 0; S.introStart = true; return r; }
    if (t === 'introEnd') {
      if (ph !== 'lobby' || S.intro < 0) { r.changed = false; return r; }
      const go = S.introStart;
      if (go || S.intro === INTRO_STEPS - 1) S.introDone = true;
      S.intro = -1; S.introStart = false;
      if (!go) return r;
    }
    snapshot(); snapped = true;
    if (t === 'start' || t === 'introEnd') { if (ph !== 'lobby') return err('Das Spiel läuft schon.'); const e = startGame(); if (e) return err(e); }
    else if (t === 'next') { if (ph !== 'showdown') return err('Die Runde ist noch nicht vorbei.'); startHand(); }
    else if (t === 'force') {
      if (ph !== 'estimate') return err('Gerade wird nicht geschätzt.');
      if (P().filter(p => !p.folded && p.est != null).length < 2) return err('Mindestens zwei müssen geschätzt haben.');
      P().forEach(p => { if (!p.folded && p.est == null) { p.folded = true; event('fold', p.id, `${p.name} setzt diese Frage aus`); } });
      startBetting();
    } else if (t === 'skipq') {
      if (ph !== 'estimate') return err('Nur während der Schätzphase.');
      const used = new Set(S.deck.map(d => d.q));
      let pool = QUESTIONS.filter(q => !used.has(q.q) && !S.used.includes(q.q));
      if (!pool.length) pool = QUESTIONS.filter(q => !used.has(q.q));
      if (!pool.length) return err('Keine weiteren Fragen übrig.');
      S.deck[S.qi] = pool[Math.floor(Math.random() * pool.length)];
      S.used.push(S.deck[S.qi].q);
      P().forEach(p => p.est = null); startClock();
      event('question', null, 'Neue Frage');
    } else if (t === 'actFor') {
      if (ph !== 'bet' || S.cur < 0) return err('Gerade ist niemand dran.');
      if (!['fold', 'call'].includes(body.kind)) return err('Unbekannte Aktion.');
      act(S.cur, body.kind);
    } else if (t === 'continue') {
      if (ph === 'bet' && S.cur === -1) endStreet(false);
    } else if (t === 'kick') {
      const p = P().find(x => x.id === body.id);
      if (!p) return err('Spieler nicht gefunden.');
      if (p.token) r.gone.push(p.token);
      if (ph === 'lobby') S.players = P().filter(x => x !== p);
      else {
        p.left = true; p.token = '';
        if (ph === 'bet' && S.cur === P().indexOf(p)) act(S.cur, 'fold');
        else {
          p.folded = true; p.out = true;
          if (ph === 'estimate' && allEstimated()) startBetting();
          else if (ph === 'bet') {
            if (S.cur >= 0) { S.cur--; pickNext(); }   // wer dran ist, bleibt dran
            else if (P().filter(x => !x.folded).length <= 1) endStreet(true);
          }
        }
      }
      if (p.host && !P().some(q => q !== p && q.host && !q.left)) { const n = P().find(q => q !== p && !q.left); if (n) n.host = true; }
      event('leave', p.id, `${p.name} ist raus`);
    } else if (t === 'host') {
      const p = P().find(x => x.id === body.id); if (p) p.host = !p.host;
    } else if (t === 'end') { S.phase = 'end'; event('end', null, 'Das Spiel ist vorbei!'); }
    else if (t === 'lobby') {
      S.players = P().filter(p => !p.left);
      P().forEach(p => Object.assign(p, { coins: +S.settings.coins, bet: 0, total: 0, folded: false, allin: false, est: null, acted: false, out: false }));
      Object.assign(S, { phase: 'lobby', deck: [], qi: -1, dealer: -1, sbi: -1, bbi: -1, cur: -1, stage: 0, result: null });
      event('lobby', null, 'Neue Runde – alle zurück in die Lobby');
    } else if (t === 'reset') {
      const seq = S.seq, used = S.used; r.gone.push(...P().map(p => p.token).filter(Boolean));
      S = fresh(); S.seq = seq; S.used = used; HISTORY = [];
      event('reset', null, 'Alles zurückgesetzt');
    }
    return r;
  }

  E.handle = handle;
  E.view = view;
  E.state = () => S;
  E.load = saved => { if (saved && saved.players) {
    const old = saved.settings || {};
    S = Object.assign(fresh(), saved, { settings: { ...defaultSettings(), ...old } });
    if (old.time === undefined && old.coins === 1000) S.settings.coins = 10000;   // alter Standardwert
  } P().forEach(p => seen[p.id] = 0); if (S.phase === 'bet' && S.cur === -1) scheduleAuto(); };
  E.tokens = () => P().filter(p => p.token && !p.left).map(p => ({ id: p.id, token: p.token }));
  E.onlineKey = () => P().map(p => online(p.id) ? 1 : 0).join('');
  E.parseCustom = parseCustom;
  return E;
})();
