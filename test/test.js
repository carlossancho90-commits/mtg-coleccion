// Prueba de extremo a extremo con cámara simulada y respuestas de Scryfall simuladas.
// Uso: node test/test.js
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const P = require('../parse.js');

const sets = new Set(['m21', 'mkm', 'dmu', 'znr']);
assert.deepStrictEqual(P.parseCollector('123/274 R\nM21 • ES Artista', sets), { set: 'm21', number: '123', lang: 'es' });
assert.deepStrictEqual(P.parseCollector('R 0045\nMKM * EN Artista', sets), { set: 'mkm', number: '45', lang: 'en' });
assert.deepStrictEqual(P.parseCollector('007/281 C\nDMU . SP', sets), { set: 'dmu', number: '7', lang: 'es' });
assert.deepStrictEqual(P.parseCollector('T 0003\nM21 • EN', new Set(['m21', 'tm21'])), { set: 'tm21', number: '3', lang: 'en' });
assert.strictEqual(P.parseCollector('0r0/302 C\nMKM • FR', sets), null, 'el total de la edición no es el número');
assert.strictEqual(P.parseCollector('ruido sin código', sets), null);
assert.strictEqual(P.csvCell('=1+1'), "'=1+1");
assert.strictEqual(P.csvCell('a;b'), '"a;b"');

const root = path.join(__dirname, '..');
const server = http.createServer((req, res) => {
  const f = path.join(root, new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f)) return res.writeHead(404).end();
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }[path.extname(f)];
  res.writeHead(200, type ? { 'content-type': type } : {}); fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('https://api.scryfall.com/**', route => {
    const u = new URL(route.request().url()).pathname;
    const json = u === '/sets' ? { data: [...sets].map(code => ({ code })) }
      : u === '/cards/m21/123/es' ? { id: 'x1', name: 'Test Dragon', printed_name: 'Dragón de prueba', set: 'm21', set_name: 'Core Set 2021', collector_number: '123', lang: 'es', colors: ['R'], type_line: 'Creature — Dragon', cmc: 5 } : null;
    if (u === '/cards/search' && /Gigante antiguo/.test(decodeURIComponent(route.request().url()))) {
      const print = (id, set, n) => ({ id, name: 'Old Giant', printed_name: 'Gigante antiguo', set, set_name: set, collector_number: n, lang: 'es', colors: ['R'], type_line: 'Creature — Giant', cmc: 3, released_at: '1997-01-01' });
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { data: [print('g1', '5ed', '7'), print('g2', '6ed', '9')] } });
    }
    route.fulfill({ status: json ? 200 : 404, headers: { 'access-control-allow-origin': '*' }, json: json || {} });
  });
  // Cámara falsa: dibuja una carta inventada justo en la posición del marco (3:4, marco al 84 %)
  await page.addInitScript(() => {
    // Android simulado: abre primero el gran angular; la principal es la «0»
    window.sent = [];
    navigator.mediaDevices.enumerateDevices = async () => [['w', 'camera2 2, facing back'], ['f', 'camera2 1, facing front'], ['m', 'camera2 0, facing back']].map(([deviceId, label]) => ({ kind: 'videoinput', deviceId, label }));
    const supported = navigator.mediaDevices.getSupportedConstraints();
    navigator.mediaDevices.getSupportedConstraints = () => ({ ...supported, pointsOfInterest: true });
    navigator.mediaDevices.getUserMedia = async ({ video }) => {
      const id = video.deviceId?.exact || 'w';
      const c = document.createElement('canvas'); c.width = 1440; c.height = 1920;
      const g = c.getContext('2d');
      const w = 1440 * .84, h = w * 88 / 63, x = 1440 * .08, y = (1920 - h) / 2;
      setInterval(() => {
        g.fillStyle = '#997'; g.fillRect(0, 0, c.width, c.height);
        g.save(); g.translate(c.width / 2 + 40, c.height / 2 - 30); g.rotate(.05); g.scale(.95, .95); g.translate(-c.width / 2, -c.height / 2);
        g.fillStyle = '#111'; g.fillRect(x, y, w, h);
        const old = window.testCard === 'old';
        g.fillStyle = old ? '#a43' : '#eee'; g.fillRect(x + w * .1, y + h * .12, w * .8, h * .43);
        g.fillStyle = '#eee'; g.font = '56px serif';
        g.fillText(old ? 'Gigante antiguo' : 'Dragón de prueba', x + w * .08, y + h * .092);
        g.font = '34px sans-serif';
        if (!old) {
          g.fillText('123/274 R', x + w * .06, y + h * .945);
          g.fillText('M21 • ES  Artista', x + w * .06, y + h * .975);
        }
        g.restore();
      }, 100);
      const stream = c.captureStream(10), track = stream.getVideoTracks()[0];
      track.getSettings = () => ({ deviceId: id });
      track.getCapabilities = () => ({ torch: true, zoom: { min: 1, max: 8, step: .1 }, focusMode: ['manual', 'single-shot', 'continuous'] });
      track.applyConstraints = async c => { window.sent.push({ id, ...c.advanced[0] }); };
      return stream;
    };
  });
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.click('#start');
  await page.waitForSelector('#last >> text=Dragón de prueba', { timeout: 60000 });
  await page.waitForTimeout(2000);
  assert.strictEqual(await page.textContent('#total'), '1', 'la misma carta quieta no debe sumarse dos veces');
  // Enfoque: cámara principal, continuo y con zoom; tocar enfoca en ese punto sin apagar la luz
  const sent = () => page.evaluate(() => window.sent);
  assert.deepStrictEqual((await sent())[0], { id: 'm', focusMode: 'continuous', zoom: 1.5 });
  await page.click('#torch');
  await page.click('#camera', { position: { x: 100, y: 200 } });
  const tap = (await sent()).at(-1);
  assert.strictEqual(tap.focusMode, 'single-shot'); assert.strictEqual(tap.torch, true); assert.strictEqual(tap.zoom, 1.5);
  assert(Math.abs(tap.pointsOfInterest[0].x - 100 / 370) < .02, 'punto de enfoque');
  await page.waitForTimeout(2800);
  assert.deepStrictEqual((await sent()).at(-1), { id: 'm', focusMode: 'continuous', zoom: 1.5, torch: true });
  await page.screenshot({ path: process.env.SHOT || '/dev/null', type: 'png' });
  // Carta antigua sin código: se identifica por el nombre y se elige la edición
  await page.check('#edition');
  await page.evaluate(() => { window.testCard = 'old'; });
  await page.waitForSelector('#results li', { timeout: 60000 });
  await page.waitForTimeout(1000);
  assert.strictEqual(await page.textContent('#total'), '1', 'no se añade hasta elegir la edición');
  await page.click('#results li:has-text("6ED 9") button');
  await page.waitForTimeout(1500);
  assert.strictEqual(await page.textContent('#total'), '2');
  assert.strictEqual(await page.locator('#results li').count(), 0, 'no debe volver a preguntar por la misma carta');
  // Modo rápido: basta el nombre, sin preguntar la edición; suma a la que ya se tiene
  await page.uncheck('#edition');
  for (const [name, total] of [['new', '3'], ['old', '4']]) {
    await page.evaluate(n => { window.testCard = n; }, name);
    await page.waitForFunction(n => document.querySelector('#total').textContent === n, total, { timeout: 60000 });
  }
  assert.strictEqual(await page.locator('#results li').count(), 0);
  assert.deepStrictEqual(await page.evaluate(() => JSON.parse(localStorage['mtg-coleccion-v1']).map(c => [c.set, c.qty])), [['M21', 2], ['6ED', 2]]);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.context().setOffline(true);
  await page.reload();
  await page.context().setOffline(false);
  assert.strictEqual(await page.textContent('#total'), '4', 'sin conexión debe abrir con la colección');
  await page.click('[data-tab=list]');
  const row = await page.textContent('tbody tr:has-text("M21")');
  for (const t of ['Dragón de prueba', 'M21', '123', 'Rojo', 'Criatura']) assert(row.includes(t), t);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
  assert(fs.readFileSync(await dl.path(), 'utf8').includes('Test Dragon'));
  assert.deepStrictEqual(errors, []);
  console.log('OK');
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
