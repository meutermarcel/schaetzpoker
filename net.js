/* Verbindung zwischen Fernseher und Handys über einen öffentlichen MQTT-Broker.
   Jedes Spiel hat einen eigenen Code; nur wer den Code kennt, findet das Spiel. */
const NET_PREFIX = 'schaetzpoker-xmas-v1';
const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

function makeNet(code, onMsg, onConn) {
  const base = `${NET_PREFIX}/${code}/`;
  const subs = new Set();
  let client, bi = 0, fails = 0, everUp = false;
  function open() {
    client = mqtt.connect(BROKERS[bi], {
      clientId: 'sp_' + newToken().slice(0, 12), clean: true, reconnectPeriod: 2500, connectTimeout: 8000, keepalive: 30
    });
    client.on('connect', () => {
      fails = 0; everUp = true; onConn && onConn(true);
      subs.forEach(t => client.subscribe(base + t, { qos: 1 }));
    });
    client.on('message', (t, buf) => {
      if (!t.startsWith(base)) return;
      const s = buf.toString(); if (!s) return;
      let d; try { d = JSON.parse(s); } catch (e) { return; }
      onMsg(t.slice(base.length), d);
    });
    const down = () => {
      onConn && onConn(false);
      // Ersten Broker nicht erreichbar? Auf den zweiten ausweichen (nur vor dem ersten Erfolg,
      // damit Fernseher und Handys nicht auf verschiedenen Brokern landen).
      if (!everUp && ++fails >= 3 && BROKERS.length > 1) { fails = 0; bi = (bi + 1) % BROKERS.length; client.end(true); open(); }
    };
    client.on('offline', down);
    client.on('error', down);
  }
  open();
  return {
    sub(t) { subs.add(t); if (client.connected) client.subscribe(base + t, { qos: 1 }); },
    unsub(t) { subs.delete(t); if (client.connected) client.unsubscribe(base + t); },
    pub(t, d, retain) { client.publish(base + t, d == null ? '' : JSON.stringify(d), { qos: 1, retain: !!retain }); },
    connected: () => client && client.connected
  };
}
