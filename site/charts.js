// Small SVG charts: line, columns (stacked), ranked bars, heat map. All text goes in through textContent.
// One accent: the line or bar that matters. Everything beside it sits in neutral steps.
export const el = (tag, props = {}, ...kids) => {
  const svg = /^(svg|g|path|rect|line|circle|text)$/.test(tag), n = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) n.style.setProperty(p, x);
    else if (!svg && k in n && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(9).filter((x) => x != null && x !== false).map((x) => x instanceof Node ? x : String(x)));
  return n;
};
export const SERIES = ['var(--accent)', 'var(--n1)', 'var(--n2)', 'var(--n3)'];

let tip;
function showTip(x, y, title, rows) {
  tip ??= document.body.appendChild(el('div', { class: 'tip', role: 'status' }));
  tip.replaceChildren(el('div', { class: 'tip-title' }, title), ...rows.map((r) => el('div', { class: 'tip-row' }, el('i', { style: { background: r.color ?? 'transparent' } }), el('b', {}, r.value), el('span', {}, r.name))));
  tip.style.display = 'block';
  const b = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - b.width - 8, x + 14))}px`;
  tip.style.top = `${y + b.height + 20 > innerHeight ? Math.max(8, y - b.height - 12) : y + 14}px`;
}
export const hideTip = () => { if (tip) tip.style.display = 'none'; };
addEventListener('scroll', hideTip, true);

export function ticks(max, want = 4) {
  if (!(max > 0)) return [0, 1];
  const raw = max / want, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find((m) => m * p >= raw) * p, out = [];
  for (let v = 0; ; v += step) { out.push(+v.toPrecision(12)); if (v >= max) return out; }
}
// Draws again when its place changes size. A chart next to a longer list grows with it (style.css: the svg floats, the box decides).
function live(height, draw) {
  const box = el('div', { class: 'plot', style: { 'min-height': `${height}px` } });
  let w = 0, h = 0;
  new ResizeObserver(([e]) => { const n = Math.round(e.contentRect.width), t = Math.max(height, Math.min(520, Math.round(e.contentRect.height))); if (n && (n !== w || t !== h)) { w = n; h = t; box.replaceChildren(draw(n, t)); } }).observe(box);
  return box;
}
// a curve through every point that never swings above or below its neighbours (monotone cubic)
function curve(p) {
  if (p.length < 3) return p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  const n = p.length, d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  let out = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`; for (let i = 0; i < n - 1; i++) { const h = (p[i + 1][0] - p[i][0]) / 3; out += `C${(p[i][0] + h).toFixed(1)} ${(p[i][1] + m[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)} ${(p[i + 1][1] - m[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)} ${p[i + 1][1].toFixed(1)}`; }
  return out;
}
const ink = (s) => (s.dash ? `repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px)` : s.color); // the key of a dashed line is dashed too
export const legend = (items, line) => items.length < 2 ? null : el('div', { class: 'legend' }, items.map((s) => el('span', {}, el('i', { class: line || s.dash ? 'key-line' : 'key-box', style: { background: ink(s) } }), s.name)));

// series: [{name, color, dash, values: [number|null]}], labels: [text], refs: [{value, name}]
export function lines({ series, labels, format, refs = [], height = 220, full = labels, tick = format }) {
  const draw = (W, H) => {
    const max = Math.max(0, ...series.flatMap((s) => s.values.filter((v) => v != null)), ...refs.map((r) => r.value)), ys = ticks(max), top = ys.at(-1);
    const L = Math.max(...ys.map((v) => tick(v, top).length)) * 7.3 + 14, R = 14, T = 12, B = 24, w = W - L - R, h = H - T - B;
    const X = (i) => L + (labels.length < 2 ? w / 2 : (i / (labels.length - 1)) * w), Y = (v) => T + h - (v / top) * h;
    const svg = el('svg', { width: W, height: H, role: 'img', 'aria-label': series.map((s) => s.name).join(', ') });
    for (const v of ys) svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, tick(v, top)));
    xAxis(svg, labels, X, H - 6, w);
    for (const s of [...series].reverse()) {
      const runs = []; s.values.forEach((v, i) => { if (v == null) return; if (i && s.values[i - 1] != null && runs.length) runs.at(-1).push([X(i), Y(v)]); else runs.push([[X(i), Y(v)]]); });
      for (const run of runs) {
        if (run.length === 1) { svg.append(el('circle', { cx: run[0][0], cy: run[0][1], r: 4, fill: s.color })); continue; }
        if (s === series[0] && !s.quiet) svg.append(el('path', { d: `${curve(run)}L${run.at(-1)[0]} ${Y(0)}L${run[0][0]} ${Y(0)}Z`, fill: s.color, opacity: .08 }));
        svg.append(el('path', { d: curve(run), fill: 'none', stroke: s.color, 'stroke-width': s === series[0] || s.dash ? 2 : 1.5, 'stroke-dasharray': s.dash && '6 5', 'stroke-linejoin': 'round', 'stroke-linecap': s.dash ? 'butt' : 'round' }));
      }
    }
    let lastY = -99;
    for (const r of [...refs].sort((a, b) => b.value - a.value)) { const y = Math.max(Y(r.value) - 5, lastY + 13); lastY = y; svg.append(el('line', { x1: L, x2: W - R, y1: Y(r.value), y2: Y(r.value), class: 'ref' }), el('text', { x: W - R, y, 'text-anchor': 'end', class: 'halo' }, `${r.name} ${format(r.value)}`)); }
    const hair = el('line', { y1: T, y2: T + h, class: 'hair', visibility: 'hidden' }), dots = series.map((s) => el('circle', { r: 4.5, fill: s.color, class: 'ring', visibility: 'hidden' }));
    svg.append(hair, ...dots);
    svg.addEventListener('pointermove', (e) => {
      const i = Math.max(0, Math.min(labels.length - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left - L) / w) * (labels.length - 1))));
      hair.setAttribute('x1', X(i)); hair.setAttribute('x2', X(i)); hair.setAttribute('visibility', 'visible');
      series.forEach((s, n) => { const v = s.values[i]; dots[n].setAttribute('visibility', v == null ? 'hidden' : 'visible'); if (v != null) { dots[n].setAttribute('cx', X(i)); dots[n].setAttribute('cy', Y(v)); } });
      showTip(e.clientX, e.clientY, full[i], [...series.map((s) => ({ color: ink(s), name: s.name, value: s.values[i] == null ? 'chưa có' : format(s.values[i]) })), ...refs.map((r) => ({ name: r.name, value: format(r.value) }))]);
    });
    svg.addEventListener('pointerleave', () => { hideTip(); hair.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); });
    return svg;
  };
  return el('div', {}, legend(series, true), live(height, draw));
}
function xAxis(svg, labels, X, y, w) {
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(w / 62))));
  labels.forEach((t, i) => { if (i % every === 0 && (i + every / 2 < labels.length || i === labels.length - 1)) svg.append(el('text', { x: X(i), y, 'text-anchor': 'middle' }, t)); });
}
export function columns({ series, labels, format, height = 220, full = labels, mark = -1, tick = format }) {
  const draw = (W, H) => {
    const totals = labels.map((_, i) => series.reduce((n, s) => n + (s.values[i] || 0), 0)), ys = ticks(Math.max(0, ...totals)), top = ys.at(-1);
    const L = Math.max(...ys.map((v) => tick(v, top).length)) * 7.3 + 14, R = 8, T = 14, B = 24, w = W - L - R, h = H - T - B, band = w / labels.length, bw = Math.max(1.5, Math.min(24, band - 2));
    const X = (i) => L + band * (i + .5), Y = (v) => T + h - (v / top) * h, svg = el('svg', { width: W, height: H, role: 'img', 'aria-label': series.map((s) => s.name).join(', ') });
    for (const v of ys) svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, tick(v, top)));
    xAxis(svg, labels, X, H - 6, w);
    labels.forEach((t, i) => {
      const g = el('g', { class: 'bar' }); let base = 0;
      const shown = series.filter((s) => s.values[i] > 0);
      shown.forEach((s, n) => { const y0 = Y(base), y1 = Y(base + s.values[i]), gap = n && y0 - y1 > 3 ? 2 : 0; base += s.values[i]; g.append(el('path', { d: column(X(i) - bw / 2, y1, bw, Math.max(.5, y0 - y1 - gap), n === shown.length - 1 ? Math.min(4, bw / 2) : 0), fill: s.color })); });
      if (i === mark) g.append(el('text', { x: X(i), y: Y(totals[i]) - 5, 'text-anchor': 'middle', class: 'strong' }, format(totals[i])));
      g.append(el('rect', { x: L + band * i, y: T, width: band, height: h, fill: 'transparent' }));
      g.addEventListener('pointermove', (e) => showTip(e.clientX, e.clientY, full[i], [...series.map((s) => ({ color: s.color, name: s.name, value: s.values[i] == null ? 'chưa có' : format(s.values[i]) })), ...(series.length > 1 ? [{ name: 'Tổng', value: format(totals[i]) }] : [])]));
      g.addEventListener('pointerleave', hideTip); svg.append(g);
    });
    return svg;
  };
  return el('div', {}, legend(series), live(height, draw));
}
// Bars side by side, one group per label, each with its own dashed line. series: [{name, color, values, goals}], tips[i]: more rows of the tooltip
export function groups({ series, goal, labels, format, height = 240, tips = [] }) {
  const line = { name: goal, color: 'var(--ink)', dash: true };
  const draw = (W, H) => {
    const ys = ticks(Math.max(0, ...series.flatMap((s) => [...s.values, ...s.goals]).filter((v) => v != null))), top = ys.at(-1), L = Math.max(...ys.map((v) => format(v).length)) * 7.3 + 14, R = 8, T = 20, B = 24, w = W - L - R, h = H - T - B, band = w / labels.length;
    const bw = Math.min(40, (band - 24) / series.length - 8), Y = (v) => T + h - (v / top) * h, svg = el('svg', { width: W, height: H, role: 'img', 'aria-label': `${series.map((s) => s.name).join(', ')}: ${labels.join(', ')}` });
    for (const v of ys) svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, format(v)));
    labels.forEach((t, i) => {
      const mid = L + band * (i + .5), g = el('g', { class: 'bar' }), there = series.filter((s) => s.values[i] != null);
      there.forEach((s, n) => {
        const v = s.values[i], x = mid + (n - there.length / 2) * (bw + 8) + 4;
        g.append(el('path', { d: column(x, Y(v), bw, Math.max(1, Y(0) - Y(v)), 4), fill: s.color }), el('text', { x: x + bw / 2, y: Y(Math.max(v, s.goals[i] ?? 0)) - 6, 'text-anchor': 'middle', class: 'strong' }, format(v)));
        if (s.goals[i] != null) g.append(el('line', { x1: x - 4, x2: x + bw + 4, y1: Y(s.goals[i]), y2: Y(s.goals[i]), stroke: line.color, 'stroke-width': 2, 'stroke-dasharray': '6 5' }));
      });
      g.append(el('text', { x: mid, y: H - 6, 'text-anchor': 'middle' }, t.length * 7.3 > band ? `${t.slice(0, Math.max(3, Math.floor(band / 7.3) - 1))}…` : t), el('rect', { x: L + band * i, y: T, width: band, height: h + B, fill: 'transparent' }));
      g.addEventListener('pointermove', (e) => showTip(e.clientX, e.clientY, t, [...series.flatMap((s) => [{ color: s.color, name: s.name, value: s.values[i] == null ? 'chưa có' : format(s.values[i]) }, ...(s.goals[i] == null ? [] : [{ color: ink(line), name: goal.toLowerCase(), value: format(s.goals[i]) }])]), ...(tips[i] ?? [])]));
      g.addEventListener('pointerleave', hideTip); svg.append(g);
    });
    return svg;
  };
  return el('div', {}, legend([...series, line]), live(height, draw));
}
const column = (x, y, w, h, r) => { r = Math.min(r, h); return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`; };

// A ranking: name, number, a thin bar under both. rows: [{name, value, note, tip: [{name, value}], onclick}]
// lead = the row that gets the accent (default: the biggest); 'all' for lists where every row matters the same.
export function bars({ rows, format, lead }) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1, first = lead ?? rows.findIndex((r) => r.value === max);
  return el('div', { class: 'bars' }, rows.map((r, i) => {
    const row = el(r.onclick ? 'button' : 'div', { class: `bar-row${i === first ? ' lead' : ''}`, onclick: r.onclick, tabindex: r.onclick ? null : 0 }, el('span', { class: 'bar-name' }, r.name), el('span', { class: 'bar-value' }, format(r.value)), el('span', { class: 'bar-track' }, el('i', { style: { width: `${(Math.max(0, r.value / max) * 100).toFixed(2)}%` } })));
    const tell = (x, y) => showTip(x, y, r.name, [{ value: format(r.value), name: r.note ?? '' }, ...(r.tip ?? [])]);
    row.addEventListener('pointermove', (e) => tell(e.clientX, e.clientY)); row.addEventListener('pointerleave', hideTip); row.addEventListener('focus', () => { if (row.matches(':focus-visible')) { const b = row.getBoundingClientRect(); tell(b.left + b.width / 2, b.bottom); } }); row.addEventListener('blur', hideTip);
    return row;
  }));
}
// values[row][column]; one hue, light to dark
export function heat({ rows, cols, values, format, name, showText = false, max = Math.max(...values.flat().filter((v) => v != null), 0), every = 1 }) {
  return el('div', { class: `heat${showText ? ' heat-text' : ''}`, style: { '--cols': cols.length } }, el('span'), cols.map((c, i) => el('span', { class: 'heat-col' }, i % every ? '' : c)),
    rows.flatMap((r, y) => [el('span', { class: 'heat-row' }, r), ...cols.map((c, x) => {
      const v = values[y][x], share = v == null || !max ? 0 : Math.min(1, v / max);
      const cell = el('span', { class: `cell${share > .55 ? ' dark' : ''}${v == null ? ' none' : ''}`, style: { '--p': `${Math.round(share * 100)}%` }, tabindex: -1 }, showText && v != null ? format(v) : '');
      cell.addEventListener('pointermove', (e) => showTip(e.clientX, e.clientY, name(y, x), [{ value: v == null ? 'chưa có' : format(v), name: '' }])); cell.addEventListener('pointerleave', hideTip);
      return cell;
    })]));
}
export const table = (head, rows, cls = '') => el('div', { class: 'scroll' }, el('table', { class: cls }, el('thead', {}, el('tr', {}, head.map((h) => el('th', { class: h.num ? 'num' : '', 'aria-sort': h.sort, title: h.help }, h.onclick ? el('button', { onclick: h.onclick }, h.name, h.sort ? (h.sort === 'descending' ? ' ↓' : ' ↑') : '') : h.name)))),
  el('tbody', {}, rows.map((r) => el('tr', { onclick: r.onclick, class: r.onclick ? 'link' : '' }, (r.cells ?? r).map((c, i) => el('td', { class: head[i]?.num ? 'num' : '' }, c)))))));
