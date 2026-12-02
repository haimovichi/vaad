// fixes from the full review: an unconfirmed login is nobody, the super user's person stays out of buildings, the staff's name
// changes are steps of the one transaction of a save, the board records who published it, and a month with
// nothing to pay is not a debt
import fs from 'fs';
import { createRequire } from 'module';
import { makeDb, loadFixture } from './test-rls.mjs';
const require = createRequire(import.meta.url);
const calc = require('../lib/calc');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };

const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
await db.exec("insert into apartments(building_id, apt) values (1, 10)");
const as = async (claims, sql, params = []) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify(claims) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql, params)).rows; } catch (e) { return 'ERR ' + e.message.slice(0, 70); } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const one = async (sql) => (await db.query(sql)).rows[0];

// 1. the login email counts only once confirmed
const U1 = '11111111-1111-1111-1111-111111111111'; const U2 = '22222222-2222-2222-2222-222222222222';
await db.exec(`insert into auth.users(id, email, email_confirmed_at) values ('${U1}', 'super@x.com', null), ('${U2}', 'super@x.com', now())`);
check('an unconfirmed login with the super user\'s address is nobody', await as({ email: 'super@x.com', sub: U1 }, 'select public.me() m, public.is_super() s'), [{ m: '', s: false }]);
check('and cannot read any building', await as({ email: 'super@x.com', sub: U1 }, 'select count(*)::int n from residents'), [{ n: 0 }]);
check('a confirmed login is who it says', await as({ email: 'super@x.com', sub: U2 }, 'select public.me() m, public.is_super() s'), [{ m: 'super@x.com', s: true }]);

// 2. the super user's person row is never tied to a building by its staff
await db.exec("insert into users(email, first_name, last_name) values ('super@x.com', 'Sup', 'Er') on conflict (email) do nothing");
const sup = (await one("select id from users where email = 'super@x.com'")).id;
const c1 = { email: 'c1@x.com' };
check('the committee cannot add the super user as a tenant by email', String(await as(c1, "select public.add_tenancy(1, 10, 'x', 'y', null, 'שוכר', 2025, 1, null, null, 'super@x.com')")).includes('another building'), true);
check('nor by id', String(await as(c1, `select public.add_owner(1, 10, 'x', 'y', null, null, 2025, 1, ${sup})`)).includes('another building'), true);
check('nor give them a role', String(await as(c1, `insert into members(building_id, user_id, role, apt) values (1, ${sup}, 'tenant', 10)`)).includes('another building'), true);
check('the super user still links themself', await as({ email: 'super@x.com' }, `insert into members(building_id, user_id, role, apt) values (1, ${sup}, 'tenant', 10) returning 1 x`), [{ x: 1 }]);
await db.exec(`delete from members where user_id = ${sup}`);

// 3. the staff change a person's name and phone as a step of the save, with the others: all or nothing
const nine = (await one("select id from users where phone = '050-9'")).id;
const before = await one(`select first_name, last_name, phone from users where id = ${nine}`);
let r = await as(c1, 'select public.apply_ops(1, $1::jsonb)', [JSON.stringify([
  { op: 'editPerson', args: [nine, 'Nina', 'Nine', '050-99'] },
  { op: 'editTenancy', args: ['nope', { apt: 9, role: 'שוכר', entryYear: 2025, entryMonth: 1 }] }])]);
check('a name change is undone when a later step fails', [typeof r === 'string', await one(`select first_name, last_name, phone from users where id = ${nine}`)], [true, before]);
r = await as(c1, 'select public.apply_ops(1, $1::jsonb)', [JSON.stringify([{ op: 'editPerson', args: [nine, 'Nina', 'Nine', '050-99'] }])]);
check('and done when the save goes through', [typeof r === 'string', (await one(`select first_name from users where id = ${nine}`)).first_name], [false, 'Nina']);
check('the committee of another building cannot', String(await as({ email: 'c2@x.com' }, 'select public.apply_ops(1, $1::jsonb)', [JSON.stringify([{ op: 'editPerson', args: [nine, 'X', 'Y', ''] }])])).startsWith('ERR'), true);
const { createService } = require('../lib/service');
const mk = () => ({ apartments: [{ apt: 1 }], owners: [], expenses: [], settings: {}, payments: [], tariffs: [{ year: 2025, fromMonth: 1, apt: null, amount: 100 }], collections: [],
  residents: [{ key: '1-a', apt: 1, first: 'A', last: 'B', status: 'פעיל', entryYear: 2025, entryMonth: 1, role: 'שוכר', userId: 5 }] });
const d = mk(); const calls = [];
const svc = createService(d, { load: async () => d, saveSnapshot: async () => {}, applyOps: async (ops) => { calls.push(ops); } }, { manage: true, isSuper: false, isManager: false, grantable: ['tenant', 'apt_owner'] });
await svc.call('POST', '/api/batch', { steps: [{ method: 'PUT', url: '/api/person', body: { userId: 5, first: 'An', last: 'B', phone: '050-1234567' } }, { method: 'PUT', url: '/api/tenancy', body: { key: '1-a', apt: '1', role: 'בעלים', entryMonth: '2', entryYear: '2025', exitMonth: '', exitYear: '' } }] });
check('the committee\'s save of a person is one batch with the name change in it', calls.map((c) => c.map((o) => o.op)), [['editPerson', 'editTenancy']]);
check('the committee still cannot use the super user\'s route', await svc.call('POST', '/api/batch', { steps: [{ method: 'PUT', url: '/api/user', body: { id: 5, patch: { first: 'x' } } }] }).then(() => 'ok', (e) => e.message), 'אין לך הרשאה לבצע פעולה זו');

// 5. the residents' board records who published it; only the staff see who
await as(c1, `insert into snapshot(building_id, data, updated_by) values (1, '{"grids":{},"years":[]}', 'fake@x.com') on conflict (building_id) do update set data = excluded.data, updated_by = 'fake@x.com'`);
check('the database stamps the publisher, whatever the browser sends', (await one('select updated_by from snapshot where building_id = 1')).updated_by, 'c1@x.com');
check('the staff see who published it', (await as(c1, 'select public.my_snapshot(1) s'))[0].s.publishedBy, 'c1@x.com');
await as({ email: 'super@x.com' }, `update snapshot set data = data where building_id = 1`);
check('the super user stays unnamed to the others', (await as(c1, 'select public.my_snapshot(1) s'))[0].s.publishedBy, 'מנהל המערכת');
check('and is named to themself', (await as({ email: 'super@x.com' }, 'select public.my_snapshot(1) s'))[0].s.publishedBy, 'super@x.com');

// 4. a month with nothing to pay is not a debt
const z = { apartments: [{ apt: 1 }, { apt: 2 }], owners: [], payments: [], collections: [],
  residents: [{ key: 'a', apt: 1, status: 'פעיל', entryYear: 2025, entryMonth: 1 }, { key: 'b', apt: 2, status: 'פעיל', entryYear: 2025, entryMonth: 1 }],
  tariffs: [{ year: 2025, fromMonth: 1, apt: null, amount: 100 }, { year: 2025, fromMonth: 1, apt: 2, amount: 0 }] };
const g = calc.grid(z, 2025, calc.mi(2025, 6), true);
check('an apartment exempt by a rate of 0 shows its months as fine, not unpaid', g.find((x) => x.apt === 2).months.slice(0, 6).map((m) => m.status), ['paid', 'paid', 'paid', 'paid', 'paid', 'paid']);
check('the others still owe', g.find((x) => x.apt === 1).months.slice(0, 6).map((m) => m.status), ['unpaid', 'unpaid', 'unpaid', 'unpaid', 'unpaid', 'pending']);
check('a month to come with nothing to pay is still to come', calc.cellStatus(0, 0, 10, 5, true), 'future');

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
