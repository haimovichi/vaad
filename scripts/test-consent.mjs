// agreement to the terms and the privacy policy: a person records only their own, once per version, and cannot change or remove it
import fs from 'fs';
import { makeDb, loadFixture } from './test-rls.mjs';
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const db = await makeDb(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await loadFixture(db);
const as = async (email, sql) => {
  await db.exec("select set_config('request.jwt.claims', '" + JSON.stringify({ email }) + "', false)"); await db.exec('set role authenticated');
  try { return (await db.query(sql)).rows; } catch (e) { return 'ERR'; } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};
const n = async (email) => { const r = await as(email, 'select email from consents order by email'); return Array.isArray(r) ? r.map((x) => x.email) : r; };

check('a person records their own agreement', await as('t8@x.com', "insert into consents(email, version) values ('t8@x.com', 1) returning version"), [{ version: 1 }]);
check('not someone else\'s', await as('t8@x.com', "insert into consents(email, version) values ('c1@x.com', 1)"), 'ERR');
check('the same version twice is refused (once is enough)', await as('t8@x.com', "insert into consents(email, version) values ('t8@x.com', 1)"), 'ERR');
check('a new version is a new row', await as('t8@x.com', "insert into consents(email, version) values ('t8@x.com', 2) returning version"), [{ version: 2 }]);
check('each person reads only their own', await n('t8@x.com'), ['t8@x.com', 't8@x.com']);
check('another person sees none of it', await n('c1@x.com'), []);
check('the super user reads them all', await n('super@x.com'), ['t8@x.com', 't8@x.com']);
check('an agreement cannot be changed', await as('t8@x.com', "update consents set version = 9 where email = 't8@x.com' returning 1"), 'ERR');
check('nor removed', await as('t8@x.com', "delete from consents where email = 't8@x.com' returning 1"), 'ERR');
await db.exec('set role anon');
check('a visitor cannot read them', await db.query('select * from consents').then(() => 'ran', () => 'ERR'), 'ERR');
await db.exec('reset role');
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
