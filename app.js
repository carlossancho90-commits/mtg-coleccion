(() => {
  const { normalize, parseCollector, similarity, csvCell } = Parse;
  const { clean, findCard, zone, unitTo, outset, isInner } = Detect;
  const $ = s => document.querySelector(s);
  const API = 'https://api.scryfall.com';
  const KEY = 'mtg-coleccion-v1', DECKS = 'mtg-barajas-v1', TARGET = 'mtg-baraja-activa';
  const COLORS = { W: 'Blanco', U: 'Azul', B: 'Negro', R: 'Rojo', G: 'Verde' };
  const TYPES = { Creature: 'Criatura', Instant: 'Instantáneo', Sorcery: 'Conjuro', Artifact: 'Artefacto', Enchantment: 'Encantamiento', Planeswalker: 'Planeswalker', Land: 'Tierra', Battle: 'Batalla' };
  const PAGE = 100;

  let cloud = null;
  let cards = JSON.parse(localStorage.getItem(KEY) || '[]');
  let decks = JSON.parse(localStorage.getItem(DECKS) || '[]'); // [{ id, name, commander }]; cada carta guarda sus copias en c.decks = { id: n }
  let sets = null, workers = null, names = null, scanning = false, busy = false, page = 0, sortBy = 'name', sortDir = 1;

  const status = t => { $('#status').textContent = t; };
  const el = (tag, text) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; return e; };
  const button = (text, fn) => { const b = el('button', text); b.type = 'button'; b.onclick = fn; return b; };

  function save() {
    try { localStorage.setItem(DECKS, JSON.stringify(decks)); localStorage.setItem(KEY, JSON.stringify(cards)); }
    catch { alert('No queda espacio en el navegador. Guarda una copia ahora.'); }
    deckSelects(); deckBar(); cloud?.changed();
    $('#total').textContent = cards.reduce((n, c) => n + c.qty, 0);
  }

  // --- Scryfall (con pausa entre peticiones, como piden sus normas) ---
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let queue = Promise.resolve(), pausedUntil = 0;
  const seen = new Map(); // respuestas ya recibidas: repetir una lectura no repite la consulta
  const flying = new Map();
  function get(path) {
    if (seen.has(path)) return Promise.resolve(seen.get(path));
    if (!flying.has(path)) flying.set(path, request(path).finally(() => flying.delete(path)));
    return flying.get(path);
  }

  function request(path) {
    const slow = /^\/cards\/(search|named)/.test(path); // las búsquedas admiten 2 por segundo; el resto, 10
    const run = queue.then(async () => {
      if (Date.now() < pausedUntil) throw new Error('Scryfall pide esperar unos segundos');
      const r = await fetch(API + path, { headers: { Accept: 'application/json' } });
      const remember = v => { if (seen.size > 300) seen.clear(); seen.set(path, v); return v; };
      if (r.status === 404) return remember(null);
      if (r.status === 429) pausedUntil = Date.now() + 30000;
      if (!r.ok) throw new Error('Scryfall respondió ' + r.status);
      return remember(await r.json());
    });
    queue = queue.then(() => wait(slow ? 500 : 100)); // salen espaciadas, sin esperar a que vuelva la anterior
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

  async function find(expr, pages = 6) {
    let res = await get('/cards/search?unique=prints&include_multilingual=true&order=released&q=' + encodeURIComponent(expr));
    const all = [...(res?.data || [])];
    for (let i = 1; i < pages && res?.has_more; i++) {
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

  // --- Barajas ---
  const LOOSE = '-'; // copias que no están en ninguna baraja
  const inDecks = c => Object.values(c.decks || {}).reduce((n, v) => n + v, 0);
  const REVIEW = '?'; // lecturas dudosas sin confirmar
  const copies = (c, deck) => !deck ? c.qty : deck === REVIEW ? (c.doubt ? c.qty : 0) : deck === LOOSE ? c.qty - inDecks(c) : c.decks?.[deck] || 0;
  const deckTotal = deck => cards.reduce((n, c) => n + copies(c, deck), 0);
  const deckNames = c => decks.filter(d => copies(c, d.id)).map(d => d.name + (copies(c, d.id) > 1 ? ' ×' + copies(c, d.id) : ''));
  const target = () => decks.some(d => d.id === $('#target').value) ? $('#target').value : LOOSE;

  function put(c, deck, delta) {
    if (deck === LOOSE || deck === REVIEW || !deck) return;
    const n = copies(c, deck) + delta;
    c.decks = { ...c.decks };
    if (n > 0) c.decks[deck] = n; else delete c.decks[deck];
  }

  // Pasa `n` copias de una baraja (o de las sueltas) a otra
  function moveCopies(c, from, to, n = copies(c, from)) {
    n = Math.min(n, copies(c, from));
    put(c, from, -n); put(c, to, n);
  }

  function createDeck(name) {
    const deck = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name.trim() };
    decks.push(deck);
    return deck;
  }

  function deckSelects() {
    const fill = (select, first) => {
      const current = select.value;
      select.replaceChildren(...first.map(([v, t]) => new Option(t, v)), ...decks.map(d => new Option(d.name, d.id)));
      select.value = current;
      if (select.selectedIndex < 0) select.selectedIndex = 0;
    };
    fill($('#target'), [[LOOSE, 'Sin baraja']]);
    fill($('#fDeck'), [['', 'Todas las barajas'], [LOOSE, 'Sin baraja'], ...(cards.some(c => c.doubt) || $('#fDeck').value === REVIEW ? [[REVIEW, '⚠ Por revisar']] : [])]);
    fill($('#moveTo'), [[LOOSE, 'Sin baraja']]);
  }

  // Tierras básicas anotadas a mano: cuentan para la baraja, no para la colección
  const BASICS = { W: 'Llanura', U: 'Isla', B: 'Pantano', R: 'Montaña', G: 'Bosque', C: 'Yermo' };
  const basics = d => Object.keys(BASICS).reduce((n, k) => n + (d.basics?.[k] || 0), 0);

  // `next`: se está terminando de escanear la baraja y se ofrece pasar a otra
  function editBasics(d, next) {
    const box = $('#assign'), sum = el('p'), close = button(next ? 'Siguiente baraja' : 'Listo', () => { box.close(); if (next) startDeck(); });
    const show = () => {
      const scanned = deckTotal(d.id), all = scanned + basics(d);
      sum.textContent = `${scanned} escaneadas + ${basics(d)} básicas = ${all}.` + (all < 100 ? ` Para una baraja de Commander (100) faltan ${100 - all}.` : '');
    };
    close.className = 'primary';
    box.replaceChildren(el('h3', next ? 'Baraja terminada' : 'Tierras básicas sin escanear'), el('small', d.name + (next ? ': anota las tierras básicas que no has escaneado' : '')), ...Object.entries(BASICS).map(([k, name]) => {
      const line = el('label'), input = el('input'); line.className = 'line';
      input.type = 'number'; input.min = 0; input.max = 99; input.inputMode = 'numeric'; input.placeholder = '0'; input.value = d.basics?.[k] || '';
      input.oninput = () => {
        d.basics = { ...d.basics, [k]: Math.min(99, Math.max(0, parseInt(input.value, 10) || 0)) };
        save(); show();
      };
      line.append(el('span', name), input);
      return line;
    }), sum, close);
    if (next) {
      const row = el('div'); row.className = 'row';
      row.append(button('No hay más', () => { box.close(); setTarget(LOOSE); }), button('Seguir con esta', () => box.close()));
      box.append(row);
    }
    show(); box.showModal();
  }

  // --- Escanear baraja a baraja: primero el comandante, luego el resto ---
  const NEW = 'Baraja nueva';
  let warning = '';

  function setTarget(id) {
    $('#target').value = id; localStorage.setItem(TARGET, target());
    warning = ''; showLast(null); deckBar();
  }

  function startDeck() {
    // Una baraja empezada y aún vacía se aprovecha
    const deck = decks.find(d => d.waiting && !deckTotal(d.id)) || Object.assign(createDeck(NEW), { waiting: true });
    save(); setTarget(deck.id); openTab('scan');
  }

  function deckBar() {
    const d = decks.find(x => x.id === target()), n = d ? deckTotal(d.id) : 0, all = d ? n + basics(d) : 0;
    if (d && scanning) learnIdentity(d);
    $('#deckState').textContent = warning || (!d ? '' : d.waiting ? '👑 Escanea primero el comandante' :
      d.commander ? `${all} de 100 cartas${all === 100 ? ' ✓ Completa' : all > 100 ? ': sobran ' + (all - 100) : ''}${basics(d) ? ` (${basics(d)} básicas)` : ''}` : plural(all));
    $('#deckState').classList.toggle('warn', !!warning);
    $('#endDeck').hidden = !d; $('#startDeck').hidden = !!d?.waiting;
    $('#endDeck').textContent = d?.waiting && !n ? 'Cancelar' : 'Terminar baraja y pasar a la siguiente';
  }

  const FEMALE = { W: 'blanca', U: 'azul', B: 'negra', R: 'roja', G: 'verde' };

  // Colores que admite la baraja: los del comandante, contando los de su texto. Se consultan una vez y se guardan.
  async function learnIdentity(d) {
    if (!d?.commander || d.identityOf === d.commander) return;
    const wanted = d.commander, card = await get('/cards/' + encodeURIComponent(wanted.replace('*', ''))).catch(() => null);
    if (!card?.color_identity || d.commander !== wanted) return;
    d.identity = card.color_identity.join(''); d.identityOf = wanted; save();
  }

  // Se acaba de añadir `entry` a la baraja `d`
  function placed(entry, card, d) {
    warning = '';
    const outside = d.identity && (card.colors || []).filter(c => !d.identity.includes(c));
    if (d.waiting) {
      if (/Legendary/.test(card.type_line || '') || confirm(`«${entry.name}» no es legendaria. ¿Es el comandante de la baraja?`)) {
        d.commander = cardKey(entry); delete d.waiting;
        if (d.name === NEW) { d.name = entry.name; d.auto = true; }
      }
    } else if (outside?.length) {
      warning = `⚠ «${entry.name}» es ${outside.map(c => FEMALE[c]).join(' y ')} y no cabe en esta baraja. ¿Se ha leído bien? Si no, pulsa −1.`;
      entry.doubt = true;
    } else if (d.commander && !/Basic/.test(card.type_line || '')) {
      const n = cards.filter(c => c.english === entry.english).reduce((sum, c) => sum + copies(c, d.id), 0);
      if (n > 1) warning = `⚠ «${entry.name}» ya estaba en esta baraja. Si se ha leído dos veces, pulsa −1.`;
    }
  }

  const isLegend = c => /Legendary.*Creature/.test(names?.type(c.english) || '');

  // Baraja sin comandante que se llama como una de sus criaturas legendarias: es ella
  function guessCommanders() {
    if (!names) return;
    let changed = false;
    for (const d of decks) {
      if (d.commander || d.waiting || d.manual) continue;
      const words = normalize(d.name).split(' ').filter(w => w.length > 3);
      const fits = cards.filter(c => copies(c, d.id) && isLegend(c) &&
        [c.name, c.english].some(x => words.includes(normalize(x.split(/[ ,]/)[0]))));
      if (new Set(fits.map(c => c.english)).size === 1) { d.commander = cardKey(fits[0]); changed = true; }
    }
    if (changed) save();
  }

  function chooseCommander(d) {
    const box = $('#assign'), inside = cards.filter(c => copies(c, d.id)), legends = inside.filter(isLegend);
    const choose = c => { d.commander = c && cardKey(c); d.manual = true; delete d.waiting; save(); box.close(); };
    const list = [...(legends.length ? legends : names ? [] : inside)].sort((x, y) => x.name.localeCompare(y.name, 'es'));
    box.replaceChildren(el('h3', 'Comandante de ' + d.name), ...list.map(c => {
      const line = el('div'); line.className = 'line';
      line.append(el('span', (d.commander === cardKey(c) ? '👑 ' : '') + c.name), button('Elegir', () => choose(c)));
      return line;
    }), el('p', (list.length ? '¿No sale? ' : 'No hay criaturas legendarias en esta baraja. ') + 'Añade antes el comandante con «Añadir cartas». Si no es una criatura legendaria, márcalo desde «Ver», tocando su columna «Baraja».'));
    const row = el('div'); row.className = 'row';
    if (d.commander) row.append(button('Quitar comandante', () => choose(null)));
    row.append(button('Cerrar', () => box.close()));
    box.append(row); box.showModal();
  }

  // Lista en el formato habitual («1 Sol Ring»), que también aceptan otras webs de barajas
  function deckText(d) {
    const ENGLISH = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest', C: 'Wastes' };
    const inside = cards.filter(c => copies(c, d.id)), chief = inside.find(c => cardKey(c) === d.commander), count = new Map();
    const sum = (name, n) => n > 0 && count.set(name, (count.get(name) || 0) + n);
    for (const c of inside) sum(c.english, copies(c, d.id) - (c === chief ? 1 : 0));
    for (const [k, name] of Object.entries(ENGLISH)) sum(name, d.basics?.[k] || 0);
    return [...(chief ? ['Commander', '1 ' + chief.english, ''] : []), 'Deck', ...[...count].sort((x, y) => x[0].localeCompare(y[0])).map(([name, n]) => n + ' ' + name)].join('\n');
  }

  async function copyDeck(d) {
    const text = deckText(d);
    try { await navigator.clipboard.writeText(text); alert(`Lista de «${d.name}» copiada. Pégala donde quieras.`); }
    catch { download(d.name.replace(/[^\p{L}\p{N} _-]/gu, '') + '.txt', text, 'text/plain'); }
  }

  function renderDecks() {
    guessCommanders();
    const free = deckTotal(LOOSE), box = $('#loose');
    box.replaceChildren();
    if (free) {
      box.append(el('b', `${plural(free)} sin baraja`));
      const row = el('div'); row.className = 'row';
      row.append(button('Crear una baraja con ellas', () => {
        const name = prompt(`Nombre de la baraja para estas ${free} cartas:`, 'Commander');
        if (!name?.trim()) return;
        const deck = createDeck(name);
        cards.forEach(c => moveCopies(c, LOOSE, deck.id));
        save(); renderDecks();
      }), button('Ver', () => openList(LOOSE)));
      box.append(row);
    }
    $('#deckList').replaceChildren(...decks.map(d => {
      const li = el('li'), row = el('div'), inside = cards.filter(c => copies(c, d.id)), chief = inside.find(c => cardKey(c) === d.commander);
      row.className = 'row';
      li.append(el('b', d.name), el('br'), el('small', `${basics(d) ? `${deckTotal(d.id) + basics(d)} cartas: ${deckTotal(d.id)} escaneadas + ${basics(d)} tierras básicas` : `${plural(deckTotal(d.id))}, ${inside.length} distintas`}${chief ? ' · 👑 ' + chief.name : ''}`));
      row.append(button('Ver', () => openList(d.id)),
        button('Añadir cartas', () => { setTarget(d.id); openTab('scan'); }),
        button(chief ? 'Cambiar comandante' : '👑 Elegir comandante', () => chooseCommander(d)),
        button('Tierras básicas', () => editBasics(d)),
        button('Copiar lista', () => copyDeck(d)),
        button('Renombrar', () => {
          const name = prompt('Nuevo nombre:', d.name);
          if (name?.trim()) { d.name = name.trim(); delete d.auto; save(); renderDecks(); }
        }),
        button('Eliminar baraja', () => {
          if (!confirm(`¿Eliminar la baraja «${d.name}»? Sus cartas siguen en tu colección, sin baraja.`)) return;
          cards.forEach(c => moveCopies(c, d.id, LOOSE));
          decks = decks.filter(x => x !== d);
          save(); renderDecks();
        }));
      li.append(row);
      return li;
    }));
  }

  const plural = n => n === 1 ? '1 carta' : n + ' cartas';
  const cardKey = c => c.id + (c.foil ? '*' : '');

  // Ventana para repartir las copias de una carta
  function assign(c) {
    const box = $('#assign'), close = button('Listo', () => box.close());
    const free = copies(c, LOOSE);
    close.className = 'primary';
    box.replaceChildren(el('h3', c.name + (c.foil ? ' ★' : '')), el('p', `Tienes ${c.qty}. Sin baraja: ${free}.`), ...decks.map(d => {
      const line = el('div'), n = copies(c, d.id); line.className = 'line';
      const less = button('−', () => { put(c, d.id, -1); save(); assign(c); }), more = button('+', () => { put(c, d.id, 1); save(); assign(c); });
      less.disabled = !n; more.disabled = !free;
      line.append(el('span', d.name), less, el('span', n), more);
      if (n) {
        const chief = d.commander === cardKey(c);
        line.append(button(chief ? '👑' : 'Comandante', () => { d.commander = chief ? undefined : cardKey(c); d.manual = true; save(); assign(c); }));
      }
      return line;
    }));
    if (!decks.length) box.append(el('p', 'Aún no hay barajas. Créalas en la pestaña «Barajas».'));
    else if (!free) box.append(el('p', 'Para pasarla a otra baraja, quítala antes con «−».'));
    box.append(close);
    if (!box.open) box.showModal();
  }
  $('#assign').onclose = () => { render(); renderDecks(); };

  function openList(deck) {
    for (const id of ['#search', '#fColor', '#fType', '#fSet']) $(id).value = '';
    $('#fDeck').value = deck; page = 0;
    openTab('list');
  }

  // `guessed`: se sabe qué carta es, pero no de qué edición
  function add(card, guessed) {
    const rec = toRecord(card, $('#foil').checked);
    let entry = cards.find(c => same(c, rec)) || (guessed && cards.find(c => c.english === rec.english && c.foil === rec.foil && c.lang === rec.lang));
    if (entry) { entry.qty++; if (!guessed) delete entry.guess; } else { cards.push(entry = rec); if (guessed) entry.guess = true; }
    put(entry, target(), 1);
    const deck = decks.find(d => d.id === target());
    warning = '';
    if (deck) placed(entry, card, deck);
    if (card.doubt) entry.doubt = true;
    if (card.doubt && !warning) warning = `⚠ ¿Es «${entry.name}»? ${card.doubt[0].toUpperCase() + card.doubt.slice(1)}. Si no lo es, pulsa −1.`;
    save(); showLast(entry, picture(card), target());
    navigator.vibrate?.(80);
  }

  // Suma o quita copias de la colección; `deck` es la baraja en la que se está trabajando
  function change(entry, delta, deck) {
    if (delta < 0 && deck && !copies(entry, deck)) return;
    entry.qty += delta;
    if (deck) put(entry, deck, delta);
    // Si no quedan copias sueltas que quitar, salen de alguna baraja
    while (inDecks(entry) > Math.max(0, entry.qty)) put(entry, Object.keys(entry.decks)[0], -1);
    if (entry.qty <= 0) cards = cards.filter(c => c !== entry);
    warning = '';
    // Si se quita el comandante recién leído, se vuelve a pedir
    const d = decks.find(x => x.id === deck);
    if (d?.commander === cardKey(entry) && !copies(entry, deck)) {
      delete d.commander; delete d.identity; delete d.identityOf;
      if (!deckTotal(deck)) { d.waiting = true; if (d.auto) d.name = NEW; }
    }
    save();
  }

  function showLast(entry, src, deck) {
    const box = $('#last');
    box.replaceChildren();
    if (!entry || entry.qty <= 0) return;
    const img = el('img'); img.alt = ''; if (src) img.src = src; else img.hidden = true;
    const info = el('div', `✓ ${entry.name}${entry.foil ? ' ★' : ''} `);
    info.append(el('small', `${entry.set} ${entry.number} · ${entry.lang} · tienes ${entry.qty}${deck !== LOOSE ? ' · ' + (decks.find(d => d.id === deck)?.name || '') : ''}`));
    const controls = el('div');
    controls.append(
      button('−1', () => { Diary.undo(entry.english); change(entry, -1, deck); showLast(entry, src, deck); }),
      button('+1', () => { change(entry, 1, deck); showLast(entry, src, deck); }));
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
  const ZONES = {
    code: { x: .035, y: .915, w: .4, h: .07 },
    title: { x: .055, y: .038, w: .7, h: .068 },
    titleNew: { x: .06, y: .048, w: .7, h: .057 }, // marco moderno
    titleOld: { x: .055, y: .045, w: .7, h: .048 }, // marco antiguo (hasta 2003)
    footer: { x: .05, y: .93, w: .9, h: .05 }
  };

  // Varios lectores a la vez: el código y el nombre se leen en paralelo
  function getWorkers() {
    if (!workers) {
      const base = new URL('vendor/', location.href).href;
      const make = () => Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base.slice(0, -1) });
      const extra = (navigator.hardwareConcurrency || 2) >= 4 ? 2 : 1;
      workers = make().then(async first => [first, ...(await Promise.all(Array.from({ length: extra }, () => make().catch(() => null)))).filter(Boolean)].map(w => ({ w, turn: Promise.resolve(), load: 0 })));
      workers.catch(() => { workers = null; });
    }
    return workers;
  }

  function toCanvas(z) {
    const c = document.createElement('canvas');
    c.width = z.width; c.height = z.height;
    c.getContext('2d').putImageData(new ImageData(z.data, z.width, z.height), 0, 0);
    return c;
  }

  const TITLES = [['titleNew', 'bw'], ['titleOld', 'light'], ['titleNew', 'gray'], ['titleOld', 'dark'], ['title', 'bw'], ['titleOld', 'gray']];

  // Solo se leen de la foto los píxeles de la zona
  function cut(shot, quad, name, mode, lift = 0) {
    const z = { ...ZONES[name], y: ZONES[name].y - lift }, map = unitTo(quad), p = [map(z.x, z.y), map(z.x + z.w, z.y), map(z.x, z.y + z.h), map(z.x + z.w, z.y + z.h)];
    const clamp = (v, max) => Math.min(max - 2, Math.max(0, Math.floor(v)));
    const x0 = clamp(Math.min(...p.map(a => a[0])) - 2, shot.width), y0 = clamp(Math.min(...p.map(a => a[1])) - 2, shot.height);
    const x1 = clamp(Math.max(...p.map(a => a[0])) + 3, shot.width) + 1, y1 = clamp(Math.max(...p.map(a => a[1])) + 3, shot.height) + 1;
    const part = shot.getContext('2d').getImageData(x0, y0, Math.max(2, x1 - x0), Math.max(2, y1 - y0));
    return zone(part, quad.map(([x, y]) => [x - x0, y - y0]), z, { code: 600, footer: 1200 }[name] || 640, mode);
  }

  async function recognize(shot, quad, name, mode, lift = 0) {
    const image = cut(shot, quad, name, mode, lift);
    if (!image) return { text: '', sure: 0 };
    const list = await getWorkers(), slot = list.reduce((a, b) => b.load < a.load ? b : a);
    slot.load++;
    const run = slot.turn.then(async () => {
      await slot.w.setParameters({ tessedit_pageseg_mode: name.startsWith('title') ? '7' : '6' });
      const began = performance.now(), { data } = await slot.w.recognize(toCanvas(image));
      Diary.read(name + (lift > 0 ? '↑' : lift ? '↓' : '') + '/' + mode, data.confidence, data.text, performance.now() - began);
      return { text: data.text.trim(), sure: data.confidence };
    });
    slot.turn = run.catch(() => {});
    try { return await run; } finally { slot.load--; }
  }
  const read = async (...args) => (await recognize(...args)).text;

  // Foto de la parte visible del vídeo, con la guía en sus mismos píxeles
  const small = document.createElement('canvas');
  let full = document.createElement('canvas'), spare = document.createElement('canvas');

  // Nitidez: cuánto cambia el brillo entre píxeles vecinos en el centro
  function sharpness(c) {
    const n = 260, d = c.getContext('2d', { willReadFrequently: true }).getImageData((c.width - n) / 2, (c.height - n) / 2, n, n).data;
    let sum = 0;
    for (let y = 1; y < n - 1; y += 2) for (let x = 1; x < n - 1; x++) {
      const i = (y * n + x) * 4 + 1;
      sum += (4 * d[i] - d[i - 4] - d[i + 4] - d[i - n * 4] - d[i + n * 4]) ** 2;
    }
    return sum;
  }

  async function capture(burst) {
    const v = video.getBoundingClientRect(), f = $('#frame').getBoundingClientRect();
    const k = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
    const sw = v.width / k, sh = v.height / k, sx = (video.videoWidth - sw) / 2, sy = (video.videoHeight - sh) / 2;
    const scale = Math.min(1, 1300 / sw);
    small.width = 360; small.height = Math.round(360 * sh / sw);
    let best = -1;
    for (let i = 0; i < (burst ? 3 : 1); i++) {
      if (i) await wait(45);
      spare.width = Math.round(sw * scale); spare.height = Math.round(sh * scale);
      spare.getContext('2d', { willReadFrequently: true }).drawImage(video, sx, sy, sw, sh, 0, 0, spare.width, spare.height);
      const now = burst ? sharpness(spare) : 0;
      if (now > best) { best = now; [full, spare] = [spare, full]; }
    }
    const g2 = small.getContext('2d', { willReadFrequently: true });
    g2.imageSmoothingQuality = 'high'; g2.drawImage(full, 0, 0, small.width, small.height);
    const shot = full, mini = clean(g2.getImageData(0, 0, small.width, small.height));
    const rect = W => { const r = W / v.width; return { x: (f.left - v.left) * r, y: (f.top - v.top) * r, w: f.width * r, h: f.height * r }; };
    const found = findCard(mini, rect(small.width)), inner = !!found.length && isInner(mini, found[0]);
    const quads = found.map(q => q.map(([x, y]) => [(x + .5) * full.width / small.width, (y + .5) * full.height / small.height]));
    const g = rect(full.width);
    return { shot, quads, inner, guide: [[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]] };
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
  let lastLang = 'en';
  const exactEdition = () => $('#edition').checked;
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
    const all = expr => find(`${expr} game:paper`, exactEdition() ? 6 : 1);
    // Primero el nombre exacto, en el idioma de las últimas cartas y luego en el resto: son consultas muy cortas
    let list = best(await all(`!"${title}" lang:${lastLang}`));
    if (!list.length) list = best(await all(`!"${title}" -lang:${lastLang}`));
    if (!list.length) list = best(await all(`"${title}"`));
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
    const released = c => +(c.released_at || '').slice(0, 4);
    const dated = list.filter(c => year && released(c) === year);
    if (dated.length === 1) return [dated[0], ...list.filter(c => c !== dated[0])];
    list = [...list].sort((a, b) => Math.abs(released(a) - year) - Math.abs(released(b) - year));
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
    const map = unitTo(quad), mine = [], { data } = shot.getContext('2d').getImageData(0, 0, shot.width, shot.height);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let sum = 0; // media de 4 puntos por celda
      for (const a of [.25, .75]) for (const b of [.25, .75]) {
        const [x, y] = map((i + a) / W, (j + b) / H);
        const k = (Math.min(shot.height - 1, Math.max(0, Math.round(y))) * shot.width + Math.min(shot.width - 1, Math.max(0, Math.round(x)))) * 4;
        sum += data[k] + data[k + 1] + data[k + 2];
      }
      mine.push(sum);
    }
    const me = norm(mine), looks = new Map();
    await Promise.race([wait(1500), Promise.all(list.slice(0, 24).map(async c => {
      try {
        const img = new Image(); img.crossOrigin = 'anonymous'; img.src = picture(c); await img.decode();
        const p = pixels(img); looks.set(c, p.reduce((n, v, i) => n + v * me[i], 0));
      } catch { /* sin imagen: queda al final */ }
    }))]);
    // El año del copyright al pie coincide con el de la edición, o casi
    const near = c => { const d = year ? Math.abs(released(c) - year) : 9; return d === 0 ? .5 : d === 1 ? .25 : 0; };
    const score = c => (looks.get(c) ?? 0) + near(c) + (c.set === lastSet ? .03 : 0);
    return [...list].sort((a, b) => score(b) - score(a));
  }

  let attempt = 0, mismatch = null, force = false, upside = false;
  let votes = new Map(); // nombres dudosos ya leídos en esta carta
  let seenTitle = null, foreign = false;
  const restart = () => { seenTitle = null; foreign = false; attempt = 0; mismatch = null; votes = new Map(); };
  let added = null; // imagen de la última carta resuelta; hasta que cambie no se cuenta otra

  function done(card, before, quad, guessed, how = 'consulta') {
    lastLang = card.lang;
    add(card, guessed);
    Diary.end(how, card.name, { ...(card.doubt ? { duda: card.doubt } : {}), ...(warning ? { aviso: true } : {}) });
    beep(880); if (warning) { setTimeout(beep, 170, 330); setTimeout(beep, 340, 330); } outline(quad, true);
    added = before; restart();
    status('✓ Añadida. Pon la siguiente carta.');
  }

  function ask(list, before, text) {
    Diary.end('pregunta', list[0].name, { opciones: list.length });
    beep(440); added = before; restart();
    showResults(list, true); status(text);
  }

  const tidy = text => trimEnd(text.replace(/[^\p{L}\p{N}',\- ]+/gu, ' ').trim().replace(/^(\S\s+)+/, '')); // quita restos cortos del final, pero no un «de» o un «la»: indican que falta parte del nombre
  const trimEnd = text => { let t = text.trim(); while (/\s\S{1,2}$/.test(t) && !Names.isCut(t)) t = t.replace(/\s+\S{1,2}$/, ''); return t; };

  // La edición no importa: con el nombre basta. Se anota una normal, mejor si ya está en la colección.
  function pick(list) {
    const normal = c => ['core', 'expansion', 'commander', 'masters', 'draft_innovation'].includes(c.set_type);
    return list.find(c => cards.some(x => x.id === c.id)) || list.find(normal) || list[0];
  }
  const isClear = t => !Names.isCut(tidy(t.text)) && t.sure >= 70 && normalize(tidy(t.text)).length >= 7;

  // Identifica por el nombre y, si puede, la edición por el pie de la carta. Devuelve si quedó resuelta.
  async function byTitle({ text: raw, sure }, shot, quad, before) {
    const title = tidy(raw), size = normalize(title).replace(/ /g, '').length;
    if (size < 4 || sure < 45 || Names.isCut(title)) return false;
    status('Leyendo: ' + title);
    const list = await printsOf(title);
    if (!list.length) return false;
    // Un nombre corto o poco claro debe salir en dos lecturas distintas
    const name = list[0].name, count = (votes.get(name) || 0) + 1;
    votes.set(name, count);
    const score = nameScore(title, list[0]), clear = size >= 7 ? score >= .85 : size >= 5 && score > .98 && sure >= 85;
    if (count < 2 && !clear) return false;
    force = false;
    if (!exactEdition()) {
      done(pick(list), before, quad, list.length > 1); return true;
    }
    if (list.length === 1) { done(list[0], before, quad); return true; }
    // Desde 1998 muchas cartas llevan «número/total» al pie: basta para saber la edición
    let text = '', exact = [], year = 0;
    for (const modes of [['dark', 'gray'], ['bw', 'light']]) {
      text += (await Promise.all(modes.map(m => read(shot, quad, 'footer', m)))).join('\n') + '\n';
      const hit = parseCollector(text, await loadSets());
      exact = list.filter(c => hit ? c.set === hit.set && c.lang === hit.lang :
        new RegExp(`(^|\\D)0*${c.collector_number.replace(/\W/g, '')}\\s*[/71]\\s*\\d{3}(\\D|$)`, 'm').test(text));
      if (exact.length === 1) { done(exact[0], before, quad); return true; }
      year = Math.max(0, ...[...text.matchAll(/(?:19|20)\d\d/g)].map(m => +m[0]).filter(y => y >= 1993 && y <= new Date().getFullYear()));
      // Con el año basta para elegir entre las candidatas
      if (list.some(c => +(c.released_at || '').slice(0, 4) === year)) break;
    }
    const sorted = await byLooks(exact.length ? exact : list, shot, quad, year);
    ask(sorted, before, `«${printed(list[0])[1]}»: toca tu edición.`);
    return true;
  }

  // Qué recorte y qué contraste prueba cada intento
  function plan(quads, guide, inner) {
    const turn = q => [q[2], q[3], q[0], q[1]], q = quads[0] || guide;
    const steps = [[q, 'bw'], [q, 'gray'], [turn(q), 'bw'], [quads[1] || q, 'bw'], [outset(q, 3), 'bw'], [q, 'light'], [turn(q), 'gray'], [outset(q, 7), 'gray'], [quads[2] || guide, 'bw'], [turn(outset(q, 3)), 'bw'], [guide, 'gray']];
    const near = outset(q, 3), low = outset(q, 7);
    const dark = [[near, 'bw'], [low, 'bw'], [turn(near), 'bw'], [near, 'gray'], [low, 'gray'], [q, 'bw'], [turn(low), 'gray'], [near, 'light'], [q, 'gray'], [turn(near), 'gray'], [guide, 'gray']];
    const [quad, mode] = (inner ? dark : steps)[attempt % steps.length];
    return { quad: upside ? turn(quad) : quad, mode, turned: [2, 6, 9].includes(attempt % steps.length) };
  }

  // ¿Se puede dar por buena la lectura? Devuelve la carta, o null y deja anotado el voto
  function decide(t) {
    const m = names.match(tidy(t.text), lastLang);
    // Se lee con claridad y no está en la lista: será de otro idioma, y se consulta sin insistir
    if (t.sure >= 70 && normalize(tidy(t.text)).length >= 8 && (!m || m.score < .85)) foreign = true;
    if (!m) return null;
    const { card, score, margin, size, longer } = m;
    // Podría ser un nombre más largo leído a medias: hacen falta dos lecturas iguales
    // («Swamp» y «Swamp Mosquito»: si se lee limpio y es una tierra básica, basta una vez)
    if (longer) {
      if (score < .8) return null;
      if (score === 1 && t.sure >= 80 && /Basic/.test(card.type_line)) return card;
      const n = (votes.get(card.name) || 0) + 1; votes.set(card.name, n);
      if (!/Basic/.test(card.type_line)) card.doubt = 'hay cartas con un nombre que empieza igual y es más largo';
      return n > 1 ? card : null;
    }
    if (score === 1 && (size >= 7 || (size >= 4 && t.sure >= 80))) return card;
    if (margin >= .1 && score >= (size >= 12 ? .82 : size >= 7 ? .85 : 2)) return card;
    // Dudosa: tiene que salir la misma en otra lectura
    if (size < 4 || score < (size >= 10 ? .7 : .8) || (foreign && score < .8) || (margin < .05 && score < 1)) return null;
    const n = (votes.get(card.name) || 0) + 1; votes.set(card.name, n);
    card.doubt = 'el nombre no se ha leído con claridad';
    return n > 1 ? card : null;
  }

  // Con funda o sobre una mesa oscura el borde de la carta sale unos milímetros corrido y el nombre se corta.
  // Se busca también más arriba y más abajo, y la altura que funciona se prueba primero en la carta siguiente
  const LIFTS = [0, .026, -.024];
  let lift = 0;

  // Lee el nombre de varias maneras a la vez y vale la primera que se reconozca
  function readName(shot, quad, round) {
    const pair = [TITLES[(round * 2) % TITLES.length], TITLES[(round * 2 + 1) % TITLES.length]].map(way => [...way, lift]);
    if (round % 2) for (const l of LIFTS) if (l !== lift) pair.unshift(['titleNew', 'bw', l], ...(l > 0 ? [['titleOld', 'dark', l]] : []));
    return new Promise((res, rej) => {
      let left = pair.length;
      for (const way of pair) recognize(shot, quad, ...way).then(t => {
        const card = left > 0 ? decide(t) : null;
        if (card) { left = 0; lift = way[2]; res(card); } else if (!--left) res(null);
      }, rej);
    });
  }

  let previous = null, moving = 0;
  async function scanOnce() {
    const before = snapshot(), still = previous && difference(previous, before) < 5;
    previous = before;
    if (added) { const d = difference(added, before); if (d > 18) { added = null; outline(null); Diary.released(d); } else if (!force) return; }
    // Leer una carta en movimiento es perder el intento: se espera a que pare (con el pulso normal, 1 s como mucho)
    if (!still && ++moving < 14) return Diary.moving();
    moving = 0;
    const began = performance.now(), { shot, quads, guide, inner } = await capture(attempt > 1);
    if (quads.length || attempt >= 1) Diary.shot(performance.now() - began, quads.length > 0);
    if (!quads.length && !force && attempt < 3) { if (!attempt) Diary.lost(); attempt += .5; outline(null); return status('Pon una carta dentro del marco.'); }
    attempt = Math.floor(attempt);
    const { quad, mode, turned } = plan(quads, guide, inner);
    outline(inner ? outset(quads[0], 3) : quads[0]);
    if (names && !exactEdition()) {
      const card = await readName(shot, quad, turned ? attempt >> 2 : attempt);
      if (card) { if (turned) upside = !upside; return done(card, before, quad, true, 'nombre'); }
      // Otros idiomas y cartas más nuevas que la lista: se consultan, pero solo tras varios intentos
      if (attempt < 2 && !foreign) { attempt++; return status('Leyendo la carta…'); }
    }
    const sets = await loadSets();
    const reading = recognize(shot, quad, ...TITLES[(attempt >> (turned ? 2 : 0)) % TITLES.length]);
    // Al principio el código se lee a la vez con dos contrastes, y se consulta en cuanto uno lo descifra
    const modes = attempt ? [mode] : [mode, 'gray'];
    const lookup = modes.map(async m => {
      const hit = parseCollector(await read(shot, quad, 'code', m), sets);
      return hit && byCode(hit.set, hit.number, hit.lang);
    });
    // El nombre y el código compiten: vale el primero que identifique la carta
    const byCodeWay = new Promise((res, rej) => {
      let left = lookup.length;
      for (const p of lookup) p.then(c => { if (c || !--left) res(c); }, rej);
    });
    const byNameWay = reading.then(async t => {
      if (!isClear(t)) return null;
      const name = tidy(t.text), list = await printsOf(name);
      return list.length && nameScore(name, list[0]) >= .85 ? list : null;
    });
    if (!exactEdition()) {
      const list = await Promise.race([byNameWay.then(l => l || byCodeWay.then(() => null)), byCodeWay.then(c => c ? null : byNameWay)]);
      if (list) {
        byCodeWay.catch(() => {});
        if (turned) upside = !upside;
        return done(pick(list), before, quad, list.length > 1);
      }
    } else byNameWay.catch(() => {});
    const card = await byCodeWay;
    const title = await reading;
    const solved = card => { if (turned) upside = !upside; done(card, before, quad, false, 'código'); };
    if (card) {
      // En japonés, chino… no se puede comprobar el nombre: se pide leer dos veces el mismo código
      votes.set(card.id, (votes.get(card.id) || 0) + 1);
      if (unreadable(card) ? votes.get(card.id) > 1 && title.sure < 70 : nameScore(tidy(title.text), card) >= .5) return solved(card);
      if (!unreadable(card)) for (const m of ['gray', 'bw', 'light']) if (nameScore(await read(shot, quad, m === 'light' ? 'titleOld' : 'title', m), card) >= .4) return solved(card);
      mismatch = card;
    }
    attempt++;
    const lastTitle = seenTitle; seenTitle = title;
    if ((attempt > 1 && quads.length) || force) {
      for (let i = 0; i < 2; i++) {
        const t = i ? await recognize(shot, quad, ...TITLES[(attempt + 1) % TITLES.length]) : lastTitle?.sure > title.sure ? lastTitle : title;
        if (await byTitle(t, shot, quad, before)) { if (turned) upside = !upside; return; }
      }
    }
    if (mismatch && attempt > 9) return ask([mismatch], before, 'No estoy seguro de esta. ¿Es la correcta?');
    if (attempt % 6 === 0) refocus();
    status(!quads.length ? 'Pon una carta dentro del marco.' : attempt > 8 ? 'No consigo leerla. Toca la carta para enfocar, evita reflejos o usa la luz.' : 'Leyendo la carta…');
  }

  async function tick() {
    if (!scanning) return;
    // Con una elección pendiente se espera, para no perder ninguna carta
    if (!busy && !asking && !$('#assign').open && !$('#scan').hidden && video.videoWidth && !document.hidden) {
      busy = true;
      try { await scanOnce(); } catch (e) { status('Error: ' + e.message); await wait(1000); }
      busy = false;
    }
    setTimeout(tick, 60);
  }

  // Ajustes de la cámara. Se envían todos juntos porque cada envío sustituye al anterior.
  let track = null, can = {}, tune = {}, focusTimer = 0;
  const applyTune = extra => track?.applyConstraints({ advanced: [{ ...tune, ...extra }] }).catch(() => {});

  // Vuelve a enfocar, en el punto indicado (0-1 dentro del vídeo) si el móvil lo admite
  async function refocus(point) {
    const modes = can.focusMode || [];
    if (!modes.length) return;
    const where = point && 'pointsOfInterest' in navigator.mediaDevices.getSupportedConstraints() ? { pointsOfInterest: [point] } : {};
    clearTimeout(focusTimer);
    if (modes.includes('single-shot')) await applyTune({ focusMode: 'single-shot', ...where });
    else if (modes.includes('manual') && modes.includes('continuous')) await applyTune({ focusMode: 'manual' });
    focusTimer = setTimeout(() => applyTune(), modes.includes('single-shot') ? 2500 : 100);
  }

  $('#camera').onclick = e => {
    if (!scanning) return;
    const v = video.getBoundingClientRect(), k = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
    refocus({
      x: ((e.clientX - v.left) / k + (video.videoWidth - v.width / k) / 2) / video.videoWidth,
      y: ((e.clientY - v.top) / k + (video.videoHeight - v.height / k) / 2) / video.videoHeight
    });
    const mark = $('#focus');
    mark.style.left = e.clientX - v.left + 'px'; mark.style.top = e.clientY - v.top + 'px';
    mark.classList.remove('on'); void mark.offsetWidth; mark.classList.add('on');
  };

  const CAMERA = 'mtg-camara', ZOOM = 'mtg-zoom';
  const open = id => navigator.mediaDevices.getUserMedia({ video: { ...(id ? { deviceId: { exact: id } } : { facingMode: 'environment' }), width: { ideal: 2560 }, height: { ideal: 1920 } } });
  const stop = () => video.srcObject?.getTracks().forEach(t => t.stop());
  const backCameras = async () => (await navigator.mediaDevices.enumerateDevices?.() || []).filter(d => d.kind === 'videoinput' && !/front|frontal|user/i.test(d.label));

  async function openCamera(id) {
    stop();
    let stream = await open(id).catch(e => { if (id) return open(); throw e; });
    if (!id) {
      // Android puede dar el gran angular, que no enfoca de cerca: la principal es la 0
      const main = (await backCameras()).find(d => /camera2? 0,.*back/i.test(d.label));
      if (main && main.deviceId !== stream.getVideoTracks()[0].getSettings().deviceId) {
        stream.getTracks().forEach(t => t.stop());
        stream = await open(main.deviceId).catch(() => open());
      }
    }
    video.srcObject = stream;
    await video.play();
    track = stream.getVideoTracks()[0]; can = track.getCapabilities?.() || {}; tune = {};
    if (can.focusMode?.includes('continuous')) tune.focusMode = 'continuous';
    if (can.exposureMode?.includes('continuous')) tune.exposureMode = 'continuous';
    // Con algo de zoom el móvil queda más lejos de la carta, donde la lente sí enfoca
    const zoom = $('#zoom'), hasZoom = can.zoom?.max > can.zoom?.min;
    $('#zoomBox').hidden = !hasZoom;
    if (hasZoom) {
      zoom.min = Math.max(1, can.zoom.min); zoom.max = Math.min(4, can.zoom.max); zoom.step = .1;
      zoom.value = localStorage.getItem(ZOOM) || 1.5;
      tune.zoom = +zoom.value;
    }
    $('#torch').hidden = !can.torch;
    $('#lens').hidden = (await backCameras()).length < 2;
    await applyTune();
    const at = track.getSettings?.() || {}, model = await navigator.userAgentData?.getHighEntropyValues?.(['model', 'platformVersion']).catch(() => null);
    Diary.camera({ modelo: model?.model || navigator.userAgent, android: model?.platformVersion, nucleos: navigator.hardwareConcurrency, memoria: navigator.deviceMemory, camara: track.label, tamano: [at.width, at.height], zoom: [tune.zoom, can.zoom?.min, can.zoom?.max], enfoque: can.focusMode });
  }

  $('#zoom').oninput = () => { tune.zoom = +$('#zoom').value; localStorage.setItem(ZOOM, tune.zoom); applyTune(); };
  $('#torch').onclick = () => { tune.torch = !tune.torch; applyTune(); };
  $('#lens').onclick = async () => {
    $('#lens').disabled = true;
    try {
      const list = await backCameras(), now = list.findIndex(d => d.deviceId === track.getSettings().deviceId);
      const next = list[(now + 1) % list.length].deviceId;
      await openCamera(next); localStorage.setItem(CAMERA, next); restart();
    } catch (e) { status('No se pudo cambiar de cámara: ' + e.message); }
    $('#lens').disabled = false;
  };

  let lock = null;
  $('#edition').checked = localStorage.getItem('mtg-edicion') === 'si';
  $('#edition').onchange = () => localStorage.setItem('mtg-edicion', $('#edition').checked ? 'si' : 'no');
  const keepAwake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* no disponible */ } };
  document.addEventListener('visibilitychange', () => { if (scanning && !document.hidden) keepAwake(); });

  $('#start').onclick = async () => {
    if (scanning) {
      scanning = false;
      stop(); clearTimeout(focusTimer); $('#lens').hidden = $('#zoomBox').hidden = true;
      lock?.release().catch(() => {}); outline(null);
      $('#start').textContent = 'Iniciar cámara'; $('#byName').disabled = true; $('#torch').hidden = true;
      return status('Cámara parada.');
    }
    $('#start').disabled = true;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      audio = audio || (Audio && new Audio()); audio?.resume();
      status('Preparando…');
      await openCamera(localStorage.getItem(CAMERA));
      await getWorkers();
      scanning = true; added = null; restart(); deckBar();
      keepAwake();
      $('#start').textContent = 'Parar cámara'; $('#byName').disabled = false;
      status('Pon una carta dentro del marco.');
      tick();
    } catch (e) {
      stop();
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

  // Entradas que pasan los filtros, sin paginar
  function filtered() {
    const q = normalize($('#search').value), color = $('#fColor').value, type = $('#fType').value, set = $('#fSet').value, deck = $('#fDeck').value;
    return cards.filter(c => copies(c, deck) > 0 && (!color || c.color === color) && (!type || c.type === type) && (!set || c.set === set) &&
      (!q || normalize(`${c.name} ${c.english} ${c.type}`).includes(q)));
  }

  function render() {
    options($('#fColor'), cards.map(c => c.color));
    options($('#fType'), cards.map(c => c.type));
    options($('#fSet'), cards.map(c => c.set));
    const deck = $('#fDeck').value, info = decks.find(d => d.id === deck);
    const value = c => sortBy === 'decks' ? deckNames(c).join(', ') : sortBy === 'qty' ? copies(c, deck) : c[sortBy];
    const rows = filtered().sort((a, b) => sortDir * String(value(a)).localeCompare(String(value(b)), 'es', { numeric: true }));
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(Math.max(page, 0), pages - 1);
    $('#count').textContent = `${rows.reduce((n, c) => n + copies(c, deck), 0)} cartas, ${rows.length} distintas`;
    if (info && basics(info)) $('#count').textContent += ` (más ${basics(info)} tierras básicas sin escanear)`;
    $('#moveBox').hidden = !decks.length || !rows.length;
    $('#page').textContent = `${page + 1} / ${pages}`;
    $('tbody').replaceChildren(...rows.slice(page * PAGE, (page + 1) * PAGE).map(c => {
      const tr = el('tr'), qty = el('td'); qty.className = 'qty';
      qty.append(button('−', () => { change(c, -1, deck); render(); }), ` ${copies(c, deck)} `, button('+', () => { change(c, 1, deck); render(); }));
      const name = el('td', (info?.commander === cardKey(c) ? '👑 ' : '') + c.name + (c.foil ? ' ★' : ''));
      if (c.name !== c.english) name.append(el('br'), el('small', c.english));
      if (c.doubt) {
        const ask = button('¿Es esta?', () => {
          if (confirm(`¿Tu carta es «${c.name}»${c.name !== c.english ? ` (${c.english})` : ''}?\n\nAceptar: es correcta.\nCancelar: la dejas pendiente; si no es, quítala con «−» y vuelve a escanearla.`)) { delete c.doubt; save(); render(); }
        });
        ask.className = 'doubt'; name.append(el('br'), ask);
      }
      const where = el('td'); where.append(button(deckNames(c).join(', ') || 'Asignar', () => assign(c)));
      const edition = el('td', c.set); edition.title = c.setName;
      if (c.guess) { edition.prepend('≈ '); edition.title += ' (aproximada)'; }
      tr.append(qty, name, where, edition, ...[c.number, c.lang, c.color, c.type, c.cmc].map(v => el('td', v)));
      return tr;
    }));
  }

  $('#move').onclick = () => {
    const from = $('#fDeck').value === REVIEW ? '' : $('#fDeck').value, to = $('#moveTo').value, rows = filtered(), name = $('#moveTo').selectedOptions[0].text;
    if (from === to) return alert('Ya están ahí.');
    const n = rows.reduce((sum, c) => sum + copies(c, from) - (from ? 0 : copies(c, to)), 0);
    if (!n || !confirm(`¿Mover ${n} cartas a «${name}»?${from ? '' : ' Saldrán de la baraja en la que estén.'}`)) return;
    for (const c of rows) for (const f of from ? [from] : [LOOSE, ...decks.map(d => d.id)]) if (f !== to) moveCopies(c, f, to);
    save(); render();
  };

  function openTab(tab) {
    document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
    for (const id of ['scan', 'list', 'decks']) $('#' + id).hidden = id !== tab;
    if (tab === 'list') render();
    if (tab === 'decks') renderDecks();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => openTab(b.dataset.tab));
  $('#target').onchange = () => setTarget($('#target').value);
  $('#startDeck').onclick = $('#scanDeck').onclick = startDeck;
  $('#endDeck').onclick = () => {
    const d = decks.find(x => x.id === target());
    if (!d) return;
    if (deckTotal(d.id)) return editBasics(d, true);
    if (d.waiting) decks = decks.filter(x => x !== d);
    setTarget(LOOSE); save();
  };
  $('#newDeck').onsubmit = e => {
    e.preventDefault();
    if (!$('#deckName').value.trim()) return;
    createDeck($('#deckName').value); $('#deckName').value = '';
    save(); renderDecks();
  };
  document.querySelectorAll('th').forEach(th => th.onclick = () => {
    sortDir = sortBy === th.dataset.sort ? -sortDir : 1; sortBy = th.dataset.sort; render();
  });
  for (const id of ['#search', '#fDeck', '#fColor', '#fType', '#fSet']) $(id).oninput = () => { page = 0; render(); };
  $('#prev').onclick = () => { page--; render(); };
  $('#next').onclick = () => { page++; render(); };

  function download(name, text, type) {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('#csv').onclick = () => {
    const cols = { qty: 'Cantidad', name: 'Nombre', english: 'Nombre en inglés', set: 'Edición', setName: 'Nombre de la edición', number: 'Número', lang: 'Idioma', foil: 'Foil', color: 'Color', type: 'Tipo', cmc: 'Coste', decks: 'Barajas' };
    const rows = cards.map(c => Object.keys(cols).map(k => csvCell(k === 'decks' ? deckNames(c).join(', ') : k === 'foil' ? (c.foil ? 'sí' : 'no') : c[k])).join(';'));
    download('coleccion-magic.csv', '\ufeff' + [Object.values(cols).join(';'), ...rows].join('\r\n'), 'text/csv');
  };
  $('#backup').onclick = () => download('coleccion-magic.json', backupText(), 'application/json');
  // Una carta por línea: así se ve qué cambia entre una copia y otra
  const backupText = () => `{"cards":[\n${cards.map(c => JSON.stringify(c)).join(',\n')}\n],"decks":[\n${decks.map(d => JSON.stringify(d)).join(',\n')}\n]}`;

  // Comprueba una copia y devuelve sus datos. Las antiguas son solo la lista de cartas, sin barajas.
  function parseBackup(text) {
    const file = JSON.parse(text), data = Array.isArray(file) ? file : file?.cards, saved = file?.decks || [];
    if (!Array.isArray(saved) || !saved.every(d => d && typeof d.id === 'string' && typeof d.name === 'string')) throw new Error('formato no válido');
    if (!Array.isArray(data) || !data.every(c => c && typeof c.id === 'string' && typeof c.name === 'string' && Number.isInteger(c.qty) && c.qty > 0)) throw new Error('formato no válido');
    for (const c of data) {
      if (!c.decks) continue;
      c.decks = Object.fromEntries(Object.entries(c.decks).filter(([id, n]) => saved.some(d => d.id === id) && Number.isInteger(n) && n > 0));
      if (inDecks(c) > c.qty) c.decks = {};
    }
    return { cards: data, decks: saved };
  }

  function replaceAll(copy) {
    const active = $('#target').value;
    ({ cards, decks } = copy);
    save(); $('#target').value = active; if ($('#target').selectedIndex < 0) $('#target').value = LOOSE;
    showLast(null); deckBar(); render(); renderDecks();
  }

  $('#restore').onchange = async e => {
    try {
      const copy = parseBackup(await e.target.files[0].text());
      if (confirm(`Se sustituirá la colección actual por la copia (${copy.cards.length} entradas). ¿Continuar?`)) replaceAll(copy);
    } catch (err) { alert('No se pudo restaurar: ' + err.message); }
    e.target.value = '';
  };

  navigator.serviceWorker?.register('sw.js').catch(() => {});
  navigator.storage?.persist?.();
  // Lista de cartas en inglés y español: con ella se reconoce sin consultar internet
  fetch('vendor/cards.json?v=1').then(r => r.ok ? r.json() : Promise.reject()).then(Names.build).then(n => { names = n; if ($('#decks').hidden) guessCommanders(); else renderDecks(); }).catch(() => {});
  // Prepara el lector al abrir, para que la cámara arranque antes
  getWorkers().catch(() => {});
  save();
  $('#target').value = localStorage.getItem(TARGET) || LOOSE;
  if ($('#target').selectedIndex < 0) $('#target').value = LOOSE;
  deckBar();
  cloud = Cloud.start({ text: backupText, empty: () => !cards.length && !decks.length, load: text => replaceAll(parseBackup(text)) });
})();
