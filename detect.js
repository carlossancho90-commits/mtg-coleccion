// Localiza la carta en la imagen y extrae zonas ya enderezadas. Sin red ni DOM.
(function (root) {
  const RATIO = 63 / 88;

  // Candidatos a borde para un lado: rectas con muchos puntos de contraste a lo largo de él.
  // `at(p, q)`: píxel a la distancia p del borde de la imagen y en la posición q a lo largo del lado.
  function sideLines(at, from, to, q0, q1) {
    const N = 48, pts = [];
    for (let i = 0; i < N; i++) {
      const q = Math.round(q0 + (q1 - q0) * (i + .5) / N), g = [];
      for (let p = from; p < to; p++) {
        let d = 0;
        for (let ch = 0; ch < 3; ch++) {
          d = Math.max(d, Math.abs(at(p - 2, q, ch) + at(p - 1, q, ch) - at(p + 1, q, ch) - at(p + 2, q, ch)) / 2);
        }
        g.push(d);
      }
      for (let k = 1; k < g.length - 1; k++) if (g[k] > 14 && g[k] >= g[k - 1] && g[k] > g[k + 1]) pts.push({ i, q, p: from + k, w: Math.min(g[k], 60) / 60 });
    }
    // Votación: desplazamiento e inclinación. Los puntos van ordenados por i, así que basta recordar el último voto.
    const mid = (q0 + q1) / 2, lines = [], M = 80, size = to + 2 * M;
    const count = new Uint8Array(size), score = new Float32Array(size), last = new Int8Array(size), top = new Float32Array(size);
    for (let s = -14; s <= 14; s++) {
      const slope = s / 100;
      count.fill(0); score.fill(0); last.fill(-1);
      for (const pt of pts) {
        const c = Math.round(pt.p - slope * (pt.q - mid)) + M;
        for (let k = Math.max(0, c - 1); k <= c + 1 && k < size; k++) {
          const w = pt.w * (k === c ? 1 : .8);
          if (last[k] !== pt.i) { last[k] = pt.i; count[k]++; score[k] += .5 + .5 * w; top[k] = w; }
          else if (w > top[k]) { score[k] += .5 * (w - top[k]); top[k] = w; }
        }
      }
      for (let k = 0; k < size; k++) if (count[k] >= N * .55) lines.push({ c: k - M, slope, mid, score: score[k] / N });
    }
    lines.sort((a, b) => b.score - a.score);
    const keep = [];
    for (const l of lines) {
      if (keep.length >= 5) break;
      if (keep.every(k => Math.abs(k.c - l.c) > 4)) keep.push(l);
    }
    return keep;
  }

  const cross = (h, v) => { // h: y = c + m(x - mid); v: x = c + m(y - mid)
    const x = (v.c + v.slope * (h.c - h.slope * h.mid - v.mid)) / (1 - v.slope * h.slope);
    return [x, h.c + h.slope * (x - h.mid)];
  };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // Iguala el contraste (poca luz) y suaviza el ruido
  function clean({ data, width: W, height: H }) {
    const hist = new Array(256).fill(0), out = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i += 4) hist[Math.max(data[i], data[i + 1], data[i + 2])]++;
    let hi = 255, acc = 0; while (hi > 40 && (acc += hist[hi]) < W * H * .02) hi--;
    const gain = Math.min(5, Math.max(1, 215 / hi));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      let sum = 0, n = 0;
      for (let b = Math.max(0, y - 1); b <= Math.min(H - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(W - 1, x + 1); a++) { sum += data[(b * W + a) * 4 + c]; n++; }
      out[(y * W + x) * 4 + c] = sum / n * gain;
    }
    return { data: out, width: W, height: H };
  }

  // img: {data, width, height} reducida y pasada por clean(); frame: {x, y, w, h} guía en esos píxeles.
  // Devuelve hasta `max` cuadriláteros [↖, ↗, ↘, ↙], de más a menos probable.
  function findCard(img, frame, max = 3) {
    const { data, width: W, height: H } = img;
    const px = (x, y, ch) => data[(Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4 + ch];
    const { x, y, w, h } = frame, inX = w * .3, inY = h * .27;
    const qx = [x + w * .15, x + w * .85], qy = [y + h * .12, y + h * .88];
    const flip = (l, size) => ({ ...l, c: size - 1 - l.c, slope: -l.slope });
    const left = sideLines((p, q, c) => px(p, q, c), 2, Math.round(x + inX), ...qy);
    const right = sideLines((p, q, c) => px(W - 1 - p, q, c), 2, Math.round(W - x - w + inX), ...qy).map(l => flip(l, W));
    const top = sideLines((p, q, c) => px(q, p, c), 2, Math.round(y + inY), ...qx);
    const bottom = sideLines((p, q, c) => px(q, H - 1 - p, c), 2, Math.round(H - y - h + inY), ...qx).map(l => flip(l, H));
    const found = [];
    for (const l of left) for (const r of right) for (const t of top) for (const b of bottom) {
      if (Math.abs(l.slope - r.slope) > .1 || Math.abs(t.slope - b.slope) > .1) continue;
      // El giro inclina igual los cuatro lados
      if (Math.abs((l.slope + r.slope) / 2 + (t.slope + b.slope) / 2) > .05) continue;
      const q = [cross(t, l), cross(t, r), cross(b, r), cross(b, l)];
      const cw = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, ch = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
      const off = Math.abs(cw / ch / RATIO - 1);
      if (off > .07) continue;
      // Entre el borde exterior y el marco interior de la carta interesa el exterior
      found.push({ q, score: l.score + r.score + t.score + b.score - off * 14 + 3 * (cw * ch) / (w * h) });
    }
    found.sort((a, b) => b.score - a.score);
    const out = [];
    for (const f of found) {
      if (out.length >= max) break;
      if (out.every(o => o.some((p, i) => dist(p, f.q[i]) > w * .025))) out.push(f.q);
    }
    return out;
  }

  // Homografía del cuadrado unidad al cuadrilátero
  function unitTo([a, b, c, d]) {
    const dx1 = b[0] - c[0], dx2 = d[0] - c[0], sx = a[0] - b[0] + c[0] - d[0];
    const dy1 = b[1] - c[1], dy2 = d[1] - c[1], sy = a[1] - b[1] + c[1] - d[1];
    const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
    const A = b[0] - a[0] + g * b[0], B = d[0] - a[0] + h * d[0], D = b[1] - a[1] + g * b[1], E = d[1] - a[1] + h * d[1];
    return (u, v) => { const z = g * u + h * v + 1; return [(A * u + B * v + a[0]) / z, (D * u + E * v + a[1]) / z]; };
  }

  // Realza trazos claros (sign 1) u oscuros (sign -1) respecto a su entorno: sirve con fondos con textura
  function strokes(g, W, H, r, sign) {
    const S = new Float64Array((W + 1) * (H + 1)), v = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0, row = 0; x < W; x++) {
      row += g[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row;
    }
    let max = 1; const top = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
      const m = (S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      const d = v[y * W + x] = Math.max(0, sign * (g[y * W + x] - m));
      if ((x + y) % 7 === 0) top.push(d);
    }
    top.sort((a, b) => a - b); max = Math.max(8, top[Math.floor(top.length * .97)]);
    return Uint8ClampedArray.from(v, d => 255 - 255 * Math.min(1, d / max));
  }

  // Zona de la carta (en proporciones 0-1) enderezada, con texto oscuro sobre claro.
  // mode: 'bw' (blanco y negro), 'gray', 'light' (letra clara) o 'dark' (letra oscura)
  function zone(img, quad, { x, y, w, h }, width, mode) {
    const { data, width: W, height: H } = img, map = unitTo(quad);
    const height = Math.round(width * h / w / RATIO), g = new Uint8ClampedArray(width * height), hist = new Array(256).fill(0);
    for (let j = 0, n = 0; j < height; j++) for (let i = 0; i < width; i++, n++) {
      const [px, py] = map(x + w * (i + .5) / width, y + h * (j + .5) / height);
      const x0 = Math.min(W - 2, Math.max(0, Math.floor(px))), y0 = Math.min(H - 2, Math.max(0, Math.floor(py)));
      const fx = Math.min(1, Math.max(0, px - x0)), fy = Math.min(1, Math.max(0, py - y0)), k = (y0 * W + x0) * 4;
      const lum = o => .3 * data[o] + .6 * data[o + 1] + .1 * data[o + 2];
      g[n] = (lum(k) * (1 - fx) + lum(k + 4) * fx) * (1 - fy) + (lum(k + W * 4) * (1 - fx) + lum(k + W * 4 + 4) * fx) * fy;
      hist[g[n]]++;
    }
    if (mode === 'light' || mode === 'dark') {
      const t = strokes(g, width, height, Math.round(height / (h > .06 ? 8 : 4)), mode === 'light' ? 1 : -1), rgba = new Uint8ClampedArray(t.length * 4);
      for (let i = 0; i < t.length; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = t[i]; rgba[i * 4 + 3] = 255; }
      return { data: rgba, width, height };
    }
    // Umbral de Otsu
    const total = g.length; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let n = 0, s = 0, best = 0, th = 128;
    for (let t = 0; t < 256; t++) {
      n += hist[t]; s += t * hist[t]; if (!n || n === total) continue;
      const between = n * (total - n) * (s / n - (sum - s) / (total - n)) ** 2;
      if (between > best) { best = between; th = t; }
    }
    let dark = 0, lo = 0, hi = 255, acc = 0; for (let t = 0; t <= th; t++) dark += hist[t];
    while (lo < 254 && (acc += hist[lo]) < total * .01) lo++;
    acc = 0; while (hi > lo + 1 && (acc += hist[hi]) < total * .01) hi--;
    if (mode === 'bw') {
      // Muchísimos cambios de blanco a negro: es la textura del fondo, no letras; leerla solo haría perder tiempo
      let flips = 0;
      for (let i = 1; i < total; i++) if (i % width && (g[i] > th) !== (g[i - 1] > th)) flips++;
      if (flips / total > .13) return null;
    }
    const invert = dark > total / 2, out = new Uint8ClampedArray(total * 4);
    for (let i = 0; i < total; i++) {
      let v = mode === 'bw' ? (g[i] > th ? 255 : 0) : Math.min(255, Math.max(0, (g[i] - lo) * 255 / (hi - lo)));
      if (invert) v = 255 - v;
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = 255;
    }
    return { data: out, width, height };
  }

  // Sobre fondo oscuro el borde negro no se distingue y se detecta el marco interior: aquí se amplía (en mm)
  function outset(quad, bottom) {
    const map = unitTo(quad), x = 3 / 57, H = 85 - bottom, t = 3 / H, b = bottom / H;
    return [map(-x, -t), map(1 + x, -t), map(1 + x, 1 + b), map(-x, 1 + b)];
  }

  // ¿Es el marco interior? Entonces hay negro justo por fuera y color justo por dentro
  function isInner(img, quad) {
    const { data, width: W, height: H } = img, map = unitTo(quad);
    const light = (u, v) => {
      const [x, y] = map(u, v).map(Math.round), k = (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4;
      return Math.max(data[k], data[k + 1], data[k + 2]);
    };
    let sides = 0;
    for (const at of [(t, d) => [t, -d], (t, d) => [t, 1 + d], (t, d) => [-d, t], (t, d) => [1 + d, t]]) {
      const mid = d => { const v = []; for (let t = .1; t < .92; t += .04) v.push(light(...at(t, d))); return v.sort((a, b) => a - b)[v.length >> 1]; };
      const out = mid(.022);
      if (out < 75 && mid(-.02) > out + 25) sides++;
    }
    return sides >= 3;
  }

  const api = { clean, findCard, zone, unitTo, outset, isInner };
  if (typeof module !== 'undefined') module.exports = api; else root.Detect = api;
})(this);
