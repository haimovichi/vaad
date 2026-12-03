// Undo from the history: the super user undoes any change, whoever manages a building their own for 90 days; a change is undone with everything
// the same save did, only if the record is still as that change left it; the undo is itself recorded and can be undone
import fs from 'fs';
import { makeDb, loadFixture } from './test-rls.mjs';
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
await db.exec("delete from money_log; insert into tariffs(building_id, year, amount) values (1, 2026, 570)");
const as = async (email, sql, params = []) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql, params)).rows; } catch (e) { return 'ERR ' + e.message.slice(0, 90); } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const C = 'c1@x.com', M = 'm12@x.com', S = 'super@x.com';
const one = async (q) => (await db.query(q)).rows[0];
const hist = async (email = C) => as(email, 'select id, what, action, undo_of, undone, can_undo, op from public.money_history(1)');
const last = async (what = 'payments', email = C) => (await hist(email)).find((h) => h.what === what);
const undo = (email, id) => as(email, 'select public.undo_change(1, $1) n', [id]);
const err = (r) => (typeof r === 'string' ? r.replace(/^ERR /, '') : 'ok');

// a payment added by the committee
await as(C, "insert into payments(building_id, key, apt, y, m, amount, method) values (1, '9-a', 9, 2026, 11, 570, 'מזומן')");
let h = await last();
const pid = (await one("select max(id) id from payments")).id;
check('the committee may undo its own change', h.can_undo, true);
check('the manager may not undo the committee\'s change', (await last('payments', M)).can_undo, false);
check('the super user may', (await last('payments', S)).can_undo, true);
check('the manager is refused', err(await undo(M, h.id)).includes('own changes'), true);
check('a tenant cannot undo at all', err(await undo('t8@x.com', h.id)).startsWith('not allowed') || err(await undo('t8@x.com', h.id)).includes('permission'), true);
check('nor the committee of another building', err(await undo('c2@x.com', h.id)) !== 'ok', true);
check('the committee undoes it', [err(await undo(C, h.id)), (await one(`select count(*)::int n from payments where id = ${pid}`)).n], ['ok', 0]);
let all = await hist();
const u = all.find((x) => x.undo_of === h.id);
check('the undo is a change of its own, pointing at what it reverses', [u && u.action, all.find((x) => x.id === h.id).undone, all.find((x) => x.id === h.id).can_undo], ['delete', true, false]);
check('undoing the same change twice is refused', err(await undo(C, h.id)), 'already undone');
check('undoing the undo brings the payment back, with the same id', [err(await undo(C, u.id)), (await one(`select count(*)::int n from payments where id = ${pid}`)).n], ['ok', 1]);

// changed later
await as(C, `update payments set amount = 600 where id = ${pid}`);
const upd = await last();
const ins = (await hist()).find((x) => x.what === 'payments' && x.action === 'insert' && !x.undone);
check('a change whose record changed later is refused', err(await undo(C, ins.id)), 'changed later');
check('undoing the later change first puts the amount back', [err(await undo(C, upd.id)), (await one(`select amount::int a from payments where id = ${pid}`)).a], ['ok', 570]);
await as(C, `delete from payments where id = ${pid}`);
check('a deletion is undone: the record is back as it was', [err(await undo(C, (await last()).id)), (await one(`select amount::int a, method from payments where id = ${pid}`))], ['ok', { a: 570, method: 'מזומן' }]);

// 90 days, and changes made without a login
await db.exec(`update money_log set at = now() - interval '100 days' where id = (select max(id) from money_log)`);
const old = await last();
check('an own change older than 90 days is refused', err(await undo(C, old.id)), 'too old to undo');
check('the super user still may', err(await undo(S, old.id)), 'ok');
await db.exec(`insert into payments(building_id, key, apt, y, m, amount) values (1, '8-a', 8, 2026, 10, 1)`);   // the SQL editor: no login
const sys = await last();
check('a change made without a login: not the committee\'s', [sys.can_undo, err(await undo(C, sys.id)).includes('own changes')], [false, true]);
check('the super user may undo it', err(await undo(S, sys.id)), 'ok');

// one save, several records: undone together; the bank rows are offered again
await as(C, `select public.set_bank_account(1, '111-222')`);
const rows = [{ key: 'k1', date: '2026-11-03', desc: 'a', amount: 570 }, { key: 'k2', date: '2026-11-04', desc: 'b', amount: 570 }];
await as(C, 'select public.record_bank_rows(1, $1::jsonb, $2)', [JSON.stringify(rows), '111-222']);
const imp = await as(C, 'select public.save_import(1, $1::jsonb) r', [JSON.stringify([
  { key: 'k1', date: '2026-11-03', desc: 'a', amount: 570, apt: 9, allocations: [{ y: 2026, m: 11, amount: 570 }] },
  { key: 'k2', date: '2026-11-04', desc: 'b', amount: 570, apt: 8, allocations: [{ y: 2026, m: 11, amount: 570 }] }])]);
check('the import saved two payments', imp[0].r.added, 2);
const up = (await hist()).find((x) => x.what === 'bank_upload');
check('an upload with records saved from it cannot be undone first', err(await undo(C, up.id)), 'records were saved from this file: undo them first');
const p1 = (await hist()).find((x) => x.what === 'payments' && x.action === 'insert' && !x.undone);
check('undoing one payment of the import undoes the whole import', [err(await undo(C, p1.id)), (await one("select count(*)::int n from payments where tx_key in ('k1','k2')")).n], ['ok', 0]);
check('and its bank rows count as not recorded again', (await one("select (value ? 'k1') or (value ? 'k2') s from meta where building_id = 1 and name = 'bankSeen'")).s, false);
check('now the upload can be undone: its rows go, and the account set for it too',
  [err(await undo(C, up.id)), (await one("select count(*)::int n from bank_transactions where building_id = 1")).n, (await one('select bank_account from buildings where id = 1')).bank_account], ['ok', 0, null]);

// a waiting credit that was approved: undoing the approval brings it back
await as(C, `select public.set_bank_account(1, '111-222')`);
await as(C, 'select public.record_bank_rows(1, $1::jsonb, $2)', [JSON.stringify([{ key: 'k3', date: '2026-11-05', desc: 'unknown payer', amount: 570 }]), '111-222']);
await as(C, 'select public.save_import(1, $1::jsonb)', [JSON.stringify([{ key: 'k3', date: '2026-11-05', desc: 'unknown payer', amount: 570 }])]);
const pend = (await one("select id from pending_payments where tx_key = 'k3'")).id;
await as(C, `select public.approve_pending(${pend}, 9)`);
check('approved: a payment and no waiting credit', [(await one("select count(*)::int n from payments where tx_key = 'k3'")).n, (await one("select count(*)::int n from pending_payments")).n], [1, 0]);
const ap = (await hist()).find((x) => x.what === 'payments' && x.action === 'insert' && !x.undone);
check('undoing the approval puts the credit back as waiting', [err(await undo(C, ap.id)), (await one("select count(*)::int n from payments where tx_key = 'k3'")).n, (await one("select count(*)::int n from pending_payments where tx_key = 'k3'")).n], ['ok', 0, 1]);

// an expense completed from the bank goes back to what the workbook had
await db.exec("insert into expenses(building_id, y, m, d, category, descr, amount, source) values (1, 2026, 1, 16, 'חשמל', 'חשמל', 3559, 'workbook')");
const eid = (await one("select max(id) id from expenses")).id;
await as(C, 'select public.save_import(1, $1::jsonb)', [JSON.stringify([{ key: 'k4', date: '2026-01-20', desc: 'חברת החשמל חיוב', amount: 3558.68, expense: true, mergeExpense: eid }])]);
const ex = (await hist()).find((x) => x.what === 'expenses');
check('an expense completed from the bank is put back as it was', [err(await undo(C, ex.id)), await one(`select amount::float a, d, descr, tx_key from expenses where id = ${eid}`)], ['ok', { a: 3559, d: 16, descr: 'חשמל', tx_key: null }]);
check('expenses stay locked otherwise', await db.query(`update expenses set amount = 1 where id = ${eid}`).then(() => 'changed', () => 'locked'), 'locked');

// tenancies: a new tenancy with payments since cannot be undone; a household member can
await db.exec("insert into apartments(building_id, apt) values (1, 10)");
const key = (await as(C, "select public.add_tenancy(1, 10, 'Dan', 'Levi', '050-77', 'שוכר', 2026, 1) k"))[0].k;
const tn = (await hist()).find((x) => x.what === 'residents' && x.action === 'insert');
await as(C, `insert into payments(building_id, key, apt, y, m, amount) values (1, '${key}', 10, 2026, 1, 570)`);
check('a tenancy that has payments since is not undone', err(await undo(C, tn.id)), 'something depends on this record');
await as(C, `select public.add_household_member(1, '${key}', 'Noa', 'Levi', '050-78')`);
const hm = (await hist()).find((x) => x.what === 'residents' && x.action === 'update');
check('adding a person to the household is undone', [err(await undo(C, hm.id)), (await one(`select user2_id from residents where key = '${key}'`)).user2_id], ['ok', null]);
check('the history lists an undo with the entry it reverses', (await hist()).some((x) => x.what === 'residents' && x.undo_of === hm.id), true);

// a bank file is stored only when saved, with what was approved, as one save
await db.exec("delete from payments where tx_key is not null; delete from pending_payments; delete from bank_transactions; update buildings set bank_account = null where id = 1; delete from meta where name in ('bankSeen','refSeen')");
const file = [{ key: 'f1', date: '2026-11-10', desc: 'x', amount: 570 }, { key: 'f2', date: '2026-11-11', desc: 'y', amount: 570 }, { key: 'f3', date: '2026-11-12', desc: 'z', amount: -100 }];
const sf = (email, items, setAcct = true) => as(email, 'select public.save_bank_file(1, $1, $2::jsonb, $3::jsonb, $4) r', ['333-444', JSON.stringify(file), JSON.stringify(items), setAcct]);
check('a tenant cannot save a bank file', err(await sf('t8@x.com', [])) !== 'ok', true);
const s1 = await sf(C, [{ key: 'f1', date: '2026-11-10', desc: 'x', amount: 570, apt: 9, allocations: [{ y: 2026, m: 11, amount: 570 }] }]);
check('the save stores the file, sets the first account and records the payment', [s1[0].r.rows, s1[0].r.added, (await one('select bank_account from buildings where id = 1')).bank_account], [3, 1, '333-444']);
const h1 = await hist(); const upOp = h1.find((x) => x.what === 'bank_upload' && !x.undo_of).op;
const grp = h1.filter((x) => x.op === upOp);
check('one save in the history: account, file and payment', grp.map((x) => x.what).sort(), ['bank_account', 'bank_upload', 'payments']);
const sp = grp.find((x) => x.what === 'payments');
check('undoing the payment undoes the whole save: no rows, no account, no payment',
  [err(await undo(C, sp.id)), (await one('select count(*)::int n from bank_transactions')).n, (await one('select bank_account from buildings where id = 1')).bank_account, (await one("select count(*)::int n from payments where tx_key = 'f1'")).n], ['ok', 0, null, 0]);
const rm = (await hist()).find((x) => x.what === 'bank_upload' && x.action === 'delete');
check('undoing that undo brings the whole save back: rows as they were, the payment and the account', [err(await undo(C, rm.id)), (await one("select count(*)::int n, max(descr) d from bank_transactions where tx_key in ('f1','f2','f3')")), (await one("select count(*)::int n from payments where tx_key = 'f1'")).n, (await one('select bank_account from buildings where id = 1')).bank_account], ['ok', { n: 3, d: 'z' }, 1, '333-444']);
// an older upload whose rows are partly used: the unused rows go, the used ones stay
await db.exec("delete from payments where tx_key is not null; delete from bank_transactions; update buildings set bank_account = '333-444' where id = 1");
await as(C, 'select public.record_bank_rows(1, $1::jsonb, $2)', [JSON.stringify(file), '333-444']);
const up2 = (await hist()).find((x) => x.what === 'bank_upload' && x.action === 'insert' && !x.undo_of && !x.undone);
await as(C, 'select public.save_import(1, $1::jsonb)', [JSON.stringify([{ key: 'f2', date: '2026-11-11', desc: 'y', amount: 570, apt: 9, allocations: [{ y: 2026, m: 11, amount: 570 }] }])]);
check('undoing an upload keeps the rows a record uses and removes the rest',
  [err(await undo(C, up2.id)), (await one('select string_agg(tx_key, \',\') k from bank_transactions')).k], ['ok', 'f2']);
check('the history says how many stayed', (await one("select (before->>'kept')::int k from money_log where what = 'bank_upload' and action = 'delete' order by id desc limit 1")).k, 1);

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
