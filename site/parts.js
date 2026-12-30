// One game = one object `data`. Here it is cut into the parts of access.js and put together again.
const GROUPS = [
  ['stay', /^(Forward|RFY|DauMau|MonthlyActive)/], ['money', /^(DailyRevenue|PayingUsers|AverageRevenue|ItemMonet)/],
  ['source', /^(UniqueUsersWith|QualifiedUnique|QualifiedEndTo|ImpressionCVR|ClickCVR)/], ['tech', /^(Client|Server|TotalAbuse)/],
];
const partOf = (metric) => GROUPS.find(([, test]) => test.test(metric))?.[0] ?? 'core';
const OWN = { cohorts: 'stay', firstSession: 'stay', funnels: 'stay', revenueSource: 'money', products: 'money', economy: 'economy', acquisition: 'source', thumbs: 'source', records: null, buys: null, people: null, days: null };
const BY_METRIC = ['series', 'split', 'bench'];

export function cut(data) {
  const parts = {}, put = (part, path, value) => { let at = (parts[part] ??= {}); for (const k of path.slice(0, -1)) at = at[k] ??= {}; at[path.at(-1)] = value; };
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (BY_METRIC.includes(key)) for (const [m, v] of Object.entries(value)) put(partOf(m), [key, m], v);
    else if (key === 'windows') for (const [d, w] of Object.entries(value)) for (const [when, list] of Object.entries(w)) for (const [m, v] of Object.entries(list)) put(partOf(m), [key, d, when, m], v);
    else if (key === 'cube') { put('core', ['cube', 'from'], value.from); for (const side of ['dims', 'rows']) for (const [m, v] of Object.entries(value[side])) put(partOf(m), ['cube', side, m], v); }
    else if (key === 'hourly') for (const [k, v] of Object.entries(value)) put(k === 'robux' ? 'money' : 'core', [key, k], v);
    else if (OWN[key] !== null) put(OWN[key] ?? 'core', [key], value);
  }
  if (data.days) { // the play time of a day is for the map people, its Robux is not
    put('play', ['days'], Object.fromEntries(Object.entries(data.days).map(([k, { robux, ...d }]) => [k, d])));
    put('buys', ['earned'], Object.fromEntries(Object.entries(data.days).filter(([, d]) => d.robux).map(([k, d]) => [k, d.robux])));
  }
  if (data.records) {
    // The records without a name, an id or a purchase; those go into parts of their own, joined again by position.
    put('play', ['records'], data.records.map(({ id, name, b, g, gm, pw, ...rest }) => ({ ...rest, ...(b?.length && { paid: 1 }) })));
    put('buys', ['buys'], Object.fromEntries(data.records.flatMap((p, i) => (p.b?.length ? [[i, p.b]] : []))));
    if (data.includePlayers) put('people', ['people'], data.records.map(({ id, name, g, gm, pw }) => ({ id, name, g, gm, pw })));
  }
  for (const [name, part] of Object.entries(parts)) part.part = name;
  return parts;
}
const plain = (x) => x && typeof x === 'object' && !Array.isArray(x);
function pour(to, from) { for (const [k, v] of Object.entries(from)) if (plain(v) && plain(to[k])) pour(to[k], v); else to[k] = v; return to; }
export function join(list) {
  const data = { series: {}, split: {}, windows: {}, bench: {}, hourly: {}, cohorts: {}, economy: {}, funnels: [], status: [], days: {} };
  for (const part of list) if (part) pour(data, part);
  const { buys, people, earned } = data; delete data.part; delete data.earned; delete data.buys; delete data.people;
  if (data.records) data.records = data.records.map((r, i) => ({ ...r, id: people?.[i]?.id ?? i + 1, name: people ? people[i]?.name : `Người chơi ${i + 1}`, ...(people?.[i] && { g: people[i].g, gm: people[i].gm, pw: people[i].pw }), b: buys?.[i] ?? [] }));
  for (const [k, d] of Object.entries(data.days)) d.robux = earned?.[k] ?? 0;
  data.named = !!people; data.priced = !!buys;
  return data;
}
