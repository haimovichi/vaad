// monthly tariffs run from a month until the next one: the app's rules, the server's tariff_due(), and the one-time upgrade
import fs from 'fs';
import cp from 'child_process';
import { createRequire } from 'module';
import { makeDb } from './test-rls.mjs';
const calc = createRequire(import.meta.url)('../lib/calc');
const schema = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

const T = (year, amount, extra = {}) => ({ year, amount, month: null, apt: null, fromMonth: null, ...extra });
const tariffs = [T(2022, 500), T(2026, 570), T(2027, 600, { fromMonth: 3 }), T(2022, 430, { apt: 11 }), T(2026, null, { apt: 11 }), T(2027, 450, { apt: 11, fromMonth: 6 }), T(2026, 130, { month: 1 })];
const cases = [[1, 2021, 12, 0], [1, 2022, 1, 500], [1, 2025, 12, 500], [1, 2026, 1, 700], [1, 2026, 2, 570], [1, 2027, 2, 570], [1, 2027, 3, 600], [1, 2031, 1, 600],
  [11, 2025, 12, 430], [11, 2026, 2, 570], [11, 2027, 5, 600], [11, 2027, 6, 450], [11, 2030, 1, 450]];
check('the app: amount due per apartment and month', cases.map(([a, y, m]) => calc.dueFor({ tariffs }, a, y, m)), cases.map((c) => c[3]));

const db = await makeDb(schema);
await db.exec("insert into buildings(id, name) values (1, 'B')");
for (const t of tariffs) await db.query('insert into tariffs(building_id, year, month, apt, from_month, amount) values (1, $1, $2, $3, $4, $5)', [t.year, t.month, t.apt, t.fromMonth, t.amount]);
const server = [];
for (const [a, y, m] of cases) server.push(Number((await db.query('select public.tariff_due(1, $1, $2, $3) v', [a, y, m])).rows[0].v));
check('the server: the same amounts', server, cases.map((c) => c[3]));
const refused = async (sql) => db.exec(sql).then(() => false, () => true);
check('an empty amount is only for an apartment going back to the base', await refused('insert into tariffs(building_id, year, amount) values (1, 2040, null)'), true);
check('two rates in one year, different months, are allowed', await refused('insert into tariffs(building_id, year, from_month, amount) values (1, 2040, 1, 1), (1, 2040, 7, 2)'), false);
check('the same starting month twice is refused (empty = January)', await refused('insert into tariffs(building_id, year, amount) values (1, 2040, 3)'), true);

// upgrading a database whose rates lasted one year: no month's amount changes
const before = cp.execFileSync('git', ['show', '423535e:supabase/schema.sql'], { encoding: 'utf8' });
const old = await makeDb(before);
await old.exec("insert into buildings(id, name) values (1, 'B')");
for (const y of [2022, 2023, 2024, 2025]) await old.exec(`insert into tariffs(building_id, year, apt, amount) values (1, ${y}, null, 500), (1, ${y}, 11, 430)`);
await old.exec('insert into tariffs(building_id, year, month, apt, amount) values (1, 2026, null, null, 570), (1, 2026, 1, null, 130), (1, 2022, 6, null, 925)');
const all = async () => (await old.query('select a, y, m, public.tariff_due(1, a, y, m)::float v from unnest(array[1, 11]) a, generate_series(2022, 2026) y, generate_series(1, 12) m order by 1, 2, 3')).rows.map((r) => r.v);
const dueBefore = await all();
await old.exec(schema);
check('upgrade: every apartment owes the same in every month', await all(), dueBefore);
const left = async () => (await old.query('select year, month, apt, amount::float a from tariffs order by coalesce(apt, 0), year, month')).rows.map((r) => [r.year, r.month, r.apt, r.a]);
const rows = await left();
check('upgrade: repeated years collapse, the own tariff ends with a return to the base', rows, [[2022, 6, null, 925], [2022, null, null, 500], [2026, 1, null, 130], [2026, null, null, 570], [2022, null, 11, 430], [2026, null, 11, null]]);
await old.exec(schema);
check('running the schema again changes nothing', await left(), rows);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
