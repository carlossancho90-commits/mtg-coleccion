// Funciones puras: interpretan el texto leído por el OCR. Sin DOM ni red.
(function (root) {
  const LANGS = { EN: 'en', ES: 'es', SP: 'es', FR: 'fr', DE: 'de', IT: 'it', PT: 'pt', JP: 'ja', JA: 'ja', KR: 'ko', KO: 'ko', RU: 'ru', CS: 'zhs', CT: 'zht' };
  // Confusiones típicas del OCR
  const SWAPS = { '0': 'OQD', 'O': '0QD', '1': 'IL', 'I': '1L', 'L': 'I1', '5': 'S', 'S': '5', '8': 'B', 'B': '8', '2': 'Z', 'Z': '2', '6': 'G', 'G': '6', 'D': '0O', 'Q': 'O0' };

  function normalize(s) {
    return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Devuelve el código de edición válido más parecido (máx. un carácter cambiado)
  function matchSet(token, sets) {
    if (sets.has(token.toLowerCase())) return token.toLowerCase();
    for (let i = 0; i < token.length; i++) {
      for (const c of SWAPS[token[i]] || '') {
        const t = (token.slice(0, i) + c + token.slice(i + 1)).toLowerCase();
        if (sets.has(t)) return t;
      }
    }
    return null;
  }

  function toNumber(s) {
    const n = s.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
    return /^\d+$/.test(n) ? String(parseInt(n, 10)) : null;
  }

  // Esquina inferior izquierda, p. ej. "123/281 R\nM21 • ES Artista" o "R 0123\nMKM • ES"
  function parseCollector(text, sets) {
    const up = (text || '').toUpperCase();
    let set = null, lang = null, setLine = -1;
    const lines = up.split('\n');
    for (let i = 0; i < lines.length && !set; i++) {
      const tokens = lines[i].split(/[^A-Z0-9]+/).filter(Boolean);
      for (let j = 0; j < tokens.length - 1; j++) {
        // Entre edición e idioma puede colarse el separador leído como letra suelta
        const next = tokens[j + 1].length === 1 && tokens[j + 2] ? tokens[j + 2] : tokens[j + 1];
        const l = LANGS[next.slice(0, 2)];
        if (!l || tokens[j].length < 3 || tokens[j].length > 5) continue;
        const s = matchSet(tokens[j], sets);
        if (s) { set = s; lang = l; setLine = i; break; }
      }
    }
    if (!set) return null;
    const around = lines.slice(0, setLine + 1).join('\n');
    const rest = /\//.test(around) ? '' : around;
    const m = around.match(/([0-9OIL]{1,4})\s*\/\s*[0-9OIL]{2,4}/) ||
      // Lo que va tras «/» es el total de la edición, nunca el número de la carta
      rest.match(/\b[CURMLTSP]\s+([0-9O]{3,4})\b/) ||
      rest.match(/\b([0-9]{3,4})\b/);
    const number = m && toNumber(m[1]);
    // Las fichas llevan la letra T y el código de la edición principal
    if (/(^|\s)T\s+\d{3,4}\b|\d\s*\/\s*\d+\s+T\b/.test(around) && sets.has('t' + set)) set = 't' + set;
    return number && number !== '0' ? { set, number, lang } : null;
  }

  // Parecido entre dos textos (coeficiente de Dice sobre pares de letras), de 0 a 1
  function similarity(a, b) {
    const grams = s => { const t = normalize(s).replace(/ /g, ''), g = []; for (let i = 0; i < t.length - 1; i++) g.push(t.slice(i, i + 2)); return g; };
    const x = grams(a), y = grams(b);
    if (!x.length || !y.length) return 0;
    const rest = y.slice(); let hit = 0;
    for (const g of x) { const k = rest.indexOf(g); if (k >= 0) { hit++; rest.splice(k, 1); } }
    return 2 * hit / (x.length + y.length);
  }

  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s; // evita que Excel lo interprete como fórmula
    return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  const api = { normalize, matchSet, parseCollector, similarity, csvCell };
  if (typeof module !== 'undefined') module.exports = api; else root.Parse = api;
})(this);
