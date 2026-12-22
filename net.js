/* Verbindung zwischen Fernseher und Handys über einen öffentlichen MQTT-Broker.
   Jedes Spiel hat einen eigenen Code; nur wer den Code kennt, findet das Spiel. */
const NET_PREFIX = 'schaetzpoker-xmas-v1';
const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

/* Der große Bildschirm (all = true) ist mit allen Vermittlungsservern gleichzeitig verbunden,
   ein Handy nur mit einem. Fällt einer aus, wechselt das Handy und findet das Spiel trotzdem. */
function makeNet(code, onMsg, onConn, all = false) {
  const base = `${NET_PREFIX}/${code}/`, subs = new Set();
  let list = [], bi = 0, fails = 0;
  const up = () => list.some(c => c.connected);
  function open(i) {
    const c = mqtt.connect(BROKERS[i], {
      clientId: 'sp_' + newToken().slice(0, 12), clean: true, reconnectPeriod: 2500, connectTimeout: 8000, keepalive: 30
    });
    c.on('connect', () => {
      if (c.dead) return;
      fails = 0;
      subs.forEach(t => c.subscribe(base + t, { qos: 1 }));
      onConn && onConn(true, true);
    });
    c.on('message', (t, buf) => {
      if (c.dead || !t.startsWith(base)) return;
      const s = buf.toString(); if (!s) return;
      let d; try { d = JSON.parse(s); } catch (e) { return; }
      onMsg(t.slice(base.length), d);
    });
    c.on('error', () => { });
    c.on('close', () => {
      if (c.dead) return;
      onConn && onConn(up(), false);
      if (!all && ++fails >= 2) next();
    });
    list.push(c);
  }
  function drop() { list.forEach(c => { c.dead = true; c.end(true); }); list = []; }
  function next() { drop(); fails = 0; bi = (bi + 1) % BROKERS.length; onConn && onConn(false, false); open(bi); }
  if (all) BROKERS.forEach((_, i) => open(i)); else open(0);
  return {
    sub(t) { subs.add(t); list.forEach(c => c.connected && c.subscribe(base + t, { qos: 1 })); },
    unsub(t) { subs.delete(t); list.forEach(c => c.connected && c.unsubscribe(base + t)); },
    // true, wenn mindestens ein Server die Nachricht annimmt; nichts wird für später aufgehoben
    pub(t, d, retain) {
      const on = list.filter(c => c.connected), s = d == null ? '' : JSON.stringify(d);
      on.forEach(c => c.publish(base + t, s, { qos: 1, retain: !!retain }));
      return on.length > 0;
    },
    next, close: drop, connected: up
  };
}
