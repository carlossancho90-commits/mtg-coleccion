// Prueba de la sincronización con un GitHub simulado y dos dispositivos. Uso: node test/cloud.js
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
  const browser = await chromium.launch(), errors = [];
  const crypto = require('crypto'), blob = t => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(t)}\0${t}`).digest('hex'), stored = new Set();
  let file = null, open = false, puts = 0, cut = false;
  const github = async route => {
    const q = route.request(), p = new URL(q.url()).pathname, cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const send = (status, json) => route.fulfill({ status, headers: cors, json });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (q.headers().authorization !== 'Bearer buena') return send(401, {});
    if (p === '/repos/yo/mtg-datos') return send(200, { private: !open });
    if (p.includes('/git/blobs/')) return stored.has(p.split('/').pop()) ? send(200, {}) : send(404, {});
    if (p.endsWith('/contents/')) return file ? send(200, [{ name: 'coleccion.json', sha: file.sha }]) : send(404, {});
    if (q.method() === 'PUT') {
      const b = q.postDataJSON(); puts++;
      if (file && b.sha !== file.sha) return send(409, {});
      const text = Buffer.from(b.content, 'base64').toString('utf8');
      file = { sha: blob(text), text }; stored.add(file.sha);
      if (cut) { cut = false; return route.abort(); } // llega a GitHub, pero la app no recibe la respuesta
      return send(200, { content: { sha: file.sha } });
    }
    return route.fulfill({ status: 200, headers: cors, body: file.text });
  };
  const card = (id, name) => ({ id, foil: false, qty: 1, name, english: name, set: 'M21', setName: 'x', number: '1', lang: 'es', color: 'Rojo', type: 'Criatura', cmc: 2 });
  async function device(cards) {
    const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    await page.route('https://api.github.com/**', github);
    await page.goto(`http://localhost:${server.address().port}/`);
    await page.evaluate(c => { localStorage['mtg-coleccion-v1'] = c; }, JSON.stringify(cards)); await page.reload();
    await page.click('nav [data-tab=list]'); await page.click('#cloud summary');
    return page;
  }
  const connect = async (p, key = 'buena') => { await p.fill('#cloudRepo', 'https://github.com/yo/mtg-datos'); await p.fill('#cloudKey', key); await p.click('#cloudForm button'); };
  const state = (p, t) => p.waitForFunction(t => document.querySelector('#cloudState').textContent.includes(t), t, { timeout: 8000 });
  const names = p => p.evaluate(() => JSON.parse(localStorage['mtg-coleccion-v1']).map(c => c.name + c.qty));

  const phone = await device([card('a', 'Dragón ñandú')]);
  await connect(phone, 'mala'); await state(phone, 'la clave no vale');
  open = true; await connect(phone); await state(phone, 'es público'); assert.strictEqual(file, null, 'nunca guarda en un repositorio público'); open = false;
  await connect(phone); await state(phone, 'guardada');
  assert.strictEqual(JSON.parse(file.text).cards[0].name, 'Dragón ñandú'); assert(!file.text.includes('buena'), 'la clave no se guarda en la copia');

  // La tablet, vacía, recibe la colección; un cambio en ella llega al móvil
  const tablet = await device([]);
  await connect(tablet); await state(tablet, 'guardada'); assert.deepStrictEqual(await names(tablet), ['Dragón ñandú1']);
  await tablet.click('tbody td:first-child >> text="+"'); await tablet.click('#cloudNow'); await state(tablet, 'guardada');
  const synced = p => p.waitForFunction(s => { const c = JSON.parse(localStorage['mtg-nube']); return c.sha === s && !c.sending; }, file.sha, { timeout: 8000 });
  await tablet.waitForTimeout(500); await synced(tablet);
  await phone.click('#cloudNow'); await synced(phone);
  assert.deepStrictEqual(await names(phone), ['Dragón ñandú2']);
  const n = puts; await phone.click('#cloudNow'); await phone.waitForTimeout(500); assert.strictEqual(puts, n, 'sin cambios no guarda');

  // El guardado llega pero la app no se entera, y luego otro cambia la nube: no es un conflicto, se descarga sin más
  cut = true; await phone.click('tbody td:first-child >> text="+"'); await phone.click('#cloudNow'); await state(phone, 'sin conexión');
  await tablet.click('#cloudNow'); await tablet.waitForTimeout(500); await synced(tablet);
  await tablet.click('tbody td:first-child >> text="−"'); await tablet.click('#cloudNow'); await tablet.waitForTimeout(500); await synced(tablet);
  await phone.click('#cloudNow'); await phone.waitForTimeout(500); await synced(phone);
  assert.deepStrictEqual(await names(phone), ['Dragón ñandú2']); assert(await phone.locator('#cloudClash').isHidden(), 'aviso falso de conflicto');

  // Cambian los dos: pregunta y no pisa nada
  await tablet.click('tbody td:first-child >> text="+"'); await tablet.click('#cloudNow'); await tablet.waitForTimeout(500); await synced(tablet);
  await phone.click('tbody td:first-child >> text="−"'); await phone.click('#cloudNow'); await state(phone, 'dos versiones');
  assert.deepStrictEqual(await names(phone), ['Dragón ñandú1']); assert(file.text.includes('"qty":3'));
  await phone.click('#useCloud'); await state(phone, 'guardada'); assert.deepStrictEqual(await names(phone), ['Dragón ñandú3']);
  await phone.click('#cloudOff'); assert.strictEqual(await phone.evaluate(() => localStorage['mtg-nube']), undefined);
  assert.deepStrictEqual(errors, []);
  console.log('OK nube'); await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
