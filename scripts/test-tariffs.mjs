// monthly tariffs run from a month until the next one: the app's rules, the server's tariff_due(), and the one-time upgrade
import fs from 'fs';
import cp from 'child_process';
import { createRequire } from 'module';
import { makeDb } from './test-rls.mjs';
const calc = createRequire(import.meta.url)('../lib/calc');
const schema = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

const T = (year, amount, extra = {}) => ({ year, amount, apt: null, fromMonth: null, ...extra });
const tariffs = [T(2022, 500), T(2026, 570), T(2027, 600, { fromMonth: 3 }), T(2022, 430, { apt: 11 }), T(2026, null, { apt: 11 }), T(2027, 450, { apt: 11, fromMonth: 6 })];
const collections = [{ y: 2026, m: 1, amount: 130, apts: null }, { y: 2031, m: 2, amount: 7, apts: [1] }, { y: 2031, m: 2, amount: 3, apts: null }];
const cases = [[1, 2021, 12, 0], [1, 2022, 1, 500], [1, 2025, 12, 500], [1, 2026, 1, 700], [1, 2026, 2, 570], [1, 2027, 2, 570], [1, 2027, 3, 600], [1, 2031, 1, 600], [1, 2031, 2, 610],
  [11, 2025, 12, 430], [11, 2026, 2, 570], [11, 2027, 5, 600], [11, 2027, 6, 450], [11, 2030, 1, 450], [11, 2031, 2, 453]];
check('the app: amount due per apartment and month', cases.map(([a, y, m]) => calc.dueFor({ tariffs, collections }, a, y, m)), cases.map((c) => c[3]));

const db = await makeDb(schema);
await db.exec("insert into buildings(id, name) values (1, 'B')");
for (const t of tariffs) await db.query('insert into tariffs(building_id, year, apt, from_month, amount) values (1, $1, $2, $3, $4)', [t.year, t.apt, t.fromMonth, t.amount]);
for (const c of collections) await db.query('insert into collections(building_id, y, m, amount, apts) values (1, $1, $2, $3, $4)', [c.y, c.m, c.amount, c.apts]);
const server = [];
for (const [a, y, m] of cases) server.push(Number((await db.query('select public.tariff_due(1, $1, $2, $3) v', [a, y, m])).rows[0].v));
check('the server: the same amounts', server, cases.map((c) => c[3]));
const refused = async (sql) => db.exec(sql).then(() => false, () => true);
check('an empty amount is only for an apartment going back to the base', await refused('insert into tariffs(building_id, year, amount) values (1, 2040, null)'), true);
check('two rates in one year, different months, are allowed', await refused('insert into tariffs(building_id, year, from_month, amount) values (1, 2040, 1, 1), (1, 2040, 7, 2)'), false);
check('the same starting month twice is refused (empty = January)', await refused('insert into tariffs(building_id, year, amount) values (1, 2040, 3)'), true);

// upgrading older databases (rates lasting one year; one-off charges as tariff rows): no month's amount changes
const upgrade = async (commit, rows) => {
  const old = await makeDb(cp.execFileSync('git', ['show', commit + ':supabase/schema.sql'], { encoding: 'utf8' }));
  await old.exec("insert into buildings(id, name) values (1, 'B')");
  await old.exec(rows);
  const all = async () => (await old.query('select a, y, m, public.tariff_due(1, a, y, m)::float v from unnest(array[1, 11]) a, generate_series(2022, 2026) y, generate_series(1, 12) m order by 1, 2, 3')).rows.map((r) => r.v);
  const left = async () => [
    (await old.query('select year, apt, amount::float a from tariffs order by coalesce(apt, 0), year')).rows.map((r) => [r.year, r.apt, r.a]),
    (await old.query('select y, m, amount::float a, reason, apts from collections order by y, m, id')).rows.map((r) => [r.y, r.m, r.a, r.reason, r.apts]),
  ];
  const before = await all();
  await old.exec(schema);
  check(`upgrade from ${commit}: every apartment owes the same in every month`, await all(), before);
  const after = await left();
  await old.exec(schema);
  check(`upgrade from ${commit}: running the schema again changes nothing`, await left(), after);
  return after;
};
const ONE_OFF = "insert into tariffs(building_id, year, month, apt, amount, note) values (1, 2022, 6, null, 925, 'cameras'), (1, 2026, 1, null, 130, null), (1, 2025, 3, 11, 20, 'door')";
const EXPECTED = [[2022, 6, 925, 'cameras', null], [2025, 3, 20, 'door', [11]], [2026, 1, 130, '', null]];
const a = await upgrade('c8870f5', [2022, 2023, 2024, 2025].map((y) => `insert into tariffs(building_id, year, apt, amount) values (1, ${y}, null, 500), (1, ${y}, 11, 430);`).join('')
  + 'insert into tariffs(building_id, year, amount) values (1, 2026, 570);' + ONE_OFF);
check('upgrade: repeated years collapse, the own tariff ends with a return to the base', a[0], [[2022, null, 500], [2026, null, 570], [2022, 11, 430], [2026, 11, null]]);
check('upgrade: one-off charges become collections', a[1], EXPECTED);
const b = await upgrade('89ef48a', "insert into tariffs(building_id, year, apt, amount) values (1, 2022, null, 500), (1, 2026, null, 570);" + ONE_OFF);
check('upgrade from the from-month schema: one-off charges become collections', b[1], EXPECTED);

// who a collection charges, and how apartment lists read
const home = { tariffs: [{ year: 2025, fromMonth: 1, month: null, apt: null, amount: 500 }], apartments: [1, 2, 3].map((apt) => ({ apt })), residents: [{ key: '1', apt: 1, status: 'פעיל', entryYear: 2026, entryMonth: 1 }, { key: '2', apt: 2, status: 'עזב', entryYear: 2025, entryMonth: 1, exitYear: 2026, exitMonth: 2 }] };
check('a collection charges only apartments with someone living there that month', [calc.collectionApts(home, 2026, 2, null), calc.collectionApts(home, 2026, 3, [1, 2])], [{ charged: [1, 2], empty: [3] }, { charged: [1], empty: [2] }]);
check('apartment ranges', [calc.ranges([40, 9, 10, 11]), calc.ranges([1, 2]), calc.ranges([7])], ['9-11, 40', '1, 2', '7']);

// restoring a backup taken before collections: its one-off charges arrive as collections
const { buildRestoreSql } = createRequire(import.meta.url)('./restore-backup');
const back = await makeDb(schema);
await back.exec(buildRestoreSql({ app: 'vaad-backup', building: { id: 4, name: 'old' }, tables: { tariffs: [
  { id: 1, building_id: 4, year: 2026, month: null, apt: null, amount: 570, note: null },
  { id: 2, building_id: 4, year: 2026, month: 3, apt: 8, amount: 50, note: "o'neil" }] } }));
check('an old backup restores its one-off charges as collections', (await back.query('select y, m, amount::float a, reason, apts from collections')).rows.map((r) => [r.y, r.m, r.a, r.reason, r.apts]), [[2026, 3, 50, "o'neil", [8]]]);

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
