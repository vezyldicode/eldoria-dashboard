// INVENTED numbers for the "Xem thử" button and for the tests. They go through the same collect() as the real ones, so the demo also
// proves that the whole way works. Nothing in here says anything about the real game.
import { writeFileSync } from 'node:fs';
import { collect } from './build.mjs';
import { cut } from '../site/parts.js';

const DAY = 864e5;
export function demo({ now = Date.UTC(2026, 11, 30, 15), length = 120, count = 260 } = {}) {
  let seed = 42;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  let seed2 = 7; const luck = () => { seed2 = (seed2 * 1664525 + 1013904223) >>> 0; return seed2 / 2 ** 32; }; // apart, so that the older numbers stay as they are
  const around = (v, part = .1) => v * (1 + (rnd() - .5) * 2 * part);
  const today = Math.floor(now / DAY), begin = today - length + 1;
  const weekend = (d) => [1.25, .84, .82, .86, .92, 1.12, 1.34][(d + 4) % 7];
  const hour = (h) => .25 + 1.5 * Math.exp(-(((h - 13 + 24) % 24 > 12 ? 24 - (h - 13 + 24) % 24 : (h - 13 + 24) % 24) ** 2) / 18) + .35 * Math.exp(-((h - 1) ** 2) / 8);
  const base = {};
  for (let d = begin; d <= today; d++) {
    const n = d - begin, dau = around(900 + n * 14 + (n > 70 ? 500 * Math.exp(-(n - 70) / 14) : 0), .05) * weekend(d);
    const fresh = dau * around(.42, .08), visits = dau * around(1.55, .04), hours = dau * around(.74, .05), payers = dau * around(.021, .15);
    base[d] = { DailyActiveUsers: dau, fresh, Visits: visits, TotalPlayTimeHours: hours, PayingUsers: payers, DailyRevenue: payers * around(168, .2),
      ForwardD1Retention: around(.17 + n * .0003, .08), ForwardD7Retention: around(.052 + n * .0001, .12), ForwardD30Retention: around(.019, .18) };
  }
  const SPLIT = {
    Platform: { Phone: .56, Computer: .27, Tablet: .13, Console: .04 }, Country: { US: .27, VN: .17, PH: .13, BR: .12, ID: .09, GB: .07, DE: .06, MX: .05, FR: .04 },
    AgeGroupV2: { '9-12': .22, '13-16': .38, '17-24': .3, '25+': .1 }, Gender: { Male: .63, Female: .27, Unknown: .1 }, OperatingSystem: { Android: .42, iOS: .27, Windows: .25, macOS: .06 },
    UserSegmentationPayerStatus: { 'Non-payer': .97, Payer: .03 }, FirstPlayAcquisitionSource: { 'Home recommendations': .44, Search: .19, Friends: .17, 'Sponsored ads': .12, Other: .08 },
    AcquisitionSource: { 'Home recommendations': .41, Search: .17, Friends: .2, 'Sponsored ads': .09, Other: .13 }, RevenueSource: { 'Developer products': .66, Passes: .31, Subscriptions: .03 },
    SessionTimeBucket: { '0-1 min': .16, '1-3 min': .15, '3-5 min': .11, '5-10 min': .15, '10-20 min': .16, '20-40 min': .15, '40+ min': .12 },
    ProductKey: { '14-Day Royal Pass': .31, '230 Gems': .15, 'x2 Luck Drops': .13, 'x2 Power': .1, 'Dawnwing Set': .09, 'x2 EXP': .08, 'Luck Potion': .07, 'Stormwyrm Set': .07 },
  };
  const TILT = { Phone: .9, Computer: 1.25, Tablet: .95, Console: .8, US: 1.15, VN: 1.2, BR: .85, Payer: 2.6 }; // retention differs, so the filter shows something
  const MAPS = ['Eldoria', 'Forest', 'Fernfall4', 'Fernfall3', 'Suncrest2', 'Suncrest5', 'Desert', 'Snow2', 'Snow5', 'Snow4'];
  const DOOR = [1, 1, 8, 18, 25, 29, 33, 39, 45, 51];
  const KILLERS = ['Goblin', 'Briar Wolf', 'Jade Stag', 'Lantern Wisp', 'Caravan Sentinel', 'Aether Crystal', 'Desert King', 'Frost Warden', 'Mirror Knight', 'Ice Queen'];
  const BOSS = { Fernfall3: ['GoblinKing', 18], Desert: ['DesertKing', 33], Snow4: ['IceQueen', 51] };
  const COHORT = [1, .19, .13, .1, .085, .072, .063, .056, .051, .047, .044];

  const api = {
    async query(metric, granularity, start, end, { breakdown, filter } = {}) {
      const from = Math.max(begin, Math.floor(start / DAY)), to = Math.min(today - 1, Math.ceil(end / DAY) - 1); // Roblox is one day behind
      const days = []; for (let d = from; d <= to; d++) days.push(d);
      const [dim] = breakdown ?? [];
      const line = (f) => days.map((d) => [d * DAY, f(d)]).filter((p) => p[1] != null);
      const one = (points, by = {}) => ({ by, label: by, points });
      if (granularity === 'None') {
        if (metric === 'FunnelUserTotalCount') return ['Joined', 'Left the hall', 'Level 2', 'Level 5', 'Level 10', 'Level 15', 'Level 20', 'Level 25', 'Level 30', 'Level 40', 'Level 50']
          .map((name, i) => ({ by: { FunnelStep: String(i + 1) }, label: { FunnelStep: name }, points: [[start, Math.round(days.length * 520 * [1, .81, .72, .49, .36, .17, .11, .07, .045, .02, .008][i])]] }));
        if (/^Thumbnail/.test(metric)) return ['1001', '1002', '1003'].map((id, i) => one([[start, /Imp/.test(metric) ? 48000 - i * 13000 : [.031, .024, .037][i]]], { ThumbnailAsset: id }));
        const total = days.reduce((n, d) => n + base[d][metric], 0);
        return [one([[start, Math.round(total * (metric === 'PayingUsers' ? .72 : days.length > 1 ? Math.max(.55, days.length ** -.16) : 1))]])];
      }
      if (granularity === 'OneHour') {
        const points = []; for (const d of days) for (let h = 0; h < 24; h++) points.push([(d * 24 + h) * 36e5, metric === 'PeakConcurrentPlayers' ? Math.round(around(base[d].DailyActiveUsers * .05 * hour(h), .12)) : Math.round(around(base[d].DailyRevenue / 22 * hour(h), .5))]);
        return [one(points)];
      }
      if (/CohortRetention/.test(metric)) return COHORT.map((v, i) => one(line((d) => (d + i * (dim === 'CohortWeek' ? 7 : 1) < today && (dim !== 'CohortWeek' || (d + 3) % 7 === 0)) ? (i ? around(v, .15) : 1) : null), { [dim]: String(i) }));
      if (metric === 'EconomyTransactionAmount') {
        const k = filter.CurrencyType === 'Gold' ? 5200 : 1.7;
        const flows = [['Source', 1.12], ['Sink', .97]];
        if (breakdown.length > 1) return flows.flatMap(([f, v]) => MAPS.map((m, i) => one(line((d) => Math.round(base[d].DailyActiveUsers * k * v * (f === 'Sink' ? (i ? .02 : .82) : i ? .16 * .8 ** i * 2 : .04))), { FlowType: f, ItemSku: m })));
        return flows.map(([f, v]) => one(line((d) => Math.round(around(base[d].DailyActiveUsers * k * v, .06))), { FlowType: f }));
      }
      if (metric === 'EconomyAverageWalletBalance') return [one(line((d) => Math.round(filter.CurrencyType === 'Gold' ? 9000 + (d - begin) * 260 : 14 + (d - begin) * .05)))];
      if (/^CustomEvent/.test(metric)) return []; // the records below tell the same
      const scale = { ClientCrashRate15m: .011, ClientFpsAvg: 47, ClientMemoryUsagePercentageAvg: .58, ServerFrameRateAvg: 58.5, ServerCrashCount: null, UniqueUsersWithImpressions: 26, UniqueUsersWithClicks: 1.9, UniqueUsersWithPlaySessions: 1, QualifiedUniqueUsersWithPlaySessions: .63, MonthlyActiveUsers: 9 };
      const plain = (d) => {
        const b = base[d];
        if (metric === 'AverageSessionLengthMinutes') return b.TotalPlayTimeHours * 60 / b.Visits;
        if (metric === 'AveragePlayTimeMinutesPerDAU') return b.TotalPlayTimeHours * 60 / b.DailyActiveUsers;
        if (metric === 'DauMauStickiness') return around(.11, .05);
        if (metric === 'AverageRevenuePerPayingUser') return b.DailyRevenue / b.PayingUsers;
        if (metric === 'AverageRevenuePerUser') return b.DailyRevenue / b.DailyActiveUsers;
        if (metric === 'PayingUsersCVR') return b.PayingUsers / b.DailyActiveUsers;
        if (metric === 'ImpressionCVR') return around(.073, .06); if (metric === 'ClickCVR') return around(.53, .05); if (metric === 'QualifiedEndToEndCVR') return around(.024, .08);
        if (metric === 'RFYDuration0To60') return around(.18, .08); if (metric === 'RFYDuration61To180') return around(.14, .08);
        if (metric === 'TotalAbuseReports') return Math.round(rnd() * 5); if (metric === 'ServerCrashCount') return rnd() < .06 ? 1 : 0; if (metric === 'PeakConcurrentPlayers') return Math.round(b.DailyActiveUsers * .085);
        if (metric === 'TotalSessionsEndedInBucket') return b.fresh; if (metric === 'ItemMonetizationRevenue') return b.DailyRevenue;
        if (metric in scale) return /Users/.test(metric) ? Math.round(b.DailyActiveUsers * scale[metric]) : around(scale[metric], .05);
        if (/^Forward/.test(metric)) { const wait = +/D(\d+)/.exec(metric)[1]; return d + wait < today ? b[metric] : null; }
        return b[metric] == null ? null : /Hours/.test(metric) ? b[metric] : Math.round(b[metric]);
      };
      if (!dim) return [one(line(plain))];
      if (breakdown.length > 1) { // independent shares are good enough for invented numbers
        const parts = breakdown.map((d) => Object.entries(d === 'IsNewUser' ? { true: .42, false: .58 } : SPLIT[d])), out = [];
        const walk = (i, by, share, tilt) => { if (i === parts.length) return out.push(one(line((d) => { const v = plain(d); return v == null ? null : /^Forward/.test(metric) ? v * tilt : Math.round(v * share); }), by)); for (const [k, x] of parts[i]) walk(i + 1, { ...by, [breakdown[i]]: k }, share * x, tilt * (TILT[k] ?? 1)); };
        if (breakdown.length > 4) throw Object.assign(new Error('The query exceeded the data point budget'), { status: 429 });
        walk(0, {}, 1, 1); return out;
      }
      if (dim === 'IsNewUser') return [['true', (b) => b.fresh / b.DailyActiveUsers], ['false', (b) => 1 - b.fresh / b.DailyActiveUsers]].map(([k, f]) => one(line((d) => Math.round(base[d][metric] * f(base[d]))), { IsNewUser: k }));
      return Object.entries(SPLIT[dim]).map(([k, share]) => one(line((d) => { const v = plain(d); return v == null ? null : /^Forward|Rate|Fps/.test(metric) ? v * (TILT[k] ?? 1) : metric === 'TotalPlayTimeHours' ? v * share : Math.round(around(v * share, .06)); }), { [dim]: k }));
    },
    async dimensionValues() { return ['Onboarding']; },
    async benchmark(metric) {
      const b = { ForwardD1Retention: [.16, .27], ForwardD7Retention: [.045, .1], ForwardD30Retention: [.016, .04], AverageSessionLengthMinutes: [21, 36], AveragePlayTimeMinutesPerDAU: [31, 58], DauMauStickiness: [.09, .15], PayingUsersCVR: [.014, .031], AverageRevenuePerPayingUser: [140, 310], AverageRevenuePerUser: [2.1, 7.5], ClientCrashRate15m: [.013, .006], ClientFpsAvg: [42, 57] }[metric];
      return b && { objective: /Crash/.test(metric) ? 'BENCHMARK_OBJECTIVE_MINIMIZE' : 'BENCHMARK_OBJECTIVE_MAXIMIZE', result: { values: [50, /Crash/.test(metric) ? 10 : 90].map((p, i) => ({ breakdownValue: [{ dimension: 'Percentile', value: String(p) }], dataPoints: [{ time: '', value: b[i], metadata: { benchmarkType: 'BENCHMARK_TYPE_GENRE', genre: 'rpg' } }] })) } };
    },
  };

  const people = new Map();
  const PRODUCTS = [['14-Day Royal Pass', 249], ['80 Gems', 199], ['25 Gems', 79], ['x2 Luck Drops', 399], ['Luck Potion', 49], ['Dawnwing Set', 299]];
  for (let i = 1; i <= count; i++) {
    const loyal = rnd() ** 2.2, start = begin + Math.floor(rnd() * length), payer = rnd() < .05 + loyal * .2;
    const p = { v: 1, f: start * 86400 + Math.floor(rnd() * 86400), lv: 1, rb: 0, pw: 0, g: 0, gm: 0, d: {}, b: [], s: [], up: {}, mp: {}, a: { l: 1, r: 0, t: 0 }, hg: {}, l1: {}, l2: {}, bo: {} }, skill = .6 + luck() * .9;
    let total = 0, gold = 300, chance = 1;
    for (let d = start; d <= today; d++) {
      if (rnd() > chance) { chance = Math.max(.03 * loyal, chance * .97); if (chance < .012) break; continue; }
      chance = d === start ? .12 + loyal * .75 : Math.max(.02, chance * around(.985, .02));
      const sessions = 1 + Math.floor(rnd() * 2.4), time = Math.round(60 * (4 + rnd() * 25 + loyal * 95 * rnd())), at = Math.floor(rnd() * 6 + (rnd() < .7 ? 10 : 0));
      const day = p.d[d] = { n: sessions, t: time, a: Math.round(time * (.72 + rnd() * .25)), x: 0, h: { [at]: Math.round(time * .6), [(at + 1) % 24]: Math.round(time * .4) }, m: {}, k: {}, gi: 0, go: 0, e: { 'Hạ boss': { [KILLERS[2 + Math.floor(rnd() * 7)]]: 1 + Math.floor(rnd() * 3) }, 'Chế tạo': { [['Vũ khí', 'Giáp', 'Phụ kiện'][Math.floor(rnd() * 3)]]: 1 + Math.floor(rnd() * 4) } } };
      let rest = time, l0 = p.lv, last = 'Eldoria';
      while (rest > 0) {
        const open = DOOR.filter((l) => l <= p.lv).length, m = rnd() < .17 ? 0 : Math.max(1, open - 1 - Math.floor(rnd() * 1.7)), id = MAPS[m], part = Math.min(rest, Math.round(120 + rnd() * 700));
        if (p.mp[id] == null) p.mp[id] = total;
        const row = (day.m[id] ??= { t: 0, a: 0, d: 0, q: 0 }); row.t += part; row.a += Math.round(part * (m ? .9 : .45));
        if (m) {
          const deaths = Math.floor(part / 600 * rnd() * (m === 3 || m === 6 ? 3.4 : 1.5)); row.d += deaths; day.x += deaths; if (deaths) { const k = KILLERS[Math.min(9, m - 1 + Math.floor(rnd() * 2))]; day.k[k] = (day.k[k] ?? 0) + deaths; }
          const from = total; total += part; const gain = Math.floor(part * skill / (90 + p.lv * 14) + rnd() * .8);
          for (let g = 0; g < gain && p.lv < 60; g++) { p.lv++; p.up[p.lv] ??= Math.round(from + (part * (g + 1)) / gain); }
          const gold = Math.round(part * (2 + p.lv * .5)), here = ((p.rb ? p.l2 : p.l1)[p.lv] ??= {}), hour = Math.floor(total / 3600), boss = BOSS[id]; day.gi += gold; here.g = (here.g ?? 0) + gold; p.hg[hour] = (p.hg[hour] ?? 0) + gold;
          if (p.lv > 20 && luck() < .02 * skill) here.y = (here.y ?? 0) + 1; if (p.lv > 35 && luck() < .003 * skill) here.s = (here.s ?? 0) + 1;
          if (boss) { const b = (p.bo[boss[0]] ??= { x: 0, n: 0 }), over = p.lv > boss[1] + 10; b.l = p.lv; b.x += Math.floor(luck() * (over ? 2 : 5) / skill); if (luck() < (over ? .9 : .45) * skill) { if (b.w) b.r = (b.r ?? 0) + b.x; else b.w = { l: p.lv, x: b.x, s: total }; b.n++; b.x = 0; } }
          if (p.lv >= 45 && luck() < .12) { (p.rt ??= []).push({ s: total, l: p.lv }); p.rb++; p.lv = 1; }
        } else { total += part; const cost = Math.round((gold + day.gi) * rnd() * .8); day.go = Math.min(day.gi + gold, day.go + cost); }
        rest -= part; last = id;
      }
      gold += day.gi - day.go; day.m[last].q += sessions; const angry = day.x && rnd() < .25; if (angry) day.qd = 1;
      if (payer && rnd() < .16) { const [n, r] = PRODUCTS[Math.floor(rnd() * PRODUCTS.length)]; p.b.push({ t: d * 86400 + at * 3600, r, k: n, n }); }
      p.s.push({ t: d * 86400 + at * 3600, e: time, a: day.a, m: last, l0, l1: p.lv, d: day.x, ...(angry && { x: 'death' }) }); p.l = d * 86400 + at * 3600 + time;
    }
    p.s = p.s.slice(-40); p.g = Math.max(0, gold); p.gm = Math.floor(rnd() * 60); p.pw = Math.round(total * 1.4); if (i <= 3) p.ad = 1;
    if (p.l) people.set(900000000 + i, p);
  }
  const MAPS_NOW = { Eldoria: ['Eldoria Court', 1], Forest: ['Fernfall Basin', 1], Fernfall4: ['Lanternfen', 8], Fernfall3: ['Jade Stag Valley', 18], Suncrest2: ['Saffron Oasis', 25], Suncrest5: ['Starlens Crater', 29], Desert: ['Suncrest Pyramid', 33], Snow2: ['Frostspan Village', 39], Snow5: ['Mirrorfrost Lake', 45], Snow4: ['Winterglass Bastion', 51] };
  return {
    now, api, log: () => {}, includePlayers: true, game: { id: 'mau', name: 'Game mẫu', universe: 1, telemetry: true, maps: {} },
    pub: async () => ({ name: 'Game mẫu', visits: 214_000, favorites: 5_120, playing: 137, up: 1840, down: 212, created: new Date(begin * DAY).toISOString(), updated: new Date(now - 2 * DAY).toISOString(), genre: 'RPG' }),
    store: { catalog: async () => ({ v: 1, at: now / 1000, maps: Object.fromEntries(Object.entries(MAPS_NOW).map(([id, [n, l]]) => [id, { n, l }])), bosses: { GoblinKing: { n: 'Jade Stag Guardian', m: 'Fernfall3' }, DesertKing: { n: 'Desert King', m: 'Desert' }, IceQueen: { n: 'Ice Queen', m: 'Snow4' }, Ashenhorn: { n: 'Ashenhorn', m: 'Lava' } } }), seen: async () => [...people].map(([id, p]) => ({ id, seen: p.l })).sort((a, b) => b.seen - a.seen), record: async (id) => structuredClone(people.get(id)) },
    nameOf: async (ids) => Object.fromEntries(ids.map((id) => [id, `Mau_${String(id - 900000000).padStart(3, '0')}`])),
  };
}
if (import.meta.filename === process.argv[1]) {
  const { ids, ...data } = await collect(demo({ now: Date.now() })), rounded = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(5) : v);
  writeFileSync(new URL('../site/demo.json', import.meta.url), JSON.stringify(Object.values(cut(data)), rounded));
}
