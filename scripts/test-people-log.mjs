// every change to a tenancy, an ownership or a household member is recorded with the names of the people; nobody can alter the record
import fs from 'fs';
import { makeDb, loadFixture } from './test-rls.mjs';
const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
await db.exec('insert into apartments(building_id, apt) values (1, 10); delete from money_log');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const as = async (email, sql) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql)).rows; } catch (e) { return 'ERR ' + e.message.slice(0, 80); } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const history = (email, b = 1) => as(email, `select who, what, action, apt, before, after from public.money_history(${b})`);
const last = async (email = 'c1@x.com', n = 1) => (await history(email)).slice(0, n);
const lines = async (email = 'c1@x.com') => (await history(email)).map((r) => `${r.what}:${r.action}:${r.apt}`).reverse();
const C = 'c1@x.com';

// a new tenancy
const key = (await as(C, "select public.add_tenancy(1, 10, 'Dan', 'Levi', '050-11', 'שוכר', 2026, 3) as k"))[0].k;
let h = await last();
check('a new tenancy is recorded with the name of the tenant', [h[0].what, h[0].action, h[0].apt, h[0].who, h[0].after.names, h[0].after.entry_year, h[0].before], ['residents', 'insert', 10, C, 'Dan Levi', 2026, null]);

// a household member: the second person takes the second place on the tenancy row, the third is its own row
await as(C, `select public.add_household_member(1, '${key}', 'Noa', 'Levi', '050-12')`);
check('a second person is a change of the tenancy', [(await last())[0].what, (await last())[0].after.names], ['residents', 'Dan Levi, Noa Levi']);
await as(C, `select public.add_household_member(1, '${key}', 'Tal', 'Levi', '050-13')`);
h = await last();
check('a third person is recorded, with the apartment', [h[0].what, h[0].action, h[0].apt, h[0].after.names], ['resident_people', 'insert', 10, 'Tal Levi']);
await as(C, `select public.add_household_member(1, '${key}', 'Gal', 'Levi', '050-14')`);
const gone = (await db.query("select id from users where phone = '050-12'")).rows[0].id;
await db.exec('delete from money_log');
await as(C, `select public.remove_household_member(1, '${key}', ${gone})`);
check('removing one person lists the change of the tenancy and the others are not listed again', await lines(), ['residents:update:10']);
check('the change shows who was in it before and after', [(await last())[0].before.names, (await last())[0].after.names], ['Dan Levi, Noa Levi', 'Dan Levi, Tal Levi']);

// editing and ending
await db.exec('delete from money_log');
await as(C, `select public.edit_tenancy(1, '${key}', 10, 'בעלים', 2026, 4)`);
h = await last();
check('a correction keeps the values before and after', [h[0].action, h[0].before.role, h[0].after.role, h[0].before.entry_month, h[0].after.entry_month], ['update', 'שוכר', 'בעלים', 3, 4]);
await as(C, `select public.end_tenancy(1, '${key}', 2026, 8)`);
h = await last();
check('ending a tenancy is recorded', [h[0].after.status, h[0].after.exit_month, h[0].before.exit_month], ['עזב', 8, null]);
await db.exec('delete from money_log');
// plain table writes belong to the super user alone now (the staff change people through the functions); the log still records them
const S = 'super@x.com';
await as(C, `update residents set entry_year = 1999 where building_id = 1 and key = '${key}'`);
check('a plain update by the committee changes nothing and records nothing', (await history(C)).length, 0);
await as(S, `update residents set entry_year = 2026 where building_id = 1 and key = '${key}'`);
check('a change that changes nothing is not recorded', (await history(C)).length, 0);
await as(S, `update residents set entry_year = 2025 where building_id = 1 and key = '${key}'`);
h = await last();
check('a direct change, around the screens, is recorded with who made it', [h[0].action, h[0].who, h[0].before.entry_year, h[0].after.entry_year], ['update', 'מנהל המערכת', 2026, 2025]);
await as(S, `update residents set user_id = (select id from users where phone = '050-9') where building_id = 1 and key = '${key}'`);
h = await last();
check('pointing a tenancy at another person is recorded with both names', [h[0].before.names, h[0].after.names], ['Dan Levi, Tal Levi', 'Nine Nine, Tal Levi']);

// ownerships
await db.exec('delete from money_log');
const oid = (await as(C, "select public.add_owner(1, 10, 'Avi', 'Hill', '050-21', null, 2024, 1) as id"))[0].id;
await as(C, `select public.edit_owner(1, ${oid}, 10, 2024, 2)`);
await as(C, `select public.end_owner(1, ${oid}, 2026, 5)`);
check('an ownership is recorded when it is added, corrected and ended', await lines(), ['owners:insert:10', 'owners:update:10', 'owners:update:10']);
h = await last();
check('the end of an ownership shows when it ended', [h[0].after.names, h[0].before.exit_year, h[0].after.exit_year, h[0].after.exit_month], ['Avi Hill', null, 2026, 5]);
await db.exec('delete from money_log');
await as('super@x.com', `select public.remove_owner(1, ${oid})`);
h = await last('super@x.com');
check('a removed ownership is kept in the record', [h[0].action, h[0].before.names, h[0].after], ['delete', 'Avi Hill', null]);

// removing a whole tenancy with its household: one row, not one for every member
await db.exec('delete from money_log');
await as('super@x.com', `select public.remove_tenancy(1, '${key}')`);
check('removing a tenancy with its household is one row', await lines('super@x.com'), ['residents:delete:10']);

// who reads and who writes
check('the super user is not named to the committee', (await history(C))[0].who, 'super@x.com' === 'x' ? '' : 'מנהל המערכת');
for (const email of ['c2@x.com', 't8@x.com', 'ao8@x.com', 'nobody@x.com']) check(`${email} cannot read building 1's record`, (await history(email)).toString().startsWith('ERR'), true);
for (const email of [C, 'super@x.com']) {
  for (const sql of ["insert into money_log(building_id, what, action) values (1,'residents','delete')", "update money_log set who = 'x'", 'delete from money_log']) {
    check(`${email} may not ${sql.split(' ').slice(0, 2).join(' ')} the record directly`, String(await as(email, sql)).startsWith('ERR'), true);
  }
}
check('the other buildings keep their own record', (await history('c2@x.com', 2)).every((r) => r.apt === null || [3, 5].includes(r.apt)), true);
await as('super@x.com', "select public.delete_building(1, 'B1')");
check('deleting a building removes its record', (await db.query('select count(*)::int n from money_log where building_id = 1')).rows[0].n, 0);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
