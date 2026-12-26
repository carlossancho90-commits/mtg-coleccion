(() => {
  const { normalize, parseCollector, similarity, csvCell } = Parse;
  const { findCard, zone, unitTo } = Detect;
  const $ = s => document.querySelector(s);
  const API = 'https://api.scryfall.com';
  const KEY = 'mtg-coleccion-v1';
  const COLORS = { W: 'Blanco', U: 'Azul', B: 'Negro', R: 'Rojo', G: 'Verde' };
  const TYPES = { Creature: 'Criatura', Instant: 'Instantáneo', Sorcery: 'Conjuro', Artifact: 'Artefacto', Enchantment: 'Encantamiento', Planeswalker: 'Planeswalker', Land: 'Tierra', Battle: 'Batalla' };
  const PAGE = 100;

  let cards = JSON.parse(localStorage.getItem(KEY) || '[]');
  let sets = null, worker = null, scanning = false, busy = false, page = 0, sortBy = 'name', sortDir = 1;

  const status = t => { $('#status').textContent = t; };
  const el = (tag, text) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; return e; };
  const button = (text, fn) => { const b = el('button', text); b.type = 'button'; b.onclick = fn; return b; };

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(cards)); }
    catch { alert('No queda espacio en el navegador. Guarda una copia ahora.'); }
    $('#total').textContent = cards.reduce((n, c) => n + c.qty, 0);
  }

  // --- Scryfall (con pausa entre peticiones, como piden sus normas) ---
  let queue = Promise.resolve();
  const seen = new Map(); // respuestas ya recibidas: repetir una lectura no repite la consulta
  function get(path) {
    if (seen.has(path)) return Promise.resolve(seen.get(path));
    const run = queue.then(async () => {
      const r = await fetch(API + path, { headers: { Accept: 'application/json' } });
      const remember = v => { if (seen.size > 300) seen.clear(); seen.set(path, v); return v; };
      if (r.status === 404) return remember(null);
      if (!r.ok) throw new Error('Scryfall respondió ' + r.status);
      return remember(await r.json());
    });
    queue = run.catch(() => {}).then(() => new Promise(res => setTimeout(res, 100)));
    return run;
  }

  async function loadSets() {
    if (!sets) sets = new Set((await get('/sets')).data.map(s => s.code));
    return sets;
  }

  async function byCode(set, number, lang) {
    const base = `/cards/${encodeURIComponent(set)}/${encodeURIComponent(number)}`;
    return (lang && await get(`${base}/${lang}`)) || get(base);
  }

  async function find(expr) {
    let res = await get('/cards/search?unique=prints&include_multilingual=true&order=released&q=' + encodeURIComponent(expr));
    const all = [...(res?.data || [])];
    for (let i = 1; i < 6 && res?.has_more; i++) {
      res = await get(res.next_page.slice(API.length));
      all.push(...(res?.data || []));
    }
    return all;
  }

  async function search(text) {
    const q = normalize(text).length ? text.replace(/["\\]/g, ' ').trim() : '';
    if (!q) return [];
    let found = await find(`"${q}" game:paper`);
    if (!found.length) {
      // El OCR suele fallar en alguna palabra o tilde: se prueba con las más largas
      for (const w of q.split(/\s+/).filter(w => w.length > 3).sort((a, b) => b.length - a.length).slice(0, 2)) {
        found = await find(`${w} game:paper`);
        if (found.length) break;
      }
    }
    const score = c => Math.max(similarity(q, c.printed_name || ''), similarity(q, c.name));
    return found.sort((a, b) => score(b) - score(a));
  }

  // --- Colección ---
  function toRecord(c, foil) {
    const face = c.card_faces?.[0] || {};
    const colors = c.colors || face.colors || [];
    const typeLine = (c.type_line || face.type_line || '').split('//')[0];
    return {
      id: c.id, foil, qty: 1,
      name: c.printed_name || face.printed_name || c.name, english: c.name,
      set: c.set.toUpperCase(), setName: c.set_name, number: c.collector_number, lang: c.lang,
      color: colors.length > 1 ? 'Multicolor' : COLORS[colors[0]] || 'Incoloro',
      type: Object.keys(TYPES).filter(t => typeLine.includes(t)).map(t => TYPES[t]).join(' ') || typeLine,
      cmc: c.cmc ?? 0
    };
  }

  const same = (a, b) => a.id === b.id && a.foil === b.foil;

  function add(card) {
    const rec = toRecord(card, $('#foil').checked);
    let entry = cards.find(c => same(c, rec));
    if (entry) entry.qty++; else cards.push(entry = rec);
    save(); showLast(entry, picture(card));
    navigator.vibrate?.(80);
  }

  function change(entry, delta) {
    entry.qty += delta;
    if (entry.qty <= 0) cards = cards.filter(c => c !== entry);
    save();
  }

  function showLast(entry, src) {
    const box = $('#last');
    box.replaceChildren();
    if (!entry || entry.qty <= 0) return;
    const img = el('img'); img.alt = ''; if (src) img.src = src; else img.hidden = true;
    const info = el('div', `✓ ${entry.name}${entry.foil ? ' ★' : ''} `);
    info.append(el('small', `${entry.set} ${entry.number} · ${entry.lang} · tienes ${entry.qty}`));
    const controls = el('div');
    controls.append(
      button('−1', () => { change(entry, -1); showLast(entry, src); }),
      button('+1', () => { change(entry, 1); showLast(entry, src); }));
    box.append(img, info, controls);
  }

  let results = [], asking = false, lastSet = '';
  const picture = c => (c.image_uris || c.card_faces?.[0]?.image_uris)?.small || '';

  // `pending`: viene del escáner, que espera hasta que se elija u omita
  function showResults(list, pending = false) {
    results = list; asking = pending && list.length > 0;
    $('#narrow').value = '';
    $('#narrow').hidden = list.length < 8;
    $('#skip').hidden = !asking;
    drawResults();
    if (list.length) $('#status').scrollIntoView({ block: 'start', behavior: 'smooth' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function drawResults() {
    const words = normalize($('#narrow').value).split(' ');
    const shown = results.filter(c => {
      const text = normalize(`${c.set} ${c.set_name} ${c.collector_number} ${c.lang} ${c.released_at || ''} ${c.printed_name || c.name}`);
      return words.every(w => text.includes(w));
    }).slice(0, 60);
    $('#results').replaceChildren(...shown.map(c => {
      const li = el('li'), b = button('', () => {
        lastSet = c.set; showResults([]); add(c);
        if (scanning) status('✓ Añadida. Pon la siguiente carta.');
      });
      const img = el('img'); img.loading = 'lazy'; img.alt = ''; img.crossOrigin = 'anonymous'; img.src = picture(c);
      const info = el('span', (c.printed_name || c.name) + ' ');
      info.append(el('small', `${c.set_name} (${c.set.toUpperCase()} ${c.collector_number}) · ${c.lang}${c.released_at ? ' · ' + c.released_at.slice(0, 4) : ''}`));
      b.append(img, info); li.append(b);
      return li;
    }));
  }

  $('#skip').onclick = () => { showResults([]); status('Omitida. Pon la siguiente carta.'); };
  $('#narrow').oninput = drawResults;

  // --- Cámara y OCR ---
  const video = $('video');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const ZONES = {
    code: { x: .03, y: .915, w: .5, h: .07 },
    title: { x: .055, y: .038, w: .7, h: .068 },
    titleNew: { x: .06, y: .048, w: .7, h: .057 }, // marco moderno
    titleOld: { x: .055, y: .045, w: .7, h: .048 }, // marco antiguo (hasta 2003)
    footer: { x: .05, y: .9, w: .9, h: .08 }
  };

  async function getWorker() {
    if (!worker) {
      const base = new URL('vendor/', location.href).href;
      worker = await Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base.slice(0, -1) });
    }
    return worker;
  }

  function toCanvas(z) {
    const c = document.createElement('canvas');
    c.width = z.width; c.height = z.height;
    c.getContext('2d').putImageData(new ImageData(z.data, z.width, z.height), 0, 0);
    return c;
  }

  const TITLES = [['titleNew', 'bw'], ['title', 'bw'], ['titleOld', 'light'], ['titleNew', 'gray'], ['titleOld', 'dark'], ['title', 'gray']];

  async function read(shot, quad, name, mode) {
    const w = await getWorker();
    await w.setParameters({ tessedit_pageseg_mode: name.startsWith('title') ? '7' : '6' });
    const width = { code: 800, footer: 1400 }[name] || 900;
    return (await w.recognize(toCanvas(zone(shot, quad, ZONES[name], width, mode)))).data.text.trim();
  }

  // Foto de la parte visible del vídeo, con la guía en sus mismos píxeles
  const full = document.createElement('canvas'), small = document.createElement('canvas');
  function capture() {
    const v = video.getBoundingClientRect(), f = $('#frame').getBoundingClientRect();
    const k = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
    const sw = v.width / k, sh = v.height / k, sx = (video.videoWidth - sw) / 2, sy = (video.videoHeight - sh) / 2;
    const scale = Math.min(1, 1500 / sw);
    full.width = Math.round(sw * scale); full.height = Math.round(sh * scale);
    small.width = 360; small.height = Math.round(360 * sh / sw);
    const grab = c => {
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
      return g.getImageData(0, 0, c.width, c.height);
    };
    const shot = grab(full), mini = grab(small);
    const rect = W => { const r = W / v.width; return { x: (f.left - v.left) * r, y: (f.top - v.top) * r, w: f.width * r, h: f.height * r }; };
    const quads = findCard(mini, rect(small.width)).map(q => q.map(([x, y]) => [(x + .5) * full.width / small.width, (y + .5) * full.height / small.height]));
    const g = rect(full.width);
    return { shot, quads, guide: [[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]] };
  }

  function outline(quad, ok) {
    const svg = $('#outline');
    svg.setAttribute('viewBox', `0 0 ${full.width} ${full.height}`);
    svg.classList.toggle('ok', !!ok);
    svg.firstElementChild.setAttribute('points', quad ? quad.map(p => p.join(',')).join(' ') : '');
  }

  // Miniatura, para saber si se ha cambiado de carta
  const thumb = document.createElement('canvas');
  thumb.width = 16; thumb.height = 22;
  function snapshot() {
    const g = thumb.getContext('2d', { willReadFrequently: true });
    const h = video.videoHeight * .8, w = Math.min(video.videoWidth, h * 16 / 22);
    g.drawImage(video, (video.videoWidth - w) / 2, video.videoHeight * .1, w, h, 0, 0, 16, 22);
    const d = g.getImageData(0, 0, 16, 22).data;
    return Array.from({ length: 352 }, (_, i) => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]);
  }
  const difference = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / (a.length * 3);

  let audio = null;
  function beep(freq) {
    if (!audio || !$('#sound').checked) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.setValueAtTime(.2, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .15);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + .15);
  }

  // Un dígito mal leído daría otra carta: el nombre tiene que coincidir. En alfabetos no latinos no se puede leer.
  const printed = c => [c.printed_name || c.card_faces?.[0]?.printed_name || c.card_faces?.[0]?.name || c.name, c.printed_name || c.name];
  const nameScore = (title, c) => Math.max(...printed(c).map(n => similarity(title, n)));
  const unreadable = c => ['ja', 'ko', 'ru', 'zhs', 'zht'].includes(c.lang);

  // Impresiones que llevan ese nombre impreso (el idioma sale del propio nombre)
  async function printsOf(title) {
    const best = every => {
      // Sin nombre impreso en Scryfall no se sabe qué pone la carta: solo vale para las inglesas
      const list = every.filter(c => c.lang === 'en' || c.printed_name || c.card_faces?.[0]?.printed_name);
      // «50★» es la versión foil de la 50
      const star = c => c.collector_number.includes('★');
      const plain = $('#foil').checked ? list : list.filter(c => !star(c));
      const scored = (plain.length ? plain : list).map(c => ({ c, s: nameScore(title, c) }));
      const top = Math.max(0, ...scored.map(x => x.s));
      return top < .7 ? [] : scored.filter(x => x.s >= top - .001).map(x => x.c);
    };
    const all = expr => find(`${expr} game:paper`);
    let list = best(await all(`"${title}"`));
    if (!list.length) {
      const near = await get('/cards/named?fuzzy=' + encodeURIComponent(title));
      if (near && similarity(title, near.name) >= .7) list = best(await all(`!"${near.name}"`));
    }
    for (const w of title.split(/\s+/).filter(w => w.length > 4).sort((a, b) => b.length - a.length).slice(0, 2)) {
      if (list.length) break;
      list = best(await all(w));
    }
    return list;
  }

  // Ordena por parecido con la foto: distingue ilustración, marco y borde de cada edición
  async function byLooks(list, shot, quad, year) {
    const W = 32, H = 44, norm = v => {
      const m = v.reduce((a, b) => a + b, 0) / v.length, d = v.map(x => x - m), n = Math.hypot(...d) || 1;
      return d.map(x => x / n);
    };
    const pixels = src => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      return norm(Array.from({ length: W * H }, (_, i) => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]));
    };
    const map = unitTo(quad), mine = [];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let sum = 0; // media de 9 puntos por celda
      for (const a of [.2, .5, .8]) for (const b of [.2, .5, .8]) {
        const [x, y] = map((i + a) / W, (j + b) / H);
        const k = (Math.min(shot.height - 1, Math.max(0, Math.round(y))) * shot.width + Math.min(shot.width - 1, Math.max(0, Math.round(x)))) * 4;
        sum += shot.data[k] + shot.data[k + 1] + shot.data[k + 2];
      }
      mine.push(sum);
    }
    const me = norm(mine), looks = new Map();
    await Promise.race([wait(3000), Promise.all(list.slice(0, 60).map(async c => {
      try {
        const img = new Image(); img.crossOrigin = 'anonymous'; img.src = picture(c); await img.decode();
        const p = pixels(img); looks.set(c, p.reduce((n, v, i) => n + v * me[i], 0));
      } catch { /* sin imagen: queda al final */ }
    }))]);
    // El año del copyright al pie coincide con el de la edición, o casi
    const near = c => { const d = year ? Math.abs(+(c.released_at || '').slice(0, 4) - year) : 9; return d === 0 ? .5 : d === 1 ? .25 : 0; };
    const score = c => (looks.get(c) ?? 0) + near(c) + (c.set === lastSet ? .03 : 0);
    return [...list].sort((a, b) => score(b) - score(a));
  }

  let attempt = 0, mismatch = null, force = false;
  let added = null; // imagen de la última carta resuelta; hasta que cambie no se cuenta otra

  function done(card, before, quad) {
    add(card); beep(880); outline(quad, true);
    added = before; attempt = 0; mismatch = null;
    status('✓ Añadida. Pon la siguiente carta.');
  }

  function ask(list, before, text) {
    beep(440); added = before; attempt = 0; mismatch = null;
    showResults(list, true); status(text);
  }

  // Identifica por el nombre y, si puede, la edición por el pie de la carta. Devuelve si quedó resuelta.
  let variant = 0;
  async function byTitle(shot, quad, before) {
    const title = (await read(shot, quad, ...TITLES[variant++ % TITLES.length]))
      .replace(/[^\p{L}\p{N}',\- ]+/gu, ' ').trim().replace(/^(\S{1}\s+)+/, '').replace(/(\s+\S{1,2})+$/, '').trim();
    if (normalize(title).replace(/ /g, '').length < 4) return false;
    status('Leyendo: ' + title);
    const list = await printsOf(title);
    if (!list.length) return false;
    force = false;
    if (list.length === 1) { done(list[0], before, quad); return true; }
    // Desde 1998 muchas cartas llevan «número/total» al pie: basta para saber la edición
    let text = '', exact = [];
    for (const mode of ['dark', 'gray', 'bw', 'light']) {
      text += await read(shot, quad, 'footer', mode) + '\n';
      exact = list.filter(c => new RegExp(`(^|\\D)0*${c.collector_number.replace(/\W/g, '')}\\s*[/71]\\s*\\d{3}(\\D|$)`, 'm').test(text));
      if (exact.length === 1) { done(exact[0], before, quad); return true; }
    }
    const year = Math.max(0, ...[...text.matchAll(/(?:19|20)\d\d/g)].map(m => +m[0]).filter(y => y >= 1993 && y <= new Date().getFullYear()));
    ask(await byLooks(exact.length ? exact : list, shot, quad, year), before, `«${printed(list[0])[1]}»: toca tu edición.`);
    return true;
  }

  async function scanOnce() {
    const before = snapshot();
    if (added) { if (difference(added, before) > 18) { added = null; outline(null); } else if (!force) return; }
    const { shot, quads, guide } = capture();
    // Cada intento prueba otra opción de recorte y de contraste
    const options = [...quads, guide], quad = options[attempt % 2 ? (attempt >> 1) % options.length : 0], mode = attempt % 2 ? 'gray' : 'bw';
    outline(quads[0]);
    const hit = parseCollector(await read(shot, quad, 'code', mode), await loadSets());
    const card = hit && await byCode(hit.set, hit.number, hit.lang);
    if (card) {
      if (unreadable(card)) return done(card, before, quad);
      for (const m of ['gray', 'bw', 'light']) if (nameScore(await read(shot, quad, m === 'light' ? 'titleOld' : 'title', m), card) >= .4) return done(card, before, quad);
      mismatch = card;
    }
    attempt++;
    if ((attempt > 2 && quads.length) || force) {
      for (let i = 0; i < 2; i++) if (await byTitle(shot, quad, before)) return;
    }
    if (mismatch && attempt > 7) return ask([mismatch], before, 'No estoy seguro de esta. ¿Es la correcta?');
    status(!quads.length ? 'Acerca una carta al marco.' : attempt > 8 ? 'No consigo leerla. Evita reflejos o acércala un poco.' : 'Leyendo la carta…');
  }

  async function tick() {
    if (!scanning) return;
    // Con una elección pendiente se espera, para no perder ninguna carta
    if (!busy && !asking && !$('#scan').hidden && video.videoWidth && !document.hidden) {
      busy = true;
      try { await scanOnce(); } catch (e) { status('Error: ' + e.message); await wait(1000); }
      busy = false;
    }
    setTimeout(tick, 120);
  }

  let lock = null;
  const keepAwake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* no disponible */ } };
  document.addEventListener('visibilitychange', () => { if (scanning && !document.hidden) keepAwake(); });

  $('#start').onclick = async () => {
    if (scanning) {
      scanning = false;
      video.srcObject.getTracks().forEach(t => t.stop());
      lock?.release().catch(() => {}); outline(null);
      $('#start').textContent = 'Iniciar cámara'; $('#byName').disabled = true; $('#torch').hidden = true;
      return status('Cámara parada.');
    }
    $('#start').disabled = true;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      audio = audio || (Audio && new Audio()); audio?.resume();
      status('Preparando…');
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1920 } } });
      await video.play();
      await getWorker();
      const track = video.srcObject.getVideoTracks()[0], can = track.getCapabilities?.() || {};
      if (can.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      let light = false;
      $('#torch').hidden = !can.torch;
      $('#torch').onclick = () => track.applyConstraints({ advanced: [{ torch: light = !light }] });
      scanning = true; added = null; attempt = 0; mismatch = null;
      keepAwake();
      $('#start').textContent = 'Parar cámara'; $('#byName').disabled = false;
      status('Pon una carta dentro del marco.');
      tick();
    } catch (e) {
      video.srcObject?.getTracks().forEach(t => t.stop());
      status('No se pudo iniciar la cámara: ' + e.message);
    }
    $('#start').disabled = false;
  };

  $('#byName').onclick = () => { showResults([]); added = null; force = true; status('Leyendo el nombre…'); };

  $('#manual').onsubmit = async e => {
    e.preventDefault();
    const text = $('#query').value.trim();
    try {
      status('Buscando…');
      const code = text.match(/^([a-z0-9]{3,5})\s+(\d+[a-z]?)$/i);
      const exact = code && (await loadSets()).has(code[1].toLowerCase()) && await byCode(code[1].toLowerCase(), code[2]);
      const list = exact ? [exact] : await search(text);
      showResults(list);
      status(list.length ? '' : 'Sin resultados.');
    } catch (err) { status('Error: ' + err.message); }
  };

  // --- Tabla ---
  function options(select, values) {
    const current = select.value, first = select.options[0];
    select.replaceChildren(first, ...[...new Set(values)].sort().map(v => new Option(v, v)));
    select.value = current;
    if (select.selectedIndex < 0) select.value = '';
  }

  function render() {
    options($('#fColor'), cards.map(c => c.color));
    options($('#fType'), cards.map(c => c.type));
    options($('#fSet'), cards.map(c => c.set));
    const q = normalize($('#search').value), color = $('#fColor').value, type = $('#fType').value, set = $('#fSet').value;
    const rows = cards.filter(c => (!color || c.color === color) && (!type || c.type === type) && (!set || c.set === set) &&
      (!q || normalize(`${c.name} ${c.english} ${c.type}`).includes(q)))
      .sort((a, b) => sortDir * String(a[sortBy]).localeCompare(String(b[sortBy]), 'es', { numeric: true }));
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(Math.max(page, 0), pages - 1);
    $('#count').textContent = `${rows.reduce((n, c) => n + c.qty, 0)} cartas, ${rows.length} distintas`;
    $('#page').textContent = `${page + 1} / ${pages}`;
    $('tbody').replaceChildren(...rows.slice(page * PAGE, (page + 1) * PAGE).map(c => {
      const tr = el('tr'), qty = el('td');
      qty.append(button('−', () => { change(c, -1); render(); }), ` ${c.qty} `, button('+', () => { change(c, 1); render(); }));
      const name = el('td', c.name + (c.foil ? ' ★' : ''));
      if (c.name !== c.english) name.append(el('br'), el('small', c.english));
      const edition = el('td', c.set); edition.title = c.setName;
      tr.append(qty, name, edition, ...[c.number, c.lang, c.color, c.type, c.cmc].map(v => el('td', v)));
      return tr;
    }));
  }

  document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
    document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x === b));
    for (const id of ['scan', 'list']) $('#' + id).hidden = id !== b.dataset.tab;
    if (b.dataset.tab === 'list') render();
  });
  document.querySelectorAll('th').forEach(th => th.onclick = () => {
    sortDir = sortBy === th.dataset.sort ? -sortDir : 1; sortBy = th.dataset.sort; render();
  });
  for (const id of ['#search', '#fColor', '#fType', '#fSet']) $(id).oninput = () => { page = 0; render(); };
  $('#prev').onclick = () => { page--; render(); };
  $('#next').onclick = () => { page++; render(); };

  function download(name, text, type) {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('#csv').onclick = () => {
    const cols = { qty: 'Cantidad', name: 'Nombre', english: 'Nombre en inglés', set: 'Edición', setName: 'Nombre de la edición', number: 'Número', lang: 'Idioma', foil: 'Foil', color: 'Color', type: 'Tipo', cmc: 'Coste' };
    const rows = cards.map(c => Object.keys(cols).map(k => csvCell(k === 'foil' ? (c.foil ? 'sí' : 'no') : c[k])).join(';'));
    download('coleccion-magic.csv', '\ufeff' + [Object.values(cols).join(';'), ...rows].join('\r\n'), 'text/csv');
  };
  $('#backup').onclick = () => download('coleccion-magic.json', JSON.stringify(cards), 'application/json');
  $('#restore').onchange = async e => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(data) || !data.every(c => c && typeof c.id === 'string' && typeof c.name === 'string' && Number.isInteger(c.qty) && c.qty > 0)) throw new Error('formato no válido');
      if (confirm(`Se sustituirá la colección actual por la copia (${data.length} entradas). ¿Continuar?`)) { cards = data; save(); render(); }
    } catch (err) { alert('No se pudo restaurar: ' + err.message); }
    e.target.value = '';
  };

  navigator.serviceWorker?.register('sw.js').catch(() => {});
  navigator.storage?.persist?.();
  save();
})();
