// one save of a person is one transaction: all the steps happen or none does, with the caller's own rights
import fs from 'fs';
import { createRequire } from 'module';
import { makeDb, loadFixture } from './test-rls.mjs';
const require = createRequire(import.meta.url);
const { createService } = require('../lib/service');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

/* ---------- the database ---------- */
const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
await db.exec("insert into apartments(building_id, apt) values (1, 10)");
const as = async (email, sql, params = []) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql, params)).rows; } catch (e) { return 'ERR ' + e.message.slice(0, 70); } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const run = (email, ops, b = 1) => as(email, 'select public.apply_ops($1, $2::jsonb)', [b, JSON.stringify(ops)]);
const one = async (sql) => (await db.query(sql)).rows[0];
const failed = (r) => typeof r === 'string' && r.startsWith('ERR');
const nine = (await one("select id from users where phone = '050-9'")).id;
const state = async () => JSON.stringify([
  (await db.query("select role, entry_year from residents where building_id = 1 and key = '9-a'")).rows,
  (await db.query("select first_name, phone from users where id = " + nine)).rows,
  (await db.query("select count(*)::int n from residents where building_id = 1")).rows,
  (await db.query("select count(*)::int n from members")).rows,
  (await db.query("select count(*)::int n from managers")).rows,
  (await db.query("select count(*)::int n from owners")).rows,
]);
const edit9 = (role, y = 2025) => ({ op: 'editTenancy', args: ['9-a', { apt: 9, role, entryYear: y, entryMonth: 1, exitYear: null, exitMonth: null }] });

let before = await state();
let r = await run('super@x.com', [{ op: 'updateUser', args: [nine, { first: 'Neo', phone: '050-99' }] }, edit9('בעלים')]);
check('several steps are done together', [failed(r), (await one("select first_name, phone from users where id = " + nine)).first_name, (await one("select role from residents where key = '9-a' and building_id = 1")).role], [false, 'Neo', 'בעלים']);

before = await state();
r = await run('super@x.com', [{ op: 'updateUser', args: [nine, { first: 'Zed' }] }, edit9('שוכר'), { op: 'editTenancy', args: ['nope', { apt: 9, role: 'שוכר', entryYear: 2025, entryMonth: 1 }] }]);
check('a step that fails undoes the steps before it', [failed(r), await state()], [true, before]);

before = await state();
r = await run('super@x.com', [{ op: 'updateUser', args: [nine, { first: 'Zed' }] }, { op: 'addTenancy', args: [{ apt: 9, first: 'A', last: 'B', phone: '', role: 'שוכר', entryYear: 2025, entryMonth: 5 }] }]);
check('a refused date undoes the earlier step too', [failed(r), await state()], [true, before]);

// the caller's own rights
before = await state();
r = await run('c1@x.com', [edit9('שוכר', 2024), { op: 'updateUser', args: [nine, { first: 'Zed' }] }]);
check('a committee member may not edit the people table, and the step before it is undone', [failed(r), await state()], [true, before]);
r = await run('c1@x.com', [edit9('בעלים', 2024)]);
check('a committee member may edit a tenancy of their building', [failed(r), (await one("select entry_year from residents where key = '9-a' and building_id = 1")).entry_year], [false, 2024]);
before = await state();
r = await run('c1@x.com', [edit9('שוכר', 2023), { op: 'addManager', args: ['evil@x.com'] }]);
check('a committee member may not appoint a manager, and the step before it is undone', [failed(r), await state()], [true, before]);
r = await run('c2@x.com', [edit9('שוכר', 2023)]);
check('the committee of another building may not touch this building', [failed(r), await state()], [true, before]);
r = await run('nobody@x.com', [edit9('שוכר', 2023)]);
check('nor may a stranger', [failed(r), await state()], [true, before]);
await db.exec('reset role');
await db.exec('set role anon');
const anon = await db.query("select public.apply_ops(1, '[]'::jsonb)").then(() => 'ran', (e) => 'ERR');
await db.exec('reset role');
check('a visitor who is not logged in may not call it', anon, 'ERR');

// roles, accounts, a new person
r = await run('super@x.com', [{ op: 'addManager', args: ['mgr1@x.com'] }, { op: 'addManagerBuilding', args: ['mgr1@x.com', 1] }, { op: 'addMember', args: [{ email: 'cm1@x.com', role: 'committee', apt: null, name: 'Rina Cohen' }] }]);
check('roles are given in the same save', [failed(r), (await one("select count(*)::int n from manager_buildings where email = 'mgr1@x.com' and building_id = 1")).n, (await one("select count(*)::int n from members m join users u on u.id = m.user_id where u.email = 'cm1@x.com' and m.role = 'committee' and m.building_id = 1")).n, (await one("select first_name from users where email = 'cm1@x.com'")).first_name], [false, 1, 1, 'Rina']);
before = await state();
r = await run('super@x.com', [{ op: 'addMember', args: [{ email: 'cm2@x.com', role: 'committee', apt: null }] }, { op: 'addMember', args: [{ email: 'bad', role: 'committee', apt: null }] }]);
check('a role step that fails undoes the one before', [failed(r), await state()], [true, before]);
await run('super@x.com', [{ op: 'updateUser', args: [nine, { account: 'A1, A2;A1' }] }]);
check('bank accounts are set from the text', (await db.query("select account from bank_accounts where user_id = " + nine + " order by account")).rows.map((x) => x.account), ['A1', 'A2']);
await run('super@x.com', [{ op: 'updateUser', args: [nine, { account: 'A2' }] }]);
check('and the others are dropped', (await db.query("select account from bank_accounts where user_id = " + nine)).rows.map((x) => x.account), ['A2']);
before = await state();
const acc = JSON.stringify((await db.query("select account from bank_accounts where user_id = " + nine)).rows);
r = await run('super@x.com', [{ op: 'updateUser', args: [nine, { account: 'Z9' }] }, { op: 'removeOwner', args: [999999] }]);
check('accounts are undone with the rest', [failed(r), JSON.stringify((await db.query("select account from bank_accounts where user_id = " + nine)).rows)], [true, acc]);
r = await run('super@x.com', [{ op: 'addUser', args: [{ first: 'New', last: 'Person', phone: '050-55', email: '', account: '777' }] }, { op: 'addOwner', args: [{ apt: 10, first: 'Own', last: 'Er', phone: '', entryYear: 2025, entryMonth: 1 }] }, { op: 'addTenancy', args: [{ apt: 10, first: 'Ten', last: 'Ant', phone: '', role: 'שוכר', entryYear: 2025, entryMonth: 2 }] }]);
check('a new person, an owner and a tenancy in one save', [failed(r), (await one("select count(*)::int n from users where first_name = 'New' and last_name = 'Person'")).n, (await one("select count(*)::int n from owners where building_id = 1 and apt = 10")).n, (await one("select count(*)::int n from residents where building_id = 1 and apt = 10")).n], [false, 1, 1, 1]);
check('an unknown step is refused', failed(await run('super@x.com', [{ op: 'dropEverything', args: [] }])), true);
check('so is a list that is not a list', failed(await run('super@x.com', {})), true);
check('and the save is recorded in the history of people changes', (await one("select count(*)::int n from money_log where what = 'residents' and apt = 10")).n >= 1, true);

/* ---------- the service: one request, one transaction ---------- */
const mk = () => ({ apartments: [{ apt: 1 }, { apt: 2 }], owners: [], expenses: [], settings: {}, payments: [], tariffs: [{ year: 2025, fromMonth: 1, month: null, apt: null, amount: 100 }], collections: [],
  residents: [{ key: '1-a', apt: 1, first: 'A', last: 'B', status: 'פעיל', entryYear: 2025, entryMonth: 1, role: 'שוכר' }] });
const harness = (store = {}) => {
  const d = mk(); const calls = [];
  const st = { load: async () => d, saveSnapshot: async () => {}, applyOps: async (ops) => { calls.push(ops); }, ...store };
  return { svc: createService(d, st, { manage: true, isSuper: true, isManager: false, grantable: ['committee', 'tenant', 'apt_owner'] }), calls, d };
};
let h = harness();
await h.svc.call('POST', '/api/batch', { steps: [{ method: 'PUT', url: '/api/tenancy', body: { key: '1-a', apt: '1', role: 'בעלים', entryMonth: '2', entryYear: '2025', exitMonth: '', exitYear: '' } }, { method: 'POST', url: '/api/member', body: { email: 'x@y.com', role: 'committee', apt: '' } }] });
check('the whole save reaches the store once, as a list', [h.calls.length, h.calls[0].map((o) => o.op)], [1, ['editTenancy', 'addMember']]);
h = harness();
const bad1 = await h.svc.call('POST', '/api/batch', { steps: [{ method: 'PUT', url: '/api/tenancy', body: { key: '1-a', apt: '1', role: 'בעלים', entryMonth: '2', entryYear: '2025', exitMonth: '', exitYear: '' } }, { method: 'POST', url: '/api/household', body: { apt: 2, last: 'Z' } }] }).then(() => 'ok', (e) => e.message);
check('a step that cannot work is found before anything is sent', [bad1, h.calls.length], ['אין דיירות פעילה בדירה. הוסיפו דייר חדש עם חודש כניסה.', 0]);
h = harness();
const bad2 = await h.svc.call('POST', '/api/batch', { steps: [{ method: 'POST', url: '/api/payment', body: {} }] }).then(() => 'ok', (e) => e.message);
check('only the steps of a person may be batched', [bad2, h.calls.length], ['פעולה לא מותרת', 0]);
h = harness({ applyOps: async () => { throw new Error('connection lost'); } });
const bad3 = await h.svc.call('POST', '/api/batch', { steps: [{ method: 'PUT', url: '/api/tenancy', body: { key: '1-a', apt: '1', role: 'בעלים', entryMonth: '2', entryYear: '2025', exitMonth: '', exitYear: '' } }] }).then(() => 'ok', (e) => e.message);
check('when the store fails, the data in memory is not changed', [bad3, h.d.residents[0].role], ['connection lost', 'שוכר']);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
