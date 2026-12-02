// a building starts collecting at its earliest payment, tariff or special collection: in the calculations and in the database
import fs from 'fs';
import { createRequire } from 'module';
import { makeDb, loadFixture } from './test-rls.mjs';
const require = createRequire(import.meta.url);
const calc = require('../lib/calc');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const mi = calc.mi;

// the calculations
const base = (extra = {}) => ({ apartments: [{ apt: 1 }], residents: [{ key: 'a', apt: 1, first: 'A', last: 'B', status: 'פעיל' }], owners: [], expenses: [], settings: {}, tariffs: [], payments: [], collections: [], ...extra });
check('nothing recorded: the building starts this month', calc.startOf(base()), calc.nowMi());
check('the first payment', calc.startOf(base({ payments: [{ key: 'a', apt: 1, y: 2024, m: 5, amount: 1 }, { key: 'a', apt: 1, y: 2023, m: 9, amount: 1 }] })), mi(2023, 9));
check('a rate with no month counts from January of its year', calc.startOf(base({ tariffs: [{ year: 2022, month: null, apt: null, amount: 500 }] })), mi(2022, 1));
check('a rate from a month counts from that month', calc.startOf(base({ tariffs: [{ year: 2022, fromMonth: 6, month: null, apt: null, amount: 500 }] })), mi(2022, 6));
check('a special collection counts too', calc.startOf(base({ collections: [{ y: 2025, m: 2, amount: 10 }] })), mi(2025, 2));
check('the earliest of them all', calc.startOf(base({ payments: [{ key: 'a', apt: 1, y: 2024, m: 5, amount: 1 }], tariffs: [{ year: 2023, fromMonth: 3, month: null, apt: null, amount: 500 }], collections: [{ y: 2025, m: 2, amount: 10 }] })), mi(2023, 3));

// a tenancy with no entry month starts with its building
const later = base({ tariffs: [{ year: 2026, fromMonth: 4, month: null, apt: null, amount: 100 }] });
check('a tenancy with no entry month starts at the building\'s start, not June 2022', calc.tenancies(later)[0].from, mi(2026, 4));
const g = calc.grid(later, 2026, mi(2026, 6), true)[0];
check('and owes from there', [g.months[2].status, g.months[3].status, g.balance], ['na', 'unpaid', 300]);
check('an older building keeps its own start', calc.tenancies(base({ tariffs: [{ year: 2022, fromMonth: 6, month: null, apt: null, amount: 100 }] }))[0].from, mi(2022, 6));
check('the years of the board start with the building', JSON.stringify(require('../lib/snapshot').snapshot(later, mi(2026, 6), true).years), '[2026]');

// the database
const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
const q = async (sql) => (await db.query(sql)).rows;
const idx = (y, m) => y * 12 + m - 1;
check('building 1: its first payment', (await q('select public.building_start(1) v'))[0].v, idx(2026, 3));
await db.exec("insert into tariffs(building_id, year, amount) values (1, 2022, 500)");
check('a tariff of 2022 with no month starts the building in January 2022', (await q('select public.building_start(1) v'))[0].v, idx(2022, 1));
await db.exec("insert into tariffs(building_id, year, from_month, amount) values (2, 2021, 7, 500)");
check('a rate from July 2021', (await q('select public.building_start(2) v'))[0].v, idx(2021, 7));
await db.exec("insert into buildings(id, name) values (9, 'Empty')");
const today = new Date();
check('a building with no records starts this month', (await q('select public.building_start(9) v'))[0].v, idx(today.getFullYear(), today.getMonth() + 1));
await db.exec("insert into apartments(building_id, apt) values (9, 1); insert into residents(building_id, key, apt, status) values (9, '1-x', 1, 'פעיל'); insert into collections(building_id, y, m, amount, reason) values (9, 2025, 4, 10, 'x')");
check('a collection starts a building', (await q('select public.building_start(9) v'))[0].v, idx(2025, 4));
check('a tenancy with no entry month starts there in the database too', (await q("select f from public.tenancy_at(9, 1, " + idx(2025, 6) + ")"))[0].f, idx(2025, 4));
check('building 1\'s tenancies with no entry month start with building 1', (await q("select f from public.tenancy_at(1, 8, " + idx(2026, 6) + ") ")).length, 1);
check('the helper cannot be called by a logged-in user', await (async () => { await db.exec('set role authenticated'); try { await db.query('select public.building_start(1)'); return false; } catch (e) { return true; } finally { await db.exec('reset role'); } })(), true);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
