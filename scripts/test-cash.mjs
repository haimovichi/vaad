// Cash that tenants give a committee member, who deposits it in his own account and moves it to the building's in one transfer:
// the payment says who holds the cash; a credit from a committee member or manager (a standing order excepted) is offered the cash he holds;
// one credit can be split over several apartments
import fs from 'fs';
import { createRequire } from 'module';
import { makeDb, loadFixture } from './test-rls.mjs';
const require = createRequire(import.meta.url);
const { plan, cashFor } = require('../lib/reconcile');
const { createService } = require('../lib/service');
const { propose } = require('../lib/match');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

/* ---------- the suggestion (JavaScript) ---------- */
const cash = (id, apt, amount, date, extra = {}) => ({ id, key: apt + '-a', apt, y: +date.slice(0, 4), m: +date.slice(5, 7), amount, method: 'מזומן', date, heldBy: 'c1@x.com', src: 'manual', ...extra });
const tx = (date, amount) => ({ key: `${date}||${amount}`, date, amount, desc: 'העברה מדוד', ref: '', refKey: null });
let db = { payments: [cash(1, 3, 570, '2026-10-02'), cash(2, 5, 570, '2026-10-08'), cash(3, 9, 570, '2026-10-20')] };
let r = cashFor(db, tx('2026-11-03', 1710), 'c1@x.com');
check('three cash payments held by him that add up to the transfer are offered', r && r.rows.map((p) => p.id).sort(), [1, 2, 3]);
check('two of them are offered for a smaller transfer only when exactly one set adds up', cashFor(db, tx('2026-11-03', 1140), 'c1@x.com'), null);
db = { payments: [cash(1, 3, 570, '2026-10-02'), cash(3, 9, 500, '2026-10-20'), cash(4, 5, 100, '2026-10-21')] };
r = cashFor(db, tx('2026-11-03', 1070), 'c1@x.com');
check('a set of different amounts is found, and only that one', r && r.rows.map((p) => p.id).sort(), [1, 3]);
db = { payments: [cash(1, 3, 570, '2026-10-02', { heldBy: 'other@x.com' })] };
check('cash held by someone else is not his', cashFor(db, tx('2026-11-03', 570), 'c1@x.com'), null);
db = { payments: [cash(1, 3, 570, '2026-10-02', { txKey: 'k' })] };
check('cash that already has a bank row is not offered again', cashFor(db, tx('2026-11-03', 570), 'c1@x.com'), null);
db = { payments: [cash(1, 3, 570, '2026-01-02')] };
check('cash from many months before is not offered', cashFor(db, tx('2026-11-03', 570), 'c1@x.com'), null);
db = { payments: [cash(1, 3, 570, '2026-11-20')] };
check('nor cash received after the transfer', cashFor(db, tx('2026-11-03', 570), 'c1@x.com'), null);
db = { payments: [cash(1, 3, 570, '2026-10-02'), cash(2, 5, 570, '2026-10-08')] };
const claimed = new Set(); const first = cashFor(db, tx('2026-11-03', 570), 'c1@x.com', claimed);
check('two ways to reach the amount: no suggestion, the committee decides', first, null);
db = { payments: [cash(1, 3, 570, '2026-10-02')] };
const c1 = new Set(); const a = cashFor(db, tx('2026-11-03', 570), 'c1@x.com', c1); a.rows.forEach((p) => c1.add(p));
check('a payment taken by one credit is not taken by another', cashFor(db, tx('2026-11-04', 570), 'c1@x.com', c1), null);

// cash waiting for its transfer is never matched by tenancy and amount (the tenant did not transfer it)
const base = () => ({ apartments: [{ apt: 3 }], residents: [{ key: '3-a', apt: 3, first: 'דן', last: 'כהנמן', first2: '', last2: '', phone1: '', phone2: '', account: '', role: 'שוכר', status: 'פעיל', entryYear: 2026, entryMonth: 1, others: [] }],
  owners: [], tariffs: [{ year: 2026, month: null, apt: null, amount: 570, fromMonth: 1 }], collections: [], ownerPayments: [], pending: [], settings: {}, payments: [], expenses: [], bankSeen: {}, refSeen: {}, aliases: {}, ignored: {} });
db = base(); db.payments = [cash(1, 3, 570, '2026-10-02')];
const p = plan(db, [{ key: 'x', date: '2026-10-28', amount: 570, desc: 'העברה מכהנמן דן', ref: '5', refKey: '2026|5' }]);
check('his own transfer is a new payment, not the cash record of the same month', [p.merges.length, p.fresh.length], [0, 1]);

/* ---------- the database ---------- */
const sql = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(sql);
await sql.exec("insert into apartments(building_id, apt) values (1, 10), (1, 11); insert into residents(building_id, key, apt, status, entry_year, entry_month) values (1,'10-a',10,'פעיל',2026,1),(1,'11-a',11,'פעיל',2026,1)");
await sql.exec("insert into bank_accounts(user_id, account) select id, '555666' from users where email = 'c1@x.com'; insert into tariffs(building_id, year, amount) values (1, 2026, 570)");
const as = async (email, text, params = []) => {
  await sql.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await sql.exec('set role authenticated');
  try { return (await sql.query(text, params)).rows; } catch (e) { return 'ERR ' + e.message.slice(0, 100); } finally { await sql.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const propose1 = async (desc, email = 'c1@x.com') => { const r = await as(email, 'select public.propose_credits(1, $1::jsonb) r', [JSON.stringify([{ key: 'k', date: '2026-11-03', amount: 570, desc }])]); return typeof r === 'string' ? r : r[0].r[0]; };
let q = await propose1('העברה מדוד חשבון 12-345-0000-000555666');
check('a transfer from the committee member\'s account is said to come from him', [q.collector, q.standing], ['c1@x.com', false]);
q = await propose1('הו"ק מדוד חשבון 12-345-0000-000555666');
check('a standing order from him is his own payment: no collector', [q.collector, q.standing], [null, true]);
q = await propose1('הוראת קבע מדוד חשבון 12-345-0000-000555666');
check('also when written out', [q.collector, q.standing], [null, true]);
q = await propose1('העברה ממישהו חשבון 12-345-0000-000999888');
check('another account is nobody special', [q.collector, q.standing], [null, false]);
await sql.exec("update users set first_name = 'דוד', last_name = 'כהנא' where email = 'c1@x.com'");
q = await propose1('העברה מכהנא דוד');
check('also by his name', q.collector, 'c1@x.com');
await sql.exec("delete from members where user_id = (select id from users where email = 'c1@x.com') and role = 'committee'");
q = await propose1('העברה מדוד חשבון 12-345-0000-000555666', 'super@x.com');
check('a person who is no longer on the committee is not a collector', q.collector, null);
await sql.exec("insert into members(building_id, user_id, role) select 1, id, 'committee' from users where email = 'c1@x.com'");
await sql.exec("insert into managers(email) values ('mm@x.com') on conflict do nothing; insert into manager_buildings(building_id, email) values (1, 'mm@x.com') on conflict do nothing; update users set first_name = 'מנהל', last_name = 'הבניין' where email = 'mm@x.com'; insert into users(email, first_name, last_name) values ('mm@x.com', 'מנהל', 'הבניין') on conflict (email) do nothing");
q = await propose1('העברה ממנהל הבניין', 'super@x.com');
check('the buildings manager is one too', q.collector, 'mm@x.com');
q = await propose1('העברה מכץ דוד', 't8@x.com');
check('a tenant cannot ask', typeof q, 'string');

// a payment says who holds the cash
const ins = await as('c1@x.com', "insert into payments(building_id, key, apt, y, m, amount, method, held_by) values (1,'10-a',10,2026,11,570,'מזומן','c1@x.com') returning held_by");
check('a committee member records cash held by himself', ins, [{ held_by: 'c1@x.com' }]);
check('the holder is an email in lower case', typeof await as('c1@x.com', "insert into payments(building_id, key, apt, y, m, amount, method, held_by) values (1,'10-a',10,2026,11,570,'מזומן','C1@X.com')"), 'string');

// one credit split over apartments
const split = (extra = {}) => ({ key: '2026-11-03|9|1140', date: '2026-11-03', desc: 'העברה מדוד', amount: 1140, ref: '9', refKey: '2026|9',
  splits: [{ apt: 10, allocations: [{ y: 2026, m: 11, amount: 570 }] }, { apt: 11, allocations: [{ y: 2026, m: 11, amount: 570 }] }], ...extra });
const save = (email, items) => as(email, 'select public.save_import(1, $1::jsonb) r', [JSON.stringify(items)]);
const count = async () => (await sql.query("select count(*)::int n from payments where tx_key = '2026-11-03|9|1140'")).rows[0].n;
let s = await save('c1@x.com', [split({ amount: 1000 })]);
check('a split that does not add up is refused, nothing is saved', [typeof s, await count()], ['string', 0]);
s = await save('c1@x.com', [split({ splits: [{ apt: 10, allocations: [{ y: 2026, m: 11, amount: 570 }] }, { apt: 99, allocations: [{ y: 2026, m: 11, amount: 570 }] }] })]);
check('an apartment that does not exist stops the whole save', [typeof s, await count()], ['string', 0]);
s = await save('c1@x.com', [split()]);
if (typeof s === 'string') console.log('   error:', s);
check('a credit is shared by two apartments, both tied to the same bank row', [typeof s, await count(), (await sql.query("select array_agg(apt order by apt) a from payments where tx_key = '2026-11-03|9|1140'")).rows[0].a], ['object', 2, [10, 11]]);
check('and counts as one credit', s[0].r.added, 1);
s = await save('c1@x.com', [split()]);
check('saving it again adds nothing', [typeof s, await count()], ['object', 2]);
check('another building\'s committee cannot', typeof await save('c2@x.com', [split({ key: 'other' })]), 'string');

/* ---------- the service: the offer reaches the screen ---------- */
{
  const XLSX = require('xlsx');
  const D = (m, d) => new Date(2026, m - 1, d);
  const rows = [['עובר ושב'], ['N/A'], ['חשבון: 0184949434 | בניין'], ['הקודם: x'], ['N/A'], ['תנועות אחרונות'], ['N/A'],
    ['תאריך', 'יום ערך', 'תיאור התנועה', '₪ זכות/חובה', '₪ יתרה', 'אסמכתה', 'עמלה', 'ערוץ ביצוע'],
    [D(11, 3), D(11, 3), 'העברה מדוד כץ', 1140, 5000, '20', 'x', 'y'],
    [D(11, 4), D(11, 4), 'הו"ק מדוד כץ', 570, 5570, '21', 'x', 'y']];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'עובר ושב');
  const bytes = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellDates: true });
  const d = base(); d.apartments.push({ apt: 5 }); d.residents.push({ ...d.residents[0], key: '5-a', apt: 5, last: 'לוי' });
  d.payments = [cash(1, 3, 570, '2026-10-02'), cash(2, 5, 570, '2026-10-08')];
  const store = { load: async () => d, saveSnapshot: async () => {}, bankAccount: async () => '0184949434', recordBank: async () => 2, bankRows: async () => [],
    proposeCredits: async (list) => propose({ ...d, bankSeen: {}, refSeen: {}, ignored: {} }, list).items.map((it) => ({ key: it.key, apt: it.apt, how: it.how, sure: it.sure, candidates: [], tenancy: it.tenancy || null, allocations: it.allocations,
      collector: it.desc.includes('הו"ק') ? null : 'c1@x.com', standing: it.desc.includes('הו"ק') })) };
  const svc = createService(d, store, { manage: true, isSuper: false, isManager: false, grantable: [] });
  const out = await svc.call('POST', '/api/import/preview', bytes);
  const transfer = out.items.find((x) => x.amount === 1140); const order = out.items.find((x) => x.amount === 570);
  check('a transfer from him that equals the cash he holds is offered those payments, and waits for the committee', [transfer.cash && transfer.cash.ids, transfer.cash && transfer.cash.apts, transfer.sure], [[1, 2], [3, 5], false]);
  check('his standing order is not offered cash', [order.cash, order.standing], [undefined, true]);
  // a payment records who holds the cash
  const pays = []; const store2 = { ...store, addPayments: async (rs) => { pays.push(...rs); return rs.map((r, i) => ({ id: 100 + i, ...r })); } };
  const svc2 = createService(d, store2, { manage: true, isSuper: false, isManager: false, grantable: [] });
  await svc2.call('POST', '/api/payment', { key: '3-a', y: 2026, m: 11, amount: 570, method: 'מזומן', heldBy: 'C1@x.com' });
  check('the payment keeps who holds the cash, in lower case', pays[0].heldBy, 'c1@x.com');
  check('only cash can be held', await svc2.call('POST', '/api/payment', { key: '3-a', y: 2026, m: 11, amount: 570, method: 'שיק', heldBy: 'c1@x.com' }).then(() => 'ok', (e) => e.message), 'רק תשלום במזומן מוחזק אצל מישהו');
}

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
