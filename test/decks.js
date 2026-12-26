// Prueba de las barajas. Uso: node test/decks.js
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
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  let answer = 'Mi Commander'; page.on('dialog', d => d.type() === 'prompt' ? d.accept(answer) : d.accept());
  // Colección guardada por la versión anterior, sin barajas
  const card = (id, name, qty, color) => ({ id, foil: false, qty, name, english: name, set: 'M21', setName: 'Core', number: '1', lang: 'es', color, type: 'Criatura', cmc: 2 });
  await page.addInitScript(c => { if (!localStorage.getItem('mtg-coleccion-v1')) localStorage.setItem('mtg-coleccion-v1', c); }, JSON.stringify([card('a', 'Alfa', 1, 'Rojo'), card('b', 'Beta', 3, 'Azul')]));
  await page.route('https://api.scryfall.com/**', r => {
    const u = new URL(r.request().url()).pathname;
    r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: u === '/sets' ? { data: [{ code: 'm21' }] } : u.includes('/10') ? { id: 'k10', name: 'Jefe', set: 'm21', set_name: 'Core', collector_number: '10', lang: 'en', colors: [], type_line: 'Legendary Creature', cmc: 4 } : { id: 'n', name: 'Nueva', set: 'm21', set_name: 'Core', collector_number: '5', lang: 'en', colors: [], type_line: 'Artifact', cmc: 1 } });
  });
  const text = s => page.textContent(s), data = () => page.evaluate(() => ({ c: JSON.parse(localStorage['mtg-coleccion-v1']), d: JSON.parse(localStorage['mtg-barajas-v1']) }));
  const tab = t => page.click(`nav [data-tab=${t}]`), shot = n => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
  await page.goto(`http://localhost:${server.address().port}/`);

  await tab('decks');
  assert((await text('#loose')).includes('4 cartas sin baraja'));
  await page.click('#loose >> text=Crear una baraja con ellas');
  assert((await text('#deckList')).includes('Mi Commander4 cartas, 2 distintas'));
  assert.strictEqual(await text('#loose'), '');
  await page.click('#deckList >> text=Tierras básicas');
  await page.fill('#assign .line:has-text("Isla") input', '30'); await page.fill('#assign .line:has-text("Bosque") input', '6');
  assert((await text('#assign')).includes('4 escaneadas + 36 básicas = 40. Para una baraja de Commander (100) faltan 60'));
  await shot('basicas'); await page.click('#assign >> text=Listo'); await page.waitForTimeout(200);
  assert((await text('#deckList')).includes('40 cartas: 4 escaneadas + 36 tierras básicas'));
  assert.strictEqual(await text('#total'), '4', 'las básicas anotadas no suman a la colección');
  await page.fill('#deckName', 'Rojo rápido'); await page.click('#newDeck button');

  // Escanear dentro de una baraja (aquí, con la búsqueda manual)
  await page.click('#deckList li:has-text("Rojo rápido") >> text=Añadir cartas');
  await page.fill('#query', 'm21 5'); await page.click('#manual button'); await page.click('#results li button');
  assert((await text('#last')).includes('Rojo rápido'));
  await page.click('#last >> text=+1'); await page.click('#last >> text=−1');
  let { c, d } = await data();
  const [mine, red] = d.map(x => x.id);
  assert.deepStrictEqual(c.map(x => [x.name, x.qty, x.decks]), [['Alfa', 1, { [mine]: 1 }], ['Beta', 3, { [mine]: 3 }], ['Nueva', 1, { [red]: 1 }]]);
  await page.reload();
  assert.strictEqual(await page.inputValue('#target'), red, 'recuerda la baraja activa');

  // Repartir copias y marcar comandante
  await tab('list'); await page.selectOption('#fDeck', mine);
  assert((await text('#count')).startsWith('4 cartas'));
  await page.click('tr:has-text("Beta") td:nth-child(3) button');
  await page.click('#assign .line:has-text("Mi Commander") >> text="−"');
  await page.click('#assign .line:has-text("Rojo rápido") >> text="+"');
  await page.click('#assign .line:has-text("Mi Commander") >> text=Comandante');
  await shot('repartir');
  await page.click('#assign >> text=Listo'); await page.waitForTimeout(200);
  ({ c } = await data()); assert.deepStrictEqual([c[1].qty, c[1].decks], [3, { [mine]: 2, [red]: 1 }]);
  assert((await text('tbody')).includes('👑 Beta')); await shot('coleccion');

  // En una baraja, quitar una copia quita la de esa baraja
  await page.click('tr:has-text("Beta") td:nth-child(1) >> text="−"');
  ({ c } = await data()); assert.deepStrictEqual([c[1].qty, c[1].decks], [2, { [mine]: 1, [red]: 1 }]);

  // Mover lo filtrado
  await page.selectOption('#fColor', 'Rojo'); await page.selectOption('#moveTo', red); await page.click('#move');
  ({ c } = await data()); assert.deepStrictEqual(c[0].decks, { [red]: 1 });

  // Escanear baraja a baraja
  const scan = async n => { await page.fill('#query', 'm21 ' + n); await page.click('#manual button'); await page.click('#results li button'); };
  await tab('decks'); await page.click('#scanDeck');
  assert((await text('#deckState')).includes('Escanea primero el comandante')); await shot('guia1');
  await scan(10);
  assert((await text('#deckState')).startsWith('1 de 100'));
  let deck = (await data()).d.at(-1); assert.deepStrictEqual([deck.name, deck.commander], ['Jefe', 'k10']);
  await page.click('#last >> text=−1');
  assert((await text('#deckState')).includes('comandante'), 'al quitarlo se vuelve a pedir');
  await scan(10); await scan(5); await scan(5);
  assert((await text('#deckState')).includes('ya estaba')); await page.evaluate(() => scrollTo(0, 0)); await shot('guia2');
  await page.click('#last >> text=−1'); assert((await text('#deckState')).startsWith('2 de 100'));
  await page.click('#endDeck'); await page.fill('#assign .line:has-text("Isla") input', '35'); await shot('guia3');
  await page.click('#assign >> text=Siguiente baraja'); await page.waitForTimeout(200);
  assert((await text('#deckState')).includes('Escanea primero el comandante'));
  deck = (await data()).d; assert.deepStrictEqual([deck.length, deck[2].basics.U, deck[3].waiting], [4, 35, true]);
  await page.click('#endDeck'); assert.strictEqual((await data()).d.length, 3, 'cancelar no deja barajas vacías');
  assert.strictEqual(await page.inputValue('#target'), '-');
  await tab('list');

  // Baraja sin comandante: se deduce por el nombre, y se puede elegir a mano
  await page.evaluate(() => {
    const c = JSON.parse(localStorage['mtg-coleccion-v1']), d = JSON.parse(localStorage['mtg-barajas-v1']);
    const card = (id, name, english) => ({ id, foil: false, qty: 1, name, english, set: 'CMM', setName: 'x', number: '1', lang: 'es', color: 'Azul', type: 'Criatura', cmc: 3, decks: { els: 1 } });
    c.push(card('e1', 'Elsha del Infinito', 'Elsha of the Infinite'), card('e2', 'Narset', 'Narset, Enlightened Master'), card('e3', 'Anillo solar', 'Sol Ring'));
    d.push({ id: 'els', name: 'Elsha' });
    localStorage['mtg-coleccion-v1'] = JSON.stringify(c); localStorage['mtg-barajas-v1'] = JSON.stringify(d);
  });
  await page.reload(); await tab('decks');
  const elsha = page.locator('#deckList li:has(b:text-is("Elsha"))');
  await elsha.locator('text=👑 Elsha del Infinito').waitFor({ timeout: 15000 });
  await page.evaluate(() => { navigator.clipboard.writeText = async t => { window.copied = t; }; });
  await elsha.locator('text=Copiar lista').click();
  assert.strictEqual(await page.evaluate(() => window.copied), 'Commander\n1 Elsha of the Infinite\n\nDeck\n1 Narset, Enlightened Master\n1 Sol Ring');
  await elsha.locator('text=Cambiar comandante').click(); await shot('comandante');
  assert(!(await text('#assign')).includes('Anillo solar'), 'solo criaturas legendarias');
  await page.click('#assign .line:has-text("Narset") button'); await page.waitForTimeout(200);
  assert((await elsha.textContent()).includes('👑 Narset'));
  await elsha.locator('text=Cambiar comandante').click(); await page.click('#assign >> text=Quitar comandante'); await page.waitForTimeout(200);
  assert((await elsha.textContent()).includes('Elegir comandante'), 'si se quita a mano no se vuelve a deducir');
  await shot('elsha');
  await tab('list');

  // Copia de seguridad: ida y vuelta, y formato antiguo
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
  const copy = fs.readFileSync(await dl.path()), before = await data();
  await tab('decks'); await shot('barajas');
  await page.click('#deckList li:has-text("Rojo rápido") >> text=Eliminar baraja');
  let now = await data(); assert.strictEqual(now.d.length, 3); assert.strictEqual(now.c.length, before.c.length, 'deshacer no borra cartas');
  await page.setInputFiles('#restore', { name: 'c.json', mimeType: 'application/json', buffer: copy });
  await page.waitForTimeout(300); assert.deepStrictEqual(await data(), before);
  await page.setInputFiles('#restore', { name: 'v.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([card('z', 'Zeta', 2, 'Verde')])) });
  await page.waitForTimeout(300); now = await data(); assert.strictEqual(now.c[0].name, 'Zeta'); assert.deepStrictEqual(now.d, []);
  assert.deepStrictEqual(errors, []);
  console.log('OK barajas'); await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
