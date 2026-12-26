// Genera vendor/cards.json: la lista de cartas en inglés y español que la app usa para reconocer sin conexión.
// Uso: node tools/names.js   (unos minutos; respeta el límite de Scryfall de 2 búsquedas por segundo)
const fs = require('fs'), path = require('path');
const wait = ms => new Promise(r => setTimeout(r, ms));
const headers = { Accept: 'application/json', 'User-Agent': 'mtg-collection-app/1.0' };

async function pages(q, use) {
  let url = 'https://api.scryfall.com/cards/search?unique=cards&order=name&q=' + encodeURIComponent(q), n = 0;
  while (url) {
    const started = Date.now(), r = await fetch(url, { headers });
    if (r.status === 429 || r.status >= 500) { console.log('pausa', r.status); await wait(65000); continue; }
    if (!r.ok) throw new Error(r.status + ' ' + url);
    const d = await r.json();
    d.data.forEach(use); url = d.has_more && d.next_page;
    if (++n % 20 === 0) console.log(q, n * 175, 'de', d.total_cards);
    await wait(Math.max(0, 600 - (Date.now() - started)));
  }
}

(async () => {
  const types = [], typeAt = new Map(), sets = {}, en = [], byName = new Map(), es = [];
  const type = t => { if (!typeAt.has(t)) { typeAt.set(t, types.length); types.push(t); } return typeAt.get(t); };
  const print = c => { sets[c.set] = c.set_name; return [c.id, c.set, c.collector_number]; };
  const front = (c, key) => c.card_faces?.[0]?.[key];
  // [nombre, tipo, colores, coste, id, edición, número]
  await pages('game:paper lang:en -t:token', c => {
    byName.set(c.name, en.length);
    en.push([c.name, type((c.type_line || front(c, 'type_line') || '').split(' // ')[0]), (c.colors || front(c, 'colors') || []).join(''), c.cmc || 0, ...print(c)]);
  });
  // [nombre impreso, posición en `en`, id, edición, número]
  await pages('game:paper lang:es -t:token', c => {
    const name = c.printed_name || front(c, 'printed_name');
    if (name && byName.has(c.name)) es.push([name, byName.get(c.name), ...print(c)]);
  });
  const file = path.join(__dirname, '..', 'vendor', 'cards.json');
  fs.writeFileSync(file, JSON.stringify({ types, sets, en, es }));
  console.log(en.length, 'en inglés,', es.length, 'en español,', (fs.statSync(file).size / 1e6).toFixed(1), 'MB');
})();
