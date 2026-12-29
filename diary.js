// Diario del escáner: qué leyó y cuánto tardó en cada carta. Solo texto, nunca imágenes. Sirve para corregir fallos reales.
(() => {
  const KEY = 'mtg-diario', OFF = 'mtg-diario-no', MAX = 800;
  let log = JSON.parse(localStorage.getItem(KEY) || '[]'), device = null, now = null, ended = 0, released = 0, gap = null, moves = 0, notify = () => {};
  const on = () => localStorage.getItem(OFF) !== '1', time = () => Math.round(performance.now());

  function push(entry) {
    log.push(entry);
    if (log.length > MAX) log = log.slice(-MAX);
    try { localStorage.setItem(KEY, JSON.stringify(log)); } catch { log = log.slice(-200); }
    notify();
  }

  // Una lectura en marcha: empieza con la primera foto de la carta
  const open = () => now ||= { start: time(), wait: released && ended ? released - ended : null, gap, moves: 0, tries: 0, seen: 0, shot: 0, reads: [] };

  window.Diary = {
    get on() { return on(); },
    set on(v) { localStorage.setItem(OFF, v ? '0' : '1'); if (!v) { log = []; now = null; localStorage.removeItem(KEY); } },
    listen(fn) { notify = fn; },
    camera(info) { device = info; },
    text: () => JSON.stringify({ dispositivo: device, lecturas: log }).replace(/\},\{"t"/g, '},\n{"t"'),
    get size() { return log.length; },
    moving() { moves++; },
    released(difference) { released = time(); gap = Math.round(difference); moves = 0; },
    shot(ms, found) { if (!on()) return; const n = open(); n.tries++; n.shot += ms; if (found) n.seen++; },
    read(way, sure, text, ms) { if (on() && now && now.reads.length < 14) now.reads.push([way, Math.round(sure), text.replace(/\s+/g, ' ').slice(0, 60), Math.round(ms)]); },
    // how: 'nombre', 'código', 'consulta', 'pregunta' o 'nada'
    end(how, card, more) {
      if (!on()) return;
      const n = open();
      push({ t: new Date().toISOString().slice(0, 19), carta: card || null, por: how, ms: time() - n.start, espera: n.wait, quieta: moves, cambio: n.gap, intentos: n.tries, vista: n.seen, foto: Math.round(n.shot / Math.max(1, n.tries)), lecturas: n.reads, ...more });
      now = null; ended = time(); released = 0; moves = 0;
    },
    lost() { if (now && now.tries > 1) this.end('nada'); else now = null; },
    // Se quita una carta recién añadida: aquella lectura era un error o estaba repetida
    undo(card) {
      const e = [...log].reverse().slice(0, 5).find(e => e.carta === card && !e.quitada);
      if (e) { e.quitada = true; localStorage.setItem(KEY, JSON.stringify(log)); notify(); }
    }
  };
})();
