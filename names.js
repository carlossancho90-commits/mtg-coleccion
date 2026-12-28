// Reconoce el nombre de una carta aunque el OCR falle en alguna letra, con la lista de vendor/cards.json. Sin red ni DOM.
(function (root) {
  const letters = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/ +/g, ' ').trim();
  // «Cuidadora de…»: si la lectura acaba en una de estas, el nombre está cortado
  const LINKS = new Set(['de', 'del', 'la', 'el', 'lo', 'los', 'las', 'al', 'a', 'y', 'e', 'en', 'con', 'sin', 'por', 'of', 'the', 'to', 'and', 'in', 'from', 'for', 'with']);
  const isCut = text => LINKS.has(letters(text).split(' ').pop());
  const pause = () => new Promise(r => setTimeout(r));

  // Letras distintas entre dos textos; deja de contar al pasar de `max`
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i]; let low = i;
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (next[j] < low) low = next[j];
      }
      if (low > max) return max + 1;
      row = next;
    }
    return row[b.length];
  }

  async function build(data) {
    const keys = [], refs = [], index = new Map(), exact = new Map(), starts = new Map(); // comienzos de nombres más largos → cartas
    const put = (name, ref) => {
      const key = letters(name).replace(/ /g, '');
      if (key.length < 2) return;
      const at = keys.length, words = letters(name).split(' ');
      for (let i = 1; i < words.length; i++) {
        const head = words.slice(0, i).join('');
        if (!starts.has(head)) starts.set(head, new Set());
        starts.get(head).add(ref);
      }
      keys.push(key); refs.push(ref);
      if (exact.has(key)) exact.get(key).push(at); else exact.set(key, [at]);
      for (let i = 0; i < key.length - 1; i++) {
        const g = key.slice(i, i + 3);
        const list = index.get(g);
        if (!list) index.set(g, [at]); else if (list[list.length - 1] !== at) list.push(at);
      }
    };
    // Por tandas, para no bloquear la pantalla mientras se prepara
    for (let i = 0; i < data.en.length; i++) {
      put(data.en[i][0].split(' // ')[0], i * 2);
      if (i % 1500 === 0) await pause();
    }
    for (let i = 0; i < data.es.length; i++) {
      put(data.es[i][0], i * 2 + 1);
      if (i % 1500 === 0) await pause();
    }
    const hits = new Uint8Array(keys.length);

    function toCard(ref) {
      const es = ref % 2 ? data.es[ref >> 1] : null, base = data.en[es ? es[1] : ref >> 1], [id, set, number] = es ? es.slice(2) : base.slice(4);
      return {
        id, set, set_name: data.sets[set] || set, collector_number: number, lang: es ? 'es' : 'en',
        name: base[0], printed_name: es ? es[0] : undefined, type_line: data.types[base[1]], colors: [...base[2]], cmc: base[3],
        image_uris: { small: `https://cards.scryfall.io/small/front/${id[0]}/${id[1]}/${id}.jpg` }
      };
    }
    const cardOf = at => refs[at] % 2 ? data.es[refs[at] >> 1][1] : refs[at] >> 1;

    // Mejor carta para un texto leído: { card, score (0-1), margin (ventaja sobre la segunda), size }
    function match(text, lang) {
      const words = letters(text).split(' ').filter(Boolean), found = new Map();
      if (isCut(text)) {
        // Nombre cortado: solo sirve si no hay más que una carta que empiece así
        const refsOf = [...(starts.get(words.join('')) || [])], ids = new Set(refsOf.map(r => r % 2 ? data.es[r >> 1][1] : r >> 1));
        return ids.size === 1 ? { card: toCard(refsOf.find(r => (r % 2 ? 'es' : 'en') === lang) ?? refsOf[0]), score: .8, margin: 1, size: words.join('').length, longer: true } : null;
      }
      // El OCR suele añadir trozos a los lados (símbolos de maná, bordes): se prueba también sin ellos
      const tries = [[words, 1]];
      const junk = i => words.at(i)?.length <= 3, more = words.length > 1;
      if (more && junk(0)) tries.push([words.slice(1), .97]);
      if (more && junk(-1)) tries.push([words.slice(0, -1), .97]);
      if (words.length > 2 && junk(0) && junk(-1)) tries.push([words.slice(1, -1), .94]);
      if (words.length > 2 && junk(-1) && junk(-2)) tries.push([words.slice(0, -2), .94]);
      for (const [part, weight] of tries) {
        const q = part.join('');
        if (q.length < 3) continue;
        const note = (at, score) => {
          const c = cardOf(at), old = found.get(c), mine = refs[at] % 2 ? 'es' : 'en';
          if (!old || score > old.score + 1e-6 || (Math.abs(score - old.score) < 1e-6 && mine === lang)) found.set(c, { at, score, size: q.length });
        };
        if (exact.has(q)) for (const at of exact.get(q)) note(at, weight);
        hits.fill(0);
        const touched = [], grams = new Set();
        for (let i = 0; i < q.length - 1; i++) grams.add(q.slice(i, i + 3));
        for (const g of grams) for (const at of index.get(g) || []) if (hits[at]++ === 0) touched.push(at);
        const top = touched.filter(at => hits[at] > 1 && Math.abs(keys[at].length - q.length) <= Math.max(2, q.length * .35))
          .sort((a, b) => hits[b] / (keys[b].length + q.length) - hits[a] / (keys[a].length + q.length)).slice(0, 25);
        for (const at of top) {
          const size = Math.max(q.length, keys[at].length), d = distance(q, keys[at], Math.floor(size * .45));
          note(at, weight * (1 - d / size));
        }
      }
      const best = [...found.values()].sort((a, b) => b.score - a.score);
      if (!best.length || best[0].score < .55) return null;
      // `longer`: hay cartas cuyo nombre empieza igual y sigue («Cuidadora» / «Cuidadora de Saruli»)
      const longer = [...(starts.get(keys[best[0].at]) || [])].some(r => (r % 2 ? data.es[r >> 1][1] : r >> 1) !== cardOf(best[0].at));
      return { longer, card: toCard(refs[best[0].at]), score: best[0].score, margin: best[0].score - (best[1]?.score || 0), size: best[0].size };
    }
    const typeByName = new Map(data.en.map(c => [c[0], data.types[c[1]]]));
    return { match, size: keys.length, type: name => typeByName.get(name) || '' };
  }

  const api = { build, letters, isCut };
  if (typeof module !== 'undefined') module.exports = api; else root.Names = api;
})(this);
