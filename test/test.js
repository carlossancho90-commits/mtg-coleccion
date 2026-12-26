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
    route.fulfill({ status: json ? 200 : 404, headers: { 'access-control-allow-origin': '*' }, json: json || {} });
  });
  // Cámara falsa: dibuja una carta inventada justo en la posición del marco (3:4, marco al 84 %)
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement('canvas'); c.width = 1440; c.height = 1920;
      const g = c.getContext('2d');
      const w = 1440 * .84, h = w * 88 / 63, x = 1440 * .08, y = (1920 - h) / 2;
      setInterval(() => {
        g.fillStyle = '#555'; g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = '#111'; g.fillRect(x, y, w, h);
        g.fillStyle = '#eee'; g.font = '56px serif';
        g.fillText('Dragón de prueba', x + w * .08, y + h * .095);
        g.font = '34px sans-serif';
        g.fillText('123/274 R', x + w * .06, y + h * .945);
        g.fillText('M21 • ES  Artista', x + w * .06, y + h * .975);
      }, 100);
      return c.captureStream(10);
    };
  });
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.click('#start');
  await page.waitForSelector('#last >> text=Dragón de prueba', { timeout: 60000 });
  await page.waitForTimeout(2000);
  assert.strictEqual(await page.textContent('#total'), '1', 'la misma carta quieta no debe sumarse dos veces');
  await page.screenshot({ path: process.env.SHOT || '/dev/null', type: 'png' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.context().setOffline(true);
  await page.reload();
  await page.context().setOffline(false);
  assert.strictEqual(await page.textContent('#total'), '1', 'sin conexión debe abrir con la colección');
  await page.click('[data-tab=list]');
  const row = await page.textContent('tbody tr');
  for (const t of ['Dragón de prueba', 'M21', '123', 'Rojo', 'Criatura']) assert(row.includes(t), t);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
  assert(fs.readFileSync(await dl.path(), 'utf8').includes('Test Dragon'));
  assert.deepStrictEqual(errors, []);
  console.log('OK');
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
