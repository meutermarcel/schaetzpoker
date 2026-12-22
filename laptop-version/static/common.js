/* Gemeinsame Helfer für Fernseher und Handy */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => n == null ? '–' : Number(n).toLocaleString('de-DE', { maximumFractionDigits: 2 });
/* Jahreszahlen ohne Tausenderpunkt: 1969 statt 1.969 */
const isYearQ = q => !!q && !q.u && /welchem Jahr|Jahreszahl|^Wann\b/.test(q.q || '');
const fmtA = (n, q) => n == null ? '–' : isYearQ(q) ? String(+Number(n).toFixed(2)).replace('.', ',') : fmt(n);
/* So lange dauert die Auflösung am großen Bildschirm – das Handy verrät vorher nichts */
const revealMs = v => 2600 + v.players.filter(p => p.est != null && !p.left).length * 900;
/* Bildschirm wach halten, solange die Seite offen ist */
function keepAwake() {
  let lock = null;
  const get = async () => { if (document.hidden || (lock && !lock.released)) return; try { lock = await navigator.wakeLock.request('screen'); } catch (e) { } };
  if (!navigator.wakeLock) return;
  get(); document.addEventListener('visibilitychange', get); document.addEventListener('click', get);
}
/* „Frage 3 von 10“ – ohne Ende nur „Frage 3“ */
const qno = v => `Frage ${v.qi + 1}` + (v.endless ? '' : ` von ${v.deckLen}`);
/* Schätz-Uhr: läuft in allen Elementen mit data-clock (Ende laut Uhr der Spielleitung) */
let clockSkew = 0;
const clockLeft = end => Math.max(0, Math.ceil((end - (Date.now() - clockSkew)) / 1000));
const timeUp = v => v.phase === 'estimate' && v.estEnd > 0 && clockLeft(v.estEnd) === 0;
function tickClocks() {
  $$('[data-clock]').forEach(el => {
    const end = +el.dataset.clock;
    if (!end) { el.textContent = ''; return; }
    const s = clockLeft(end), txt = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : (el.dataset.up || '0:00');
    if (el.textContent === txt) return;
    el.textContent = txt; el.classList.toggle('low', s <= 10);
    if (el.dataset.tick && s > 0 && s <= 5) Sound.tick();
    if (!s && el.dataset.tick) { Sound.fold(); document.dispatchEvent(new Event('timeup')); }
  });
}
setInterval(tickClocks, 250);
const initials = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const avatar = (p, size) => `<span class="av" style="--c:${esc(p.color)}${size ? `;width:${size}px;height:${size}px;font-size:${Math.round(size * .4)}px` : ''}">${esc(initials(p.name))}</span>`;
const COIN = '<svg class="coin" viewBox="0 0 32 32" aria-hidden="true"><defs><radialGradient id="cg" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#fff3b0"/><stop offset=".45" stop-color="#ffd60a"/><stop offset="1" stop-color="#d18f00"/></radialGradient></defs><circle cx="16" cy="17.5" r="13.5" fill="#9a6400"/><circle cx="16" cy="15" r="13.5" fill="url(#cg)"/><circle cx="16" cy="15" r="9.2" fill="none" stroke="#c98a00" stroke-width="1.6"/><path d="M16 9.5v11M12.8 12.2h4.6a2 2 0 010 4h-2.8a2 2 0 000 4h4.6" stroke="#a86f00" stroke-width="1.7" fill="none" stroke-linecap="round"/></svg>';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

async function post(path, body) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) { return { error: 'Keine Verbindung zum Spiel. Bitte gleich nochmal versuchen.' }; }
}

function connect(url, onState, onConn) {
  let es, closed = false, t;
  const open = () => {
    es = new EventSource(url);
    es.onopen = () => onConn && onConn(true);
    es.onmessage = e => { try { const v = JSON.parse(e.data); if (v.now) clockSkew = Date.now() - v.now; onState(v); } catch (err) { console.error(err); } };
    es.onerror = () => { onConn && onConn(false); if (es.readyState === 2 && !closed) { clearTimeout(t); t = setTimeout(open, 3000); } };
  };
  open();
  return { close: () => { closed = true; clearTimeout(t); es && es.close(); } };
}

/* Mitteilung oben wie die Dynamic Island */
let islandT;
function island(text, ms = 2800) {
  let el = $('#island');
  if (!el) { el = document.createElement('div'); el.id = 'island'; document.body.appendChild(el); }
  el.innerHTML = `<span class="dot"></span><span></span>`;
  el.lastChild.textContent = text;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(islandT);
  islandT = setTimeout(() => el.classList.remove('show'), ms);
}

/* Zahl weich hochzählen */
function countTo(el, to, ms = 900) {
  if (!el) return;
  const from = Number(el.dataset.v ?? to);
  el.dataset.v = to;
  if (reduced || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = t => {
    const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* Münzen fliegen von A nach B */
function flyCoins(from, to, n = 5, back = false) {
  if (!from || !to || reduced) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  let [x1, y1, x2, y2] = [a.left + a.width / 2, a.top + a.height / 2, b.left + b.width / 2, b.top + b.height / 2];
  if (back) [x1, y1, x2, y2] = [x2, y2, x1, y1];
  for (let k = 0; k < n; k++) {
    const c = document.createElement('div');
    c.className = 'flycoin'; c.innerHTML = COIN.replace('class="coin"', 'style="width:100%;height:100%"');
    c.style.left = x1 + 'px'; c.style.top = y1 + 'px';
    document.body.appendChild(c);
    const dx = x2 - x1 + (Math.random() - .5) * 30, dy = y2 - y1 + (Math.random() - .5) * 16, lift = -Math.max(60, Math.abs(dx) * .25);
    c.animate([
      { transform: 'translate(0,0) scale(.6) rotate(0deg)', opacity: 0 },
      { transform: `translate(${dx * .5}px,${dy * .5 + lift}px) scale(1.1) rotate(180deg)`, opacity: 1, offset: .5 },
      { transform: `translate(${dx}px,${dy}px) scale(.8) rotate(360deg)`, opacity: 1 }
    ], { duration: 850, delay: k * 85, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'both' }).onfinish = () => {
      c.remove();
      if (k === n - 1) { to.classList.remove('bump'); void to.offsetWidth; to.classList.add('bump'); }
    };
  }
}

/* Konfetti */
function confetti(ms = 4200) {
  if (reduced) return;
  let cv = $('#confetti');
  if (!cv) { cv = document.createElement('canvas'); cv.id = 'confetti'; document.body.appendChild(cv); }
  const ctx = cv.getContext('2d'), W = cv.width = innerWidth * devicePixelRatio, H = cv.height = innerHeight * devicePixelRatio;
  const cols = ['#FFD60A', '#FF453A', '#30D158', '#ffffff', '#FF9F0A', '#64D2FF'];
  const ps = Array.from({ length: 220 }, () => ({
    x: W / 2 + (Math.random() - .5) * W * .3, y: H * .45, vx: (Math.random() - .5) * 26 * devicePixelRatio,
    vy: (-Math.random() * 26 - 8) * devicePixelRatio, r: (4 + Math.random() * 6) * devicePixelRatio,
    c: cols[Math.floor(Math.random() * cols.length)], a: Math.random() * 6, va: (Math.random() - .5) * .3
  }));
  const t0 = performance.now();
  const tick = t => {
    ctx.clearRect(0, 0, W, H);
    const left = 1 - (t - t0) / ms;
    ps.forEach(p => {
      p.vy += .55 * devicePixelRatio; p.vx *= .985; p.vy *= .985; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, left * 2)); ctx.translate(p.x, p.y); ctx.rotate(p.a);
      ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
    });
    if (left > 0) requestAnimationFrame(tick); else ctx.clearRect(0, 0, W, H);
  };
  requestAnimationFrame(tick);
}

/* Leiser Schneefall */
function snow(count = 70) {
  if (reduced) return;
  const cv = document.createElement('canvas'); cv.id = 'snow'; document.body.prepend(cv);
  const ctx = cv.getContext('2d');
  let W, H, fl;
  const size = () => {
    W = cv.width = innerWidth; H = cv.height = innerHeight;
    fl = Array.from({ length: count }, () => ({ x: Math.random() * W, y: Math.random() * H, r: .6 + Math.random() * 2.2, s: .2 + Math.random() * .6, w: Math.random() * 6 }));
  };
  size(); addEventListener('resize', size);
  const tick = () => {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    fl.forEach(f => {
      f.y += f.s; f.w += .01; f.x += Math.sin(f.w) * .3;
      if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
      ctx.globalAlpha = .25 + f.r / 4; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.fill();
    });
    requestAnimationFrame(tick);
  };
  tick();
}

const CHECK = '<svg viewBox="0 0 24 24" width="62%" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" stroke="currentColor" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* Was die Spielleitung gerade tun kann */
function hostActions(v) {
  const L = [], cur = v.players.find(p => p.id === v.cur);
  const active = v.players.filter(p => !p.left).length;
  if (v.phase === 'lobby') L.push({ label: 'Spiel starten', type: 'start', style: 'primary', disabled: active < 2 });
  if (v.phase === 'estimate') { L.push({ label: 'Ohne die Fehlenden weiter', type: 'force', style: timeUp(v) ? 'primary' : '' }); L.push({ label: 'Andere Frage', type: 'skipq' }); }
  if (v.phase === 'bet') {
    if (cur) { L.push({ label: `Für ${cur.name} mitgehen`, type: 'actFor', extra: { kind: 'call' } }); L.push({ label: `Für ${cur.name} aussteigen`, type: 'actFor', extra: { kind: 'fold' } }); }
    else L.push({ label: 'Weiter aufdecken', type: 'continue', style: 'primary' });
  }
  if (v.phase === 'showdown') L.push({ label: v.qi + 1 >= v.deckLen || v.players.filter(p => !p.left && p.coins > 0).length < 2 ? 'Zum Endstand' : 'Nächste Frage', type: 'next', style: 'primary' });
  if (v.phase === 'end') L.push({ label: 'Neues Spiel mit allen', type: 'lobby', style: 'primary' });
  if (v.phase !== 'lobby' && v.canUndo) L.push({ label: 'Rückgängig', type: 'undo' });
  return L;
}

/* Erklärung für Anfänger: Überschriften, auch fürs Handy */
const INTRO = ['Schätzen und setzen', 'Zuerst: geheim schätzen', 'Dann: Coins setzen', 'Zwischendurch: Hinweise', 'Wer gewinnt den Pot?', 'Bluffen ist erlaubt'];
/* Kleine Klänge, nur nach einem Klick erlaubt */
const Sound = {
  ctx: null, on: true,
  unlock() { if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { } } this.ctx && this.ctx.resume && this.ctx.resume(); },
  tone(f, t = 0, d = .25, type = 'sine', v = .12) {
    if (!this.on || !this.ctx) return;
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), s = c.currentTime + t;
    o.type = type; o.frequency.setValueAtTime(f, s);
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(v, s + .015); g.gain.exponentialRampToValueAtTime(.0001, s + d);
    o.connect(g).connect(c.destination); o.start(s); o.stop(s + d + .05);
  },
  coin() { this.tone(1568, 0, .12, 'triangle', .08); this.tone(2093, .06, .18, 'triangle', .07); },
  chime() { [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, i * .09, .9, 'sine', .09)); },
  tick() { this.tone(660, 0, .08, 'square', .03); },
  pop() { this.tone(523, 0, .12, 'sine', .1); this.tone(784, .05, .16, 'sine', .08); },
  fold() { this.tone(330, 0, .25, 'sine', .07); this.tone(247, .08, .3, 'sine', .06); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, i * .11, 1.1, 'triangle', .08)); },
  drum() { this.tone(110, 0, .18, 'sine', .25); }
};
