// every change to payments, owner payments, tariffs and collections is recorded; nobody can alter the record
import fs from 'fs';
import { makeDb, loadFixture } from './test-rls.mjs';
const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
await db.exec('delete from money_log');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const as = async (email, sql) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql)).rows; } catch (e) { return 'ERR'; } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const history = (email, b = 1) => as(email, `select who, what, action, apt, before, after from public.money_history(${b})`);

const C = 'c1@x.com';
await as(C, "insert into payments(building_id,key,apt,y,m,amount) values (1,'9-a',9,2026,11,570)");
await as(C, 'update payments set amount = 500 where building_id = 1 and y = 2026 and m = 11');
await as(C, 'update payments set amount = 500 where building_id = 1 and y = 2026 and m = 11');   // nothing changes: not recorded
await as(C, 'delete from payments where building_id = 1 and y = 2026 and m = 11');
await as(C, 'insert into tariffs(building_id,year,amount) values (1,2026,570)');
await as(C, "insert into collections(building_id,y,m,amount,reason,payer) values (1,2026,3,300,'roof','owner')");
await as(C, "insert into owner_payments(building_id,collection_id,apt,y,m,amount) select 1,id,8,2026,3,100 from collections where building_id = 1");
await as('super@x.com', 'delete from owner_payments where building_id = 1');
const all = await history(C);
check('every kind of change is recorded, newest first', all.map((r) => `${r.what}:${r.action}`),
  ['owner_payments:delete', 'owner_payments:insert', 'collections:insert', 'tariffs:insert', 'payments:delete', 'payments:update', 'payments:insert']);
check('a change keeps the values before and after', [all[5].before.amount, all[5].after.amount, all[5].apt, all[5].who], [570, 500, 9, C]);
check('a deletion keeps what was deleted', [all[4].before.amount, all[4].after], [500, null]);
check('the super user is not named to the committee', all[0].who, 'מנהל המערכת');
check('the super user sees the emails', (await history('super@x.com'))[0].who, 'super@x.com');
for (const email of ['c2@x.com', 't8@x.com', 'ao8@x.com', 'nobody@x.com']) check(`${email} cannot read building 1's history`, await history(email), 'ERR');
for (const email of [C, 'super@x.com']) {
  for (const sql of ['select * from money_log', "insert into money_log(building_id, what, action) values (1,'payments','delete')", "update money_log set who = 'x'", 'delete from money_log']) {
    check(`${email} may not: ${sql.split(' ').slice(0, 2).join(' ')} the record directly`, await as(email, sql), 'ERR');
  }
}
const rows = JSON.stringify([{ key: 'bank-1', date: '2026-10-05', desc: 'x', amount: 570, apt: 9, allocations: [{ y: 2026, m: 10, amount: 570 }] }]);
await as(C, `select public.save_import(1, '${rows}'::jsonb)`);
check('a bank import is recorded', (await history(C))[0].action, 'insert');
await as('super@x.com', "select public.delete_building(1, 'B1')");
check('deleting a building removes its record', (await db.query('select count(*)::int n from money_log where building_id = 1')).rows[0].n, 0);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
