// Sincroniza la colección con un repositorio privado de GitHub. Apagado hasta que se conecta.
(() => {
  const CONFIG = 'mtg-nube', FILE = 'coleccion.json', $ = s => document.querySelector(s);
  const read = () => JSON.parse(localStorage.getItem(CONFIG) || 'null'); // { repo, key, sha, hash }
  const write = c => c ? localStorage.setItem(CONFIG, JSON.stringify(c)) : localStorage.removeItem(CONFIG);

  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return s.length + '-' + (h >>> 0); };
  const base64 = s => { const b = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < b.length; i += 8192) out += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(out); };

  // Identificador que GitHub dará al archivo, calculado antes de enviarlo
  async function blobSha(text) {
    const body = new TextEncoder().encode(text), head = new TextEncoder().encode(`blob ${body.length}\0`), all = new Uint8Array(head.length + body.length);
    all.set(head); all.set(body, head.length);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function call(config, path, options = {}) {
    let r;
    try {
      r = await fetch(`https://api.github.com/repos/${config.repo}${path}`, {
        cache: 'no-store', ...options,
        headers: { Authorization: 'Bearer ' + config.key, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...options.headers }
      });
    } catch { throw new Error('sin conexión'); }
    if (r.status === 401) throw new Error('la clave no vale o ha caducado');
    if (r.status === 403) throw new Error('la clave no tiene permiso para guardar');
    return r;
  }

  function start(app) {
    let running = false, timer = 0, clash = false;

    const show = text => {
      const on = !!read();
      $('#cloudState').textContent = text || (on ? 'conectada' : 'sin conectar');
      $('#cloudOn').hidden = !on; $('#cloudForm').hidden = on; $('#cloudClash').hidden = !clash;
    };

    // `choice`: con qué versión quedarse si han cambiado las dos ('cloud' o 'local')
    async function sync(choice) {
      let config = read();
      if (!config || running) return;
      running = true; clearTimeout(timer);
      try {
        show('sincronizando…');
        // El listado da la versión aunque el archivo pase de 1 MB
        const list = await call(config, '/contents/');
        if (!list.ok && list.status !== 404) throw new Error('GitHub respondió ' + list.status);
        const files = list.ok ? await list.json() : [], remote = files.find(f => f.name === FILE)?.sha;
        // Si la app se cerró mientras guardaba, no supo que GitHub sí lo había recibido: se comprueba antes de hablar de conflicto
        if (config.sending) {
          const { sha, hash: h } = config.sending, arrived = remote === sha || (await call(config, '/git/blobs/' + sha)).ok;
          config = { repo: config.repo, key: config.key, sha: arrived ? sha : config.sha, hash: arrived ? h : config.hash };
          write(config);
        }
        const text = app.text(), dirty = hash(text) !== config.hash;
        clash = !!remote && remote !== config.sha && dirty && !app.empty() && !choice;
        if (clash) return show('⚠ hay dos versiones distintas, elige una');
        if (remote && remote !== config.sha && choice !== 'local') {
          const r = await call(config, '/contents/' + FILE, { headers: { Accept: 'application/vnd.github.raw+json' } });
          if (!r.ok) throw new Error('GitHub respondió ' + r.status);
          const before = app.text(), incoming = await r.text();
          // Si se ha añadido una carta durante la descarga, no se pisa: se vuelve a comparar
          if (before !== text) { timer = setTimeout(sync, 1000); return; }
          app.load(incoming);
          write({ ...config, sha: remote, hash: hash(app.text()) });
        } else if (dirty || !remote) {
          write({ ...config, sending: { sha: await blobSha(text), hash: hash(text) } });
          const r = await call(config, '/contents/' + FILE, { method: 'PUT', body: JSON.stringify({ message: 'Colección actualizada', content: base64(text), ...(remote ? { sha: remote } : {}) }) });
          if (r.status === 409 || r.status === 422) { timer = setTimeout(sync, 3000); return show('otro dispositivo está guardando…'); }
          if (r.status === 404) throw new Error('no encuentro el repositorio o la clave no tiene permiso');
          if (!r.ok) throw new Error('GitHub respondió ' + r.status);
          write({ ...config, sha: (await r.json()).content.sha, hash: hash(text) });
        }
        show('✓ guardada a las ' + new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }));
        if (hash(app.text()) !== read().hash) changed();
      } catch (e) { show('⚠ ' + e.message); timer = setTimeout(sync, 120000); }
      finally { running = false; }
    }

    // El diario va en su propio archivo, uno por dispositivo, y como mucho cada 5 minutos
    let diaryTimer = 0, diarySent = 0, diaryBusy = false, diaryNew = false;
    async function sendDiary() {
      const config = read();
      if (!config || !Diary.on || !Diary.size || !diaryNew || diaryBusy) return;
      if (running) { diaryTimer = setTimeout(sendDiary, 5000); return; }
      diaryBusy = true; diaryNew = false; diarySent = Date.now();
      try {
        let id = localStorage.getItem('mtg-dispositivo');
        if (!id) localStorage.setItem('mtg-dispositivo', id = Math.random().toString(36).slice(2, 8));
        const list = await call(config, '/contents/diario'), sha = list.ok ? (await list.json()).find(f => f.name === id + '.json')?.sha : undefined;
        const r = await call(config, `/contents/diario/${id}.json`, { method: 'PUT', body: JSON.stringify({ message: 'Diario del escáner', content: base64(Diary.text()), ...(sha ? { sha } : {}) }) });
        if (!r.ok) diaryNew = true;
      } catch { diaryNew = true; }
      diaryBusy = false;
    }
    Diary.listen(() => {
      diaryNew = true; clearTimeout(diaryTimer);
      diaryTimer = setTimeout(sendDiary, Math.max(20000, 300000 - (Date.now() - diarySent)));
    });
    $('#diaryOn').checked = Diary.on;
    $('#diaryOn').onchange = () => { Diary.on = $('#diaryOn').checked; };

    // Tras un cambio se espera un poco, para juntar varias cartas en un solo guardado
    function changed() {
      if (!read() || clash) return;
      clearTimeout(timer); timer = setTimeout(sync, 15000);
    }

    const [owner] = location.hostname.split('.');
    $('#cloudRepo').value = location.hostname.endsWith('.github.io') ? owner + '/mtg-datos' : '';
    $('#cloudForm').onsubmit = async e => {
      e.preventDefault();
      const config = { repo: $('#cloudRepo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, ''), key: $('#cloudKey').value.trim() };
      try {
        if (!/^[\w.-]+\/[\w.-]+$/.test(config.repo)) throw new Error('escribe el repositorio como usuario/nombre');
        show('comprobando…');
        const r = await call(config, '');
        if (!r.ok) throw new Error('no encuentro ese repositorio con esta clave');
        if (!(await r.json()).private) throw new Error('ese repositorio es público: usa uno privado');
        write(config); $('#cloudKey').value = '';
        await sync();
      } catch (err) { show('⚠ ' + err.message); }
    };
    $('#cloudNow').onclick = () => sync().then(() => { diaryNew ||= Diary.size > 0; return sendDiary(); });
    $('#useCloud').onclick = () => sync('cloud');
    $('#useLocal').onclick = () => sync('local');
    $('#cloudOff').onclick = () => {
      if (!confirm('¿Desconectar? Tu colección sigue en este dispositivo y en GitHub, pero dejará de sincronizarse.')) return;
      clearTimeout(timer); clash = false; write(null); show();
    };
    document.addEventListener('visibilitychange', () => { if (read() && !clash) sync().then(sendDiary); });
    // Con la app abierta, mira cada minuto si hay algo nuevo en la nube
    setInterval(() => { if (read() && !clash && !document.hidden) sync(); }, 60000);
    show(); sync();
    return { changed };
  }

  window.Cloud = { start };
})();
