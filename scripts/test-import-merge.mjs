// The bank file is the one to trust and is always read from its first row: what is recorded is left alone, what lacks data is
// completed, an older record of the same payment is tied to the bank row (lib/reconcile.js), and the database carries it out (save_import)
import fs from 'fs';
import { createRequire } from 'module';
import { makeDb, loadFixture } from './test-rls.mjs';
const require = createRequire(import.meta.url);
const { plan } = require('../lib/reconcile');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

/* ---------- the plan (JavaScript, from the data of the app) ---------- */
const T = (date, amount, desc, ref = '') => ({ key: `${date}|${ref}|${amount}`, date, amount, desc, ref: String(ref), refKey: ref ? `${date.slice(0, 4)}|${ref}` : null });
const base = () => ({
  apartments: [{ apt: 1 }, { apt: 2 }],
  residents: [
    { key: '1-a', apt: 1, first: 'דן', last: 'כהנמן', first2: '', last2: '', phone1: '', phone2: '', account: '', role: 'שוכר', status: 'פעיל', entryYear: 2026, entryMonth: 1, others: [] },
    { key: '2-a', apt: 2, first: 'רות', last: 'לוינסון', first2: '', last2: '', phone1: '', phone2: '', account: '', role: 'שוכר', status: 'פעיל', entryYear: 2026, entryMonth: 1, others: [] }],
  owners: [], tariffs: [{ year: 2026, month: null, apt: null, amount: 570, fromMonth: 1 }], collections: [], ownerPayments: [], pending: [], settings: {},
  payments: [], expenses: [], bankSeen: {}, refSeen: {}, aliases: {}, ignored: {},
});
const pay = (id, key, y, m, amount, extra = {}) => ({ id, key, apt: parseInt(key), y, m, amount, src: 'excel', ...extra });
const kinds = (p) => ({ fresh: p.fresh.length, merges: p.merges.length, known: p.known, em: p.expenseMerges.length, exp: p.expenses.length, fee: p.feeReplace.length });

let db = base(); db.payments = [pay(1, '1-a', 2026, 10, 570)];
let p = plan(db, [T('2026-10-28', 570, 'העברה מכהנמן דן')]);
check('a payment recorded without a bank key is tied to the bank row, not added again', [kinds(p).merges, kinds(p).fresh, p.merges[0] && p.merges[0].ids, p.merges[0] && p.merges[0].how], [1, 0, [1], 'amount']);
check('and takes the date and reference of the bank', p.merges[0].fill, { ref: '', date: '2026-10-28' });

db = base(); db.payments = [pay(1, '1-a', 2026, 9, 570), pay(2, '1-a', 2026, 10, 570)];
p = plan(db, [T('2026-09-28', 570, 'העברה מכהנמן דן', 11), T('2026-10-28', 570, 'העברה מכהנמן דן', 12)]);
check('two bank rows of the same amount take two different records, one each', p.merges.map((m) => m.ids[0]), [1, 2]);

db = base(); db.payments = [pay(1, '1-a', 2026, 10, 570)];
p = plan(db, [T('2026-10-28', 570, 'העברה מכהנמן דן', 12), T('2026-10-29', 570, 'העברה מכהנמן דן', 13)]);
check('a second bank row has no record left to take: it is new', [kinds(p).merges, kinds(p).fresh], [1, 1]);

db = base(); db.payments = [pay(1, '1-a', 2026, 9, 570)];
p = plan(db, [T('2026-10-28', 570, 'העברה מכהנמן דן')]);
check('a record of another month, even the month before, is not taken: it belongs to a bank row that is not in this file', [kinds(p).merges, kinds(p).fresh], [0, 1]);

db = base(); db.payments = [pay(1, '1-a', 2026, 8, 570), pay(2, '1-a', 2026, 9, 570), pay(3, '1-a', 2026, 10, 570)];
p = plan(db, [T('2026-10-28', 1710, 'העברה מכהנמן דן')]);
check('a lump sum recorded as one payment per month is tied to the bank row as a group', [kinds(p).merges, p.merges[0] && p.merges[0].ids], [1, [1, 2, 3]]);

db = base(); db.payments = [pay(1, '1-a', 2026, 10, 570, { ref: '977' })];
p = plan(db, [T('2026-11-03', 570, 'העברה לא מזוהה', 977)]);
check('the same bank reference finds the old record even when the payer is not recognised', [p.merges[0] && p.merges[0].how, p.merges[0] && p.merges[0].ids], ['ref', [1]]);

db = base(); db.payments = [pay(1, '1-a', 2026, 10, 570, { txKey: 'k1', date: '2026-10-28' })];
p = plan(db, [{ ...T('2026-10-28', 570, 'העברה מכהנמן דן', 55), key: 'k1' }]);
check('a record with the same bank key but no reference is completed with the reference', [p.merges[0] && p.merges[0].how, p.merges[0] && p.merges[0].fill], ['fill', { ref: '55' }]);
db.payments[0].ref = '55';
p = plan(db, [{ ...T('2026-10-28', 570, 'העברה מכהנמן דן', 55), key: 'k1' }]);
check('and when nothing is missing it is left alone', [kinds(p).merges, p.known], [0, 1]);

db = base(); db.ignored = { 'x': true };
p = plan(db, [{ ...T('2026-10-28', 570, 'העברה מכהנמן דן'), key: 'x' }]);
check('an ignored row stays ignored', [p.ignored, kinds(p).fresh], [1, 0]);

db = base();
p = plan(db, [T('2026-11-15', 570, 'העברה מכהנמן דן'), T('2026-02-01', 570, 'העברה מכהנמן דן')]);
check('the whole file is read, whatever its dates: nothing is set aside as "before a cut-off date"', kinds(p).fresh, 2);

// debits
db = base(); db.expenses = [{ id: 10, y: 2026, m: 1, d: 16, category: 'חשמל', desc: 'חשמל', amount: 3559 }];
p = plan(db, [T('2026-01-20', -3558.68, 'חברת החשמל חיוב')]);
check('a debit takes the expense of the same month and the same amount to the shekel (the workbook rounds)', [kinds(p).em, kinds(p).exp, p.expenseMerges[0] && p.expenseMerges[0].id, p.expenseMerges[0] && p.expenseMerges[0].amount], [1, 0, 10, 3558.68]);
check('its category is kept, so the screen can say it', p.expenseMerges[0].was.category, 'חשמל');
db = base(); db.expenses = [{ id: 10, y: 2026, m: 1, d: 16, category: 'חשמל', desc: 'חשמל', amount: 3559 }];
p = plan(db, [T('2026-02-20', -3558.68, 'חברת החשמל חיוב')]);
check('another month is a new expense', [kinds(p).em, kinds(p).exp], [0, 1]);
db = base(); db.expenses = [{ id: 10, y: 2026, m: 1, d: 16, category: 'חשמל', desc: 'חשמל', amount: 3559 }, { id: 11, y: 2026, m: 1, d: 17, category: 'חשמל', desc: 'חשמל', amount: 3559 }];
p = plan(db, [T('2026-01-20', -3558.68, 'חברת החשמל חיוב'), T('2026-01-21', -3559, 'חברת החשמל חיוב')]);
check('two debits take two different expenses', p.expenseMerges.map((m) => m.id).sort(), [10, 11]);
db = base(); db.expenses = [{ id: 10, y: 2026, m: 1, d: 16, category: 'חשמל', desc: 'חשמל', amount: 3559, txKey: 'already' }];
p = plan(db, [T('2026-01-20', -3558.68, 'חברת החשמל חיוב')]);
check('an expense that already has a bank row is not taken by another', [kinds(p).em, kinds(p).exp], [0, 1]);

// fees
db = base(); db.expenses = [{ id: 20, y: 2026, m: 3, d: 31, category: 'עמלות בנק', desc: 'עמלות חשבון', amount: 26, source: 'workbook' }, { id: 21, y: 2026, m: 3, d: 5, category: 'עמלות בנק', desc: 'עמלת מסלול בסיסי-מט"י', amount: 9, source: 'workbook' }];
p = plan(db, [T('2026-03-02', -9, 'עמלת מסלול בסיסי-מט"י'), T('2026-03-02', -16.65, 'עמלת פעולה בערוץ ישיר-מט"י, לפי 9 יח\''), T('2026-03-31', -7.01, 'תשלום מס במקור')]);
check('a fee equal to a fee row is matched; the others are new', [kinds(p).em, kinds(p).exp], [1, 2]);
check('the workbook\'s monthly fee total is replaced by the bank\'s own fee rows when the file covers the start of the month', [p.feeReplace.length, p.feeReplace[0] && p.feeReplace[0].ids, p.feeReplace[0] && p.feeReplace[0].ym], [1, [20], 202603]);
p = plan(db, [T('2026-03-10', -16.65, 'עמלת פעולה בערוץ ישיר-מט"י, לפי 9 יח\'')]);
check('but not when the file starts in the middle of the month (it may not hold every fee)', p.feeReplace.length, 0);

// cheque deposits and their cancellation
db = base();
p = plan(db, [T('2026-09-29', 570, 'הפקדת שיק שמספרה 000030'), T('2026-09-30', -570, 'ביטול הפקדת שיקים : 000030')]);
check('a cheque and its cancellation are neither income nor expense', [kinds(p).fresh, kinds(p).exp, p.cancelled], [0, 0, 2]);

/* ---------- the service: a whole file, from its first row ---------- */
{
  const XLSX = require('xlsx'); const { createService } = require('../lib/service'); const { propose } = require('../lib/match');
  const D = (m, d) => new Date(2026, m - 1, d);
  const rows = [['עובר ושב'], ['N/A'], ['חשבון: 0184949434 | בניין'], ['הקודם: x'], ['N/A'], ['תנועות אחרונות'], ['N/A'],
    ['תאריך', 'יום ערך', 'תיאור התנועה', '₪ זכות/חובה', '₪ יתרה', 'אסמכתה', 'עמלה', 'ערוץ ביצוע'],
    [D(10, 28), D(10, 28), 'העברה מכהנמן דן', 570, 1000, '12', 'x', 'y'],       // an older record of the same payment exists
    [D(2, 3), D(2, 3), 'העברה מכהנמן דן', 570, 900, '5', 'x', 'y'],              // an old row, long before the others: still read
    [D(11, 2), D(11, 2), 'העברה מלוינסון רות', 570, 1570, '13', 'x', 'y'],       // new
    [D(10, 30), D(10, 30), 'חברת החשמל חיוב', -3558.68, 800, '14', 'x', 'y']];   // an expense already recorded, rounded
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'עובר ושב');
  const bytes = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellDates: true });
  const d = base(); d.payments = [pay(1, '1-a', 2026, 10, 570), pay(2, '1-a', 2026, 2, 570)]; d.expenses = [{ id: 10, y: 2026, m: 10, d: 16, category: 'חשמל', desc: 'חשמל', amount: 3559 }];
  const store = { load: async () => d, saveSnapshot: async () => {}, bankAccount: async () => '0184949434', recordBank: async () => 4, bankRows: async () => [],
    proposeCredits: async (list) => propose({ ...d, bankSeen: {}, refSeen: {}, ignored: {} }, list).items.map((it) => ({ key: it.key, apt: it.apt, how: it.how, sure: it.sure, candidates: it.candidates || [], tenancy: it.tenancy || null, allocations: it.allocations })) };
  const svc = createService(d, store, { manage: true, isSuper: false, isManager: false, grantable: [] });
  const r = await svc.call('POST', '/api/import/preview', bytes);
  check('the whole file is read, the old row too: no cut-off date', [r.total, r.from, r.suggestedFrom], [4, undefined, undefined]);
  check('the two rows of the older payments are tied to their records', r.merges.map((m) => [m.date, m.ids]).sort(), [['2026-02-03', [2]], ['2026-10-28', [1]]]);
  check('the new credit is proposed as before', [r.items.length, r.items[0] && r.items[0].apt], [1, 2]);
  check('the recorded expense is completed from the bank', [r.expenseMerges.length, r.expenseMerges[0] && r.expenseMerges[0].amount, r.expenses.length], [1, 3558.68, 0]);
  // opening the file stores nothing; the save stores the file with what was approved; leaving without saving leaves nothing
  const calls = []; store.recordBank = async () => { calls.push('recordBank'); return 4; }; store.setBankAccount = async () => { calls.push('setBankAccount'); };
  store.saveBankFile = async (rows, acct, setAccount, items) => { calls.push(['saveBankFile', rows.length, acct, setAccount, items.length]); return { added: 1, rows: rows.length }; };
  store.saveImport = async (items) => { calls.push(['saveImport', items.length]); return { added: 0 }; };
  const r2 = await svc.call('POST', '/api/import/preview', bytes);
  check('opening a file stores nothing, and says how many of its rows are new', [calls.length, r2.newRows], [0, 4]);
  await svc.call('POST', '/api/import/commit', { items: [{ key: 'k' }], file: true });
  check('the save stores the file and the approved rows together', calls, [['saveBankFile', 4, '0184949434', false, 1]]);
  calls.length = 0; await svc.call('POST', '/api/import/preview', bytes); await svc.call('POST', '/api/import/cancel');
  check('after leaving without saving, a save of the file is refused and nothing is stored', [await svc.call('POST', '/api/import/commit', { items: [], file: true }).then(() => 'saved', (e) => e.message.includes('טענו אותו שוב')), calls.length], [true, 0]);
  await svc.call('POST', '/api/import/commit', { items: [{ key: 'k', ignore: true }] });
  check('an action on one stored bank row is a plain save, without the file', calls, [['saveImport', 1]]);
  // a building with no account yet: the file asks for it, and the account is set only by the save
  calls.length = 0; store.bankAccount = async () => '';
  const r3 = await svc.call('POST', '/api/import/preview', bytes);
  const r4 = await svc.call('POST', '/api/import/preview?account=0184949434', bytes);
  await svc.call('POST', '/api/import/commit', { items: [], file: true });
  check('the first file: confirmed on opening, set with the save', [!!r3.needAccount, r4.total, calls], [true, 4, [['saveBankFile', 4, '0184949434', true, 0]]]);
}

/* ---------- the database carries it out ---------- */
const sql = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(sql);
const as = async (email, text, params = []) => {
  await sql.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await sql.exec('set role authenticated');
  try { return (await sql.query(text, params)).rows; } catch (e) { return 'ERR ' + e.message.slice(0, 90); } finally { await sql.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const save = (email, items, b = 1) => as(email, 'select public.save_import($1, $2::jsonb) r', [b, JSON.stringify(items)]);
const failed = (r) => typeof r === 'string';
const one = async (q) => (await sql.query(q)).rows[0];
const C = 'c1@x.com';
await sql.exec("delete from payments; delete from money_log");
await sql.exec(`insert into payments(building_id, key, apt, y, m, amount, src) values (1,'9-a',9,2026,8,570,'excel'),(1,'9-a',9,2026,9,570,'excel'),(1,'9-a',9,2026,10,570,'excel'),(1,'8-a',8,2026,10,570,'excel'),(2,'3-a',3,2026,10,570,'excel')`);
await sql.exec("delete from money_log");
const ids = (await sql.query("select id, key, y, m from payments where building_id = 1 order by id")).rows;
const id9 = ids.filter((x) => x.key === '9-a').map((x) => x.id); const id8 = ids.find((x) => x.key === '8-a').id;
const id3 = (await one("select id from payments where building_id = 2")).id;
const row = (extra) => ({ key: '2026-10-28|1010|1710', refKey: '2026|1010', ref: '1010', date: '2026-10-28', desc: 'העברה מדוד', amount: 1710, ...extra });
const state = async () => JSON.stringify((await sql.query("select id, tx_key, paid_on::text, ref, src, note from payments order by id")).rows);

let before = await state();
let r = await save(C, [row({ mergePayments: [id9[0], id9[1]] })]);
check('records that do not add up to the bank amount are refused, and nothing changes', [failed(r), await state()], [true, before]);
r = await save(C, [row({ mergePayments: [...id9, id3] })]);
check('a record of another building is refused', [failed(r), await state()], [true, before]);
r = await save('c2@x.com', [row({ mergePayments: id9 })]);
check('the committee of another building cannot do it', [failed(r), await state()], [true, before]);
r = await save(C, [row({ mergePayments: id9 })]);
check('the records are tied to the bank row and completed with its date, reference and note', [failed(r), (await sql.query("select distinct tx_key, paid_on::text d, ref, src from payments where id = any($1)", [id9])).rows],
  [false, [{ tx_key: '2026-10-28|1010|1710', d: '2026-10-28', ref: '1010', src: 'bank' }]]);
check('no payment was added', (await one("select count(*)::int n from payments where building_id = 1")).n, 4);
check('and the row counts as recorded', (await one("select (value ? '2026-10-28|1010|1710') s from meta where building_id = 1 and name = 'bankSeen'")).s, true);
await sql.exec("update payments set ref = 'old', paid_on = '2026-09-01', note = 'my note' where id = " + id8);
r = await save(C, [{ key: 'k8', ref: '1011', date: '2026-10-29', desc: 'x', amount: 570, mergePayments: [id8] }]);
check('what is already there is kept: a reference, a date and a note are only filled when empty', (await one("select ref, paid_on::text d, note, tx_key from payments where id = " + id8)), { ref: 'old', d: '2026-09-01', note: 'my note', tx_key: 'k8' });
r = await save(C, [row({ mergePayments: id9 })]);
check('doing it again changes nothing and is not an error', [failed(r), (await one("select count(*)::int n from payments where tx_key = '2026-10-28|1010|1710'")).n], [false, 3]);
r = await save(C, [{ key: 'other', date: '2026-10-28', desc: 'x', amount: 1710, mergePayments: id9 }]);
check('records already tied to another bank row are refused', failed(r), true);
check('the changes are in the history, with who made them', (await one("select count(*)::int n from money_log where what = 'payments' and action = 'update' and who = 'c1@x.com'")).n >= 4, true);

// expenses
await sql.exec("delete from expenses where building_id = 1");
await sql.exec(`insert into expenses(building_id, y, m, d, category, descr, amount, method, note, source) values
  (1,2026,1,16,'חשמל','חשמל',3559,'הוראת קבע','n','workbook'), (1,2026,3,31,'עמלות בנק','עמלות חשבון',26,'','','workbook'), (1,2026,3,5,'מעליות','בזק מעליות',49,'','','workbook')`);
await sql.exec("delete from money_log");
const e1 = (await one("select id from expenses where descr = 'חשמל'")).id; const e2 = (await one("select id from expenses where descr = 'עמלות חשבון'")).id; const e3 = (await one("select id from expenses where descr = 'בזק מעליות'")).id;
const exp = (extra) => ({ key: '2026-01-20|1|-3558.68', date: '2026-01-20', desc: 'חברת החשמל חיוב', amount: 3558.68, expense: true, ...extra });
r = await save(C, [exp({ mergeExpense: e3 })]);
check('an expense of another month or amount is refused', [failed(r), (await one("select amount::float a from expenses where id = " + e3)).a], [true, 49]);
r = await save(C, [exp({ mergeExpense: e1 })]);
check('the expense takes the exact amount, day, description and bank key; its category stays', await one("select amount::float a, d, descr, tx_key, source, category, note from expenses where id = " + e1),
  { a: 3558.68, d: 20, descr: 'חברת החשמל חיוב', tx_key: '2026-01-20|1|-3558.68', source: 'bank', category: 'חשמל', note: 'n' });
check('and the change is in the history', (await one("select count(*)::int n from money_log where what = 'expenses' and action = 'update'")).n, 1);
r = await save(C, [exp({ mergeExpense: e1 })]);
check('an expense that already has a bank row is not taken again', failed(r) || (await one("select count(*)::int n from expenses where tx_key = '2026-01-20|1|-3558.68'")).n === 1, true);
let lock = await sql.query("update expenses set amount = 1 where id = " + e3).then(() => 'changed', (e) => 'locked');
check('every other way of changing an expense is still locked', lock, 'locked');
r = await save(C, [{ replaceFees: [e3] }]);
check('only the workbook\'s monthly fee row can be replaced', [failed(r), (await one("select count(*)::int n from expenses where id = " + e3)).n], [true, 1]);
r = await save(C, [{ replaceFees: [e2] }, { key: '2026-03-02|2|-9', date: '2026-03-02', desc: 'עמלת מסלול בסיסי', amount: 9, expense: true }]);
check('the fee row is replaced by the bank\'s own rows, in one save', [failed(r), (await one("select count(*)::int n from expenses where id = " + e2)).n, (await one("select count(*)::int n from expenses where tx_key = '2026-03-02|2|-9'")).n], [false, 0, 1]);
check('the answer says what was done', Object.entries((await save(C, []))[0].r).sort().join(';'), Object.entries({ added: 0, pending: 0, ignored: 0, expenses: 0, merged: 0, expensesMerged: 0, feesReplaced: 0 }).sort().join(';'));
check('the removal is in the history', (await one("select count(*)::int n from money_log where what = 'expenses' and action = 'delete'")).n, 1);
check('a tenant cannot import', failed(await save('t8@x.com', [exp({ mergeExpense: e1 })])), true);

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
