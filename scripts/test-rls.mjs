// Verifies supabase/schema.sql: the five roles, multi-role users, the grant hierarchy and building isolation,
// in an in-process Postgres (PGlite) with a stub of Supabase's auth.jwt().
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';

export const STUB = `create role anon nologin; create role authenticated nologin; create schema auth;
  create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
  grant usage on schema public, auth to anon, authenticated;`;

export async function loadFixture(db) {
  await db.exec(`
    insert into buildings(id, name) values (1,'B1'),(2,'B2'),(3,'B3');
    select setval(pg_get_serial_sequence('public.buildings', 'id'), 3);
    insert into super_users(email) values ('super@x.com');
    insert into managers(email) values ('m12@x.com'),('m3@x.com');
    insert into manager_buildings(building_id, email) values (1,'m12@x.com'),(2,'m12@x.com'),(3,'m3@x.com');
    -- people: logins have an email; tenants from the old workbook have none (identified here by phone)
    create function t_uid(e text) returns bigint language sql security definer set search_path = public as $f$ select id from public.users where email = e $f$;
    create function t_pid(p text) returns bigint language sql security definer set search_path = public as $f$ select id from public.users where phone = p $f$;
    insert into users(email, first_name, last_name) values
      ('c1@x.com','C1',null),('c2@x.com','C2',null),('t8@x.com','T8',null),('t9@x.com','T9',null),('ao8@x.com','AO8',null),
      ('multi@x.com','Multi',null),('n@x.com','New',null);
    insert into users(first_name, last_name, phone) values
      ('Cur','Tenant','050-8'),('Old','Tenant','050-0'),('Nine','Nine','050-9'),
      ('Three','T','050-3'),('Five','F','050-5'),('One','O','050-1');
    insert into bank_accounts(user_id, account) values (t_pid('050-8'),'111'),(t_pid('050-8'),'112'),(t_pid('050-9'),'999'),(t_uid('t8@x.com'),'777');
    insert into members(building_id, user_id, role, apt) values
      (1,t_uid('c1@x.com'),'committee',null),(2,t_uid('c2@x.com'),'committee',null),
      (1,t_uid('t8@x.com'),'tenant',8),(1,t_uid('t9@x.com'),'tenant',9),(1,t_uid('ao8@x.com'),'apt_owner',8),
      (1,t_uid('multi@x.com'),'committee',null),(2,t_uid('multi@x.com'),'tenant',3),(2,t_uid('multi@x.com'),'apt_owner',5);
    insert into apartments(building_id, apt) values (1,8),(1,9),(2,3),(2,5),(3,1);
    insert into residents(building_id, key, apt, user_id, status) values
      (1,'8-a',8,t_pid('050-8'),null),(1,'8-old',8,t_pid('050-0'),'עזב'),(1,'9-a',9,t_pid('050-9'),'פעיל'),
      (2,'3-a',3,t_pid('050-3'),'פעיל'),(2,'5-a',5,t_pid('050-5'),'פעיל'),(3,'1-a',1,t_pid('050-1'),'פעיל');
    -- the records behind the tenant and apartment-owner roles: what someone may see follows these
    insert into resident_people(building_id, resident_id, user_id)
      select r.building_id, r.id, t_uid(x.e) from (values (1,'8-a','t8@x.com'),(1,'9-a','t9@x.com'),(2,'3-a','multi@x.com')) x(b,k,e)
        join residents r on r.building_id = x.b and r.key = x.k;
    insert into owners(building_id, apt, user_id) values (1,8,t_uid('ao8@x.com')),(2,5,t_uid('multi@x.com'));
    insert into payments(building_id, key, apt, y, m, amount, note) values
      (1,'8-a',8,2026,10,570,'bank: secret 1'),(1,'8-old',8,2026,3,100,'previous tenant'),(1,'9-a',9,2026,10,570,'n9'),
      (2,'3-a',3,2026,10,570,'n3'),(2,'5-a',5,2026,10,570,'n5'),(3,'1-a',1,2026,10,570,'n1');
    insert into snapshot(building_id, data) values
      (1,'{"title":"B1","grids":{"2026":[{"apt":8,"months":["paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid"]},{"apt":9,"months":["paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid"]}]}}'),
      (2,'{"title":"B2","grids":{"2026":[{"apt":3,"months":["paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid"]},{"apt":5,"months":["paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid"]}]}}'),
      (3,'{"title":"B3","grids":{"2026":[{"apt":1,"months":["paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid","paid"]}]}}');
  `);
}

export async function makeDb(schemaSql) {
  const db = new PGlite();
  await db.exec(STUB);
  await db.exec(schemaSql);
  return db;
}

export function makeRunner(db) {
  // run `fn` as a logged-in email (or anon when null) inside a transaction that is always rolled back
  const asUser = async (email, fn) => {
    await db.exec('begin');
    try {
      if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
      await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
      return await fn((sql) => db.query(sql));
    } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
  };
  const one = async (email, sql) => asUser(email, async (q) => {
    const r = await q(sql);
    return /^\s*(select|with)/i.test(sql) ? r.rows.length : r.affectedRows;
  });
  const val = async (email, sql) => asUser(email, async (q) => { const r = await q(sql); return r.rows[0] ? Object.values(r.rows[0])[0] : null; });
  return { asUser, one, val };
}

if (process.argv[1].endsWith('test-rls.mjs')) {
  const schemaSql = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  const db = await makeDb(schemaSql);
  await loadFixture(db);
  const { asUser, one, val } = makeRunner(db);

  let bad = 0; let n = 0;
  const report = (ok, who, what, expect, got) => { n++; if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${who.padEnd(9)} ${what.padEnd(48)} expected ${expect} got ${got}`); };
  // an anonymous caller has no table access at all, so "0 rows" and "permission denied" both mean nothing was readable
  const rows = async (who, email, what, sql, expect) => { const got = await one(email, sql); report(got === expect || (email === null && expect === 0 && got === 'ERR'), who, what, expect, got); };
  const blocked = async (who, email, what, sql) => { const got = await one(email, sql); report(got === 0 || got === 'ERR', who, what, 'BLOCKED', got); };
  const value = async (who, email, what, sql, expect) => { const got = await val(email, sql); report(got === expect, who, what, expect, got); };

  // who -> email, buildings they can manage (staff data), buildings whose board they may read
  const people = {
    super:    ['super@x.com',    [1, 2, 3], [1, 2, 3]],
    manager12:['m12@x.com',      [1, 2],    [1, 2]],
    manager3: ['m3@x.com',       [3],       [3]],
    committee1:['c1@x.com',      [1],       [1]],
    committee2:['c2@x.com',      [2],       [2]],
    tenant8:  ['t8@x.com',       [],        [1]],
    tenant9:  ['t9@x.com',       [],        [1]],
    aptOwner8:['ao8@x.com',      [],        []],
    multi:    ['multi@x.com',    [1],       [1, 2]],     // committee of 1; tenant + apartment owner in 2
    stranger: ['nobody@x.com',   [],        []],
    anon:     [null,             [],        []],
  };
  const PAY = { 1: 3, 2: 2, 3: 1 };      // payments per building in the fixture
  const RES = { 1: 3, 2: 2, 3: 1 };      // residents per building in the fixture

  for (const [who, [email, manage, board]] of Object.entries(people)) {
    for (const b of [1, 2, 3]) {
      const m = manage.includes(b);
      await rows(who, email, `read payments B${b}`, `select * from payments where building_id = ${b}`, m ? PAY[b] : (email ? 0 : 0));
      await rows(who, email, `read residents (phones) B${b}`, `select * from residents where building_id = ${b}`, m ? RES[b] : 0);
      await rows(who, email, `read snapshot table B${b}`, `select * from snapshot where building_id = ${b}`, m ? 1 : 0);
      if (m) {
        await rows(who, email, `insert payment B${b}`, `insert into payments(building_id,key,apt,y,m,amount) values (${b},'x',1,2026,11,1)`, 1);
        await rows(who, email, `update payment B${b}`, `update payments set amount = 1 where building_id = ${b}`, PAY[b]);
        await rows(who, email, `delete payment B${b}`, `delete from payments where building_id = ${b}`, PAY[b]);
        await rows(who, email, `write snapshot B${b}`, `update snapshot set data = data where building_id = ${b}`, 1);
        if (who === 'super') await rows(who, email, `rename building B${b}`, `update buildings set name = 'renamed' where id = ${b}`, 1);
        else await blocked(who, email, `rename building B${b}`, `update buildings set name = 'renamed' where id = ${b}`);
      } else {
        await blocked(who, email, `insert payment B${b}`, `insert into payments(building_id,key,apt,y,m,amount) values (${b},'x',1,2026,11,1)`);
        await blocked(who, email, `update payment B${b}`, `update payments set amount = 1 where building_id = ${b}`);
        await blocked(who, email, `delete payment B${b}`, `delete from payments where building_id = ${b}`);
        await blocked(who, email, `write snapshot B${b}`, `update snapshot set data = '{}' where building_id = ${b}`);
        await blocked(who, email, `rename building B${b}`, `update buildings set name = 'hacked' where id = ${b}`);
      }
    }
  }

  // buildings each person can see
  const SEES = { super: 3, manager12: 2, manager3: 1, committee1: 1, committee2: 1, tenant8: 1, tenant9: 1, aptOwner8: 1, multi: 2, stranger: 0 };
  for (const [who, [email]] of Object.entries(people)) if (email) await rows(who, email, 'buildings visible', 'select * from buildings', SEES[who]);
  await blocked('anon', null, 'buildings visible', 'select * from buildings');
  await blocked('super', 'super@x.com', 'delete a building (SQL editor only)', 'delete from buildings where id = 3');
  await blocked('manager12', 'm12@x.com', 'create a building by direct insert', "insert into buildings(name) values ('x')");

  // my_snapshot(): board for tenants/managers; only owned apartments for an apartment owner
  const snapLen = (b) => `select coalesce(jsonb_array_length(public.my_snapshot(${b}) -> 'grids' -> '2026'), -1) as v`;
  await value('super', 'super@x.com', 'my_snapshot B1 (full board)', snapLen(1), 2);
  await value('committee1', 'c1@x.com', 'my_snapshot B1 (full board)', snapLen(1), 2);
  await value('tenant8', 't8@x.com', 'my_snapshot B1 (full board)', snapLen(1), 2);
  await value('tenant8', 't8@x.com', 'my_snapshot B2 (not a member)', snapLen(2), -1);
  await value('aptOwner8', 'ao8@x.com', 'my_snapshot B1 (only owned apartment 8)', snapLen(1), 1);
  await value('aptOwner8', 'ao8@x.com', 'my_snapshot only shows apartment 8', "select (public.my_snapshot(1) -> 'grids' -> '2026' -> 0 ->> 'apt')::int as v", 8);
  await value('multi', 'multi@x.com', 'my_snapshot B2 (tenant: full board)', snapLen(2), 2);
  await value('stranger', 'nobody@x.com', 'my_snapshot B1', snapLen(1), -1);
  await value('anon', null, 'my_snapshot B1', snapLen(1), 'ERR');

  // apt_payments(): own apartment, current tenancy only; managers any apartment in their buildings
  const AP = (b, a) => `select * from public.apt_payments(${b}, ${a}, 2026)`;
  await rows('committee1', 'c1@x.com', 'apt_payments own building apt 8 (both tenancies)', AP(1, 8), 2);
  await rows('super', 'super@x.com', 'apt_payments any building', AP(2, 3), 1);
  await rows('manager12', 'm12@x.com', 'apt_payments B1 apt 8', AP(1, 8), 2);
  await rows('manager12', 'm12@x.com', 'apt_payments B3 (not theirs)', AP(3, 1), 0);
  await rows('manager3', 'm3@x.com', 'apt_payments B3', AP(3, 1), 1);
  await rows('tenant8', 't8@x.com', 'apt_payments own tenancy only', AP(1, 8), 1);
  await rows('tenant8', 't8@x.com', 'apt_payments another apartment', AP(1, 9), 0);
  await rows('aptOwner8', 'ao8@x.com', 'apt_payments owned apt (the months owned)', AP(1, 8), 2);
  await rows('aptOwner8', 'ao8@x.com', 'apt_payments not owned apt', AP(1, 9), 0);
  await rows('multi', 'multi@x.com', 'apt_payments as tenant of B2 apt 3', AP(2, 3), 1);
  await rows('multi', 'multi@x.com', 'apt_payments as apt owner of B2 apt 5', AP(2, 5), 1);
  await rows('multi', 'multi@x.com', 'apt_payments as committee of B1', AP(1, 8), 2);
  await rows('committee2', 'c2@x.com', 'apt_payments other building', AP(1, 8), 0);
  await rows('stranger', 'nobody@x.com', 'apt_payments', AP(1, 8), 0);
  await blocked('anon', null, 'apt_payments', AP(1, 8));
  {
    const cols = await asUser('t8@x.com', async (q) => (await q(AP(1, 8))).fields.map((f) => f.name).join(','));
    report(cols === 'y,m,amount,method,paid_on', 'tenant8', 'columns exposed: month/amount/method/date only', 'y,m,amount,method,paid_on', cols);
  }

  // apt_tenants(): names and phones of the current tenants of apartments you own
  await rows('aptOwner8', 'ao8@x.com', 'apt_tenants (current tenant of owned apt)', 'select * from public.apt_tenants(1)', 1);
  await value('aptOwner8', 'ao8@x.com', 'apt_tenants shows the tenant phone', 'select phone1 from public.apt_tenants(1)', '050-8');
  await rows('aptOwner8', 'ao8@x.com', 'apt_tenants other building', 'select * from public.apt_tenants(2)', 0);
  await rows('multi', 'multi@x.com', 'apt_tenants B2 (owns apt 5)', 'select * from public.apt_tenants(2)', 1);
  await rows('tenant8', 't8@x.com', 'apt_tenants as a plain tenant', 'select * from public.apt_tenants(1)', 0);
  await rows('stranger', 'nobody@x.com', 'apt_tenants', 'select * from public.apt_tenants(1)', 0);

  // members: who sees which rows
  await rows('tenant8', 't8@x.com', 'members visible', 'select * from members', 1);
  await rows('aptOwner8', 'ao8@x.com', 'members visible', 'select * from members', 1);
  await rows('committee1', 'c1@x.com', 'members visible (own building)', 'select * from members', 5);
  await rows('manager12', 'm12@x.com', 'members visible (both buildings)', 'select * from members', 8);
  await rows('super', 'super@x.com', 'members visible (all)', 'select * from members', 8);
  await rows('multi', 'multi@x.com', 'members visible (own rows + B1 as committee)', 'select * from members', 7);
  await rows('stranger', 'nobody@x.com', 'members visible', 'select * from members', 0);

  // granting: super > manager > committee
  const addM = (b, e, r, apt) => `insert into members(building_id,user_id,role,apt) values (${b},t_uid('${e}'),'${r}',${apt ?? 'null'})`;
  await rows('super', 'super@x.com', 'add a committee member to B3', addM(3, 'n@x.com', 'committee'), 1);
  await rows('super', 'super@x.com', 'add a tenant to B2', addM(2, 'n@x.com', 'tenant', 3), 1);
  await rows('manager12', 'm12@x.com', 'add committee to own B1', addM(1, 'n@x.com', 'committee'), 1);
  await rows('manager12', 'm12@x.com', 'add apartment owner to own B2', addM(2, 'n@x.com', 'apt_owner', 3), 1);
  await blocked('manager12', 'm12@x.com', 'add committee to B3 (not theirs)', addM(3, 'n@x.com', 'committee'));
  await blocked('manager3', 'm3@x.com', 'add a tenant to B1 (not theirs)', addM(1, 'n@x.com', 'tenant', 8));
  await rows('manager12', 'm12@x.com', 'remove a committee member of own building', "delete from members where building_id = 1 and user_id = t_uid('c1@x.com')", 1);
  await rows('committee1', 'c1@x.com', 'add a tenant to own building', addM(1, 'n@x.com', 'tenant', 8), 1);
  await rows('committee1', 'c1@x.com', 'add an apartment owner to own building', addM(1, 'n@x.com', 'apt_owner', 9), 1);
  await rows('committee1', 'c1@x.com', 'relink a tenant to another apartment', "update members set apt = 9 where building_id = 1 and user_id = t_uid('t8@x.com')", 1);
  await rows('committee1', 'c1@x.com', 'remove a tenant', "delete from members where building_id = 1 and user_id = t_uid('t9@x.com')", 1);
  await blocked('committee1', 'c1@x.com', 'add a committee member', addM(1, 'n@x.com', 'committee'));
  await blocked('committee1', 'c1@x.com', 'promote a tenant to committee', "update members set role = 'committee', apt = null where building_id = 1 and user_id = t_uid('t8@x.com')");
  await blocked('committee1', 'c1@x.com', 'remove another committee member', "delete from members where building_id = 1 and user_id = t_uid('multi@x.com') and role = 'committee'");
  await blocked('committee1', 'c1@x.com', 'remove own committee role', "delete from members where building_id = 1 and user_id = t_uid('c1@x.com')");
  await blocked('committee1', 'c1@x.com', 'add a tenant to another building', addM(2, 'n@x.com', 'tenant', 3));
  await blocked('committee1', 'c1@x.com', 'move a tenant row to another building', "update members set building_id = 2 where user_id = t_uid('t8@x.com')");
  await rows('multi', 'multi@x.com', 'committee of B1 adds a tenant to B1', addM(1, 'n@x.com', 'tenant', 8), 1);
  await blocked('multi', 'multi@x.com', 'tenant of B2 adds a tenant to B2', addM(2, 'n@x.com', 'tenant', 3));
  for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
    await blocked(who, email, 'add a member', addM(1, 'n@x.com', 'tenant', 8));
    await blocked(who, email, 'relink own apartment', `update members set apt = 9 where user_id = t_uid('${email}')`);
    await blocked(who, email, 'remove own membership', `delete from members where user_id = t_uid('${email}')`);
  }
  await blocked('tenant8', 't8@x.com', 'make self committee', addM(1, 't8@x.com', 'committee'));
  await blocked('committee2', 'c2@x.com', 'add a tenant to B1', addM(1, 'n@x.com', 'tenant', 8));

  // users: one row per person; staff read their building's people, only the super user writes
  await rows('super', 'super@x.com', 'users visible (all)', 'select * from users', 13);
  await rows('manager12', 'm12@x.com', 'users visible (staff of B1 and B2)', 'select * from users', 11);
  await rows('manager3', 'm3@x.com', 'users visible (staff of B3)', 'select * from users', 1);
  await rows('committee1', 'c1@x.com', 'users visible (people of own building)', 'select * from users', 8);
  await rows('committee2', 'c2@x.com', 'users visible (people of own building)', 'select * from users', 4);
  await rows('multi', 'multi@x.com', 'users visible (committee of B1, tenant/owner of B2)', 'select * from users', 8);
  await rows('tenant8', 't8@x.com', 'users visible (own row only)', 'select * from users', 1);
  await rows('aptOwner8', 'ao8@x.com', 'users visible (own row only)', 'select * from users', 1);
  await rows('stranger', 'nobody@x.com', 'users visible', 'select * from users', 0);
  await blocked('anon', null, 'users visible', 'select * from users');
  await value('super', 'super@x.com', 'a tenant has two bank accounts, both readable by the super user', "select string_agg(account, ',' order by account) from bank_accounts where user_id = t_pid('050-8')", '111,112');

  // bank accounts: a separate table linked to the user; read only by the super user (and each person their own), written only by the super user
  for (const [who, email, n] of [['super', 'super@x.com', 4], ['manager12', 'm12@x.com', 0], ['manager3', 'm3@x.com', 0], ['committee1', 'c1@x.com', 0], ['committee2', 'c2@x.com', 0],
    ['tenant8', 't8@x.com', 1], ['aptOwner8', 'ao8@x.com', 0], ['multi', 'multi@x.com', 0], ['stranger', 'nobody@x.com', 0]]) {
    await rows(who, email, 'bank accounts visible', 'select * from bank_accounts', n);
  }
  await blocked('anon', null, 'bank accounts visible', 'select * from bank_accounts');
  await value('tenant8', 't8@x.com', 'a tenant reads his own account', "select account from bank_accounts", '777');
  await rows('super', 'super@x.com', 'super adds an account', "insert into bank_accounts(user_id, account) values (t_pid('050-0'), '555')", 1);
  await rows('super', 'super@x.com', 'super edits an account', "update bank_accounts set note = 'joint' where account = '111'", 1);
  await rows('super', 'super@x.com', 'super removes an account', "delete from bank_accounts where account = '112'", 1);
  await blocked('super', 'super@x.com', 'the same account twice for one person', "insert into bank_accounts(user_id, account) values (t_pid('050-8'), '111')");
  await rows('super', 'super@x.com', 'two people may share an account (joint account)', "insert into bank_accounts(user_id, account) values (t_pid('050-0'), '111')", 1);
  await blocked('super', 'super@x.com', 'an empty account', "insert into bank_accounts(user_id, account) values (t_pid('050-0'), '  ')");
  for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
    await blocked(who, email, 'add a bank account', "insert into bank_accounts(user_id, account) values (t_pid('050-8'), '333')");
    await blocked(who, email, 'edit a bank account', "update bank_accounts set account = '1' where account = '111'");
    await blocked(who, email, 'delete a bank account', "delete from bank_accounts where account = '111'");
  }
  {
    const gone = await asUser('super@x.com', async (q) => {
      await q("insert into users(first_name, phone) values ('Temp', '000-0')");
      await q("insert into bank_accounts(user_id, account) values (t_pid('000-0'), '4242')");
      await q("delete from users where phone = '000-0'");
      return (await q("select count(*)::int n from bank_accounts where account = '4242'")).rows[0].n;
    });
    report(gone === 0, 'super', 'deleting a person deletes their bank accounts', 0, gone);
  }
  {
    // deleting a person: the super user only, and only one with no apartment record and no role anywhere
    const del = (setup) => asUser('super@x.com', async (q) => {
      await q("insert into users(first_name, phone, email) values ('Gone', '000-1', 'gone@x.com')");
      await q("insert into bank_accounts(user_id, account) values (t_pid('000-1'), '4343')");
      if (setup) await q(setup);
      await q("select public.delete_person(t_pid('000-1'))");
      return (await q("select count(*)::int n from users where phone = '000-1'")).rows[0].n;
    });
    for (const [name, setup, want] of [
      ['deletes a person with nothing tied to them', null, 0],
      ['deletes a manager of no building', "insert into managers(email) values ('gone@x.com')", 0],
      ['never deletes an owner', "insert into owners(building_id, apt, user_id) values (1, 8, t_pid('000-1'))", 'ERR'],
      ['never deletes a previous tenant', "update residents set user2_id = t_pid('000-1') where key = '8-old'", 'ERR'],
      ['never deletes a third household member', "insert into resident_people(building_id, resident_id, user_id) select 1, id, t_pid('000-1') from residents where key = '9-a'", 'ERR'],
      ['never deletes a committee member', "insert into members(building_id, user_id, role) values (2, t_pid('000-1'), 'committee')", 'ERR'],
    ]) { const got = await del(setup); report(got === want, 'super', name, want, got); }
    const mgr = await asUser('super@x.com', async (q) => {
      await q("insert into users(first_name, email) values ('Mgr', 'gone@x.com')");
      await q("insert into managers(email) values ('gone@x.com')");
      await q("insert into manager_buildings(building_id, email) values (1, 'gone@x.com')");
      await q("select public.delete_person(t_uid('gone@x.com'))");
      return 'deleted';
    });
    report(mgr === 'ERR', 'super', 'never deletes a buildings manager', 'ERR', mgr);
  }
  for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com'], ['tenant8', 't8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
    await blocked(who, email, 'delete_person', "select public.delete_person(t_pid('050-0'))");
  }
  await value('tenant8', 't8@x.com', 'a tenant cannot read another user', "select count(*)::int from users where phone = '050-8'", 0);
  await rows('super', 'super@x.com', 'super edits a user', "update users set last_name = 'X' where email = 't8@x.com'", 1);
  await rows('super', 'super@x.com', 'super adds a user', "insert into users(first_name) values ('Walk-in')", 1);
  for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
    await blocked(who, email, 'edit a user', "update users set first_name = 'hacked' where email = 't8@x.com'");
    await blocked(who, email, 'edit own row', `update users set first_name = 'me' where email = '${email}'`);
    await blocked(who, email, 'add a user directly', "insert into users(first_name) values ('x')");
    await blocked(who, email, 'delete a user', "delete from users where email = 't9@x.com'");
  }
  await value('committee1', 'c1@x.com', 'user_for_email creates a user (email only)', "select public.user_for_email('brand.new@x.com') is not null", true);
  {
    const same = await asUser('c1@x.com', async (q) => { const a = (await q("select public.user_for_email('Same@X.com') as v")).rows[0].v; const b = (await q("select public.user_for_email('same@x.com') as v")).rows[0].v; return a === b; });
    report(same === true, 'committee1', 'user_for_email finds the same user (case-insensitive)', true, same);
  }
  await value('manager12', 'm12@x.com', 'a manager may call user_for_email', "select public.user_for_email('m.new@x.com') is not null", true);
  await value('super', 'super@x.com', 'super may call user_for_email', "select public.user_for_email('s.new@x.com') is not null", true);
  await blocked('committee1', 'c1@x.com', 'user_for_email with a bad address', "select public.user_for_email('not-an-email')");
  for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
    await blocked(who, email, 'user_for_email', "select public.user_for_email('x@y.com')");
  }
  {
    const lonely = await asUser('c1@x.com', async (q) => {
      const id = (await q("select public.user_for_email('plan@x.com') as v")).rows[0].v;
      await q(`insert into members(building_id,user_id,role,apt) values (1,${id},'tenant',8)`);
      return (await q("select count(*)::int n from users where email = 'plan@x.com'")).rows[0].n;
    });
    report(lonely === 1, 'committee1', 'a person created through user_for_email can be given a role and is then visible', 1, lonely);
  }
  {
    const many = await asUser('super@x.com', async (q) => {  // the same person: owns three apartments, is tenant in one, and is committee
      await q("insert into apartments(building_id, apt) values (1,20),(1,21),(1,22)");
      const id = (await q("select public.user_for_email('many@x.com') as v")).rows[0].v;
      for (const [role, apt] of [['apt_owner', 20], ['apt_owner', 21], ['apt_owner', 22], ['tenant', 20], ['committee', null]]) await q(`insert into members(building_id,user_id,role,apt) values (1,${id},'${role}',${apt})`);
      return (await q(`select count(*)::int n from members where user_id = ${id} and building_id = 1`)).rows[0].n;
    });
    report(many === 5, 'super', 'one user holds five roles in one building (owner x3, tenant, committee)', 5, many);
  }

  // super user and manager tables
  for (const [who, [email]] of Object.entries(people)) {
    await blocked(who, email, 'read super_users', 'select * from super_users');
    await blocked(who, email, 'add a super user', "insert into super_users(email) values ('evil@x.com')");
    await blocked(who, email, 'delete the super user', 'delete from super_users');
  }
  let second = false;
  try { await db.exec("insert into super_users(email) values ('b@x.com')"); } catch (e) { second = true; }
  report(second, 'sql', 'even the SQL editor cannot add a second super user', 'refused', second ? 'refused' : 'ADDED');
  // the super user is invisible to everyone else (their person row and their access rows), but sees themselves
  {
    const look = async (email) => {
      await db.exec('begin');
      try {
        await db.exec("insert into users(email, first_name, last_name) values ('super@x.com','Boss','Man')");
        await db.exec("insert into members(building_id, user_id, role, apt) select 1, id, 'committee', null from users where email = 'super@x.com'");
        await db.exec("insert into members(building_id, user_id, role, apt) select 1, id, 'apt_owner', 8 from users where email = 'super@x.com'");
        await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec('set local role authenticated');
        const u = (await db.query("select count(*)::int n from users where email = 'super@x.com'")).rows[0].n;
        const m = (await db.query("select count(*)::int n from members m join users x on x.id = m.user_id where x.email = 'super@x.com'")).rows[0].n;
        return `${u}/${m}`;
      } catch (e) { return 'ERR ' + e.message; } finally { await db.exec('rollback'); }
    };
    for (const [who, email, want] of [['committee1', 'c1@x.com', '0/0'], ['manager12', 'm12@x.com', '0/0'], ['tenant8', 't8@x.com', '0/0'], ['super', 'super@x.com', '1/2']]) {
      const got = await look(email);
      report(got === want, who, 'sees the super user rows (person/access)', want, got);
    }
  }
  await rows('super', 'super@x.com', 'add a manager', "insert into managers(email) values ('new@x.com')", 1);
  await rows('super', 'super@x.com', 'assign a manager to a building', "insert into manager_buildings(building_id,email) values (3,'m12@x.com')", 1);
  await rows('super', 'super@x.com', 'read managers', 'select * from managers', 2);
  await blocked('manager12', 'm12@x.com', 'add a manager', "insert into managers(email) values ('new@x.com')");
  await blocked('manager12', 'm12@x.com', 'assign self to another building', "insert into manager_buildings(building_id,email) values (3,'m12@x.com')");
  await rows('manager12', 'm12@x.com', 'reads only own manager rows', 'select * from manager_buildings', 2);
  await rows('manager12', 'm12@x.com', 'reads only own manager row', 'select * from managers', 1);
  await blocked('committee1', 'c1@x.com', 'add a manager', "insert into managers(email) values ('new@x.com')");
  await rows('committee1', 'c1@x.com', 'sees no managers', 'select * from managers', 0);
  await blocked('tenant8', 't8@x.com', 'assign a manager', "insert into manager_buildings(building_id,email) values (1,'t8@x.com')");

  // create_building
  const superMade = await asUser('super@x.com', async (q) => {
    const id = (await q("select public.create_building('S') as id")).rows[0].id;
    return (await q(`select * from manager_buildings where building_id = ${id}`)).rows.length;
  });
  report(superMade === 0, 'super', 'creates a building (no manager row needed)', 0, superMade);
  // only the super user creates buildings: managers and committee members are refused like everyone else
  for (const [who, email] of [['manager3', 'm3@x.com'], ['manager12', 'm12@x.com'], ['committee1', 'c1@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
    await blocked(who, email, 'create a building', "select public.create_building('X')");
  }
  await blocked('super', 'super@x.com', 'create a building with an empty name', "select public.create_building('   ')");
  // the number of apartments is set when the building is created: apartments 1..N
  const aptsMade = await asUser('super@x.com', async (q) => {
    const id = (await q("select public.create_building('Apts', null, 12) as id")).rows[0].id;
    const r = (await q(`select count(*)::int as n, min(apt) as lo, max(apt) as hi from apartments where building_id = ${id}`)).rows[0];
    return `${r.n}/${r.lo}/${r.hi}`;
  });
  report(aptsMade === '12/1/12', 'super', 'creates a building with 12 apartments numbered 1..12', '12/1/12', aptsMade);
  const bankMade = await asUser('super@x.com', async (q) => {
    const id = (await q("select public.create_building('Bk', '111-222333', 3, '12') as id")).rows[0].id;
    const r = (await q(`select bank_code, bank_account from buildings where id = ${id}`)).rows[0];
    return `${r.bank_code}/${r.bank_account}`;
  });
  report(bankMade === '12/111-222333', 'super', 'creates a building with its bank number and account', '12/111-222333', bankMade);
  await blocked('super', 'super@x.com', 'create a building with a bad bank number', "select public.create_building('Z', null, 3, 'abc')");
  await blocked('super', 'super@x.com', 'create a building with 0 apartments', "select public.create_building('Z', null, 0)");
  await blocked('super', 'super@x.com', 'create a building with 501 apartments', "select public.create_building('Z', null, 501)");
  // delete_building: super only; an empty building at once, one with money records only when its name is typed
  {
    const r = await asUser('super@x.com', async (q) => {
      const out = [];
      const empty = (await q("select public.create_building('Empty', null, 3) as id")).rows[0].id;
      await q(`select public.delete_building(${empty})`);
      out.push((await q(`select count(*)::int n from buildings where id = ${empty}`)).rows[0].n + (await q(`select count(*)::int n from apartments where building_id = ${empty}`)).rows[0].n);
      const full = (await q("select public.create_building('Full', null, 2) as id")).rows[0].id;
      await q(`insert into payments (building_id, key, apt, y, m, amount) values (${full}, 'x', 1, 2026, 1, 100)`);
      for (const conf of ['null', "'wrong'"]) { await q('savepoint s'); try { await q(`select public.delete_building(${full}, ${conf})`); out.push('deleted'); } catch (e) { await q('rollback to s'); out.push('refused'); } }
      out.push((await q(`select (building_counts(${full}) ->> 'payments')::int n`)).rows[0].n);
      await q(`select public.delete_building(${full}, 'Full')`);
      out.push((await q(`select count(*)::int n from payments where building_id = ${full}`)).rows[0].n);
      return out.join('/');
    });
    report(r === '0/refused/refused/1/0', 'super', 'deletes an empty building at once; one with payments only with its name typed', '0/refused/refused/1/0', r);
  }
  for (const [who, email] of [['manager12', 'm12@x.com'], ['committee1', 'c1@x.com'], ['anon', null]]) {
    await blocked(who, email, 'delete a building', 'select public.delete_building(1)');
    await blocked(who, email, 'count what a building holds', 'select public.building_counts(1)');
  }

  // match_payer: the bank-matching cascade of lib/match.js, in the database
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,10),(1,11),(1,12),(1,13);
      insert into users(first_name, last_name, phone) values ('דוד','כהן','m-10'),('שרה','כהן','m-11'),('משה','לוי','m-12'),('רות','לוי','m-12b'),('דוד','כהן','m-13'),('יוסי','פרץ','m-left');
      insert into residents(building_id, key, apt, user_id, status) values
        (1,'10-a',10,(select id from users where phone='m-10'),null),(1,'11-a',11,(select id from users where phone='m-11'),'פעיל'),
        (1,'12-a',12,(select id from users where phone='m-12'),'פעיל'),(1,'13-a',13,(select id from users where phone='m-13'),'פעיל'),
        (1,'12-old',12,(select id from users where phone='m-left'),'עזב');
      insert into owners(building_id, apt, user_id) values (1,12,(select id from users where phone='m-12b'));
      insert into bank_accounts(user_id, account) values ((select id from users where phone='m-10'),'0012345');
      -- an account kept by the tenant of 11 and by the owner of 12; another by the former tenant of 12 and that owner; one only an owner has
      insert into bank_accounts(user_id, account) values ((select id from users where phone='m-11'),'777001'),((select id from users where phone='m-12b'),'777001'),
        ((select id from users where phone='m-left'),'777002'),((select id from users where phone='m-12b'),'777002'),((select id from users where phone='m-12b'),'777003');
      insert into meta(building_id, name, value) values (1,'aliases','{"ישראל ישראלי": 11}');`;
    const call = async (email, descr, b = 1, date = null) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        const r = await db.query('select * from public.match_payer($1, $2, $3)', [b, descr, date]);
        const x = r.rows[0];
        return `${x.apt ?? '-'}|${x.how}|${x.sure}|${(x.candidates || []).join(',')}`;
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    // two people are named דוד כהן here (apartments 10 and 13), so "full name" is only unambiguous with another first name
    const cases = [
      ['account number', 'העברה חשבון 10-800-1234-0012345 תשלום', '10|מספר חשבון של הדייר|true|'],
      ['an account of a tenant and of an owner: the tenant living there wins', 'העברה חשבון 20-525-0000-000777001', '11|מספר חשבון של הדייר|true|'],
      ['an account of a former tenant and an owner of the same apartment: a suggestion only', 'העברה חשבון 20-525-0000-000777002', '12|מספר חשבון של בעל הדירה או של דייר לשעבר|false|'],
      ['an account only an owner has: a suggestion only', 'העברה חשבון 20-525-0000-000777003', '12|מספר חשבון של בעל הדירה או של דייר לשעבר|false|'],
      ['alias beats account', 'העברה ישראל ישראלי חשבון 10-800-1234-0012345', '11|זכור מתיקון קודם|true|'],
      ['apartment hint', 'תשלום דירה 12', '12|הערה בהעברה|true|'],
      ['hint to a missing apartment falls through to the name', 'דירה 99 משה לוי', '12|שם מלא|true|'],
      ['full name, one apartment', 'העברה שרה כהן ועד', '11|שם מלא|true|'],
      ['last name only', 'העברה לוי', '12|שם משפחה בלבד|false|'],
      ['shared last name lists candidates', 'העברה כהן', '-|כמה דירות לאותו שם|false|10,11,13'],
      ['shared full name lists candidates', 'העברה דוד כהן', '-|כמה דירות לאותו שם|false|10,13'],
      ['unknown payer', 'העברה אלמוני', '-|לא זוהה|false|'],
      ['a former tenant is not matched', 'העברה יוסי פרץ', '-|לא זוהה|false|'],
    ];
    for (const [what, descr, expect] of cases) {
      const got = await call('c1@x.com', descr);
      report(got === expect, 'committee1', `match_payer: ${what}`, expect, got);
    }
    // with the payment date: the tenant living there then; a former tenant whose exit is not recorded is not living there
    for (const [what, descr, date, expect] of [
      ['dated: the tenant living there on the date wins', 'העברה חשבון 20-525-0000-000777001', '2026-11-16', '11|מספר חשבון של הדייר|true|'],
      ['dated: a former tenant without an exit date is only a suggestion', 'העברה חשבון 20-525-0000-000777002', '2026-11-16', '12|מספר חשבון של בעל הדירה או של דייר לשעבר|false|']]) {
      const got = await call('c1@x.com', descr, 1, date);
      report(got === expect, 'committee1', `match_payer: ${what}`, expect, got);
    }
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const got = await call(email, 'תשלום דירה 12');
      report(got === '12|הערה בהעברה|true|', who, 'match_payer: allowed', 'ok', got);
    }
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['committee2', 'c2@x.com'], ['anon', null]]) {
      const got = await call(email, 'תשלום דירה 12');
      report(got === 'ERR', who, 'match_payer: refused', 'ERR', got);
    }
    const key = (await db.query('select public.payer_key($1) as k', ['העברה  דוד "כהן" 123-45 חשבון 10-800-1234-0012345'])).rows[0].k;
    report(key === 'דוד כהן', 'sql', 'payer_key strips words, quotes, digits and the account text', 'דוד כהן', key);
  }

  // split_payment: the month-allocation rules of lib/match.js, in the database
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,20),(1,21),(1,22),(1,23);
      insert into residents(building_id, key, apt, entry_year, entry_month, status) values
        (1,'20-a',20,2026,1,null),(1,'21-a',21,2026,1,null),(1,'22-a',22,2026,1,null);
      insert into tariffs(building_id, year, apt, amount) values (1,2026,null,570),(1,2026,22,300);
      insert into collections(building_id, y, m, amount, reason) values (1,2026,3,50,'x');
      insert into payments(building_id, key, apt, y, m, amount) values (1,'20-a',20,2026,1,570),(1,'20-a',20,2026,2,285);`;
    const split = async (email, apt, amount, date, already = 0, sql = 'select * from public.split_payment(1, $1, $2, $3, $4)') => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        const r = await db.query(sql, [apt, amount, date, already]);
        return r.rows.map((x) => `${x.yr}-${x.mo}:${+x.part}`).join(',');
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const cases = [
      ['transaction month, then the oldest unpaid of the last 6', 20, 1000, '2026-04-10', '2026-4:570,2026-2:285,2026-3:145'],
      ['upcoming months once nothing older is unpaid (March has a surcharge)', 21, 2000, '2026-01-05', '2026-1:570,2026-2:570,2026-3:620,2026-4:240'],
      ['only the last 6 months count as arrears; the rest goes to the next month (the rate runs on into 2027)', 21, 4000, '2026-12-01', '2026-12:570,2026-6:570,2026-7:570,2026-8:570,2026-9:570,2026-10:570,2026-11:570,2027-1:10'],
      ['own tariff and a one-off surcharge', 22, 1000, '2026-01-01', '2026-1:300,2026-2:300,2026-3:350,2026-4:50'],
      ['nothing due anywhere: parked on the transaction month', 20, 100, '2030-01-15', '2030-1:100'],
      ['earlier proposals of the same import count as paid', 21, 570, '2026-01-05', '2026-2:570', 570],
      ['no tenancy: no rows', 23, 100, '2026-01-05', ''],
    ];
    for (const [what, apt, amount, date, expect, already] of cases) {
      const got = await split('c1@x.com', apt, amount, date, already);
      report(got === expect, 'committee1', `split_payment: ${what}`, expect, got);
      if (got !== 'ERR' && got !== '') {
        const sum = got.split(',').reduce((s, p) => s + +p.split(':')[1], 0);
        report(sum === amount, 'committee1', `split_payment: parts sum to the credit (${what})`, amount, sum);
      }
    }
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const got = await split(email, 21, 100, '2026-01-05');
      report(got === '2026-1:100', who, 'split_payment: allowed', 'ok', got);
    }
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['committee2', 'c2@x.com'], ['anon', null]]) {
      const got = await split(email, 21, 100, '2026-01-05');
      report(got === 'ERR', who, 'split_payment: refused', 'ERR', got);
    }
    const neg = await split('c1@x.com', 21, -5, '2026-01-05');
    report(neg === 'ERR', 'committee1', 'split_payment: refuses a non-positive amount', 'ERR', neg);
    const helper = await split('c1@x.com', 21, 1, '2026-01-05', 0, 'select 1 as yr, 1 as mo, public.tariff_due(1, $1, 2026, 1) as part where $2::int > 0 and $3::text <> $4::text');
    report(helper === 'ERR', 'committee1', 'tariff_due is not callable from the app', 'ERR', helper);
  }

  // pending payments: credits that wait for the committee, in a table of their own
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,20);
      insert into residents(building_id, key, apt, entry_year, entry_month) values (1,'20-a',20,2026,1);
      insert into tariffs(building_id, year, month, apt, amount) values (1,2026,null,null,570);
      insert into members(building_id, user_id, role, apt) values (1,t_uid('t8@x.com'),'tenant',20);
      insert into resident_people(building_id, resident_id, user_id) select 1, id, t_uid('t8@x.com') from residents where key = '20-a';
      insert into payments(building_id, key, apt, y, m, amount) values (1,'20-a',20,2026,1,570);
      insert into pending_payments(building_id, y, m, amount, paid_on, auto_comment, tx_key) values (1,2026,2,1234,'2026-02-03','הצעה: דירה 20 (שם משפחה בלבד)','k1'),(2,2026,2,5,null,null,null);`;
    const run = async (email, sql) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return (await db.query(sql)).rows;
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const n = (r) => (r === 'ERR' ? r : r.length);
    for (const [who, email, expect] of [['committee1', 'c1@x.com', 1], ['manager12', 'm12@x.com', 2], ['super', 'super@x.com', 2], ['committee2', 'c2@x.com', 1]]) {
      const l = await run(email, 'select * from pending_payments');
      report(n(l) === expect, who, 'reads the pending payments of the buildings they manage', expect, n(l));
    }
    const c1 = await run('c1@x.com', 'select * from pending_payments');
    report(Array.isArray(c1) && c1[0].auto_comment === 'הצעה: דירה 20 (שם משפחה בלבד)' && +c1[0].amount === 1234, 'committee1', 'the suggestion comes with the pending payment', 'ok', Array.isArray(c1) ? c1.length : c1);
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const l = await run(email, 'select * from pending_payments');
      report(l === 'ERR' || l.length === 0, who, 'cannot read pending payments', 0, n(l));
      const w = await run(email, "insert into pending_payments(building_id, y, m, amount) values (1,2026,3,1) returning id");
      report(w === 'ERR' || w.length === 0, who, 'cannot add a pending payment', 'BLOCKED', n(w));
    }
    const other = await run('c2@x.com', "insert into pending_payments(building_id, y, m, amount) values (1,2026,3,1) returning id");
    report(other === 'ERR' || other.length === 0, 'committee2', "cannot add a pending payment to another building", 'BLOCKED', n(other));
    const add = await run('c1@x.com', "insert into pending_payments(building_id, y, m, amount, auto_comment) values (1,2026,3,50,'x') returning id");
    report(Array.isArray(add) && add.length === 1, 'committee1', 'adds a pending payment to their building', 1, n(add));
    const mine = await run('t8@x.com', 'select * from public.apt_payments(1, 20, 2026)');
    report(Array.isArray(mine) && mine.length === 1 && +mine[0].amount === 570, 'tenant20', 'own payments never include a pending credit', 1, n(mine));
    const feb = await run('c1@x.com', "select * from public.split_payment(1, 20, 100, '2026-02-10')");
    report(Array.isArray(feb) && feb.length === 1 && feb[0].yr === 2026 && feb[0].mo === 2, 'committee1', 'a pending credit fills no month: February is still unpaid', '2026-2', Array.isArray(feb) ? `${feb[0].yr}-${feb[0].mo}` : feb);
    const pay = await run('c1@x.com', 'select count(*)::int n from payments where apt = 20');
    report(Array.isArray(pay) && pay[0].n === 1, 'committee1', 'payments still holds only real payments', 1, Array.isArray(pay) ? pay[0].n : pay);
  }

  // residents see only the months of their own records; a building's staff reach only their own building's people
  {
    const run = async (setup, email, fn) => {
      await db.exec('begin');
      try {
        if (setup) await db.exec(setup);
        await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', true)");
        await db.exec('set local role authenticated');
        return await fn(async (sql) => (await db.query(sql)).rows);
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR: ' + e.message; } finally { await db.exec('rollback'); }
    };
    const is = (who, what, expect, got) => report(JSON.stringify(got) === JSON.stringify(expect), who, what, JSON.stringify(expect), JSON.stringify(got));
    // apartment 30: 'ex' lived there 2025-03 .. 2026-04, a new tenant from 2026-05. apartment 31: a neighbour all along
    const CODE = { p: 'paid', u: 'unpaid', '-': 'na' };
    const row = (apt, spec, debt, tag) => JSON.stringify({ apt, months: [...spec].map((c) => CODE[c]), debt, tag });
    const snap = '{"now":{"y":2026,"m":12},"years":[2024,2025,2026],"grids":{'
      + '"2024":[' + [row(30, '------------', 0, 'a'), row(31, 'pppppppppppp', 7, 'b')] + '],'
      + '"2025":[' + [row(30, '--pppppppppp', 40, 'prev'), row(31, 'pppppppppppp', 7, 'b')] + '],'
      + '"2026":[' + [row(30, 'pppu--------', 40, 'prev'), row(30, '----uuuuuuuu', 99, 'cur'), row(31, 'uuuuuuuuuuuu', 7, 'b')] + ']}}';
    const setup = "insert into apartments(building_id, apt) values (1,30),(1,31);"
      + " insert into users(email, last_name) values ('ex@x.com','Ex'),('new@x.com','NewT');"
      + " insert into residents(building_id, key, apt, user_id, status, entry_year, entry_month, exit_year, exit_month) values"
      + " (1,'30-ex',30,t_uid('ex@x.com'),'עזב',2025,3,2026,4),(1,'30-new',30,t_uid('new@x.com'),'פעיל',2026,5,null,null);"
      + " insert into members(building_id, user_id, role, apt) values (1,t_uid('ex@x.com'),'tenant',30),(1,t_uid('new@x.com'),'tenant',30);"
      + " insert into payments(building_id, key, apt, y, m, amount) values (1,'30-ex',30,2026,3,570),(1,'30-ex',30,2026,9,40),(1,'30-new',30,2026,5,570);"
      + " update snapshot set data = '" + snap + "' where building_id = 1;";
    const view = async (q) => {
      const v = (await q('select public.my_snapshot(1) s'))[0].s;
      const back = { paid: 'p', unpaid: 'u', na: '-' };
      return { years: v.years, past: v.viewer.past, grids: Object.fromEntries(Object.entries(v.grids).map(([y, rows]) => [y, rows.map((r) => [r.apt, r.months.map((c) => back[c]).join(''), r.debt ?? null, r.tag ?? null])])) };
    };
    const amounts = async (q) => (await q('select amount from public.apt_payments(1, 30, 2026)')).map((r) => +r.amount);
    is('ex', "former tenant: only months lived there, no others' debt", {
      years: [2025, 2026], past: true,
      grids: { 2025: [[30, '--pppppppppp', 40, null], [31, '--pppppppppp', null, null]], 2026: [[30, 'pppu--------', 40, null], [31, 'uuuu--------', null, null]] },
    }, await run(setup, 'ex@x.com', view));
    is('new', 'current tenant: nothing from before moving in', {
      years: [2026], past: false,
      grids: { 2026: [[30, '----uuuuuuuu', 99, 'cur'], [31, '----uuuuuuuu', 7, 'b']] },
    }, await run(setup, 'new@x.com', view));
    is('ex', 'former tenant: own payments, also one after leaving', [570, 40], await run(setup, 'ex@x.com', amounts));
    is('new', "current tenant: no previous tenant's payments", [570], await run(setup, 'new@x.com', amounts));
    is('ex', 'former tenant cannot read the snapshot table', 0, await run(setup, 'ex@x.com', async (q) => (await q('select * from snapshot')).length));
    const charges = setup + " insert into collections(building_id, y, m, amount, reason, apts) values"
      + " (1,2026,2,10,'ex only',null),(1,2026,6,20,'new only',null),(1,2026,3,30,'other apartment','{31}'),(1,2026,4,40,'mine listed','{30}'),(2,2026,2,50,'other building',null);";
    const reasons = async (q) => (await q('select reason from public.my_collections(1)')).map((r) => r.reason);
    is('ex', 'former tenant: collections of their months and apartment', ['ex only', 'mine listed'], await run(charges, 'ex@x.com', reasons));
    is('new', 'current tenant: collections from moving in', ['new only'], await run(charges, 'new@x.com', reasons));
    is('stranger', 'a stranger gets no collections', [], await run(charges, 'nobody@x.com', reasons));
    is('ex', 'a former tenant cannot read the collections table', 0, await run(charges, 'ex@x.com', async (q) => (await q('select * from collections')).length));
    // an apartment owner of 31 who sold in 2026-04
    const sold = setup + " insert into users(email, last_name) values ('sold@x.com','Sold');"
      + " insert into owners(building_id, apt, user_id, entry_year, entry_month, exit_year, exit_month) values (1,31,t_uid('sold@x.com'),2025,1,2026,4);"
      + " insert into members(building_id, user_id, role, apt) values (1,t_uid('sold@x.com'),'apt_owner',31);";
    is('sold', 'former owner: that apartment, months owned, no debt', {
      years: [2025, 2026], past: true,
      grids: { 2025: [[31, 'pppppppppppp', null, null]], 2026: [[31, 'uuuu--------', null, null]] },
    }, await run(sold, 'sold@x.com', view));
    is('sold', 'former owner sees no current tenant', 0, await run(sold, 'sold@x.com', async (q) => (await q('select * from public.apt_tenants(1)')).length));

    // committee of building 1 and a person of building 3
    const other = "(select t_pid('050-1'))";
    for (const [what, sql] of [
      ['a role', "insert into members(building_id,user_id,role,apt) values (1," + other + ",'tenant',9)"],
      ['a tenancy', "insert into residents(building_id,key,apt,user_id) values (1,'z',9," + other + ")"],
      ['a second person', "update residents set user2_id = " + other + " where building_id = 1 and key = '9-a'"],
      ['a household member', "insert into resident_people(building_id,resident_id,user_id) select 1, id, " + other + " from residents where building_id = 1 and key = '9-a'"],
      ['an ownership', "insert into owners(building_id,apt,user_id) values (1,9," + other + ")"],
      ['a tenancy by email', "select public.add_tenancy(1, 9, 'x', 'y', null, 'שוכר', 2000, 1, 2000, 2, 'c2@x.com')"],
      ['an ownership by email', "select public.add_owner(1, 9, 'x', 'y', null, 'c2@x.com')"],
      ['a household member by email', "select public.add_household_member(1, '9-a', 'x', 'y', null, 'c2@x.com')"],
    ]) {
      const got = String(await run('', 'c1@x.com', (q) => q(sql)));
      // a plain update of the people rows is now closed to everyone but the super user: the row is simply not visible to it, so nothing happens (no error)
      const refused = got.includes('belongs to another building') || (what === 'a second person' && got === '');
      report(refused, 'committee1', 'another building\'s person: ' + what, 'refused', refused ? 'refused' : got);
    }
    const linked = async (email, b, who) => { const r = await run('', email, (q) => q("insert into members(building_id,user_id,role,apt) values (" + b + "," + who + ",'tenant',9) returning 1")); return Array.isArray(r) ? r.length : r; };
    is('committee1', 'links a person who belongs to no building', 1, await linked('c1@x.com', 1, "t_uid('n@x.com')"));
    is('manager12', 'links a person between buildings they manage', 1, await linked('m12@x.com', 1, "t_pid('050-3')"));
    is('super', 'connects a person to a second building', 1, await linked('super@x.com', 1, other));

    // the people tables change only through the checked functions, or by the super user: a plain request from the staff changes nothing
    for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com']]) {
      const upd = await run('', email, async (q) => (await q("update residents set entry_year = 1999 where building_id = 1 and key = '9-a' returning 1")).length);
      is(who, 'cannot change a tenancy with a plain update', 0, upd);
      const updO = await run('', email, async (q) => (await q("update owners set entry_year = 1999 where building_id = 1 returning 1")).length);
      is(who, 'cannot change an ownership with a plain update', 0, updO);
      const ins = String(await run('', email, (q) => q("insert into owners(building_id,apt,user_id) values (1,9,(select id from users where email = '" + email + "'))")));
      report(ins.includes('row-level security') || ins.toLowerCase().includes('violates'), who, 'cannot add an ownership with a plain insert', 'refused', ins);
      is(who, 'still changes a tenancy through the checked function', 1, await run('', email, async (q) => { await q("select public.edit_tenancy(1, '9-a', 9, 'שוכר', 2025, 1)"); return 1; }));
    }
    is('super', 'may still change a tenancy directly', 1, await run('', 'super@x.com', async (q) => (await q("update residents set entry_year = entry_year where building_id = 1 and key = '9-a' returning 1")).length));
    is('visitor', 'cannot call user_is_super', 'ERR', await (async () => { await db.exec('set role anon'); try { await db.query('select public.user_is_super(1)'); return 'ran'; } catch (e) { return 'ERR'; } finally { await db.exec('reset role'); } })());
  }

  // removing records directly: the super user only
  for (const [who, email, mine] of [['committee1', 'c1@x.com', false], ['manager12', 'm12@x.com', false], ['tenant8', 't8@x.com', false], ['super', 'super@x.com', true]]) {
    for (const [what, sql] of [['a tenancy', "delete from residents where building_id = 1 and key = '9-a'"], ['an ownership', 'delete from owners where building_id = 1'], ['a household row', 'delete from resident_people where building_id = 1']]) {
      await db.exec('begin');
      await db.exec("delete from payments where key = '9-a'");
      await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', true)"); await db.exec('set local role authenticated');
      const n = (await db.query(sql)).affectedRows; await db.exec('rollback');
      report(mine ? n > 0 : n === 0, who, 'direct delete of ' + what, mine ? 'removed' : 'refused', n);
    }
  }

  // save_pending_credits: unsure credits are stored without an apartment, with a suggestion
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,10),(1,11),(1,12),(1,13);
      insert into users(first_name, last_name, phone) values ('דוד','כהן','m-10'),('שרה','כהן','m-11'),('משה','לוי','m-12'),('דוד','כהן','m-13');
      insert into residents(building_id, key, apt, user_id, status) values
        (1,'10-a',10,(select id from users where phone='m-10'),null),(1,'11-a',11,(select id from users where phone='m-11'),'פעיל'),
        (1,'12-a',12,(select id from users where phone='m-12'),'פעיל'),(1,'13-a',13,(select id from users where phone='m-13'),'פעיל');
      insert into payments(building_id, key, apt, y, m, amount, tx_key) values (1,'12-a',12,2026,1,570,'old-tx');`;
    const credits = [
      { key: 'k-last', refKey: 'r1', ref: '501', date: '2026-02-03', amount: 570, desc: 'העברה לוי' },
      { key: 'k-shared', refKey: 'r2', ref: '502', date: '2026-02-04', amount: 100, desc: 'העברה כהן' },
      { key: 'k-none', refKey: 'r3', ref: '503', date: '2026-02-05', amount: 50, desc: 'העברה אלמוני' },
    ];
    const withDb = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const save = (q, list) => q('select public.save_pending_credits(1, $1::jsonb) as n', [JSON.stringify(list)]).then((r) => r.rows[0].n);
    const out = await withDb('c1@x.com', async (q) => {
      const first = await save(q, credits);
      const rows = (await q('select tx_key, amount::int amount, auto_comment, paid_on::text d, y, m, method from pending_payments where building_id = 1 order by tx_key')).rows;
      const again = await save(q, credits);
      const total = (await q('select count(*)::int n from pending_payments where building_id = 1')).rows[0].n;
      const seen = (await q("select value from meta where building_id = 1 and name = 'bankSeen'")).rows[0].value;
      const refs = (await q("select value from meta where building_id = 1 and name = 'refSeen'")).rows[0].value;
      const noApt = (await q('select count(*)::int n from payments where apt is null')).rows[0].n;
      const paid = (await q("select count(*)::int n from payments where tx_key in ('k-last','k-shared','k-none')")).rows[0].n;
      return { first, rows, again, total, seen, refs, noApt, paid };
    });
    const row = (k) => (out === 'ERR' ? null : out.rows.find((r) => r.tx_key === k));
    report(out !== 'ERR' && out.first === 3, 'committee1', 'saves the three unsure credits', 3, out === 'ERR' ? out : out.first);
    report(row('k-last')?.auto_comment === 'הצעה: דירה 12 (שם משפחה בלבד)', 'committee1', 'last name only: the comment suggests the apartment', 'הצעה: דירה 12 (שם משפחה בלבד)', row('k-last')?.auto_comment);
    report(row('k-shared')?.auto_comment === 'דירות אפשריות: 10, 11, 13 (כמה דירות לאותו שם)', 'committee1', 'a shared name: the comment lists the candidate apartments', 'דירות אפשריות: 10, 11, 13 (כמה דירות לאותו שם)', row('k-shared')?.auto_comment);
    report(row('k-none')?.auto_comment === 'לא זוהה', 'committee1', 'an unknown payer is stored with "לא זוהה"', 'לא זוהה', row('k-none')?.auto_comment);
    report(row('k-last')?.amount === 570 && row('k-last')?.d === '2026-02-03' && row('k-last')?.y === 2026 && row('k-last')?.m === 2 && row('k-last')?.method === 'העברה בנקאית', 'committee1', 'amount, date and month are kept', 'ok', JSON.stringify(row('k-last')));
    report(out !== 'ERR' && out.again === 0 && out.total === 3, 'committee1', 'saving the same bank rows twice adds nothing', '0 / 3', out === 'ERR' ? out : `${out.again} / ${out.total}`);
    report(out !== 'ERR' && out.seen['k-last'] && out.seen['k-shared'] && out.seen['k-none'] && out.refs.r1 && out.refs.r3, 'committee1', 'the rows are marked as seen for the next import', 'seen', out === 'ERR' ? out : JSON.stringify(out.seen));
    report(out !== 'ERR' && out.noApt === 0 && out.paid === 0, 'committee1', 'no payment was created: payments is unchanged', '0 / 0', out === 'ERR' ? out : `${out.noApt} / ${out.paid}`);
    const dup = await withDb('c1@x.com', async (q) => save(q, [{ key: 'old-tx', date: '2026-02-03', amount: 5, desc: 'x' }, { key: 'same', date: '2026-02-03', amount: 5, desc: 'x' }, { key: 'same', date: '2026-02-03', amount: 5, desc: 'x' }]));
    report(dup === 1, 'committee1', 'a row already saved as a payment, and a row twice in one batch, are added at most once', 1, dup);
    const bad = await withDb('c1@x.com', async (q) => save(q, [{ key: 'neg', date: '2026-02-03', amount: -5, desc: 'x' }]));
    report(bad === 'ERR', 'committee1', 'refuses a credit that is not positive', 'ERR', bad);
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const n = await withDb(email, async (q) => save(q, credits));
      report(n === 3, who, 'save_pending_credits: allowed', 3, n);
    }
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['committee2', 'c2@x.com'], ['anon', null]]) {
      const n = await withDb(email, async (q) => save(q, credits));
      report(n === 'ERR', who, 'save_pending_credits: refused', 'ERR', n);
    }
  }

  // approve_pending / ignore_pending: the committee's decision on a waiting credit
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,20),(1,21),(1,23);
      insert into users(first_name, last_name, phone) values ('דוד','כהן','m-20');
      insert into residents(building_id, key, apt, entry_year, entry_month, user_id) values (1,'20-a',20,2026,1,(select id from users where phone='m-20')),(1,'21-a',21,2026,1,null);
      insert into tariffs(building_id, year, month, apt, amount) values (1,2026,null,null,570);
      insert into payments(building_id, key, apt, y, m, amount, tx_key) values (1,'20-a',20,2026,1,570,'t-jan');`;
    const credits = [
      { key: 'k1', refKey: 'r1', ref: '501', date: '2026-02-03', amount: 570, desc: 'העברה דוד כהן' },
      { key: 'k2', refKey: 'r2', ref: '502', date: '2026-02-04', amount: 1000, desc: 'העברה אלמוני' },
    ];
    const go = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email: 'c1@x.com' })}', true)`);
        await db.exec('set local role authenticated');
        await db.query('select public.save_pending_credits(1, $1::jsonb)', [JSON.stringify(credits)]);
        if (email !== 'c1@x.com') {
          await db.exec('reset role');
          if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
          await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        }
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const pid = async (q, key) => (await q('select id from pending_payments where tx_key = $1', [key])).rows[0]?.id;
    const approved = await go('c1@x.com', async (q) => {
      const id = await pid(q, 'k1');
      const n = (await q('select public.approve_pending($1, 20, true) as n', [id])).rows[0].n;
      const pays = (await q("select key, apt, y, m, amount::int amount, src, tx_key, ref from payments where tx_key = 'k1' order by y, m")).rows;
      const left = (await q('select count(*)::int n from pending_payments where tx_key = $1', ['k1'])).rows[0].n;
      const alias = (await q("select value from meta where building_id = 1 and name = 'aliases'")).rows[0]?.value;
      return { n, pays, left, alias };
    });
    report(approved !== 'ERR' && approved.n === 1 && approved.pays.length === 1 && approved.pays[0].key === '20-a' && approved.pays[0].apt === 20 && approved.pays[0].m === 2 && approved.pays[0].amount === 570 && approved.pays[0].src === 'bank' && approved.pays[0].ref === '501',
      'committee1', 'approving links the credit to the apartment and its tenancy, with the bank details', '1 payment, Feb, 570', approved === 'ERR' ? approved : JSON.stringify(approved.pays));
    report(approved !== 'ERR' && approved.left === 0, 'committee1', 'approving removes the pending row', 0, approved === 'ERR' ? approved : approved.left);
    report(approved !== 'ERR' && approved.alias && approved.alias['דוד כהן'] === 20, 'committee1', 'with "remember" the payer is saved as an alias', '{"דוד כהן":20}', approved === 'ERR' ? approved : JSON.stringify(approved.alias));
    const other = await go('c1@x.com', async (q) => {
      const id = await pid(q, 'k2');
      const n = (await q('select public.approve_pending($1, 21, false) as n', [id])).rows[0].n;
      const pays = (await q("select apt, y, m, amount::int amount from payments where tx_key = 'k2' order by y, m")).rows;
      const alias = (await q("select count(*)::int n from meta where building_id = 1 and name = 'aliases'")).rows[0].n;
      return { n, sum: pays.reduce((s, r) => s + r.amount, 0), apts: [...new Set(pays.map((r) => r.apt))].join(), alias };
    });
    report(other !== 'ERR' && other.apts === '21' && other.sum === 1000 && other.n >= 2, 'committee1', 'another apartment: split over months like split_payment, sum equals the credit', 'apt 21, 1000', other === 'ERR' ? other : JSON.stringify(other));
    report(other !== 'ERR' && other.alias === 0, 'committee1', 'without "remember" no alias is stored', 0, other === 'ERR' ? other : other.alias);
    const twice = await go('c1@x.com', async (q) => { const id = await pid(q, 'k1'); await q('select public.approve_pending($1, 20)', [id]); await q('select public.approve_pending($1, 20)', [id]); });
    report(twice === 'ERR', 'committee1', 'approving the same credit twice is refused', 'ERR', twice === 'ERR' ? twice : 'ok');
    const noApt = await go('c1@x.com', async (q) => q('select public.approve_pending($1, 99)', [await pid(q, 'k1')]));
    report(noApt === 'ERR', 'committee1', 'an apartment that does not exist is refused', 'ERR', noApt === 'ERR' ? noApt : 'ok');
    const noTen = await go('c1@x.com', async (q) => q('select public.approve_pending($1, 23)', [await pid(q, 'k1')]));
    report(noTen === 'ERR', 'committee1', 'an apartment with no tenant record is refused', 'ERR', noTen === 'ERR' ? noTen : 'ok');
    const ign = await go('c1@x.com', async (q) => {
      const id = await pid(q, 'k2');
      await q('select public.ignore_pending($1)', [id]);
      const left = (await q('select count(*)::int n from pending_payments where tx_key = $1', ['k2'])).rows[0].n;
      const ignored = (await q("select value from meta where building_id = 1 and name = 'ignored'")).rows[0].value;
      const pays = (await q("select count(*)::int n from payments where tx_key = 'k2'")).rows[0].n;
      return { left, ignored, pays };
    });
    report(ign !== 'ERR' && ign.left === 0 && ign.ignored.k2 === true && ign.pays === 0, 'committee1', 'ignoring removes the row, marks it ignored and credits nobody', 'ok', ign === 'ERR' ? ign : JSON.stringify(ign));
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await go(email, async (q) => (await q('select public.approve_pending($1, 20) as n', [await pid(q, 'k1')])).rows[0].n);
      report(r === 1, who, 'approve_pending: allowed', 1, r);
    }
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['committee2', 'c2@x.com'], ['anon', null]]) {
      const a = await go(email, async (q) => q('select public.approve_pending($1, 20)', [(await q('select id from pending_payments limit 1')).rows[0]?.id ?? 1]));
      report(a === 'ERR', who, 'approve_pending: refused', 'ERR', a === 'ERR' ? a : 'ok');
      const i = await go(email, async (q) => q('select public.ignore_pending($1)', [1]));
      report(i === 'ERR', who, 'ignore_pending: refused', 'ERR', i === 'ERR' ? i : 'ok');
    }
  }

  // propose_credits and save_import: the bank import on the server
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,20),(1,21);
      insert into users(first_name, last_name, phone) values ('דוד','כהן','m-20'),('שרה','לוי','m-21');
      insert into residents(building_id, key, apt, entry_year, entry_month, user_id) values
        (1,'20-a',20,2026,1,(select id from users where phone='m-20')),(1,'21-a',21,2026,1,(select id from users where phone='m-21'));
      insert into tariffs(building_id, year, month, apt, amount) values (1,2026,null,null,570);`;
    const as = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const J = (o) => JSON.stringify(o);
    const prop = (q, credits) => q('select public.propose_credits(1, $1::jsonb) as r', [J(credits)]).then((r) => r.rows[0].r);
    const save = (q, items) => q('select public.save_import(1, $1::jsonb) as r', [J(items)]).then((r) => r.rows[0].r);
    const cr = (key, date, amount, desc, extra = {}) => ({ key, refKey: `r-${key}`, ref: key, date, amount, desc, ...extra });

    const p = await as('c1@x.com', (q) => prop(q, [cr('a', '2026-02-03', 570, 'העברה דוד כהן'), cr('b', '2026-02-04', 1000, 'העברה דוד כהן'), cr('c', '2026-02-05', 100, 'העברה לוי'), cr('d', '2026-02-06', 50, 'העברה אלמוני'), cr('e', '2026-02-07', 100, 'העברה אלמוני', { apt: 21 })]));
    report(p !== 'ERR' && p[0].apt === 20 && p[0].sure === true && p[0].tenancy === '20-a' && p[0].allocations.length === 1 && p[0].allocations[0].m === 2, 'committee1', 'propose_credits: apartment, tenancy and split of a sure credit', 'apt 20, Feb', p === 'ERR' ? p : J(p[0]));
    report(p !== 'ERR' && p[1].allocations[0].m === 2 && p[1].allocations[1].m === 3 && p[1].allocations.reduce((s, x) => s + x.amount, 0) === 1000, 'committee1', 'propose_credits: the first credit counts as paid (January), so the second starts at February', 'Feb then March, sum 1000', p === 'ERR' ? p : J(p[1].allocations));
    report(p !== 'ERR' && p[2].sure === false && p[2].apt === 21 && p[2].how === 'שם משפחה בלבד', 'committee1', 'propose_credits: a last-name match is not sure', 'apt 21, not sure', p === 'ERR' ? p : J([p[2].apt, p[2].sure, p[2].how]));
    report(p !== 'ERR' && p[3].apt === null && p[3].how === 'לא זוהה' && p[3].allocations.length === 0, 'committee1', 'propose_credits: an unknown payer has no apartment and no split', 'none', p === 'ERR' ? p : J(p[3]));
    report(p !== 'ERR' && p[4].apt === 21 && p[4].sure === true && p[4].allocations.length === 1, 'committee1', 'propose_credits: an apartment chosen by hand is used as given', 'apt 21', p === 'ERR' ? p : J(p[4]));
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['committee2', 'c2@x.com'], ['anon', null]]) {
      const r = await as(email, (q) => prop(q, [cr('a', '2026-02-03', 570, 'x')]));
      report(r === 'ERR', who, 'propose_credits: refused', 'ERR', r === 'ERR' ? r : 'ok');
      const s = await as(email, (q) => save(q, [cr('a', '2026-02-03', 570, 'x', { apt: 20, allocations: [{ y: 2026, m: 2, amount: 570 }] })]));
      report(s === 'ERR', who, 'save_import: refused', 'ERR', s === 'ERR' ? s : 'ok');
    }

    const items = [
      cr('ok1', '2026-02-03', 1000, 'העברה דוד כהן', { apt: 20, allocations: [{ y: 2026, m: 2, amount: 570 }, { y: 2026, m: 3, amount: 430 }], learn: true }),
      cr('un1', '2026-02-04', 100, 'העברה לוי'),
      cr('un2', '2026-02-05', 50, 'העברה אלמוני'),
      cr('ig1', '2026-02-06', 25, 'חיוב', { ignore: true }),
    ];
    const s1 = await as('c1@x.com', async (q) => {
      const first = await save(q, items);
      const pays = (await q("select y, m, amount::int amount, apt, key, src, method from payments where tx_key = 'ok1' order by m")).rows;
      const pend = (await q("select tx_key, auto_comment from pending_payments order by tx_key")).rows;
      const seen = (await q("select value from meta where building_id = 1 and name = 'bankSeen'")).rows[0].value;
      const ign = (await q("select value from meta where building_id = 1 and name = 'ignored'")).rows[0].value;
      const alias = (await q("select value from meta where building_id = 1 and name = 'aliases'")).rows[0].value;
      const again = await save(q, items);
      const total = (await q("select count(*)::int n from payments where tx_key = 'ok1'")).rows[0].n + (await q('select count(*)::int n from pending_payments')).rows[0].n;
      return { first, pays, pend, seen, ign, alias, again, total };
    });
    report(s1 !== 'ERR' && s1.first.added === 1 && s1.first.pending === 2 && s1.first.ignored === 1, 'committee1', 'save_import: one credited, two pending, one ignored', '1/2/1', s1 === 'ERR' ? s1 : J(s1.first));
    report(s1 !== 'ERR' && s1.pays.length === 2 && s1.pays.every((x) => x.apt === 20 && x.key === '20-a' && x.src === 'bank') && s1.pays[0].amount === 570 && s1.pays[1].amount === 430, 'committee1', 'save_import: the credited row becomes payments on the tenancy, split as given', '570+430', s1 === 'ERR' ? s1 : J(s1.pays));
    report(s1 !== 'ERR' && s1.pend[0].tx_key === 'un1' && s1.pend[0].auto_comment.startsWith('הצעה: דירה 21') && s1.pend[1].auto_comment === 'לא זוהה', 'committee1', 'save_import: unsure rows wait with a suggestion', 'suggestion / לא זוהה', s1 === 'ERR' ? s1 : J(s1.pend));
    report(s1 !== 'ERR' && s1.seen.ok1 && s1.seen.un1 && s1.seen.un2 && s1.ign.ig1 === true && s1.alias['דוד כהן'] === 20, 'committee1', 'save_import: rows marked seen, the ignored one ignored, the payer remembered', 'ok', s1 === 'ERR' ? s1 : J([s1.seen, s1.ign, s1.alias]));
    report(s1 !== 'ERR' && s1.again.added === 0 && s1.again.pending === 0 && s1.again.ignored === 0 && s1.total === 4, 'committee1', 'save_import: saving the same rows twice adds nothing', '0/0/0 and 4 rows', s1 === 'ERR' ? s1 : J([s1.again, s1.total]));

    // all or nothing: one bad row stops the whole save
    const atomic = await as('c1@x.com', async (q) => {
      await q('savepoint s1');
      let failed = false;
      try { await save(q, [items[0], cr('bad', '2026-02-04', 100, 'x', { apt: 21, allocations: [{ y: 2026, m: 2, amount: 90 }] })]); } catch (e) { failed = true; }
      await q('rollback to savepoint s1');
      const pays = (await q("select count(*)::int n from payments where tx_key in ('ok1','bad')")).rows[0].n;
      const seen = (await q("select count(*)::int n from meta where name = 'bankSeen'")).rows[0].n;
      return { failed, pays, seen };
    });
    report(atomic !== 'ERR' && atomic.failed && atomic.pays === 0 && atomic.seen === 0, 'committee1', 'save_import: a split that does not add up refuses the whole save, nothing is kept', 'failed, 0 rows', atomic === 'ERR' ? atomic : J(atomic));
    const noTenant = await as('c1@x.com', (q) => save(q, [cr('x', '2026-02-04', 100, 'x', { apt: 99, allocations: [{ y: 2026, m: 2, amount: 100 }] })]));
    report(noTenant === 'ERR', 'committee1', 'save_import: an apartment that does not exist is refused', 'ERR', noTenant === 'ERR' ? noTenant : 'ok');
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await as(email, (q) => save(q, [cr('z', '2026-02-04', 100, 'העברה אלמוני')]));
      report(r !== 'ERR' && r.pending === 1, who, 'save_import: allowed', 'pending 1', r === 'ERR' ? r : J(r));
    }
  }

  // adding apartments to a building
  {
    const tryAs = async (email, sql) => {
      await db.exec('begin');
      try {
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        const r = await db.query(sql);
        return r.rows;
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const added = await tryAs('c1@x.com', "insert into apartments(building_id, apt, floor, rooms, sqm) values (1, 50, '3', 4, 95) returning apt, floor, rooms, sqm");
    report(added !== 'ERR' && added.length === 1 && added[0].floor === '3' && added[0].rooms === 4 && added[0].sqm === 95, 'committee1', 'adds an apartment with floor, rooms and sqm', 1, added === 'ERR' ? added : added.length);
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await tryAs(email, "insert into apartments(building_id, apt) values (1, 51) returning apt");
      report(r !== 'ERR' && r.length === 1, who, 'adds an apartment', 1, r === 'ERR' ? r : r.length);
    }
    const dup = await tryAs('c1@x.com', "insert into apartments(building_id, apt) values (1, 8) returning apt");
    report(dup === 'ERR', 'committee1', 'a second apartment 8 is refused', 'ERR', dup === 'ERR' ? dup : dup.length);
    const zero = await tryAs('c1@x.com', "insert into apartments(building_id, apt) values (1, 0) returning apt");
    report(zero === 'ERR', 'committee1', 'apartment number 0 is refused', 'ERR', zero === 'ERR' ? zero : zero.length);
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await tryAs(email, "insert into apartments(building_id, apt) values (1, 52) returning apt");
      report(r === 'ERR' || r.length === 0, who, 'cannot add an apartment to building 1', 'BLOCKED', r === 'ERR' ? r : r.length);
    }
  }

  // tariffs: base per year, own tariff per apartment, one-off surcharge per month
  {
    const tryAs = async (email, sql) => {
      await db.exec('begin');
      try {
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return (await db.query(sql)).rows;
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const ins = (cols, vals) => `insert into tariffs(building_id, year, ${cols}) values (1, ${vals}) returning id`;
    const ok1 = await tryAs('c1@x.com', ins('month, apt, amount', '2027, null, null, 600'));
    report(ok1 !== 'ERR' && ok1.length === 1, 'committee1', 'sets the base tariff of a year', 1, ok1 === 'ERR' ? ok1 : ok1.length);
    const ov = await tryAs('c1@x.com', ins('month, apt, amount', '2027, null, 8, 450'));
    report(ov !== 'ERR' && ov.length === 1, 'committee1', "sets an apartment's own tariff", 1, ov === 'ERR' ? ov : ov.length);
    const col = (vals) => `insert into collections(building_id, y, m, amount, reason, apts) values (${vals}) returning id`;
    const su = await tryAs('c1@x.com', col("1, 2027, 3, 50, 'roof', null"));
    report(su !== 'ERR' && su.length === 1, 'committee1', 'adds a special collection', 1, su === 'ERR' ? su : su.length);
    const asMonth = await tryAs('c1@x.com', "insert into tariffs(building_id, year, month, amount) values (1, 2027, 3, 1)");
    report(asMonth === 'ERR', 'committee1', 'a one-off charge can no longer be a tariff row', 'ERR', asMonth === 'ERR' ? asMonth : 'ok');
    const dupBase = await tryAs('c1@x.com', "insert into tariffs(building_id, year, amount) values (1, 2027, 1), (1, 2027, 2)");
    report(dupBase === 'ERR', 'committee1', 'a second base tariff for the same year is refused', 'ERR', dupBase === 'ERR' ? dupBase : 'ok');
    const dupOv = await tryAs('c1@x.com', "insert into tariffs(building_id, year, apt, amount) values (1, 2027, 8, 1), (1, 2027, 8, 2)");
    report(dupOv === 'ERR', 'committee1', "a second own tariff for the same apartment and year is refused", 'ERR', dupOv === 'ERR' ? dupOv : 'ok');
    const two = await tryAs('c1@x.com', col("1, 2027, 3, 1, 'a', null), (1, 2027, 3, 2, 'b', '{8,9}'"));
    report(two !== 'ERR' && two.length === 2, 'committee1', 'two special collections in the same month', 2, two === 'ERR' ? two : two.length);
    for (const [what, vals] of [['month 13', "1, 2027, 13, 1, 'x', null"], ['no amount', "1, 2027, 3, 0, 'x', null"], ['an empty apartment list', "1, 2027, 3, 1, 'x', '{}'"], ['apartment 0', "1, 2027, 3, 1, 'x', '{0}'"]]) {
      const r = await tryAs('c1@x.com', col(vals));
      report(r === 'ERR', 'committee1', `a collection with ${what} is refused`, 'ERR', r === 'ERR' ? r : 'ok');
    }
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await tryAs(email, col("1, 2029, 1, 1, 'x', null"));
      report(r === 'ERR' || r.length === 0, who, 'cannot add a collection to building 1', 'BLOCKED', r === 'ERR' ? r : r.length);
    }
    for (const [what, vals] of [['month 13', '2027, 13, null, 1'], ['year 1999', '1999, null, null, 1'], ['apartment 0', '2027, null, 0, 1']]) {
      const r = await tryAs('c1@x.com', ins('month, apt, amount', vals));
      report(r === 'ERR', 'committee1', `a tariff with ${what} is refused`, 'ERR', r === 'ERR' ? r : 'ok');
    }
    const upd = await tryAs('c1@x.com', "update tariffs set amount = 999 where building_id = 1 and year = 2026 returning id");
    report(upd !== 'ERR', 'committee1', 'changes an amount', 'ok', upd === 'ERR' ? upd : 'ok');
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await tryAs(email, ins('month, apt, amount', '2028, null, null, 1'));
      report(r !== 'ERR' && r.length === 1, who, 'sets a tariff', 1, r === 'ERR' ? r : r.length);
    }
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await tryAs(email, ins('month, apt, amount', '2029, null, null, 1'));
      report(r === 'ERR' || r.length === 0, who, 'cannot set a tariff of building 1', 'BLOCKED', r === 'ERR' ? r : r.length);
      const d = await tryAs(email, 'delete from tariffs where building_id = 1 returning id');
      report(d === 'ERR' || d.length === 0, who, 'cannot delete tariffs of building 1', 'BLOCKED', d === 'ERR' ? d : d.length);
    }
  }

  // add_tenancy, end_tenancy, edit_person: the committee records tenants of its own building
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,30),(1,31),(2,30);
      insert into users(first_name, last_name, phone) values ('דוד','כהן','050-30'),('דנה','לוי','050-99');
      insert into residents(building_id, key, apt, user_id, role, status, entry_month, entry_year) values
        (1,'30-כהן',30,(select id from users where phone='050-30'),'בעלים','פעיל',1,2026);
      insert into residents(building_id, key, apt, user_id, role, status, entry_month, entry_year) values
        (2,'30-לוי',30,(select id from users where phone='050-99'),'שוכר','פעיל',1,2026);`;
    const as = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const add = (q, apt, first, last, phone, role, ey, em, xy = null, xm = null, b = 1) =>
      q('select public.add_tenancy($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as k', [b, apt, first, last, phone, role, ey, em, xy, xm]).then((r) => r.rows[0].k);

    const r1 = await as('c1@x.com', async (q) => {
      const k = await add(q, 31, 'רונית', 'שמש', '052-31', 'שוכר', 2026, 3);
      const row = (await q('select r.apt, r.role, r.status, r.entry_month, r.entry_year, u.first_name, u.last_name, u.phone from residents r join users u on u.id = r.user_id where r.key = $1', [k])).rows[0];
      return { k, row };
    });
    report(r1 !== 'ERR' && r1.k === '31-שמש' && r1.row.apt === 31 && r1.row.status === 'פעיל' && r1.row.entry_year === 2026 && r1.row.entry_month === 3 && r1.row.first_name === 'רונית' && r1.row.phone === '052-31', 'committee1', 'adds a tenant: a person and a tenancy from the entry month', '31-שמש active', r1 === 'ERR' ? r1 : JSON.stringify(r1));

    const ovl = await as('c1@x.com', (q) => add(q, 30, 'אחר', 'חדש', '050-1', 'שוכר', 2026, 6));
    report(ovl === 'ERR', 'committee1', 'a tenancy overlapping the current one is refused', 'ERR', ovl === 'ERR' ? ovl : ovl);
    const ovl2 = await as('c1@x.com', (q) => add(q, 30, 'אחר', 'חדש', '050-1', 'שוכר', 2025, 1, 2026, 2));
    report(ovl2 === 'ERR', 'committee1', 'a tenancy whose end overlaps the start of another is refused', 'ERR', ovl2 === 'ERR' ? ovl2 : ovl2);
    const before = await as('c1@x.com', (q) => add(q, 30, 'אחר', 'חדש', '050-1', 'שוכר', 2025, 1, 2025, 12));
    report(before === '30-חדש', 'committee1', 'a tenancy that ended before the current one starts is allowed', '30-חדש', before);
    const reuse = await as('c1@x.com', async (q) => { await add(q, 31, 'דוד', 'כהן', '050-30', 'שוכר', 2026, 1); return (await q("select count(*)::int n from users where first_name = 'דוד' and last_name = 'כהן' and phone = '050-30'")).rows[0].n; });
    report(reuse === 1, 'committee1', 'a person of the building with the same name and phone is reused, not duplicated', 1, reuse);
    const other = await as('c1@x.com', async (q) => { await add(q, 31, 'דנה', 'לוי', '050-99', 'שוכר', 2026, 1); await db.exec('reset role'); return (await q("select count(*)::int n from users where first_name = 'דנה' and last_name = 'לוי' and phone = '050-99'")).rows[0].n; });
    report(other === 2, 'committee1', "a person tied only to another building is not reused: a new person is created", 2, other);
    const orphan = await as('c1@x.com', async (q) => { await db.exec('reset role'); await db.exec("insert into users(first_name, last_name, phone) values ('אורי','ללא','050-0')"); await db.exec('set local role authenticated'); await add(q, 31, 'אורי', 'ללא', '050-0', 'שוכר', 2026, 1); return (await q("select count(*)::int n from users where last_name = 'ללא'")).rows[0].n; });
    report(orphan === 1, 'committee1', 'a person tied to no building yet is reused', 1, orphan);
    const same = await as('c1@x.com', async (q) => [await add(q, 31, 'א', 'זהה', '1', 'שוכר', 2026, 1, 2026, 2), await add(q, 31, 'ב', 'זהה', '2', 'שוכר', 2026, 5)].join());
    report(same === '31-זהה,31-זהה-2', 'committee1', 'two tenancies with the same last name get distinct keys', '31-זהה,31-זהה-2', same);
    for (const [what, args] of [['no last name', [31, 'א', '', '1', 'שוכר', 2026, 1]], ['a bad role', [31, 'א', 'ב', '1', 'דייר', 2026, 1]], ['month 13', [31, 'א', 'ב', '1', 'שוכר', 2026, 13]], ['an exit before the entry', [31, 'א', 'ב', '1', 'שוכר', 2026, 5, 2026, 4]], ['a missing apartment', [99, 'א', 'ב', '1', 'שוכר', 2026, 1]], ['an exit year without a month', [31, 'א', 'ב', '1', 'שוכר', 2026, 1, 2026, null]]]) {
      const r = await as('c1@x.com', (q) => add(q, ...args));
      report(r === 'ERR', 'committee1', `add_tenancy refuses ${what}`, 'ERR', r === 'ERR' ? r : r);
    }
    const ended = await as('c1@x.com', async (q) => {
      await q("select public.end_tenancy(1, '30-כהן', 2026, 8)");
      const row = (await q("select status, exit_year, exit_month from residents where key = '30-כהן'")).rows[0];
      const next = await add(q, 30, 'חדש', 'יותר', '1', 'שוכר', 2026, 9);
      return { row, next };
    });
    report(ended !== 'ERR' && ended.row.status === 'עזב' && ended.row.exit_year === 2026 && ended.row.exit_month === 8 && ended.next === '30-יותר', 'committee1', 'ending a tenancy frees the apartment for the next tenant', 'ended, next 30-יותר', ended === 'ERR' ? ended : JSON.stringify(ended));
    const endTwice = await as('c1@x.com', async (q) => { await q("select public.end_tenancy(1, '30-כהן', 2026, 8)"); await q("select public.end_tenancy(1, '30-כהן', 2026, 9)"); });
    report(endTwice === 'ERR', 'committee1', 'a tenancy that already ended cannot be ended again', 'ERR', endTwice === 'ERR' ? endTwice : 'ok');
    const endBefore = await as('c1@x.com', (q) => q("select public.end_tenancy(1, '30-כהן', 2025, 12)"));
    report(endBefore === 'ERR', 'committee1', 'an exit before the entry is refused', 'ERR', endBefore === 'ERR' ? endBefore : 'ok');

    // edit_tenancy / remove_tenancy: a correction in place
    const et = (q, key, apt, role, ey, em, xy = null, xm = null) => q('select public.edit_tenancy(1, $1, $2, $3, $4, $5, $6, $7)', [key, apt, role, ey, em, xy, xm]);
    const corr = await as('c1@x.com', async (q) => { await et(q, '30-כהן', 30, 'שוכר', 2025, 6); return (await q("select role, status, entry_year, entry_month from residents where key = '30-כהן'")).rows[0]; });
    report(corr !== 'ERR' && corr.role === 'שוכר' && corr.status === 'פעיל' && corr.entry_year === 2025 && corr.entry_month === 6, 'committee1', 'edit_tenancy corrects the kind and the entry month in place', 'שוכר, 6/2025, active', corr === 'ERR' ? corr : JSON.stringify(corr));
    const closed = await as('c1@x.com', async (q) => { await et(q, '30-כהן', 30, 'בעלים', 2026, 1, 2026, 7); const r1 = (await q("select status, exit_year, exit_month from residents where key = '30-כהן'")).rows[0]; await et(q, '30-כהן', 30, 'בעלים', 2026, 1); return [r1, (await q("select status, exit_year from residents where key = '30-כהן'")).rows[0]]; });
    report(closed !== 'ERR' && closed[0].status === 'עזב' && closed[0].exit_month === 7 && closed[1].status === 'פעיל' && closed[1].exit_year === null, 'committee1', 'an exit month makes the tenancy previous; clearing it makes it current again', 'עזב then פעיל', closed === 'ERR' ? closed : JSON.stringify(closed));
    const moved = await as('c1@x.com', async (q) => { await et(q, '30-כהן', 31, 'בעלים', 2026, 1); return (await q("select key, apt from residents where user_id = (select id from users where phone = '050-30') and building_id = 1")).rows[0]; });
    report(moved !== 'ERR' && moved.apt === 31 && moved.key === '31-כהן', 'committee1', 'edit_tenancy moves a tenancy to another apartment and its key follows', '31-כהן', moved === 'ERR' ? moved : JSON.stringify(moved));
    const movedOvl = await as('c1@x.com', async (q) => { await add(q, 31, 'רונית', 'שמש', '052-31', 'שוכר', 2026, 3); await et(q, '30-כהן', 31, 'בעלים', 2026, 1); });
    report(movedOvl === 'ERR', 'committee1', 'edit_tenancy refuses dates that overlap another tenancy of the apartment', 'ERR', movedOvl === 'ERR' ? movedOvl : 'ok');
    const selfOk = await as('c1@x.com', async (q) => { await et(q, '30-כהן', 30, 'בעלים', 2026, 2); return 'ok'; });
    report(selfOk === 'ok', 'committee1', 'a tenancy does not overlap itself when its own dates are edited', 'ok', selfOk);
    for (const [what, args] of [['an exit before the entry', ['30-כהן', 30, 'שוכר', 2026, 5, 2026, 4]], ['a bad role', ['30-כהן', 30, 'דייר', 2026, 1]], ['an apartment that does not exist', ['30-כהן', 99, 'שוכר', 2026, 1]], ['month 13', ['30-כהן', 30, 'שוכר', 2026, 13]], ['an exit year without a month', ['30-כהן', 30, 'שוכר', 2026, 1, 2026, null]], ['a tenancy of another building', ['30-לוי', 30, 'שוכר', 2026, 1]]]) {
      const r = await as('c1@x.com', (q) => et(q, ...args));
      report(r === 'ERR', 'committee1', `edit_tenancy refuses ${what}`, 'ERR', r === 'ERR' ? r : 'ok');
    }
    const payMove = await as('c1@x.com', async (q) => {
      await db.exec('reset role'); await db.exec("insert into payments(building_id, key, apt, y, m, amount) values (1, '30-כהן', 30, 2026, 2, 100)"); await db.exec('set local role authenticated');
      const same = await et(q, '30-כהן', 30, 'בעלים', 2026, 1).then(() => 'ok', () => 'ERR');
      const move = await et(q, '30-כהן', 31, 'בעלים', 2026, 1).then(() => 'ok', () => 'ERR');
      return same + ' ' + move;
    });
    report(payMove === 'ok ERR', 'committee1', 'a tenancy with payments can change its dates but not its apartment', 'ok ERR', payMove);
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const e = await as(email, (q) => et(q, '30-כהן', 30, 'שוכר', 2026, 1));
      report(e === 'ERR', who, 'edit_tenancy is refused', 'ERR', e === 'ERR' ? e : 'ok');
    }
    const rmT = await as('super@x.com', async (q) => { await q("select public.remove_tenancy(1, '30-כהן')"); return (await q("select count(*)::int n from residents where key = '30-כהן'")).rows[0].n; });
    report(rmT === 0, 'super', 'remove_tenancy removes a tenancy recorded by mistake', 0, rmT);
    for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com'], ['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['anon', null]]) {
      const r = await as(email, (q) => q("select public.remove_tenancy(1, '30-כהן')"));
      report(r === 'ERR', who, 'remove_tenancy is for the super user only', 'ERR', r === 'ERR' ? r : 'ok');
    }
    const rmPaid = await as('super@x.com', async (q) => { await db.exec('reset role'); await db.exec("insert into payments(building_id, key, apt, y, m, amount) values (1, '30-כהן', 30, 2026, 2, 100)"); await db.exec('set local role authenticated'); return q("select public.remove_tenancy(1, '30-כהן')"); });
    report(rmPaid === 'ERR', 'super', 'a tenancy with payments cannot be removed', 'ERR', rmPaid === 'ERR' ? rmPaid : 'ok');

    // a person picked by id (p_uid): no matching by name and phone, so no second account
    const dav = "(select id from users where phone = '050-30')";
    const byId = await as('c1@x.com', async (q) => {
      const before = (await q('select count(*)::int n from users')).rows[0].n;
      const dv = (await q(`select ${dav} id`)).rows[0].id;
      const k = await q('select public.add_tenancy(1, 31, null, null, null, $1, 2026, 1, null, null, null, $2) as k', ['שוכר', dv]).then((r) => r.rows[0].k);
      return { k, same: (await q('select count(*)::int n from users')).rows[0].n === before, uid: (await q('select user_id from residents where key = $1', [k])).rows[0].user_id === dv };
    });
    report(byId !== 'ERR' && byId.k === '31-כהן' && byId.same && byId.uid, 'committee1', 'add_tenancy with a person id uses that person and creates no account', '31-כהן, same person', byId === 'ERR' ? byId : JSON.stringify(byId));
    const byIdOther = await as('c1@x.com', async (q) => { const o = (await q("select id from users where phone = '050-99'")).rows[0].id; return q('select public.add_tenancy(1, 31, null, null, null, $1, 2026, 1, null, null, null, $2)', ['שוכר', o]); });
    report(byIdOther === 'ERR', 'committee1', 'a person tied only to another building cannot be picked by id', 'ERR', byIdOther === 'ERR' ? byIdOther : 'ok');
    const byIdFree = await as('c1@x.com', async (q) => { await db.exec('reset role'); const o = (await db.query("insert into users(first_name, last_name, phone) values ('חופשי','ללא קשר','050-77') returning id")).rows[0].id; await db.exec('set local role authenticated'); return q('select public.add_tenancy(1, 31, null, null, null, $1, 2026, 1, null, null, null, $2) as k', ['שוכר', o]).then((r) => r.rows[0].k); });
    report(byIdFree === '31-ללא קשר', 'committee1', 'a person tied to no building can be picked by id', '31-ללא קשר', byIdFree);
    const byIdOwner = await as('c1@x.com', async (q) => {
      const dv = (await q(`select ${dav} id`)).rows[0].id; const before = (await q('select count(*)::int n from users')).rows[0].n;
      const oid = await q('select public.add_owner(1, 31, null, null, null, null, 2026, 2, $1) as id', [dv]).then((r) => r.rows[0].id);
      return { who: (await q('select user_id from owners where id = $1', [oid])).rows[0].user_id === dv, same: (await q('select count(*)::int n from users')).rows[0].n === before };
    });
    report(byIdOwner !== 'ERR' && byIdOwner.who && byIdOwner.same, 'committee1', 'add_owner with a person id uses that person', 'same person', byIdOwner === 'ERR' ? byIdOwner : JSON.stringify(byIdOwner));
    const byIdHouse = await as('c1@x.com', async (q) => {
      await add(q, 31, 'רונית', 'שמש', '052-31', 'שוכר', 2026, 3);
      const dv = (await q(`select ${dav} id`)).rows[0].id;
      await q("select public.add_household_member(1, '31-שמש', null, null, null, null, $1)", [dv]);
      return (await q("select user2_id from residents where key = '31-שמש'")).rows[0].user2_id === dv;
    });
    report(byIdHouse === true, 'committee1', 'add_household_member with a person id adds that person', true, byIdHouse);
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['anon', null]]) {
      const r = await as(email, (q) => q('select public.add_tenancy(1, 31, null, null, null, $1, 2026, 1, null, null, null, 1)', ['שוכר']));
      report(r === 'ERR', who, 'add_tenancy by person id is refused', 'ERR', r === 'ERR' ? r : 'ok');
    }

    const edit = await as('c1@x.com', async (q) => {
      const uid = (await q("select user_id from residents where key = '30-כהן'")).rows[0].user_id;
      await q("select public.edit_person(1, $1, 'דוד', 'כהן-לוי', '050-77')", [uid]);
      return (await q('select last_name, phone from users where id = $1', [uid])).rows[0];
    });
    report(edit !== 'ERR' && edit.last_name === 'כהן-לוי' && edit.phone === '050-77', 'committee1', 'edits the name and phone of a person of the building', 'changed', edit === 'ERR' ? edit : JSON.stringify(edit));
    const editOther = await as('c1@x.com', async (q) => { const uid = (await q("select user_id from residents where key = '30-לוי'")).rows[0]?.user_id; return q("select public.edit_person(1, $1, 'x', 'y', 'z')", [uid]); });
    report(editOther === 'ERR', 'committee1', "cannot edit a person who is not tied to this building", 'ERR', editOther === 'ERR' ? editOther : 'ok');
    const shared = await as('c1@x.com', async (q) => {
      await db.exec('reset role');
      await db.exec("insert into residents(building_id, key, apt, user_id, role, status, entry_month, entry_year) values (2,'30-כהן2',30,(select id from users where phone='050-30'),'שוכר','פעיל',1,2027)");
      await db.exec('set local role authenticated');
      return q("select public.edit_person(1, (select id from users where phone='050-30'), 'x', 'y', 'z')");
    });
    report(shared === 'ERR', 'committee1', 'cannot edit a person who is also tied to a building they do not manage', 'ERR', shared === 'ERR' ? shared : 'ok');

    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await as(email, (q) => add(q, 31, 'א', 'בדיקה', '1', 'שוכר', 2026, 1));
      report(r === '31-בדיקה', who, 'add_tenancy: allowed', '31-בדיקה', r);
    }
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const a = await as(email, (q) => add(q, 31, 'א', 'בדיקה', '1', 'שוכר', 2026, 1));
      const e = await as(email, (q) => q("select public.end_tenancy(1, '30-כהן', 2026, 8)"));
      const p = await as(email, (q) => q("select public.edit_person(1, (select id from users where phone='050-30'), 'x', 'y', 'z')"));
      report(a === 'ERR' && e === 'ERR' && p === 'ERR', who, 'add_tenancy, end_tenancy and edit_person are refused', 'ERR x3', `${a === 'ERR' ? 'ERR' : 'ok'} ${e === 'ERR' ? 'ERR' : 'ok'} ${p === 'ERR' ? 'ERR' : 'ok'}`);
    }

    // a household of any size: add_household_member / remove_household_member
    const join = (q, key, first, last, phone, b = 1) => q('select public.add_household_member($1, $2, $3, $4, $5) as u', [b, key, first, last, phone]).then((r) => r.rows[0].u);
    const people = async (q, key) => (await q(`select (select first_name from users where id = r.user_id) a, (select first_name from users where id = r.user2_id) b,
        coalesce((select string_agg(u.first_name, ',' order by rp.id) from resident_people rp join users u on u.id = rp.user_id where rp.resident_id = r.id), '') c
        from residents r where r.key = $1`, [key])).rows[0];
    const hh = await as('c1@x.com', async (q) => {
      await join(q, '30-כהן', 'שרה', 'כהן', '050-31');
      await join(q, '30-כהן', 'יוסי', 'כהן', '050-32');
      await join(q, '30-כהן', 'נועה', 'כהן', '050-33');
      const full = await people(q, '30-כהן');
      await q("select public.remove_household_member(1, '30-כהן', (select id from users where first_name = 'דוד' and phone = '050-30'))");
      const after = await people(q, '30-כהן');
      return `${full.a}/${full.b}/${full.c} -> ${after.a}/${after.b}/${after.c}`;
    });
    report(hh === 'דוד/שרה/יוסי,נועה -> שרה/יוסי/נועה', 'committee1', 'a household takes any number of people and closes the gap when one leaves', 'דוד/שרה/יוסי,נועה -> שרה/יוסי/נועה', hh);
    const dupe = await as('c1@x.com', async (q) => { await join(q, '30-כהן', 'שרה', 'כהן', '050-31'); await join(q, '30-כהן', 'שרה', 'כהן', '050-31'); });
    report(dupe === 'ERR', 'committee1', 'the same person cannot join a household twice', 'ERR', dupe === 'ERR' ? dupe : 'ok');
    const onlyOne = await as('c1@x.com', async (q) => {
      await q("select public.remove_household_member(1, '30-כהן', (select id from users where phone='050-30'))");
    });
    report(onlyOne === 'ERR', 'committee1', 'removing the only person of a tenancy is refused', 'ERR', onlyOne === 'ERR' ? onlyOne : 'ok');
    const otherB = await as('c1@x.com', (q) => join(q, '30-לוי', 'א', 'ב', '1', 2));
    report(otherB === 'ERR', 'committee1', 'cannot add people to a tenancy of another building', 'ERR', otherB === 'ERR' ? otherB : 'ok');
    const endedHh = await as('c1@x.com', async (q) => { await q("select public.end_tenancy(1, '30-כהן', 2026, 8)"); await join(q, '30-כהן', 'ר', 'ס', '9'); });
    report(endedHh === 'ERR', 'committee1', 'cannot add people to a tenancy that ended', 'ERR', endedHh === 'ERR' ? endedHh : 'ok');
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const a = await as(email, (q) => join(q, '30-כהן', 'ר', 'ס', '9'));
      report(a === 'ERR', who, 'add_household_member is refused', 'ERR', a === 'ERR' ? a : 'ok');
    }
    // an owner with a login who also lives in the apartment is one person, not two
    const both = await as('c1@x.com', async (q) => {
      await q("select public.add_owner(1, 30, 'שרה', 'כהן', '050-31', 'sara@x.com')");
      await join(q, '30-כהן', 'שרה', 'כהן', '050-31');
      const n = (await q("select count(*)::int n from users where first_name = 'שרה' and last_name = 'כהן'")).rows[0].n;
      const inHh = (await q("select count(*)::int n from residents r join users u on u.id in (r.user_id, r.user2_id) where r.key = '30-כהן' and u.email = 'sara@x.com'")).rows[0].n;
      return `${n}/${inHh}`;
    });
    report(both === '1/1', 'committee1', 'an owner with a login who also lives there is the same person', '1/1', both);
    // an email on a new tenant or household member gives that person a login as a tenant of the apartment
    const tLogin = await as('c1@x.com', async (q) => {
      const k = (await q("select public.add_tenancy(1, 31, 'מיכל', 'דיירת', '050-5', 'שוכר', 2026, 1, null, null, 'Michal@X.com') as k")).rows[0].k;
      await db.exec('reset role');
      const m = (await q("select m.role, m.apt, u.email, r.user_id = m.user_id as same from residents r join users u on u.id = r.user_id join members m on m.user_id = u.id and m.building_id = 1 where r.key = $1", [k])).rows[0];
      return `${m.role}/${m.apt}/${m.email}/${m.same}`;
    });
    report(tLogin === 'tenant/31/michal@x.com/true', 'committee1', 'a new tenant with an email is the login: tenant of that apartment', 'tenant/31/michal@x.com/true', tLogin);
    const hLogin = await as('c1@x.com', async (q) => {
      await q("select public.add_household_member(1, '30-כהן', 'גיל', 'כהן', '050-6', 'gil@x.com')");
      await db.exec('reset role');
      const m = (await q("select m.role, m.apt from members m join users u on u.id = m.user_id where u.email = 'gil@x.com' and m.building_id = 1")).rows[0];
      const inHh = (await people(q, '30-כהן')).c.includes('גיל') || (await people(q, '30-כהן')).b === 'גיל';
      return `${m.role}/${m.apt}/${inHh}`;
    });
    report(hLogin === 'tenant/30/true', 'committee1', 'a household member with an email gets a tenant login for the apartment', 'tenant/30/true', hLogin);
    const badMail = await as('c1@x.com', (q) => q("select public.add_tenancy(1, 31, 'א', 'ב', '1', 'שוכר', 2026, 1, null, null, 'not-an-email')"));
    report(badMail === 'ERR', 'committee1', 'a tenant with a malformed email is refused', 'ERR', badMail === 'ERR' ? badMail : 'ok');
    const noMail = await as('c1@x.com', async (q) => { await add(q, 31, 'ללא', 'אימייל', '7', 'שוכר', 2026, 1); await db.exec('reset role'); return (await q("select count(*)::int n from members where apt = 31 and role = 'tenant' and building_id = 1")).rows[0].n; });
    report(noMail === 0, 'committee1', 'a tenant without an email gets no login', 0, noMail);
    // an email set later (on a person already recorded) gives the same access: sync_person_login, for managers of that building only
    const late = await as('c1@x.com', async (q) => {
      await add(q, 31, 'מאוחר', 'אימייל', '8', 'שוכר', 2026, 1);
      await db.exec('reset role');
      await db.exec("update users set email = 'late@x.com' where first_name = 'מאוחר' and last_name = 'אימייל'");
      const uid = (await q("select id from users where email = 'late@x.com'")).rows[0].id;
      const none = (await q("select count(*)::int n from members where user_id = $1", [uid])).rows[0].n;
      await db.exec('set local role authenticated');
      const first = (await q('select public.sync_person_login(1, $1) n', [uid])).rows[0].n;
      const again = (await q('select public.sync_person_login(1, $1) n', [uid])).rows[0].n;
      await db.exec('reset role');
      const rows = (await q('select role, apt from members where user_id = $1 and building_id = 1', [uid])).rows.map((r) => `${r.role}/${r.apt}`).join(',');
      await db.exec('set local role authenticated');
      await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email: 'c2@x.com' })}', true)`);
      const other = await q('select public.sync_person_login(1, $1)', [uid]).then(() => 'ok', () => 'ERR');
      return `${none}/${first}/${again}/${rows}/${other}`;
    });
    report(late === '0/1/0/tenant/31/ERR', 'committee1', 'an email set later gives access once, adds nothing twice; another building cannot', '0/1/0/tenant/31/ERR', late);
    // a person of a third place in a household is found by name when matching a bank credit
    const matched = await as('c1@x.com', async (q) => {
      await join(q, '30-כהן', 'שרה', 'כהן', '050-31'); await join(q, '30-כהן', 'יוסי', 'כהן', '050-32'); await join(q, '30-כהן', 'נועה', 'לבנון', '050-33');
      return (await q("select apt, how from public.match_payer(1, 'העברה נועה לבנון')")).rows[0];
    });
    report(matched && matched.apt === 30, 'committee1', 'a third household member is found by name in bank matching', 30, matched && matched.apt);
  }

  // add_owner / remove_owner: who owns an apartment, and their login as apartment owner
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,40),(1,41),(2,40);
      insert into users(first_name, last_name, phone) values ('דנה','לוי','050-99');
      insert into residents(building_id, key, apt, user_id, role, status, entry_month, entry_year) values
        (2,'40-לוי',40,(select id from users where phone='050-99'),'שוכר','פעיל',1,2026);`;
    const as = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const add = (q, apt, first, last, phone, email = null, b = 1) => q('select public.add_owner($1, $2, $3, $4, $5, $6) as id', [b, apt, first, last, phone, email]).then((r) => r.rows[0].id);

    const r1 = await as('c1@x.com', async (q) => {
      const id = await add(q, 40, 'רן', 'בעלים', '050-40');
      const row = (await q('select o.apt, u.first_name, u.last_name, u.phone, u.email from owners o join users u on u.id = o.user_id where o.id = $1', [id])).rows[0];
      const members = (await q("select count(*)::int n from members m join users u on u.id = m.user_id where u.last_name = 'בעלים'")).rows[0].n;
      return { row, members };
    });
    report(r1 !== 'ERR' && r1.row.apt === 40 && r1.row.first_name === 'רן' && r1.row.phone === '050-40' && r1.row.email === null && r1.members === 0, 'committee1', 'records an owner without a login: a person and an owner record', 'apt 40, no login', r1 === 'ERR' ? r1 : JSON.stringify(r1));

    const withMail = await as('c1@x.com', async (q) => {
      await add(q, 41, 'שי', 'עם-מייל', '050-41', 'Owner41@X.com');
      const mem = (await q("select m.role, m.apt, u.email from members m join users u on u.id = m.user_id where u.last_name = 'עם-מייל'")).rows;
      return mem;
    });
    report(withMail !== 'ERR' && withMail.length === 1 && withMail[0].role === 'apt_owner' && withMail[0].apt === 41 && withMail[0].email === 'owner41@x.com', 'committee1', 'an owner with an email also gets the apartment-owner role for that apartment', 'apt_owner 41', withMail === 'ERR' ? withMail : JSON.stringify(withMail));

    // what that owner then sees: only their apartment
    const sees = await as('c1@x.com', async (q) => { await add(q, 41, 'שי', 'עם-מייל', '050-41', 'owner41@x.com'); await db.exec('reset role'); await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email: 'owner41@x.com' })}', true)`); await db.exec('set local role authenticated'); return [(await q('select count(*)::int n from payments')).rows[0].n, (await q('select count(*)::int n from members where apt = 41 and role = \'apt_owner\'')).rows[0].n]; });
    report(sees !== 'ERR' && sees[0] === 0 && sees[1] === 1, 'owner41', 'after login the new owner reads no payments table and has their one apartment role', '0 / 1', sees === 'ERR' ? sees : JSON.stringify(sees));

    const twice = await as('c1@x.com', async (q) => { await add(q, 40, 'רן', 'בעלים', '050-40'); await add(q, 40, 'רן', 'בעלים', '050-40'); });
    report(twice === 'ERR', 'committee1', 'the same person cannot be recorded twice as owner of one apartment', 'ERR', twice === 'ERR' ? twice : 'ok');
    const two = await as('c1@x.com', async (q) => { await add(q, 40, 'רן', 'בעלים', '050-40'); await add(q, 40, 'רנה', 'שותפה', '050-41'); return (await q('select count(*)::int n from owners where apt = 40 and building_id = 1')).rows[0].n; });
    report(two === 2, 'committee1', 'an apartment can have two owners', 2, two);
    const reuse = await as('c1@x.com', async (q) => { await add(q, 40, 'רן', 'בעלים', '050-40'); await add(q, 41, 'רן', 'בעלים', '050-40'); await db.exec('reset role'); return (await q("select count(*)::int n from users where last_name = 'בעלים'")).rows[0].n; });
    report(reuse === 1, 'committee1', 'the same person owning two apartments is one person', 1, reuse);
    const other = await as('c1@x.com', async (q) => { await add(q, 40, 'דנה', 'לוי', '050-99'); await db.exec('reset role'); return (await q("select count(*)::int n from users where last_name = 'לוי' and phone = '050-99'")).rows[0].n; });
    report(other === 2, 'committee1', "a person of another building is not attached: a new person is created", 2, other);
    for (const [what, args] of [['no last name', [40, 'א', '', '1']], ['a bad email', [40, 'א', 'ב', '1', 'not-an-email']], ['a missing apartment', [99, 'א', 'ב', '1']]]) {
      const r = await as('c1@x.com', (q) => add(q, ...args));
      report(r === 'ERR', 'committee1', `add_owner refuses ${what}`, 'ERR', r === 'ERR' ? r : 'ok');
    }
    const rm = await as('super@x.com', async (q) => {
      const id = await add(q, 41, 'שי', 'עם-מייל', '050-41', 'owner41@x.com');
      await q('select public.remove_owner(1, $1)', [id]);
      return [(await q('select count(*)::int n from owners where id = $1', [id])).rows[0].n, (await q("select count(*)::int n from members where apt = 41 and role = 'apt_owner'")).rows[0].n];
    });
    report(rm !== 'ERR' && rm[0] === 0 && rm[1] === 0, 'super', "removing an owner also removes their apartment-owner access", '0 / 0', rm === 'ERR' ? rm : JSON.stringify(rm));
    for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com']]) {
      const r = await as(email, async (q) => { const id = await add(q, 41, 'שי', 'ל', '050-77'); await q('select public.remove_owner(1, ' + id + ')'.replace('$1', id)); });
      report(r === 'ERR', who, 'remove_owner is for the super user only', 'ERR', r === 'ERR' ? r : 'ok');
    }
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await as(email, (q) => add(q, 41, 'א', 'בדיקה', '1'));
      report(r !== 'ERR', who, 'add_owner: allowed', 'ok', r === 'ERR' ? r : 'ok');
    }
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const a = await as(email, (q) => add(q, 41, 'א', 'בדיקה', '1'));
      const d = await as(email, (q) => q('select public.remove_owner(1, 1)'));
      report(a === 'ERR' && d === 'ERR', who, 'add_owner and remove_owner are refused', 'ERR x2', `${a === 'ERR' ? 'ERR' : 'ok'} ${d === 'ERR' ? 'ERR' : 'ok'}`);
    }

    // ownership periods: a start month when added, an end month when sold (the record stays; the access goes)
    const addD = (q, apt, first, last, phone, email, y, m) => q('select public.add_owner(1, $1, $2, $3, $4, $5, $6, $7) as id', [apt, first, last, phone, email, y, m]).then((r) => r.rows[0].id);
    const dated = await as('c1@x.com', async (q) => { const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2026, 3); return (await q('select entry_year, entry_month, exit_year from owners where id = $1', [id])).rows[0]; });
    report(dated !== 'ERR' && dated.entry_year === 2026 && dated.entry_month === 3 && dated.exit_year === null, 'committee1', 'add_owner records the month the ownership started', '3/2026, no end', dated === 'ERR' ? dated : JSON.stringify(dated));
    for (const [what, y, m] of [['a start with no month', 2026, null], ['a year out of range', 1999, 1], ['a month out of range', 2026, 13]]) {
      const r = await as('c1@x.com', (q) => addD(q, 40, 'רן', 'בעלים', '050-40', null, y, m));
      report(r === 'ERR', 'committee1', `add_owner refuses ${what}`, 'ERR', r === 'ERR' ? r : 'ok');
    }
    const sold = await as('c1@x.com', async (q) => {
      const id = await addD(q, 41, 'שי', 'עם-מייל', '050-41', 'owner41@x.com', 2020, 5);
      await q('select public.end_owner(1, $1, 2026, 8)', [id]);
      const row = (await q('select exit_year, exit_month from owners where id = $1', [id])).rows[0];
      const access = (await q("select count(*)::int n from members where apt = 41 and role = 'apt_owner'")).rows[0].n;
      return { row, access };
    });
    report(sold !== 'ERR' && sold.row.exit_year === 2026 && sold.row.exit_month === 8 && sold.access === 1, 'committee1', 'end_owner sets the end month, keeps the record and the (period) access', '8/2026, access 1', sold === 'ERR' ? sold : JSON.stringify(sold));
    const twiceEnd = await as('c1@x.com', async (q) => { const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2020, 1); await q('select public.end_owner(1, $1, 2026, 1)', [id]); await q('select public.end_owner(1, $1, 2026, 2)', [id]); });
    report(twiceEnd === 'ERR', 'committee1', 'an ended ownership cannot be ended again', 'ERR', twiceEnd === 'ERR' ? twiceEnd : 'ok');
    const early = await as('c1@x.com', async (q) => { const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2026, 6); await q('select public.end_owner(1, $1, 2026, 5)', [id]); });
    report(early === 'ERR', 'committee1', 'an ownership cannot end before it started', 'ERR', early === 'ERR' ? early : 'ok');
    const sameMonth = await as('c1@x.com', async (q) => { const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2026, 6); await q('select public.end_owner(1, $1, 2026, 6)', [id]); return 'ok'; });
    report(sameMonth === 'ok', 'committee1', 'an ownership may end in the month it started', 'ok', sameMonth);
    const again = await as('c1@x.com', async (q) => {
      const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2015, 1); await q('select public.end_owner(1, $1, 2020, 12)', [id]);
      await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2024, 1);   // bought it back
      return (await q('select count(*)::int n, count(*) filter (where exit_year is null)::int cur from owners where apt = 40 and building_id = 1')).rows[0];
    });
    report(again !== 'ERR' && again.n === 2 && again.cur === 1, 'committee1', 'a person who sold and bought again has an ended record and a current one', '2 records, 1 current', again === 'ERR' ? again : JSON.stringify(again));
    const dup = await as('c1@x.com', async (q) => { await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2020, 1); await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2024, 1); });
    report(dup === 'ERR', 'committee1', 'a current owner cannot be added again', 'ERR', dup === 'ERR' ? dup : 'ok');
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const e = await as(email, (q) => q('select public.end_owner(1, 1, 2026, 1)'));
      report(e === 'ERR', who, 'end_owner is refused', 'ERR', e === 'ERR' ? e : 'ok');
    }

    // edit_owner: a correction in place (apartment, start, end); the owner's access follows
    const eo = (q, id, apt, ey = null, em = null, xy = null, xm = null) => q('select public.edit_owner(1, $1, $2, $3, $4, $5, $6)', [id, apt, ey, em, xy, xm]);
    const oEdit = await as('c1@x.com', async (q) => {
      const id = await addD(q, 41, 'שי', 'עם-מייל', '050-41', 'owner41@x.com', 2020, 5);
      await eo(q, id, 41, 2021, 2, 2024, 9);
      const ended = { row: (await q('select entry_year, entry_month, exit_year, exit_month from owners where id = $1', [id])).rows[0], access: (await q("select count(*)::int n from members where apt = 41 and role = 'apt_owner'")).rows[0].n };
      await eo(q, id, 40, 2021, 2);
      const moved = { apt: (await q('select apt, exit_year from owners where id = $1', [id])).rows[0], on40: (await q("select count(*)::int n from members where apt = 40 and role = 'apt_owner'")).rows[0].n, on41: (await q("select count(*)::int n from members where apt = 41 and role = 'apt_owner'")).rows[0].n };
      return { ended, moved };
    });
    report(oEdit !== 'ERR' && oEdit.ended.row.entry_year === 2021 && oEdit.ended.row.exit_month === 9 && oEdit.ended.access === 1 && oEdit.moved.apt.apt === 40 && oEdit.moved.apt.exit_year === null && oEdit.moved.on40 === 1 && oEdit.moved.on41 === 0, 'committee1', 'edit_owner changes dates, an end keeps the access, a reopened ownership moved to another apartment moves it there', 'dated, access 1, then 40 only', oEdit === 'ERR' ? oEdit : JSON.stringify(oEdit));
    for (const [what, args] of [['an end before the start', [2026, 6, 2026, 5]], ['a start with no month', [2026, null]], ['an end with no month', [2026, 1, 2026, null]], ['a month out of range', [2026, 13]]]) {
      const r = await as('c1@x.com', async (q) => { const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2020, 1); await eo(q, id, 40, ...args); });
      report(r === 'ERR', 'committee1', `edit_owner refuses ${what}`, 'ERR', r === 'ERR' ? r : 'ok');
    }
    const oNone = await as('c1@x.com', async (q) => { const id = await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2020, 1); await eo(q, id, 40); return (await q('select entry_year, exit_year from owners where id = $1', [id])).rows[0]; });
    report(oNone !== 'ERR' && oNone.entry_year === null && oNone.exit_year === null, 'committee1', 'edit_owner may clear the start (not recorded)', 'empty', oNone === 'ERR' ? oNone : JSON.stringify(oNone));
    const oDup = await as('c1@x.com', async (q) => { await addD(q, 40, 'רן', 'בעלים', '050-40', null, 2020, 1); const id = await addD(q, 41, 'רן', 'בעלים', '050-40', null, 2020, 1); await eo(q, id, 40, 2020, 1); });
    report(oDup === 'ERR', 'committee1', 'an owner cannot be moved to an apartment where they are already a current owner', 'ERR', oDup === 'ERR' ? oDup : 'ok');
    const oOther = await as('c1@x.com', (q) => eo(q, 1, 99, 2020, 1));
    report(oOther === 'ERR', 'committee1', 'edit_owner refuses an apartment that does not exist', 'ERR', oOther === 'ERR' ? oOther : 'ok');
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const e = await as(email, (q) => eo(q, 1, 40, 2020, 1));
      report(e === 'ERR', who, 'edit_owner is refused', 'ERR', e === 'ERR' ? e : 'ok');
    }
  }

  // expenses: read by whoever manages the building, never written from the app
  {
    const setup = `
      insert into expenses(building_id, y, m, d, category, descr, amount, method, note) values
        (1, 2026, 3, 5, 'חשמל', 'חשבון חשמל', 300, 'העברה', ''), (1, 2026, 4, 9, 'ניקיון', 'מנקה', 200, 'מזומן', 'x'),
        (2, 2026, 3, 7, 'מים', 'חשבון מים', 100, 'העברה', '');`;
    const as = async (email, sql) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        const r = await db.query(sql);
        return r.rows;
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const n = (r) => (r === 'ERR' ? r : r.length);
    for (const [who, email, expect] of [['committee1', 'c1@x.com', 2], ['manager12', 'm12@x.com', 3], ['super', 'super@x.com', 3], ['committee2', 'c2@x.com', 1]]) {
      const r = await as(email, 'select * from expenses');
      report(n(r) === expect, who, 'reads the expenses of the buildings they manage', expect, n(r));
    }
    for (const [who, email] of [['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await as(email, 'select * from expenses');
      report(r === 'ERR' || r.length === 0, who, 'cannot read expenses', 0, n(r));
    }
    // nobody adds, changes or deletes expenses through the app: not the committee, not the manager, not even the super user
    for (const [who, email] of [['committee1', 'c1@x.com'], ['manager12', 'm12@x.com'], ['super', 'super@x.com'], ['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['anon', null]]) {
      const ins = await as(email, "insert into expenses(building_id, y, m, d, category, descr, amount) values (1, 2026, 5, 1, 'x', 'y', 1) returning id");
      const upd = await as(email, 'update expenses set amount = 1 returning id');
      const del = await as(email, 'delete from expenses returning id');
      report([ins, upd, del].every((r) => r === 'ERR' || r.length === 0), who, 'cannot add, change or delete an expense', 'BLOCKED x3', [ins, upd, del].map(n).join('/'));
    }
  }

  // expense comment: the only thing that can change
  {
    const setup = `
      insert into expenses(building_id, y, m, d, category, descr, amount, method, note) values
        (1, 2026, 3, 5, 'חשמל', 'חשבון חשמל', 300, 'העברה', 'n1'), (2, 2026, 3, 7, 'מים', 'חשבון מים', 100, 'העברה', '');`;
    const as = async (email, sql) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return (await db.query(sql)).rows;
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const n = (r) => (r === 'ERR' ? r : r.length);
    const e1 = "building_id = 1";
    const c1 = await as('c1@x.com', `update expenses set comment = 'שולם בהעברה' where ${e1} returning comment`);
    report(c1 !== 'ERR' && c1.length === 1 && c1[0].comment === 'שולם בהעברה', 'committee1', 'writes the comment of an expense of their building', 'שולם בהעברה', c1 === 'ERR' ? c1 : c1.length);
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await as(email, `update expenses set comment = 'x' where ${e1} returning id`);
      report(r !== 'ERR' && r.length === 1, who, 'writes a comment', 1, n(r));
    }
    for (const col of ['y = 2027', 'm = 1', 'd = 1', "category = 'x'", "descr = 'x'", 'amount = 1', "method = 'x'", "note = 'x'", 'building_id = 2']) {
      for (const [who, email] of [['committee1', 'c1@x.com'], ['super', 'super@x.com']]) {
        const r = await as(email, `update expenses set ${col} where ${e1} returning id`);
        report(r === 'ERR' || r.length === 0, who, `cannot change an imported field (${col.split(' ')[0]})`, 'BLOCKED', n(r));
      }
    }
    const both = await as('c1@x.com', `update expenses set comment = 'x', amount = 1 where ${e1} returning id`);
    report(both === 'ERR', 'committee1', 'a comment change cannot carry an imported field along', 'ERR', n(both));
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await as(email, `update expenses set comment = 'x' where ${e1} returning id`);
      report(r === 'ERR' || r.length === 0, who, 'cannot comment on an expense of building 1', 'BLOCKED', n(r));
    }
    // even with full database rights (the SQL editor) an imported field cannot be changed by accident
    await db.exec('begin');
    let editorBlocked = false; let editorComment = false;
    try { await db.exec(setup); try { await db.exec('update expenses set amount = 999'); } catch (e) { editorBlocked = true; } finally { await db.exec('rollback'); } } catch (e) { await db.exec('rollback'); }
    await db.exec('begin');
    try { await db.exec(setup); await db.exec("update expenses set comment = 'ok'"); editorComment = (await db.query("select count(*)::int n from expenses where comment = 'ok'")).rows[0].n === 2; } finally { await db.exec('rollback'); }
    report(editorBlocked && editorComment, 'sql', 'the SQL editor can write comments but not the imported fields', 'locked', `${editorBlocked}/${editorComment}`);
    const colDefault = (await db.query("select column_default, is_nullable from information_schema.columns where table_name = 'expenses' and column_name = 'comment'")).rows[0];
    report(colDefault && colDefault.is_nullable === 'NO' && /''/.test(colDefault.column_default), 'sql', 'the comment column exists and is empty by default', "''", colDefault ? colDefault.column_default : 'none');
  }

  // debits of the bank report become expenses (save_import with expense items)
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,60);
      insert into residents(building_id, key, apt, entry_year, entry_month) values (1,'60-a',60,2026,1);
      insert into tariffs(building_id, year, month, apt, amount) values (1,2026,null,null,570);
      insert into expenses(building_id, y, m, d, category, descr, amount, method, note) values (1, 2026, 1, 3, 'חשמל', 'מהאקסל', 100, 'העברה', '');`;
    const as = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const J = (o) => JSON.stringify(o);
    const save = (q, items) => q('select public.save_import(1, $1::jsonb) as r', [J(items)]).then((r) => r.rows[0].r);
    const ex = (key, date, amount, desc, extra = {}) => ({ key, refKey: `2026|${key}`, ref: key, date, amount, desc, expense: true, ...extra });

    const r1 = await as('c1@x.com', async (q) => {
      const first = await save(q, [ex('d1', '2026-02-14', 250.5, 'חשבון חשמל חברת חשמל')]);
      const row = (await q("select y, m, d, category, descr, amount::float amount, method, note, comment, source, tx_key from expenses where tx_key = 'd1'")).rows[0];
      const seen = (await q("select value from meta where building_id = 1 and name = 'bankSeen'")).rows[0].value;
      const again = await save(q, [ex('d1', '2026-02-14', 250.5, 'חשבון חשמל חברת חשמל')]);
      const sameRef = await save(q, [ex('d1-other-key', '2026-02-14', 250.5, 'x', { refKey: '2026|d1' })]);
      const total = (await q("select count(*)::int n from expenses where source = 'bank'")).rows[0].n;
      const workbook = (await q("select source, tx_key from expenses where descr = 'מהאקסל'")).rows[0];
      return { first, row, seen, again, sameRef, total, workbook };
    });
    report(r1 !== 'ERR' && r1.first.expenses === 1 && r1.first.added === 0, 'committee1', 'a debit is saved as an expense', 'expenses 1', r1 === 'ERR' ? r1 : J(r1.first));
    report(r1 !== 'ERR' && r1.row.y === 2026 && r1.row.m === 2 && r1.row.d === 14 && r1.row.amount === 250.5 && r1.row.descr === 'חשבון חשמל חברת חשמל' && r1.row.method === 'העברה בנקאית' && r1.row.source === 'bank', 'committee1', 'it keeps the date, a positive amount and the bank description, with source bank', 'ok', r1 === 'ERR' ? r1 : J(r1.row));
    report(r1 !== 'ERR' && r1.row.category === '' && r1.row.comment === '' && r1.row.note === '', 'committee1', 'category, comment and note start empty', "''", r1 === 'ERR' ? r1 : J([r1.row.category, r1.row.comment, r1.row.note]));
    report(r1 !== 'ERR' && r1.seen.d1 === true, 'committee1', 'the bank row is marked as seen for the next import', 'seen', r1 === 'ERR' ? r1 : J(r1.seen));
    report(r1 !== 'ERR' && r1.again.expenses === 0 && r1.sameRef.expenses === 0 && r1.total === 1, 'committee1', 'saving the same debit twice, or one with the same reference, adds nothing', '0/0, 1 row', r1 === 'ERR' ? r1 : J([r1.again, r1.sameRef, r1.total]));
    report(r1 !== 'ERR' && r1.workbook.source === 'workbook' && r1.workbook.tx_key === null, 'sql', 'rows that were already there are workbook rows', 'workbook', r1 === 'ERR' ? r1 : J(r1.workbook));

    const mixed = await as('c1@x.com', (q) => save(q, [
      { key: 'c1', refKey: '2026|c1', ref: 'c1', date: '2026-02-03', amount: 570, desc: 'העברה דירה 60', apt: 60, allocations: [{ y: 2026, m: 2, amount: 570 }] },
      { key: 'c2', refKey: '2026|c2', ref: 'c2', date: '2026-02-04', amount: 50, desc: 'העברה אלמוני' },
      ex('d2', '2026-02-05', 80, 'עמלה'), ex('d3', '2026-02-06', 90, 'ארנונה')]));
    report(mixed !== 'ERR' && mixed.added === 1 && mixed.pending === 1 && mixed.expenses === 2, 'committee1', 'credits, a waiting credit and debits are saved in one go', '1/1/2', mixed === 'ERR' ? mixed : J(mixed));
    const atomic = await as('c1@x.com', async (q) => {
      await q('savepoint s1');
      let failed = false;
      try { await save(q, [ex('d4', '2026-02-05', 10, 'ok'), ex('d5', '2026-02-05', -5, 'bad')]); } catch (e) { failed = true; }
      await q('rollback to savepoint s1');
      return { failed, n: (await q("select count(*)::int n from expenses where tx_key in ('d4','d5')")).rows[0].n };
    });
    report(atomic !== 'ERR' && atomic.failed && atomic.n === 0, 'committee1', 'a bad debit stops the whole save, nothing is kept', 'failed, 0', atomic === 'ERR' ? atomic : J(atomic));
    // the saved expense is locked like every imported expense
    for (const [what, sql] of [['amount', 'amount = 1'], ['source', "source = 'workbook'"], ['tx_key', "tx_key = 'zzz'"], ['category', "category = 'x'"]]) {
      const r = await as('c1@x.com', async (q) => { await save(q, [ex('d6', '2026-02-05', 10, 'x')]); return q(`update expenses set ${sql} where tx_key = 'd6' returning id`); });
      report(r === 'ERR' || r.rows.length === 0, 'committee1', `a bank expense cannot be changed (${what})`, 'BLOCKED', r === 'ERR' ? r : r.rows.length);
    }
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await as(email, (q) => save(q, [ex('d7', '2026-02-05', 10, 'x')]));
      report(r !== 'ERR' && r.expenses === 1, who, 'saves debits as expenses', 1, r === 'ERR' ? r : r.expenses);
    }
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await as(email, (q) => save(q, [ex('d8', '2026-02-05', 10, 'x')]));
      report(r === 'ERR', who, 'cannot save an expense', 'ERR', r === 'ERR' ? r : 'ok');
    }
  }

  // every row of an uploaded bank file is kept (record_bank_rows) and readable only by whoever manages the building
  {
    const setup = `
      insert into apartments(building_id, apt) values (1,61);
      insert into bank_transactions(building_id, tx_key, tx_date, descr, amount) values (2, 'other-building', '2026-01-02', 'x', 5);
      update buildings set bank_account = '0111222333' where id = 1;`;
    const as = async (email, fn) => {
      await db.exec('begin');
      try {
        await db.exec(setup);
        if (email) await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ email })}', true)`);
        await db.exec(`set local role ${email === null ? 'anon' : 'authenticated'}`);
        return await fn((sql, params) => db.query(sql, params));
      } catch (e) { if (process.env.DBG) console.log('DBG', e.message); return 'ERR'; } finally { await db.exec('rollback'); }
    };
    const J = (o) => JSON.stringify(o);
    const row = (key, date, amount, extra = {}) => ({ key, date, valueDate: date, desc: 'העברה מדוגמה', amount, balance: 1234.56, ref: '988', fee: 'ערוץ ישיר', channel: 'יזום מחשב', raw: [date, date, 'העברה מדוגמה', amount, 1234.56, '988      ', 'ערוץ ישיר', 'יזום מחשב'], ...extra });
    const rec = (q, rows, acct = '111-222333') => q('select public.record_bank_rows(1, $1::jsonb, $2) as n', [J(rows), acct]).then((r) => r.rows[0].n);
    // the account in the file must be the building's account (digits only, leading zeros ignored)
    for (const [what, acct] of [['another account', '0123456789'], ['no account', null], ['an empty account', '']]) {
      const r = await as('c1@x.com', async (q) => { const n = await rec(q, [row('ka', '2026-10-28', 5)], acct); return n; });
      report(r === 'ERR', 'committee1', `rows from a file with ${what} are not kept`, 'ERR', r === 'ERR' ? r : 'kept');
    }
    {
      const r = await as('c1@x.com', async (q) => { await rec(q, [row('kb', '2026-10-28', 5)], '0111222333'); return (await q("select count(*)::int n from bank_transactions where tx_key = 'kb'")).rows[0].n; });
      report(r === 1, 'committee1', 'a file of the building account is kept (leading zeros and dashes do not matter)', 1, r);
      const u = await as('super@x.com', async (q) => (await q("select public.record_bank_rows(2, $1::jsonb, '0111222333') as n", [J([row('kc', '2026-10-28', 5)])])).rows[0].n);
      report(u === 'ERR', 'super', 'rows are not kept while the building has no bank account', 'ERR', u === 'ERR' ? u : 'kept');
      const s1 = await as('c1@x.com', async (q) => (await q("select public.set_bank_account(1, ' 0111222333 ')")).rows.length);
      report(s1 === 'ERR', 'committee1', 'the bank account is set by the building account setter only while unset (already set here, not super)', 'ERR', s1 === 'ERR' ? s1 : 'changed');
      const s2 = await as('super@x.com', async (q) => { await q('select public.set_bank_account(1, $1)', ['111-222']); return (await q('select bank_account from buildings where id = 1')).rows[0].bank_account; });
      report(s2 === '111-222', 'super', 'the super user may change the bank account', '111-222', s2);
      const s3 = await as('c2@x.com', async (q) => { await q("select public.set_bank_account(1, '5')"); return 'ok'; });
      report(s3 === 'ERR', 'committee2', 'cannot set the bank account of another building', 'ERR', s3);
    }

    const r1 = await as('c1@x.com', async (q) => {
      const first = await rec(q, [row('k1', '2026-10-28', 1710), row('k2', '2026-10-29', -49.15)]);
      const again = await rec(q, [row('k1', '2026-10-28', 1710, { desc: 'changed' }), row('k3', '2026-10-30', 570)]);
      const rows = (await q("select tx_key, tx_date::text d, value_date::text vd, descr, amount::float amount, balance::float balance, ref, fee, channel, raw, uploaded_by from bank_transactions where building_id = 1 order by tx_key")).rows;
      return { first, again, rows };
    });
    report(r1 !== 'ERR' && r1.first === 2 && r1.again === 1 && r1.rows.length === 3, 'committee1', 'uploaded rows are kept; a row already kept is not added twice', '2, 1, 3 rows', r1 === 'ERR' ? r1 : J([r1.first, r1.again, r1.rows.length]));
    const k1 = r1 !== 'ERR' && r1.rows.find((x) => x.tx_key === 'k1');
    report(r1 !== 'ERR' && k1 && k1.d === '2026-10-28' && k1.vd === '2026-10-28' && k1.amount === 1710 && k1.balance === 1234.56 && k1.ref === '988' && k1.fee === 'ערוץ ישיר' && k1.channel === 'יזום מחשב' && k1.descr === 'העברה מדוגמה', 'committee1', 'all the original columns are stored, and a repeated row keeps its first values', 'ok', r1 === 'ERR' ? r1 : J(k1));
    report(r1 !== 'ERR' && k1 && Array.isArray(k1.raw) && k1.raw.length === 8 && k1.uploaded_by === 'c1@x.com', 'committee1', 'the whole row (raw) and who uploaded it are stored', 'ok', r1 === 'ERR' ? r1 : J([k1 && k1.raw, k1 && k1.uploaded_by]));
    const neg = r1 !== 'ERR' && r1.rows.find((x) => x.tx_key === 'k2');
    report(r1 !== 'ERR' && neg && neg.amount === -49.15, 'committee1', 'a debit is stored with its negative amount', -49.15, r1 === 'ERR' ? r1 : neg && neg.amount);
    for (const [who, email] of [['manager12', 'm12@x.com'], ['super', 'super@x.com']]) {
      const r = await as(email, (q) => rec(q, [row('km', '2026-10-28', 5)]));
      report(r === 1, who, 'keeps uploaded rows', 1, r);
    }
    for (const [who, email] of [['committee2', 'c2@x.com'], ['tenant8', 't8@x.com'], ['aptOwner8', 'ao8@x.com'], ['stranger', 'nobody@x.com'], ['anon', null]]) {
      const r = await as(email, (q) => rec(q, [row('kx', '2026-10-28', 5)]));
      report(r === 'ERR', who, 'cannot keep rows in this building', 'ERR', r === 'ERR' ? r : 'ok');
    }
    const bad = await as('c1@x.com', async (q) => { try { await rec(q, [{ key: 'z', date: '2026-01-01' }]); return 'saved'; } catch (e) { return 'refused'; } });
    report(bad === 'refused', 'committee1', 'a row without an amount is refused', 'refused', bad);
    // reading
    for (const [who, email, want] of [['committee1', 'c1@x.com', 1], ['manager12', 'm12@x.com', 1], ['super', 'super@x.com', 2], ['committee2', 'c2@x.com', 1], ['tenant8', 't8@x.com', 0], ['aptOwner8', 'ao8@x.com', 0], ['stranger', 'nobody@x.com', 0], ['anon', null, 0]]) {
      const r = await as(email, async (q) => { if (['committee1', 'manager12', 'super'].includes(who)) await rec(q, [row('rd', '2026-10-28', 1)]); return q('select count(*)::int n from bank_transactions'); });
      const n = r === 'ERR' ? 0 : r.rows[0].n;
      if (who === 'committee1' || who === 'manager12') report(n >= want, who, 'reads the bank rows of their building', `>= ${want}`, n);
      else if (who === 'super') report(n >= 2, who, 'reads the bank rows of every building', '>= 2', n);
      else if (who === 'committee2') report(n === 1, who, 'reads only the rows of their own building', 1, n);
      else report(n === 0, who, 'reads no bank rows', 0, n);
    }
    // nobody changes or deletes a kept row through the app
    for (const [what, sql] of [['insert', "insert into bank_transactions(building_id, tx_key, tx_date, amount) values (1,'zz','2026-01-01',1)"], ['update', "update bank_transactions set amount = 1 where tx_key = 'other-building' or building_id = 1"], ['delete', 'delete from bank_transactions'], ['truncate', 'truncate bank_transactions']]) {
      for (const [who, email] of [['committee1', 'c1@x.com'], ['super', 'super@x.com']]) {
        const r = await as(email, async (q) => { await rec(q, [row('lock', '2026-10-28', 7)]); return q(`${sql} returning 1`.replace(' returning 1', what === 'truncate' ? '' : ' returning 1')); });
        report(r === 'ERR' || (r.rows && r.rows.length === 0), who, `cannot ${what} bank rows directly`, 'BLOCKED', r === 'ERR' ? r : r.rows && r.rows.length);
      }
    }
  }

  // no table privilege beyond reading and writing rows is left for the app's roles
  {
    const extra = (await db.query("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')")).rows;
    report(extra.length === 0, 'sql', 'logged-in and anonymous users hold no TRUNCATE, TRIGGER or REFERENCES on any table', 0, extra.length);
    // the privileges are explicitly handed out in a database where they are the default, then taken away by the schema
    const d2 = await makeDb('create table public.t_extra (id int);');
    await d2.exec('grant all on public.t_extra to authenticated;');
    await d2.exec(schemaSql);
    const left = (await d2.query("select privilege_type from information_schema.role_table_grants where table_name = 't_extra' and grantee = 'authenticated' and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')")).rows.length;
    report(left === 0, 'sql', 'a table that was granted everything loses TRUNCATE, TRIGGER and REFERENCES when the schema runs', 0, left);
  }

  console.log(bad ? `\n${bad} of ${n} FAILED` : `\nall ${n} passed`);
  process.exit(bad ? 1 : 0);
}
