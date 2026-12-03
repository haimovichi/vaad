// Application operations, shared by the browser app. `store` persists changes (Supabase in production,
// in-memory in demo mode). `perms` only decides what the UI offers; the database enforces the same rules for real:
//   perms = { manage, isSuper, isManager, grantable: [roles this person may give out] }
const calc = require('./calc');
const { parseBank, parseBankAccount, sameAccount, currentBalance, bankStatus, chequeCancellations } = require('./bank');
const { payerKey } = require('./match');
const { plan: planImport, cashFor } = require('./reconcile');
const { snapshot } = require('./snapshot');

const DENIED = 'אין לך הרשאה לבצע פעולה זו';
const ROLES = ['committee', 'tenant', 'apt_owner'];

// A store that only changes a copy of the data (the same rules as the real store, nothing persisted): used to try a list of steps
// before doing any of them, so that a step that fails leaves everything as it was.
function dryStore(d) {
  let n = 1e9; const find = (key) => d.residents.find((r) => r.key === key); const owner = (id) => d.owners.find((o) => String(o.id) === String(id));
  return {
    load: async () => d, saveSnapshot: async () => {}, syncLogin: async () => {}, updateUser: async () => ({}), editPerson: async () => {},
    addTenancy: async (t) => { const key = `${t.apt}-${t.last || 'x'}-dry${n++}`; d.residents.push({ key, apt: t.apt, first: t.first, last: t.last, first2: '', last2: '', phone1: t.phone, phone2: '', role: t.role, status: t.exitYear ? 'עזב' : 'פעיל', entryYear: t.entryYear, entryMonth: t.entryMonth, exitYear: t.exitYear, exitMonth: t.exitMonth, userId: t.userId || null, user2Id: null }); return key; },
    endTenancy: async (key, y, m) => { const r = find(key); r.status = 'עזב'; r.exitYear = y; r.exitMonth = m; },
    editTenancy: async (key, t) => { Object.assign(find(key), { apt: t.apt, role: t.role, entryYear: t.entryYear, entryMonth: t.entryMonth, exitYear: t.exitYear, exitMonth: t.exitMonth, status: t.exitYear ? 'עזב' : 'פעיל' }); },
    removeTenancy: async (key) => { d.residents = d.residents.filter((r) => r.key !== key); },
    addOwner: async (o) => {
      if (d.owners.some((x) => x.apt === o.apt && !x.exitYear && (o.userId ? x.userId === o.userId : x.first === o.first && x.last === o.last))) throw new Error('האדם הזה כבר רשום כבעל הדירה');
      const row = { id: n++, apt: o.apt, userId: o.userId || null, first: o.first, last: o.last, phone: o.phone, entryYear: o.entryYear ?? null, entryMonth: o.entryMonth ?? null, exitYear: null, exitMonth: null }; d.owners.push(row); return row.id;
    },
    endOwner: async (id, y, m) => { const o = owner(id); o.exitYear = y; o.exitMonth = m; },
    editOwner: async (id, o) => { Object.assign(owner(id), { apt: o.apt, entryYear: o.entryYear, entryMonth: o.entryMonth, exitYear: o.exitYear, exitMonth: o.exitMonth }); },
    removeOwner: async (id) => { d.owners = d.owners.filter((o) => String(o.id) !== String(id)); },
    addUser: async (u) => ({ id: n++, ...u }),
    addMember: async (m) => ({ id: n++, ...m }), deleteMember: async () => {},
    addManager: async (e) => ({ email: e, buildings: [] }), addManagerBuilding: async () => {}, removeManagerBuilding: async () => {},
    addHouseholdMember: async (key, p) => {
      const r = find(key); if (!r) throw new Error('לא נמצא');
      if (p.userId && [r.userId, r.user2Id, ...(r.others || []).map((x) => x.userId)].includes(p.userId)) throw new Error('האדם הזה כבר רשום בדירה');
      (r.others = r.others || []).push({ userId: p.userId || null, first: p.first, last: p.last, phone: p.phone });
    },
  };
}

// The store methods that change something and take part in one save of a person. During a batch they are written down, in order, while
// the same steps run on a copy of the data (which checks them and gives the later steps the state the earlier ones leave); reads go to
// the real store. The list is then done in one go by store.applyOps (one transaction in the database).
const RECORDED = ['updateUser', 'editPerson', 'addUser', 'syncLogin', 'addTenancy', 'endTenancy', 'editTenancy', 'removeTenancy', 'addOwner', 'endOwner', 'editOwner', 'removeOwner',
  'addHouseholdMember', 'addMember', 'deleteMember', 'addManager', 'addManagerBuilding', 'removeManagerBuilding'];
function recordingStore(d, real, ops) {
  const dry = dryStore(d);
  return new Proxy({}, {
    get: (_, k) => {
      if (RECORDED.includes(k)) return async (...args) => { ops.push({ op: k, args: JSON.parse(JSON.stringify(args)) }); return dry[k] ? dry[k](...args) : undefined; };
      return k in dry ? dry[k] : real[k];
    },
  });
}

function createService(db, store, perms) {
  const need = () => { if (!perms.manage) throw new Error(DENIED); };
  const needSuper = () => { if (!perms.isSuper) throw new Error(DENIED); };
  const needCreate = () => { if (!perms.isSuper) throw new Error(DENIED); };   // only the super user creates buildings
  const needPlatform = () => { if (!perms.isSuper && !perms.isManager) throw new Error(DENIED); };
  const canGrant = (role) => { if (!(perms.grantable || []).includes(role)) throw new Error(DENIED); };
  const fail = (m) => { throw new Error(m); };
  const email = (v) => {
    const e = String(v || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(e)) fail('כתובת אימייל לא תקינה');
    return e;
  };
  // an Israeli phone number, stored one way (050-1234567, 02-1234567) so the same person is never two people; empty is fine
  const phone = (v) => {
    let d = String(v || '').replace(/[\s\-().]/g, '');
    if (!d) return '';
    d = d.replace(/^\+?9720?/, '0');
    if (!/^0\d{8,9}$/.test(d)) fail('מספר טלפון לא תקין: 9 או 10 ספרות שמתחילות ב-0, למשל 050-1234567');
    const area = d.length === 10 ? 3 : 2;
    return d.slice(0, area) + '-' + d.slice(area);
  };
  const aptRule = (role, apt) => {
    const a = apt === '' || apt === null || apt === undefined ? null : +apt;
    if (role === 'apt_owner' && !a) fail('בעל דירה חייב מספר דירה');
    if (role === 'committee') return null;
    return a;
  };
  async function memberRow(id) {
    const row = (await store.listMembers()).find((x) => String(x.id) === String(id));
    if (!row) fail('לא נמצא');
    return row;
  }

  const hasOwnerPayments = (id) => (db.ownerPayments || []).some((p) => String(p.collectionId) === String(id));
  async function refreshSnapshot() {
    const data = snapshot(db);
    await store.saveSnapshot(data);
    return data;
  }

  let loaded = null;   // the bank file under review: parsed, not stored until the user saves
  const routes = {
    // the residents' saved board is rebuilt on writes only: when a manager opens the app in a later month, or after the
    // day the month became due, rebuild it
    'POST /api/snapshot/renew': async () => {
      need();
      const saved = await store.getBoard(); const cur = calc.fromMi(calc.nowMi());
      if (saved && saved.now && saved.now.y === cur.y && saved.now.m === cur.m && saved.late === calc.isLate()) return { renewed: false };
      await refreshSnapshot();
      return { renewed: true };
    },
    'GET /api/grid': async (q) => {
      need();
      const year = +q.get('year') || new Date().getFullYear();
      const years = []; for (let y = calc.fromMi(calc.startOf(db)).y; y <= new Date().getFullYear(); y++) years.push(y);
      return { year, years, now: calc.fromMi(calc.nowMi()), rows: calc.grid(db, year) };
    },
    'GET /api/cell': async (q) => {
      need();
      const key = q.get('key'); const y = +q.get('y'); const m = +q.get('m');
      const ts = calc.tenancies(db); const t = ts.find((x) => x.key === key);
      if (!t) fail('לא נמצא');
      const payments = db.payments.filter((p) => (ts.find((x) => x.key === p.key) || calc.tenancyAt(ts, p.apt, calc.mi(p.y, p.m))) === t);
      return { due: calc.tenantDue(db, t, calc.mi(y, m)), apt: t.apt, payments };
    },
    'GET /api/expenses': async () => { need(); return db.expenses; },
    // the comment is the only thing about an expense that can change; the rest is imported and locked
    'PUT /api/expense': async (q, b) => {
      need();
      const e = db.expenses.find((x) => String(x.id) === String(b.id));
      if (!e) fail('לא נמצא');
      const comment = String(b.comment || '').trim();
      await store.setExpenseComment(e.id, comment);
      e.comment = comment;
      return e;
    },
    'GET /api/tariffs': async () => { need(); return db.tariffs; },
    // a monthly rate: the base (no apartment) or an apartment's own, from (year, fromMonth) until the next one;
    // reset = the apartment goes back to the base. Setting one that exists (same apartment and month) changes it.
    'POST /api/tariff': async (q, b) => {
      need();
      const blank = (v) => v === '' || v === null || v === undefined;
      const year = Number(b.year);
      const apt = blank(b.apt) ? null : Number(b.apt);
      const fromMonth = blank(b.fromMonth) ? 1 : Number(b.fromMonth);
      const reset = apt !== null && !!b.reset;
      const amount = reset ? null : Number(b.amount);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) fail('שנה לא תקינה');
      if (!(Number.isInteger(fromMonth) && fromMonth >= 1 && fromMonth <= 12)) fail('חודש לא תקין');
      if (apt !== null && !db.apartments.some((a) => a.apt === apt)) fail('אין דירה כזו בבניין');
      if (!reset && (blank(b.amount) || !Number.isFinite(amount))) fail('סכום חסר');
      if (!reset && amount < 0) fail('תעריף לא יכול להיות שלילי');
      const row = { year, month: null, apt, fromMonth, amount, note: String(b.note || '').trim() };
      const old = db.tariffs.find((t) => t.year === year && (t.apt || null) === apt && (t.fromMonth || 1) === fromMonth);
      if (old) { await store.updateTariff(old.id, row); Object.assign(old, row); await refreshSnapshot(); return old; }
      const saved = await store.addTariff(row);
      db.tariffs.push(saved);
      await refreshSnapshot();
      return saved;
    },
    // special collections: a one-off amount per apartment in a month, from every apartment (apts null) or the listed ones
    'GET /api/collections': async () => { need(); return db.collections || []; },
    'POST /api/collection': async (q, b) => {
      need();
      const y = Number(b.y); const m = Number(b.m); const amount = Number(b.amount); const reason = String(b.reason || '').trim();
      if (!reason) fail('כתבו על מה הגבייה');
      if (!Number.isInteger(y) || y < 2000 || y > 2100) fail('שנה לא תקינה');
      if (!(Number.isInteger(m) && m >= 1 && m <= 12)) fail('חודש לא תקין');
      if (!(Number.isFinite(amount) && amount > 0)) fail('הסכום לדירה חייב להיות גדול מאפס');
      let apts = null;
      if (b.apts !== null && b.apts !== undefined) {
        apts = [...new Set([].concat(b.apts).map(Number))].sort((a, c) => a - c);
        if (!apts.length) fail('בחרו לפחות דירה אחת');
        if (apts.some((a) => !db.apartments.some((x) => x.apt === a))) fail('אין דירה כזו בבניין');
      }
      const row = { y, m, amount, reason, apts, payer: b.payer === 'owner' ? 'owner' : 'resident' };
      db.collections = db.collections || [];
      if (b.id) {
        const old = db.collections.find((c) => String(c.id) === String(b.id));
        if (!old) fail('לא נמצא');
        if (hasOwnerPayments(old.id)) {
          const same = y === old.y && m === old.m && row.payer === old.payer && JSON.stringify(apts) === JSON.stringify(old.apts);
          if (!same || amount < old.amount) fail('לגבייה הזו יש תשלומי בעלים: אפשר לשנות רק את הנוסח או להגדיל את הסכום. כדי לשנות יותר, מחקו קודם את התשלומים.');
        }
        await store.updateCollection(old.id, row); Object.assign(old, row); await refreshSnapshot(); return old;
      }
      const saved = await store.addCollection(row);
      db.collections.push(saved);
      await refreshSnapshot();
      return saved;
    },
    'DELETE /api/collection': async (q, b, id) => {
      need();
      const i = (db.collections || []).findIndex((c) => String(c.id) === String(id));
      if (i < 0) fail('לא נמצא');
      if (hasOwnerPayments(db.collections[i].id)) fail('לגבייה הזו יש תשלומי בעלים. מחקו אותם קודם.');
      await store.deleteCollection(db.collections[i].id);
      db.collections.splice(i, 1);
      await refreshSnapshot();
      return { ok: true };
    },
    'DELETE /api/tariff': async (q, b, id) => {
      need();
      const i = db.tariffs.findIndex((t) => String(t.id) === String(id));
      if (i < 0) fail('לא נמצא');
      await store.deleteTariff(db.tariffs[i].id);
      db.tariffs.splice(i, 1);
      await refreshSnapshot();
      return { ok: true };
    },
    // floor, rooms and area of an existing apartment (its number never changes: payments and people point at it)
    'PUT /api/apartment': async (q, b) => {
      need();
      const apt = Number(b.apt);
      const cur = db.apartments.find((a) => a.apt === apt);
      if (!cur) fail('דירה לא נמצאה');
      const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
      const a = { apt, floor: String(b.floor || '').trim(), rooms: num(b.rooms), sqm: num(b.sqm) };
      if ((a.rooms !== null && !(Number.isInteger(a.rooms) && a.rooms > 0)) || (a.sqm !== null && !(Number.isInteger(a.sqm) && a.sqm > 0))) fail('חדרים ושטח חייבים להיות מספרים שלמים חיוביים');
      await store.updateApartment(a);
      Object.assign(cur, a);
      await refreshSnapshot();
      return cur;
    },
    'POST /api/apartment': async (q, b) => {
      need();
      const apt = Number(b.apt);
      if (!Number.isInteger(apt) || apt < 1) fail('מספר דירה לא תקין');
      if (db.apartments.some((a) => a.apt === apt)) fail(`דירה ${apt} כבר קיימת בבניין`);
      const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
      const a = { apt, floor: String(b.floor || '').trim(), rooms: num(b.rooms), sqm: num(b.sqm) };
      if ((a.rooms !== null && !(a.rooms > 0)) || (a.sqm !== null && !(a.sqm > 0))) fail('חדרים ושטח חייבים להיות מספרים חיוביים');
      await store.addApartment(a);
      db.apartments.push(a); db.apartments.sort((x, y) => x.apt - y.apt);
      await refreshSnapshot();
      return a;
    },
    'GET /api/apartments': async () => { need(); return { apartments: db.apartments, residents: db.residents, owners: db.owners }; },
    'PUT /api/resident': async (q, b) => {
      need();
      const r = db.residents[b.index];
      if (!r) fail('לא נמצא');
      // the staff of the building may change the first person's name and phone (the database allows it for people tied
      // only to buildings they manage); a second person and bank accounts belong to the super user
      const own = ['first', 'last', 'phone1']; const superOnly = ['first2', 'last2', 'phone2', 'account'];
      if (superOnly.some((k) => k in b.patch)) needSuper();
      const before = { ...r };
      for (const k of [...own, ...superOnly, 'status']) if (k in b.patch) r[k] = k.startsWith('phone') ? phone(b.patch[k]) : String(b.patch[k]);
      try {
        if (!perms.isSuper && own.some((k) => k in b.patch)) await store.editPerson(r.userId, r.first, r.last, r.phone1);
        else await store.updateResident(r);
      } catch (e) { Object.assign(r, before); throw e; }
      return r;
    },
    // a new tenancy: the person is created or reused by the server; the dates of an apartment's tenancies must not overlap
    'POST /api/tenancy': async (q, b) => {
      need();
      const apt = Number(b.apt);
      if (!db.apartments.some((a) => a.apt === apt)) fail('בחרו דירה');
      const last = String(b.last || '').trim(); const uid = b.userId ? Number(b.userId) : null;
      if (!last && !uid) fail('שם משפחה חסר');
      const mail = String(b.email || '').trim(); if (mail) { email(mail); canGrant('tenant'); }
      if (!['בעלים', 'שוכר'].includes(b.role)) fail('בחרו אם הדייר בעלים או שוכר');
      const ey = Number(b.entryYear); const em = Number(b.entryMonth);
      if (!Number.isInteger(ey) || ey < 2000 || ey > 2100 || !Number.isInteger(em) || em < 1 || em > 12) fail('חודש כניסה לא תקין');
      const hasExit = (b.exitYear !== '' && b.exitYear != null) || (b.exitMonth !== '' && b.exitMonth != null);
      const xy = hasExit ? Number(b.exitYear) : null; const xm = hasExit ? Number(b.exitMonth) : null;
      if (hasExit && (!Number.isInteger(xy) || !Number.isInteger(xm) || xm < 1 || xm > 12)) fail('חודש יציאה לא תקין');
      const from = calc.mi(ey, em); const to = hasExit ? calc.mi(xy, xm) : Infinity;
      if (to < from) fail('חודש היציאה קודם לחודש הכניסה');
      // endPrevious: the current tenants moved out the month before the new ones came in
      const prev = b.endPrevious ? calc.tenancies(db).find((t) => t.apt === apt && t.to === Infinity) : null;
      if (prev && from - 1 < prev.from) fail('חודש הכניסה חייב להיות אחרי חודש הכניסה של הדיירים הנוכחיים');
      if (calc.tenancies(db).some((t) => t.apt === apt && !(prev && t.key === prev.key) && from <= t.to && t.from <= to)) fail('התאריכים חופפים לדיירות אחרת בדירה. סיימו קודם את הדיירות הקודמת.');
      if (prev) { const x = calc.fromMi(from - 1); await store.endTenancy(prev.key, x.y, x.m); }
      const key = await store.addTenancy({ apt, first: String(b.first || '').trim(), last, phone: phone(b.phone), email: mail.toLowerCase(), userId: uid, role: b.role, entryYear: ey, entryMonth: em, exitYear: xy, exitMonth: xm });
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { key };
    },
    // one more person in the household of an apartment's current tenancy (a couple, a family, flatmates): same tenancy, same payments
    'POST /api/household': async (q, b) => {
      need();
      const apt = Number(b.apt);
      const cur = db.residents.find((r) => r.apt === apt && r.status !== 'עזב');
      if (!cur) fail('אין דיירות פעילה בדירה. הוסיפו דייר חדש עם חודש כניסה.');
      const uid = b.userId ? Number(b.userId) : null;
      if (!String(b.last || '').trim() && !uid) fail('שם משפחה חסר');
      const mail = String(b.email || '').trim(); if (mail) { email(mail); canGrant('tenant'); }
      try { await store.addHouseholdMember(cur.key, { first: String(b.first || '').trim(), last: String(b.last || '').trim(), phone: phone(b.phone), email: mail.toLowerCase(), userId: uid }); } catch (e) { fail(e.message); }
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { key: cur.key };
    },
    'POST /api/household/remove': async (q, b) => {
      need();
      const r = db.residents.find((x) => x.key === b.key);
      if (!r) fail('לא נמצא');
      try { await store.removeHouseholdMember(r.key, Number(b.userId)); } catch (e) { fail(e.message); }
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    // a person's name and phone (the building's staff; the database refuses people who are also tied to another building)
    'PUT /api/person': async (q, b) => {
      need();
      const first = String(b.first || '').trim(); const last = String(b.last || '').trim();
      if (!last) fail('שם משפחה חסר');
      await store.editPerson(Number(b.userId), first, last, phone(b.phone));
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    // who owns an apartment; with an email the owner can log in and sees only their apartments
    'POST /api/owner': async (q, b) => {
      need();
      const apt = Number(b.apt);
      if (!db.apartments.some((a) => a.apt === apt)) fail('בחרו דירה');
      const mail = String(b.email || '').trim();
      if (mail) email(mail);
      const uid = b.userId ? Number(b.userId) : null;
      if (!String(b.last || '').trim() && !mail && !uid) fail('שם משפחה חסר');
      if (mail) canGrant('apt_owner');
      const noStart = (b.entryYear === '' || b.entryYear == null) && (b.entryMonth === '' || b.entryMonth == null);
      const ey = noStart ? null : Number(b.entryYear); const em = noStart ? null : Number(b.entryMonth);
      if (!noStart && (!Number.isInteger(ey) || ey < 2000 || ey > 2100 || !Number.isInteger(em) || em < 1 || em > 12)) fail('חודש תחילת הבעלות לא תקין');
      // endPrevious: the current owners sold the month before the new owner started
      let sold = [];
      if (b.endPrevious) {
        if (noStart) fail('כדי לסיים בעלות קודמת צריך חודש תחילת בעלות');
        sold = db.owners.filter((o) => o.apt === apt && !o.exitYear);
        const x = calc.fromMi(calc.mi(ey, em) - 1);
        for (const o of sold) if (o.entryYear && calc.mi(x.y, x.m) < calc.mi(o.entryYear, o.entryMonth || 1)) fail(`הבעלות של ${[o.first, o.last].join(' ').trim() || 'בעל הדירה'} התחילה אחרי החודש שלפני הבעלות החדשה`);
      }
      let id;
      try { id = await store.addOwner({ apt, first: String(b.first || '').trim(), last: String(b.last || '').trim(), phone: phone(b.phone), email: mail.toLowerCase(), userId: uid, entryYear: ey, entryMonth: em }); } catch (e) { fail(e.message); }
      if (sold.length) { const x = calc.fromMi(calc.mi(ey, em) - 1); for (const o of sold) await store.endOwner(o.id, x.y, x.m); }
      Object.assign(db, await store.load());
      return { id };
    },
    'DELETE /api/owner': async (q, b, id) => {
      needSuper();   // removing a record is for the super user; the others end the ownership
      if (!db.owners.some((o) => String(o.id) === String(id))) fail('לא נמצא');
      await store.removeOwner(id);
      Object.assign(db, await store.load());
      return { ok: true };
    },
    // the owner sold: the ownership ends in that month (the record stays as history; the owner's access to the apartment goes)
    'POST /api/owner/end': async (q, b) => {
      need();
      const o = db.owners.find((x) => String(x.id) === String(b.id));
      if (!o) fail('לא נמצא');
      if (o.exitYear) fail('הבעלות כבר הסתיימה');
      const y = Number(b.exitYear); const m = Number(b.exitMonth);
      if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) fail('חודש סיום לא תקין');
      if (o.entryYear && calc.mi(y, m) < calc.mi(o.entryYear, o.entryMonth || 1)) fail('חודש הסיום קודם לתחילת הבעלות');
      await store.endOwner(o.id, y, m);
      Object.assign(db, await store.load());
      return { ok: true };
    },
    'POST /api/tenancy/end': async (q, b) => {
      need();
      const t = calc.tenancies(db).find((x) => x.key === b.key);
      if (!t) fail('לא נמצא');
      if (t.to !== Infinity) fail('הדיירות כבר הסתיימה');
      const y = Number(b.exitYear); const m = Number(b.exitMonth);
      if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) fail('חודש יציאה לא תקין');
      if (calc.mi(y, m) < t.from) fail('חודש היציאה קודם לחודש הכניסה');
      await store.endTenancy(t.key, y, m);
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    // a correction of a tenancy (not a move): the apartment, tenant or owner, and the dates; an empty exit means the person still lives there
    'PUT /api/tenancy': async (q, b) => {
      need();
      const r = db.residents.find((x) => x.key === b.key);
      if (!r) fail('לא נמצא');
      const apt = Number(b.apt);
      if (!db.apartments.some((a) => a.apt === apt)) fail('בחרו דירה');
      if (!['בעלים', 'שוכר'].includes(b.role)) fail('בחרו אם הדייר בעלים או שוכר');
      const ey = Number(b.entryYear); const em = Number(b.entryMonth);
      if (!Number.isInteger(ey) || ey < 2000 || ey > 2100 || !Number.isInteger(em) || em < 1 || em > 12) fail('חודש כניסה לא תקין');
      const hasExit = (b.exitYear !== '' && b.exitYear != null) || (b.exitMonth !== '' && b.exitMonth != null);
      const xy = hasExit ? Number(b.exitYear) : null; const xm = hasExit ? Number(b.exitMonth) : null;
      if (hasExit && (!Number.isInteger(xy) || xy < 2000 || xy > 2100 || !Number.isInteger(xm) || xm < 1 || xm > 12)) fail('חודש יציאה לא תקין');
      const from = calc.mi(ey, em); const to = hasExit ? calc.mi(xy, xm) : Infinity;
      if (to < from) fail('חודש היציאה קודם לחודש הכניסה');
      if (calc.tenancies(db).some((t) => t.apt === apt && t.key !== r.key && from <= t.to && t.from <= to)) fail('התאריכים חופפים לדיירות אחרת בדירה');
      if (apt !== r.apt && db.payments.some((p) => p.key === r.key)) fail('לדיירות הזו יש תשלומים, אי אפשר להעביר אותה לדירה אחרת');
      try { await store.editTenancy(r.key, { apt, role: b.role, entryYear: ey, entryMonth: em, exitYear: xy, exitMonth: xm }); } catch (e) { fail(e.message); }
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    // a tenancy recorded by mistake is removed with its household (the super user; never one that has payments)
    'POST /api/tenancy/remove': async (q, b) => {
      needSuper();
      const r = db.residents.find((x) => x.key === b.key);
      if (!r) fail('לא נמצא');
      if (db.payments.some((p) => p.key === r.key)) fail('לדיירות הזו יש תשלומים, אי אפשר להסיר אותה');
      try { await store.removeTenancy(r.key); } catch (e) { fail(e.message); }
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    // a correction of an ownership: the apartment and the start and end months (an empty end means still the owner)
    'PUT /api/owner': async (q, b) => {
      need();
      const o = db.owners.find((x) => String(x.id) === String(b.id));
      if (!o) fail('לא נמצא');
      const apt = Number(b.apt);
      if (!db.apartments.some((a) => a.apt === apt)) fail('בחרו דירה');
      const none = (y, m) => (y === '' || y == null) && (m === '' || m == null);
      const ey = none(b.entryYear, b.entryMonth) ? null : Number(b.entryYear); const em = ey === null ? null : Number(b.entryMonth);
      const xy = none(b.exitYear, b.exitMonth) ? null : Number(b.exitYear); const xm = xy === null ? null : Number(b.exitMonth);
      const bad = (y, m) => y !== null && (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 1 || m > 12);
      if (bad(ey, em)) fail('חודש תחילת הבעלות לא תקין');
      if (bad(xy, xm)) fail('חודש סיום הבעלות לא תקין');
      if (ey !== null && xy !== null && calc.mi(xy, xm) < calc.mi(ey, em)) fail('חודש הסיום קודם לתחילת הבעלות');
      try { await store.editOwner(o.id, { apt, entryYear: ey, entryMonth: em, exitYear: xy, exitMonth: xm }); } catch (e) { fail(e.message); }
      Object.assign(db, await store.load());
      return { ok: true };
    },
    // a list of steps done as one: all are tried first on a copy of the data (which gives the clear messages), and then all are done
    // in one transaction by the store, so that a failure or a broken connection in the middle leaves everything as it was
    'POST /api/batch': async (q, b) => {
      need();
      const steps = Array.isArray(b.steps) ? b.steps : [];
      const allowed = ['PUT /api/user', 'PUT /api/person', 'POST /api/user', 'PUT /api/tenancy', 'PUT /api/owner', 'POST /api/tenancy/remove', 'DELETE /api/owner', 'POST /api/owner', 'POST /api/tenancy', 'POST /api/household',
        'POST /api/member', 'DELETE /api/member', 'POST /api/manager', 'POST /api/manager-building', 'DELETE /api/manager-building'];
      const route = (st) => { const u = String(st.url).split('?')[0]; return `${st.method} ${st.method === 'DELETE' ? u.replace(/\/[^/]+$/, '') : u}`; };
      for (const st of steps) if (!allowed.includes(route(st))) fail('פעולה לא מותרת');
      const copy = JSON.parse(JSON.stringify(db)); const ops = [];
      const dry = createService(copy, recordingStore(copy, store, ops), perms);
      for (const st of steps) await dry.call(st.method, st.url, st.body);
      if (typeof store.applyOps !== 'function') { for (const st of steps) await svc.call(st.method, st.url, st.body); return { ok: true }; }
      if (!ops.length) return { ok: true };
      await store.applyOps(ops);
      const fresh = await store.load(); if (fresh !== db) Object.assign(db, fresh);
      await refreshSnapshot();
      return { ok: true };
    },
    'POST /api/payment': async (q, b) => {
      need();
      const t = calc.tenancies(db).find((x) => x.key === b.key);
      if (!t) fail('דייר לא נמצא');
      const p = { key: t.key, apt: t.apt, y: +b.y, m: +b.m, amount: +b.amount, method: b.method || 'מזומן', date: b.date || null, note: b.note || '', src: 'manual' };
      const holder = String(b.heldBy || '').trim().toLowerCase();
      if (holder) { email(holder); if (p.method !== 'מזומן') fail('רק תשלום במזומן מוחזק אצל מישהו'); p.heldBy = holder; }
      if (!p.y || !p.m || !(p.amount > 0)) fail('פרטים חסרים');
      const [saved] = await store.addPayments([p]);
      db.payments.push(saved);
      await refreshSnapshot();
      return saved;
    },
    'DELETE /api/payment': async (q, b, id) => {
      need();
      const i = db.payments.findIndex((p) => String(p.id) === String(id));
      if (i < 0) fail('לא נמצא');
      await store.deletePayment(db.payments[i].id);
      const [p] = db.payments.splice(i, 1);
      await refreshSnapshot();
      return p;
    },
    // The matching and the split over months are decided by the server functions (propose_credits); the file is parsed here.
    // Opening a file stores nothing: its rows are kept here until the user saves (POST /api/import/commit with file: true).
    'POST /api/import/preview': async (q, body) => {
      need();
      loaded = null;
      const bytes = new Uint8Array(body);
      const txs = parseBank(bytes);
      // the file must belong to this building's bank account, or nothing is loaded
      const acct = parseBankAccount(bytes);
      if (!acct.number) fail('לא נמצא מספר חשבון בכותרת קובץ הבנק, לכן הקובץ לא נטען');
      const have = await store.bankAccount();
      // the building has no account yet: the user confirms this one, and it is set with the file's save
      if (!have && !(q.get('account') && sameAccount(q.get('account'), acct.number))) return { needAccount: { number: acct.number, name: acct.name } };
      if (have && !sameAccount(have, acct.number)) fail(`הקובץ שייך לחשבון ${acct.number}${acct.name ? ` (${acct.name})` : ''}, ואילו חשבון הבנק של הבניין הוא ${have}. הקובץ לא נטען.`);
      const stored = new Set((await store.bankRows()).map((r) => r.key));
      const newRows = txs.filter((t) => !stored.has(t.key)).length;
      loaded = { txs, acct: acct.number, setAccount: !have };
      // The bank file is the one to trust and it is always read from its first row: what is already recorded is left alone, what is
      // recorded but incomplete is completed, an older record of the same payment is tied to the bank row instead of being added again
      const plan = planImport(db, txs);
      const { fresh, expenses, known } = plan;
      let proposals = [];
      try { proposals = fresh.length ? await store.proposeCredits(fresh) : []; } catch (e) { fail(`לא ניתן לנתח את הקובץ מול השרת, לא נשמר דבר: ${e.message}`); }
      const name = (key) => { const r = db.residents.find((x) => x.key === key); return r ? `${r.first} ${r.last}`.trim() : ''; };
      // a credit from a committee member or the manager (not a standing order) may carry cash that tenants gave them: when the cash payments he
      // recorded add up to the amount, they are offered as what this transfer is
      const claimed = new Set();
      const items = fresh.map((tx, i) => {
        const p = proposals[i];
        const it = { ...tx, payer: payerKey(tx.desc), apt: p.apt, how: p.how, sure: p.sure, candidates: p.candidates || [], tenancy: p.tenancy, tenant: p.tenancy ? name(p.tenancy) : '', allocations: p.allocations, collector: p.collector || null, standing: !!p.standing };
        const cash = p.collector ? cashFor(db, tx, p.collector, claimed) : null;
        if (cash) { cash.rows.forEach((r) => claimed.add(r)); it.cash = { ids: cash.rows.map((r) => r.id), apts: [...new Set(cash.rows.map((r) => r.apt))].sort((a, b) => a - b) }; it.sure = false; it.how = `${it.how} · מתאים למזומן שנרשם אצלו`; }
        return it;
      });
      const tenant = (key) => name(key);
      const merges = plan.merges.map((m) => ({ ...m, tenant: tenant(m.tenancy) }));
      return { items, expenses, merges, expenseMerges: plan.expenseMerges, feeReplace: plan.feeReplace, known, ignored: plan.ignored, cancelled: plan.cancelled, total: txs.length, newRows, apartments: db.apartments.map((a) => a.apt) };
    },
    // One all-or-nothing save: credited rows, rows that wait for approval (no apartment) and ignored rows; with file: true, the open
    // bank file's rows (and the building's account, for its first file) are stored in the same save
    'POST /api/import/commit': async (q, b) => {
      need();
      if (b.file && !loaded) fail('הקובץ כבר לא פתוח. טענו אותו שוב.');
      let r;
      try { r = b.file ? await store.saveBankFile(loaded.txs, loaded.acct, loaded.setAccount, b.items) : await store.saveImport(b.items); } catch (e) { fail(`השמירה נכשלה, לא נשמר דבר: ${e.message}`); }
      if (b.file) loaded = null;
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return r;
    },
    // the building's bank account and its balance after the newest bank row
    'GET /api/bank/info': async () => { need(); return { account: await store.bankAccount(), bank: await store.bankCode(), balance: currentBalance(await store.recentBank()) }; },
    'POST /api/bank/account': async (q, b) => {
      need();
      const number = String(b.account || '').trim();
      if (!/\d/.test(number)) fail('חסר מספר חשבון');
      try { await store.setBankAccount(number); } catch (e) { fail(`לא ניתן לשמור את חשבון הבנק: ${e.message}`); }
      return { account: number };
    },
    // every stored bank row, newest first, with what became of it
    'GET /api/bank': async () => {
      need();
      const rows = await store.bankRows();
      const cancels = chequeCancellations(rows);
      return rows.map((r) => {
        const s = bankStatus(db, r); const c = cancels.get(r.key);
        // a deposit and its cancellation cancel each other; if the deposit was already recorded somewhere, say so (that record needs undoing)
        return { ...r, status: c ? { kind: 'cancelled', deposit: c.deposit, warn: !['none', 'ignored'].includes(s.kind) } : s };
      }).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    },
    // an owner's payment of the apartment's owner charges (oldest first): recorded by hand, from a waiting credit
    // (pendingId) or from a bank row that was not imported (txKey)
    'POST /api/owner-payment': async (q, b) => {
      need();
      const apt = Number(b.apt);
      if (!apt) fail('בחרו דירה');
      if (b.pendingId) {
        try { await store.approvePendingOwner(+b.pendingId, apt); } catch (e) { fail(/more than the owner owes/.test(e.message) ? 'הסכום גדול ממה שבעל הדירה חייב' : e.message); }
      } else {
        const amount = Number(b.amount);
        if (!(Number.isFinite(amount) && amount > 0)) fail('סכום חסר');
        const open = calc.ownerCharges(db).filter((c) => c.apt === apt && c.amount - c.paid > 0.005);
        const parts = calc.allocateOwner(open, amount);
        if (!parts) fail('הסכום גדול ממה שבעל הדירה חייב');
        const day = b.date || null; const ref = b.ref || undefined;
        await store.addOwnerPayments(parts.map((p) => ({ ...p, method: b.method || 'העברה בנקאית', date: day, note: String(b.note || ''), ref, src: b.txKey ? 'bank' : 'manual', txKey: b.txKey || undefined })));
        if (b.txKey) {   // the bank row is recorded now
          db.bankSeen = db.bankSeen || {}; db.bankSeen[b.txKey] = true; await store.saveMeta('bankSeen', db.bankSeen);
          if (b.refKey) { db.refSeen = db.refSeen || {}; db.refSeen[b.refKey] = true; await store.saveMeta('refSeen', db.refSeen); }
        }
      }
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    'DELETE /api/owner-payment': async (q, b, id) => {
      need();
      const p = (db.ownerPayments || []).find((x) => String(x.id) === String(id));
      if (!p) fail('לא נמצא');
      await store.deleteOwnerPayment(p.id);
      db.ownerPayments = db.ownerPayments.filter((x) => x !== p);
      return { ok: true };
    },
    'GET /api/pending': async () => { need(); return db.pending; },
    // an apartment's months around a date, for the tenancy living there then: what was due and what is still open
    'GET /api/months': async (q) => {
      need();
      const apt = +q.get('apt'); const [y, m] = String(q.get('date') || '').split('-').map(Number);
      if (!apt || !y || !m) fail('פרטים חסרים');
      const idx = calc.mi(y, m); const ts = calc.tenancies(db); const t = calc.tenancyAt(ts, apt, idx);
      if (!t) fail('אין דייר');
      const { cov } = calc.coverage(db, t, calc.paidByKey(db, ts).get(t.key) || 0, idx + 24);
      return { key: t.key, tenant: calc.joinNames(calc.householdOf(t.resident)).join(', '),
        months: [...cov].filter(([i]) => i >= idx - 24).map(([i, c]) => ({ ...calc.fromMi(i), due: c.due, open: Math.max(0, c.due - c.paid) })) };
    },
    'POST /api/import/cancel': async () => { loaded = null; return {}; },
    'GET /api/history': async () => { need(); return store.getMoneyHistory(); },
    // undo a change of the history with everything the same save did (the database checks who may, and that nothing changed since)
    'POST /api/history/undo': async (q, b) => {
      need();
      const n = await store.undoChange(Number(b.id));
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { undone: n };
    },
    'POST /api/pending/approve': async (q, b) => {
      need();
      if (!b.apt) fail('בחרו דירה');
      await store.approvePending(+b.id, +b.apt, !!b.learn);
      Object.assign(db, await store.load());
      await refreshSnapshot();
      return { ok: true };
    },
    'POST /api/pending/ignore': async (q, b) => {
      need();
      await store.ignorePending(+b.id);
      Object.assign(db, await store.load());
      return { ok: true };
    },
    'GET /api/allocate': async (q) => {
      need();
      const [p] = await store.proposeCredits([{ key: 'manual', date: q.get('date'), amount: +q.get('amount'), desc: '', apt: +q.get('apt') }]);
      if (!p.tenancy) fail('אין דייר');
      const r = db.residents.find((x) => x.key === p.tenancy);
      return { key: p.tenancy, tenant: r ? `${r.first} ${r.last}`.trim() : '', allocations: p.allocations };
    },
    'GET /api/settings': async () => { need(); return db.settings; },
    'PUT /api/settings': async (q, b) => {
      need();
      db.settings = { title: String(b.title || 'ועד הבית'), showNames: !!b.showNames, showDebt: !!b.showDebt };
      await store.saveMeta('settings', db.settings);
      await refreshSnapshot();
      return db.settings;
    },
    'POST /api/publish': async () => { need(); const d = await refreshSnapshot(); return { updated: d.updated }; },
    'GET /api/export': async () => { need(); return store.exportAll(); },

    // people in this building: super user and managers give any of the three roles, the committee only tenant/apt_owner
    'GET /api/members': async () => { need(); return store.listMembers(); },
    'POST /api/member': async (q, b) => {
      need();
      if (!ROLES.includes(b.role)) fail('תפקיד לא תקין');
      canGrant(b.role);
      return store.addMember({ email: email(b.email), role: b.role, apt: aptRule(b.role, b.apt), name: perms.isSuper ? String(b.name || '').trim() : '' });
    },
    'PUT /api/member': async (q, b) => {
      need();
      const row = await memberRow(b.id);
      canGrant(row.role);
      return store.updateMember(row.id, { apt: aptRule(row.role, b.apt) });
    },
    'DELETE /api/member': async (q, b, id) => {
      need();
      const row = await memberRow(id);
      canGrant(row.role);
      await store.deleteMember(row.id);
      return { ok: true };
    },

    // the people you can see, with their access roles (super user: all; a manager: the buildings they manage; committee: their building)
    'GET /api/people': async () => { need(); return store.listPeople(); },
    // the users table: only the super user adds and edits people (name, email, phone, bank account)
    'POST /api/user': async (q, b) => {
      needSuper();
      const u = { first: String(b.first || '').trim(), last: String(b.last || '').trim(), email: String(b.email || '').trim(), phone: phone(b.phone), account: String(b.account || '').trim() };
      if (!u.first && !u.last && !u.email) fail('חסר שם או אימייל');
      if (u.email) u.email = email(u.email);
      return store.addUser(u);
    },
    'PUT /api/user': async (q, b) => {
      needSuper();
      const patch = {};
      for (const k of ['first', 'last', 'phone', 'account']) if (k in b.patch) patch[k] = k === 'phone' ? phone(b.patch[k]) : String(b.patch[k] || '').trim();
      if ('email' in b.patch) patch.email = String(b.patch.email || '').trim() ? email(b.patch.email) : '';
      const out = await store.updateUser(+b.id, patch);
      // an email means app access: the person gets a login for every apartment they own or live in
      if (patch.email) await store.syncLogin(+b.id);
      return out;
    },

    // only a person with no apartment record and no role (the database checks it again, across all buildings)
    'DELETE /api/user': async (q, b, id) => {
      needSuper();
      await store.deletePerson(+id);
      return { ok: true };
    },

    'PUT /api/building': async (q, b) => {
      needSuper();
      const name = String(b.name || '').trim();
      if (!name) fail('חסר שם בניין');
      await store.renameBuilding(+b.id, name);
      return { id: +b.id, name };
    },
    // deleting a building removes everything in it: the super user only, and a building with money records needs its name typed
    'GET /api/building/counts': async (q) => { needSuper(); return store.buildingCounts(+q.get('id')); },
    'DELETE /api/building': async (q, b) => {
      needSuper();
      await store.deleteBuilding(+b.id, String(b.confirm || ''));
      return { ok: true };
    },
    // the buildings page: per building the number of apartments, the payments waiting for approval (counted now) and, from the
    // saved board, the apartments in debt (null when there is no board or it hides debt) with the date and month it was saved
    'GET /api/building/status': async (q) => {
      needSuper();
      const ids = String(q.get('ids') || '').split(',').map(Number).filter(Boolean);
      return (await store.buildingStatus(ids)).map((r) => {
        const b = r.board; const known = !!(b && b.showDebt);
        const debt = known ? new Set(Object.values(b.grids || {}).flat().filter((x) => x.debt > 0).map((x) => x.apt)).size : null;
        return { id: r.id, apts: r.apts, pending: r.pending, debt, saved: (b && b.updated) || null, month: (b && b.now) || null };
      });
    },
    // platform: only the super user appoints buildings managers
    'GET /api/managers': async () => { needSuper(); return store.listManagers(); },
    'POST /api/manager': async (q, b) => { needSuper(); return store.addManager(email(b.email)); },
    'DELETE /api/manager': async (q, b, e) => { needSuper(); await store.removeManager(decodeURIComponent(e)); return { ok: true }; },
    'POST /api/manager-building': async (q, b) => { needSuper(); await store.addManagerBuilding(email(b.email), +b.building_id); return { ok: true }; },
    'DELETE /api/manager-building': async (q, b, arg) => {
      needSuper();
      const [e, id] = decodeURIComponent(arg).split('~');
      await store.removeManagerBuilding(e, +id);
      return { ok: true };
    },
    // buildings: the super user, managers and committee members create them (a manager becomes the manager, a committee member the committee); only the super user changes an address
    'POST /api/building': async (q, b) => {
      needCreate();
      const name = String(b.name || '').trim();
      if (!name) fail('חסר שם בניין');
      const apts = Number(b.apartments);
      if (!Number.isInteger(apts) || apts < 1 || apts > 500) fail('מספר הדירות בבניין חייב להיות מספר שלם בין 1 ל-500');
      return { id: await store.createBuilding(name, String(b.bankAccount || '').trim(), apts, String(b.bankCode || '').trim()), name };
    },
  };

  const svc = {
    perms,
    async call(method, url, body) {
      const u = new URL(url, 'http://x');
      let path = u.pathname; let arg = null;
      const m = /^(\/api\/(?:owner-payment|payment|member|manager-building|manager|owner|tariff|collection|user))\/(?!end$)(.+)$/.exec(path);   // /api/owner/end is its own route, not owner number "end"
      if (m) { path = m[1]; arg = m[2]; }
      const h = routes[`${method} ${path}`];
      if (!h) fail('לא נמצא');
      return h(u.searchParams, body, arg);
    },
  };
  return svc;
}

module.exports = { createService, DENIED };
