// owner charges: they never change what a resident owes on a rented apartment, the app and the database agree on who is
// charged, and an owner's payment is recorded, counted and protected
import fs from 'fs';
import { createRequire } from 'module';
import { makeDb } from './test-rls.mjs';
const require = createRequire(import.meta.url);
const calc = require('../lib/calc');
const { propose } = require('../lib/match');
const { bankStatus } = require('../lib/bank');
const { createService } = require('../lib/service');
const schema = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

// apartment 1: the owner lives there (tenancy marked as owner). 2: rented, owner recorded. 3: rented, no owner recorded.
// 4: the owner is in the household (not marked). 5: empty, owner recorded. 6: sold in June 2026 (old owner, then new), rented
const people = [[1, 'o1'], [2, 't2'], [3, 'o2'], [4, 't3'], [5, 'o4'], [6, 'o5'], [7, 't6'], [8, 'old6'], [9, 'new6']];
const U = (n) => people.find((p) => p[1] === n)[0];
const RES = [[1, 'o1', 'בעלים'], [2, 't2', 'שוכר'], [3, 't3', 'שוכר'], [4, 'o4', 'שוכר'], [6, 't6', 'שוכר']];
const OWN = [[1, 'o1'], [2, 'o2'], [4, 'o4'], [5, 'o5'], [6, 'old6', null, [2026, 5]], [6, 'new6', [2026, 6]]];
const fresh = () => ({
  apartments: [1, 2, 3, 4, 5, 6].map((apt) => ({ apt })),
  residents: RES.map(([apt, n, role]) => ({ key: `${apt}-x`, apt, userId: U(n), first: '', last: n, role, status: 'פעיל', entryYear: 2026, entryMonth: 1 })),
  owners: OWN.map(([apt, n, from, to]) => ({ apt, userId: U(n), first: '', last: n, entryYear: from ? from[0] : null, entryMonth: from ? from[1] : null, exitYear: to ? to[0] : null, exitMonth: to ? to[1] : null })),
  tariffs: [{ year: 2026, apt: null, amount: 500 }], payments: [], pending: [], expenses: [], ownerPayments: [], aliases: {}, bankSeen: {}, refSeen: {}, ignored: {}, settings: {},
  collections: [{ id: 1, y: 2026, m: 3, amount: 300, reason: 'roof', apts: null, payer: 'owner' }, { id: 2, y: 2026, m: 7, amount: 100, reason: 'door', apts: [2, 6], payer: 'owner' }],
});

const app = fresh();
const without = { ...app, collections: [] };
const months = [1, 3, 7];
const due = (d) => app.apartments.flatMap(({ apt }) => months.map((m) => calc.dueFor(d, apt, 2026, m)));
const extra = due(app).map((v, i) => v - due(without)[i]);
check('only homes the owner lives in owe an owner charge with their months (apartments 1 and 4, in March)', extra, [0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 300, 0, 0, 0, 0, 0, 0, 0]);
const list = (d) => calc.ownerCharges(d).map((c) => [c.collectionId, c.apt, c.amount, c.paid]);
check('separate owner charges: rented or empty with a recorded owner', list(app), [[1, 2, 300, 0], [1, 5, 300, 0], [1, 6, 300, 0], [2, 2, 100, 0], [2, 6, 100, 0]]);
check('after a sale each charge belongs to that month\'s owner', calc.ownerCharges(app).filter((c) => c.apt === 6).map((c) => c.owners), ['old6', 'new6']);
check('who a new owner collection would charge', calc.collectionApts(app, 2026, 3, null, 'owner'), { charged: [1, 2, 4, 5, 6], empty: [3], separate: [2, 5, 6] });

// the database
const load = async (d) => {
  const db = await makeDb(schema);
  await db.exec("insert into buildings(id, name) values (1, 'B'); insert into users(id, email) overriding system value values (100, 'c@x.com'); insert into members(building_id, user_id, role) values (1, 100, 'committee')");
  for (const [id, n] of people) await db.query('insert into users(id, last_name) overriding system value values ($1, $2)', [id, n]);
  for (const a of d.apartments) await db.query('insert into apartments(building_id, apt) values (1, $1)', [a.apt]);
  for (const r of d.residents) await db.query('insert into residents(building_id, key, apt, user_id, role, status, entry_year, entry_month) values (1, $1, $2, $3, $4, $5, $6, $7)', [r.key, r.apt, r.userId, r.role, r.status, r.entryYear, r.entryMonth]);
  for (const o of d.owners) await db.query('insert into owners(building_id, apt, user_id, entry_year, entry_month, exit_year, exit_month) values (1, $1, $2, $3, $4, $5, $6)', [o.apt, o.userId, o.entryYear, o.entryMonth, o.exitYear, o.exitMonth]);
  for (const t of d.tariffs) await db.query('insert into tariffs(building_id, year, amount) values (1, $1, $2)', [t.year, t.amount]);
  for (const c of d.collections) await db.query('insert into collections(id, building_id, y, m, amount, reason, apts, payer) overriding system value values ($1, 1, $2, $3, $4, $5, $6, $7)', [c.id, c.y, c.m, c.amount, c.reason, c.apts, c.payer]);
  return db;
};
const db = await load(app);
const server = [];
for (const { apt } of app.apartments) for (const m of months) server.push(Number((await db.query('select public.tariff_due(1, $1, 2026, $2) v', [apt, m])).rows[0].v));
check('the database: the same amounts per apartment and month', server, due(app));
const dbList = async () => (await db.query('select collection_id, apt, amount::float a, paid::float p from public.owner_charges(1) order by y, m, collection_id, apt')).rows.map((r) => [Number(r.collection_id), r.apt, r.a, r.p]);
check('the database: the same owner charges', await dbList(), list(app));

const as = async (sql, args = []) => {
  await db.exec(`select set_config('request.jwt.claims', '{"email":"c@x.com"}', false)`); await db.exec('set role authenticated');
  try { return (await db.query(sql, args)).rows; } catch (e) { return `ERR ${e.message}`; } finally { await db.exec('reset role'); }
};
const proposal = async (apt) => (await as('select public.propose_credits(1, $1::jsonb) r', [JSON.stringify([{ key: 'k', date: '2026-08-01', desc: `העברה דירה ${apt}`, amount: 500 }])]))[0].r[0];
const browser = (apt) => propose(JSON.parse(JSON.stringify(app)), [{ key: 'k', date: '2026-08-01', desc: `העברה דירה ${apt}`, amount: 500 }]).items[0];
for (const [apt, sure] of [[2, false], [1, true]]) {
  const s = await proposal(apt); const b = browser(apt);
  check(`a credit of apartment ${apt} ${sure ? 'is recorded as usual' : 'waits while an owner charge is unpaid'} (app and database)`, [s.sure, b.sure, s.how === b.how], [sure, sure, true]);
}

await db.exec("insert into pending_payments(id, building_id, y, m, amount, method, paid_on, note, tx_key) overriding system value values (1, 1, 2026, 8, 450, 'bank', '2026-08-01', 'n', 'tx1'), (2, 1, 2026, 8, 50, 'bank', '2026-08-02', 'n', 'tx2')");
check('an owner payment may not exceed what the owner owes', String(await as('select public.approve_pending_owner(1, 2)')).includes('more than the owner owes'), true);
await db.exec('update pending_payments set amount = 350 where id = 1');
check('approving as the owner pays the oldest charge first', (await as('select public.approve_pending_owner(1, 2) n'))[0].n, 2);
check('what is left on the charges', (await dbList()).filter((r) => r[1] === 2), [[1, 2, 300, 300], [2, 2, 100, 50]]);
check('the resident has no payment from it', (await db.query('select count(*)::int n from payments')).rows[0].n, 0);
const again = (await as("select public.save_pending_credits(1, $1::jsonb) n", [JSON.stringify([{ key: 'tx1', date: '2026-08-01', desc: 'x', amount: 350 }])]))[0].n;
check('the same bank row is not taken again', again, 0);
check('a collection with owner payments cannot be deleted', String(await as('delete from collections where id = 1')).startsWith('ERR'), true);
check('the internal rules are not callable from the app', [String(await as('select public.owner_charges(1)')).startsWith('ERR'), String(await as('select public.owner_lives(1, 1, 1)')).startsWith('ERR')], [true, true]);

// residents and strangers: no owner payments, and no separate owner charge on their list
await db.exec("update users set email = 't2@x.com' where id = 2; update users set email = 'o1@x.com' where id = 1; insert into members(building_id, user_id, role, apt) values (1, 2, 'tenant', 2), (1, 1, 'tenant', 1)");
const resident = async (email, sql) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql)).rows; } catch (e) { return 'ERR'; } finally { await db.exec('reset role'); }
};
check('a tenant of a rented apartment sees no owner payments', (await resident('t2@x.com', 'select * from owner_payments')).length, 0);
check('a stranger cannot approve as the owner', await resident('nobody@x.com', 'select public.approve_pending_owner(2, 2)'), 'ERR');
check('a tenant of a rented apartment does not see the owner charges', (await resident('t2@x.com', 'select reason from public.my_collections(1)')).length, 0);
check('an owner who lives there sees the charge with their home', (await resident('o1@x.com', 'select reason from public.my_collections(1)')).map((r) => r.reason), ['roof']);

// what owners see: their own apartments and months only
await db.exec("update users set email = 'o2@x.com' where id = 3; update users set email = 'old6@x.com' where id = 8; update users set email = 'new6@x.com' where id = 9;"
  + " insert into members(building_id, user_id, role, apt) values (1, 3, 'apt_owner', 2), (1, 8, 'apt_owner', 6), (1, 9, 'apt_owner', 6);"
  + " insert into owner_payments(building_id, collection_id, apt, y, m, amount, method, paid_on, note) values (1, 1, 6, 2026, 3, 40, 'cash', '2026-04-01', 'secret bank text')");
const seen = async (email) => {
  const c = await resident(email, 'select apt, y, m, amount::float a, paid::float p from public.my_owner_charges(1)');
  const p = await resident(email, 'select * from public.my_owner_payments(1)');
  return [c.map((r) => [r.apt, r.m, r.a, r.p]), p.map((r) => [r.apt, Number(r.amount), Object.keys(r).join()])];
};
check('an owner sees their charges and payments', await seen('o2@x.com'), [[[2, 3, 300, 300], [2, 7, 100, 50]], [[2, 50, 'apt,amount,method,paid_on'], [2, 300, 'apt,amount,method,paid_on']]]);
check('a former owner sees only their months', await seen('old6@x.com'), [[[6, 3, 300, 40]], [[6, 40, 'apt,amount,method,paid_on']]]);
check('the new owner sees nothing from before the sale', await seen('new6@x.com'), [[[6, 7, 100, 0]], []]);
check('a tenant sees none of it', await seen('t2@x.com'), [[], []]);
check('a stranger sees none of it', await seen('nobody@x.com'), [[], []]);

// the app's service, money reports and bank status
const data = fresh();
const store = { addOwnerPayments: async (rows) => { data.ownerPayments.push(...rows.map((r, i) => ({ ...r, id: data.ownerPayments.length + i + 1 }))); }, saveMeta: async () => {}, load: async () => data, saveSnapshot: async () => {}, updateCollection: async () => {}, deleteCollection: async () => {}, deleteOwnerPayment: async () => {} };
const svc = createService(data, store, { manage: true, isSuper: true, grantable: [] });
const refused = async (fn) => fn().then(() => '', (e) => e.message);
check('the service refuses more than the owner owes', !!(await refused(() => svc.call('POST', '/api/owner-payment', { apt: 2, amount: 401 }))), true);
await svc.call('POST', '/api/owner-payment', { apt: 2, amount: 320, txKey: 'bank-9' });
check('the service splits a payment over the oldest charges', data.ownerPayments.map((p) => [p.collectionId, p.amount]), [[1, 300], [2, 20]]);
check('owner payments count as collected', calc.yearlySummary(data)[0].collected, 320);
check('the bank screen shows it as the owner\'s', [bankStatus(data, { key: 'bank-9' }).owner, data.bankSeen['bank-9']], [true, true]);
check('the resident\'s balance is untouched', calc.grid(data, 2026, calc.mi(2026, 8)).find((r) => r.apt === 2).debt, calc.grid(fresh(), 2026, calc.mi(2026, 8)).find((r) => r.apt === 2).debt);
const col = { id: 1, y: 2026, m: 3, amount: 300, reason: 'roof', apts: null, payer: 'owner' };
check('a collection with owner payments cannot change who pays', !!(await refused(() => svc.call('POST', '/api/collection', { ...col, payer: 'resident' }))), true);
check('or be deleted', !!(await refused(() => svc.call('DELETE', '/api/collection/1'))), true);
check('but its wording can change', await refused(() => svc.call('POST', '/api/collection', { ...col, reason: 'new roof' })), '');

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
