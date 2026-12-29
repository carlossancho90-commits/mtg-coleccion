// Prueba del diario del escáner y de los avisos. Uso: node test/diary.js
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, s) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!f.startsWith(root) || !fs.existsSync(f)) return s.writeHead(404).end();
  s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
});
(async () => {
  await new Promise(r => server.listen(0, r));
  const browser = await chromium.launch(), page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  const errors = [], cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, files = {};
  page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
  await page.route('https://api.scryfall.com/**', r => r.fulfill({ headers: cors, json: new URL(r.request().url()).pathname === '/sets' ? { data: [{ code: 'm21' }] } : { id: 'n', name: 'Azulada', set: 'm21', set_name: 'Core', collector_number: '5', lang: 'en', colors: ['U'], type_line: 'Creature', cmc: 1 } }));
  await page.route('https://api.github.com/**', r => {
    const q = r.request(), p = new URL(q.url()).pathname.split('/contents/')[1];
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (p === undefined) return r.fulfill({ headers: cors, json: { private: true } });
    if (q.method() === 'PUT') {
      const b = q.postDataJSON(); if (files[p] && b.sha !== files[p].sha) return r.fulfill({ status: 409, headers: cors, json: {} });
      files[p] = { sha: 's' + Math.random(), text: Buffer.from(b.content, 'base64').toString('utf8') };
      return r.fulfill({ headers: cors, json: { content: { sha: files[p].sha } } });
    }
    const list = Object.entries(files).filter(([k]) => p === 'diario' ? k.startsWith('diario/') : !k.includes('/')).map(([k, v]) => ({ name: k.split('/').pop(), sha: v.sha }));
    return r.fulfill(list.length ? { headers: cors, json: list } : { status: 404, headers: cors, json: {} });
  });
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.evaluate(() => {
    localStorage['mtg-coleccion-v1'] = JSON.stringify([{ id: 'x', foil: false, qty: 1, name: 'Dudosa', english: 'Doubtful', set: 'M21', setName: 'x', number: '1', lang: 'es', color: 'Rojo', type: 'Criatura', cmc: 2, doubt: true }]);
    localStorage['mtg-barajas-v1'] = JSON.stringify([{ id: 'd', name: 'Roja', commander: 'jefe', identity: 'RG', identityOf: 'jefe' }]);
  });
  await page.reload();
  const log = () => page.evaluate(() => JSON.parse(localStorage['mtg-diario'] || '[]')), cards = () => page.evaluate(() => JSON.parse(localStorage['mtg-coleccion-v1']));

  // Una lectura: tiempos, textos e intentos; al quitarla queda marcada
  await page.evaluate(() => { Diary.shot(20, true); Diary.read('title/gray', 88.4, 'Azu\nlada', 300); Diary.end('nombre', 'Azulada'); });
  let [e] = await log();
  assert.deepStrictEqual([e.carta, e.por, e.intentos, e.vista, e.lecturas], ['Azulada', 'nombre', 1, 1, [['title/gray', 88, 'Azu lada', 300]]]);

  // Carta de otro color: avisa y queda por revisar
  await page.selectOption('#target', 'd'); await page.fill('#query', 'm21 5'); await page.click('#manual button'); await page.click('#results li button');
  assert((await page.textContent('#deckState')).includes('es azul y no cabe'), await page.textContent('#deckState'));
  assert((await cards()).find(c => c.name === 'Azulada').doubt);
  await page.click('#last >> text=−1'); assert(!(await cards()).some(c => c.name === 'Azulada')); assert((await log())[0].quitada);

  // Por revisar: se confirma y desaparece de la lista
  await page.click('nav [data-tab=list]'); await page.selectOption('#fDeck', '?');
  assert.strictEqual(await page.locator('tbody tr').count(), 1);
  await page.click('tbody .doubt'); assert(!(await cards())[0].doubt);

  // El diario se sube a su archivo, sin imágenes ni clave, y no toca la colección
  await page.click('#cloud summary'); await page.fill('#cloudRepo', 'yo/mtg-datos'); await page.fill('#cloudKey', 'secreta'); await page.click('#cloudForm button');
  await page.waitForFunction(() => document.querySelector('#cloudState').textContent.includes('guardada'));
  for (let i = 0; i < 2; i++) { await page.click('#cloudNow'); await page.waitForTimeout(900); }
  const [name] = Object.keys(files).filter(k => k.startsWith('diario/')); assert(name, 'no se ha subido el diario');
  assert.strictEqual(JSON.parse(files[name].text).lecturas.length, 1); assert(!/secreta|data:image/.test(files[name].text)); assert(!files['coleccion.json'].text.includes('lecturas'));

  // Apagarlo lo borra y deja de anotar
  await page.click('#diaryOn'); await page.evaluate(() => { Diary.shot(1, true); Diary.end('nombre', 'Otra'); }); assert.deepStrictEqual(await log(), []);
  assert.deepStrictEqual(errors, []); console.log('OK diario');
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
