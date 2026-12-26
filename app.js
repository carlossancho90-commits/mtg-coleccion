(() => {
  const { normalize, parseCollector, similarity, csvCell } = Parse;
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
  function get(path) {
    const run = queue.then(async () => {
      const r = await fetch(API + path, { headers: { Accept: 'application/json' } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('Scryfall respondió ' + r.status);
      return r.json();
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

  async function search(text) {
    const q = normalize(text).length ? text.replace(/["\\]/g, ' ').trim() : '';
    if (!q) return [];
    const find = async expr => {
      let res = await get('/cards/search?unique=prints&include_multilingual=true&order=released&q=' + encodeURIComponent(expr));
      const all = res?.data || [];
      for (let i = 1; i < 6 && res?.has_more; i++) {
        res = await get(res.next_page.slice(API.length));
        all.push(...(res?.data || []));
      }
      return all;
    };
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
    save(); showLast(entry);
    navigator.vibrate?.(80);
  }

  function change(entry, delta) {
    entry.qty += delta;
    if (entry.qty <= 0) cards = cards.filter(c => c !== entry);
    save();
  }

  function showLast(entry) {
    const box = $('#last');
    box.replaceChildren();
    if (!entry || entry.qty <= 0) return;
    const info = el('div', `✓ ${entry.name}${entry.foil ? ' ★' : ''} `);
    info.append(el('small', `${entry.set} ${entry.number} · ${entry.lang} · tienes ${entry.qty}`));
    const controls = el('div');
    controls.append(
      button('−1', () => { change(entry, -1); showLast(entry); }),
      button('+1', () => { change(entry, 1); showLast(entry); }));
    box.append(info, controls);
  }

  let results = [];
  function showResults(list) {
    results = list;
    $('#narrow').value = '';
    $('#narrow').hidden = list.length < 8;
    drawResults();
  }

  function drawResults() {
    const words = normalize($('#narrow').value).split(' ');
    const shown = results.filter(c => {
      const text = normalize(`${c.set} ${c.set_name} ${c.collector_number} ${c.lang} ${c.printed_name || c.name}`);
      return words.every(w => text.includes(w));
    }).slice(0, 40);
    $('#results').replaceChildren(...shown.map(c => {
      const li = el('li');
      const info = el('div', (c.printed_name || c.name) + ' ');
      info.append(el('small', `${c.set_name} (${c.set.toUpperCase()} ${c.collector_number}) · ${c.lang}`));
      li.append(info, button('Añadir', () => { add(c); showResults([]); }));
      return li;
    }));
  }

  $('#narrow').oninput = drawResults;

  // --- Cámara y OCR ---
  const video = $('video');

  async function getWorker() {
    if (!worker) {
      const base = new URL('vendor/', location.href).href;
      worker = await Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base.slice(0, -1) });
    }
    return worker;
  }

  // Posición del marco dentro del vídeo real (el vídeo se muestra recortado)
  function frameRect() {
    const v = video.getBoundingClientRect(), f = $('#frame').getBoundingClientRect();
    const k = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
    const offX = (video.videoWidth * k - v.width) / 2, offY = (video.videoHeight * k - v.height) / 2;
    return { x: (f.left - v.left + offX) / k, y: (f.top - v.top + offY) / k, w: f.width / k, h: f.height / k };
  }

  // Recorta una zona de la carta, la amplía y la deja en blanco y negro con texto oscuro
  function crop(x, y, w, h, width) {
    const r = frameRect(), c = document.createElement('canvas');
    c.width = width; c.height = Math.round(width * (h * r.h) / (w * r.w));
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, r.x + x * r.w, r.y + y * r.h, w * r.w, h * r.h, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
    const hist = new Array(256).fill(0);
    for (let i = 0; i < d.length; i += 4) hist[d[i] = Math.round(.3 * d[i] + .6 * d[i + 1] + .1 * d[i + 2])]++;
    // Umbral de Otsu
    const total = d.length / 4;
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let n = 0, s = 0, best = 0, th = 128;
    for (let t = 0; t < 256; t++) {
      n += hist[t]; s += t * hist[t];
      if (!n || n === total) continue;
      const between = n * (total - n) * (s / n - (sum - s) / (total - n)) ** 2;
      if (between > best) { best = between; th = t; }
    }
    let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] <= th) dark++;
    const invert = dark > total / 2;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = (d[i] > th) !== invert ? 255 : 0;
    g.putImageData(img, 0, 0);
    return c;
  }

  const readCode = async () => (await (await getWorker()).recognize(crop(.03, .905, .5, .085, 800))).data.text;
  const readTitle = async () => (await (await getWorker()).recognize(crop(.05, .04, .75, .075, 900))).data.text.trim();

  // Segunda comprobación: un dígito mal leído daría otra carta. En alfabetos no latinos no se puede leer.
  async function nameMatches(card) {
    if (['ja', 'ko', 'ru', 'zhs', 'zht'].includes(card.lang)) return true;
    const title = await readTitle(), face = card.card_faces?.[0] || {};
    return [card.printed_name, face.printed_name, face.name, card.name].some(n => n && similarity(title, n) >= .4);
  }

  // Miniatura del marco, para saber si se ha cambiado de carta
  const thumb = document.createElement('canvas');
  thumb.width = 16; thumb.height = 22;
  function snapshot() {
    const r = frameRect(), g = thumb.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, r.x, r.y, r.w, r.h, 0, 0, 16, 22);
    const d = g.getImageData(0, 0, 16, 22).data;
    return Array.from({ length: 352 }, (_, i) => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]);
  }
  const difference = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / (a.length * 3);

  let added = null; // imagen de la última carta añadida; hasta que cambie no se cuenta otra
  async function tick() {
    if (!scanning) return;
    if (!busy && !$('#scan').hidden && video.videoWidth && !document.hidden) {
      busy = true;
      try {
        if (added && difference(added, snapshot()) > 18) added = null;
        if (!added) {
          const before = snapshot();
          const hit = parseCollector(await readCode(), await loadSets());
          if (hit) {
            const card = await byCode(hit.set, hit.number, hit.lang);
            if (card) {
              added = before;
              if (await nameMatches(card)) { add(card); status('Añadida. Pon la siguiente carta.'); }
              else { showResults([card]); status('El nombre no coincide claramente. Comprueba y pulsa «Añadir».'); }
            }
          } else status('Buscando el código… (en cartas antiguas, pulsa «Leer nombre»)');
        }
      } catch (e) { status('Error: ' + e.message); }
      busy = false;
    }
    setTimeout(tick, 300);
  }

  $('#start').onclick = async () => {
    if (scanning) {
      scanning = false;
      video.srcObject.getTracks().forEach(t => t.stop());
      $('#start').textContent = 'Iniciar cámara'; $('#byName').disabled = true; $('#torch').hidden = true;
      return status('Cámara parada.');
    }
    $('#start').disabled = true;
    try {
      status('Preparando…');
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1440 } } });
      await video.play();
      await getWorker();
      const track = video.srcObject.getVideoTracks()[0];
      let light = false;
      $('#torch').hidden = !track.getCapabilities?.().torch;
      $('#torch').onclick = () => track.applyConstraints({ advanced: [{ torch: light = !light }] });
      scanning = true; added = null;
      $('#start').textContent = 'Parar cámara'; $('#byName').disabled = false;
      status('Encaja la carta en el marco.');
      tick();
    } catch (e) {
      video.srcObject?.getTracks().forEach(t => t.stop());
      status('No se pudo iniciar la cámara: ' + e.message);
    }
    $('#start').disabled = false;
  };

  $('#byName').onclick = async () => {
    $('#byName').disabled = true;
    scanning = false;
    try {
      while (busy) await new Promise(r => setTimeout(r, 100));
      status('Leyendo el nombre…');
      const title = await readTitle();
      $('#query').value = title;
      const list = await search(title);
      showResults(list);
      status(list.length ? 'Elige tu edición.' : 'Sin resultados. Corrige el nombre y pulsa «Buscar».');
    } catch (e) { status('Error: ' + e.message); }
    added = snapshot();
    scanning = true; $('#byName').disabled = false;
    tick();
  };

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
