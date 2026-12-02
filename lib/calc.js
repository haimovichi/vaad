// Dues, payments and status calculations. Months are indexed as year*12 + (month-1).
// The unit of account is a *tenancy* (one resident row: apartment + entry..exit months), so a debt
// stays with the tenant who incurred it and a new tenant starts clean.
const mi = (y, m) => y * 12 + (m - 1);
const fromMi = (i) => ({ y: Math.floor(i / 12), m: (i % 12) + 1 });
// everyone living in a tenancy: the first two people, then the others
const householdOf = (r) => [
  ...(r.last || r.first ? [{ first: r.first, last: r.last }] : []),
  ...(r.last2 || r.first2 ? [{ first: r.first2, last: r.last2 }] : []),
  ...(r.others || []),
];
// first names of people who share a last name are joined: "דן ונועה ישראלי" (one name per family, in order)
function joinNames(people) {
  const groups = new Map();
  for (const p of people) { const k = (p.last || '').trim(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push((p.first || '').trim()); }
  const vav = (n) => (/^[A-Za-z]/.test(n) ? 'ו-' : 'ו') + n;
  return [...groups].map(([last, firsts]) => {
    const f = firsts.filter(Boolean);
    const first = f.length > 1 ? f.slice(0, -1).join(', ') + ' ' + vav(f[f.length - 1]) : f[0] || '';
    return (first + ' ' + last).trim();
  }).filter(Boolean);
}
const nowMi = (d = new Date()) => mi(d.getFullYear(), d.getMonth() + 1);
// the running month is owed from this day on: before it, what is still missing for the month is not a debt
const DUE_DAY = 20;
const isLate = (d = new Date()) => d.getDate() >= DUE_DAY;

// The first month a building collects: its earliest payment, tariff or special collection (a rate with no month counts from
// January of its year). A building with none of them has not started: it starts this month. (The same rule as building_start() in schema.sql.)
function startOf(db) {
  let s = Infinity;
  for (const p of db.payments || []) if (p.y && p.m) s = Math.min(s, mi(p.y, p.m));
  for (const t of db.tariffs || []) if (t.year) s = Math.min(s, t.month ? mi(t.year, t.month) : rateStart(t));
  for (const c of db.collections || []) if (c.y && c.m) s = Math.min(s, mi(c.y, c.m));
  return s === Infinity ? nowMi() : s;
}

function tenancies(db) {
  const start = startOf(db);
  return db.residents.map((r, idx) => ({
    key: r.key || `${r.apt}#${idx}`, apt: r.apt, idx, resident: r, start,
    from: r.entryYear ? mi(r.entryYear, r.entryMonth || 1) : start,
    to: r.status === 'עזב' && r.exitYear ? mi(r.exitYear, r.exitMonth || 12) : Infinity,
  }));
}

// Tenancy covering an apartment in a month (falls back to the apartment's latest tenancy)
function tenancyAt(ts, apt, idx) {
  const mine = ts.filter((t) => t.apt === apt);
  return mine.find((t) => t.from <= idx && idx <= t.to) || mine[mine.length - 1] || null;
}

// A tariff row without a month is a monthly rate: it starts at (year, fromMonth) and runs until the next rate of the same
// kind (the base, or one apartment's own). An apartment's rate with no amount means back to the base. Special collections
// (db.collections) add a one-off amount to a month. (The same rules as tariff_due() in schema.sql.)
const rateStart = (t) => mi(t.year, t.fromMonth || 1);
// the rate running in month idx: apt = null for the base
function rateAt(tariffs, apt, idx) {
  let best = null;
  for (const t of tariffs) if (!t.month && (t.apt || null) === apt && rateStart(t) <= idx && (!best || rateStart(t) > rateStart(best))) best = t;
  return best;
}
// Tariff for an apartment in a month, regardless of who lives there
function dueFor(db, apt, y, m) {
  const own = rateAt(db.tariffs, apt, mi(y, m)); const base = rateAt(db.tariffs, null, mi(y, m));
  let due = own && own.amount !== null ? own.amount : base ? base.amount : 0;
  for (const c of collectionsOf(db, apt, y, m)) due += c.amount;
  return due;
}
// Does the apartment's owner live there in month idx? The tenancy of that month is marked as the owner's, or one of the
// apartment's owners of that month is in the household. (The same rules as owner_lives() in schema.sql.)
function ownersAt(db, apt, idx) {
  return (db.owners || []).filter((o) => o.apt === apt && (!o.entryYear || mi(o.entryYear, o.entryMonth || 1) <= idx) && (!o.exitYear || idx <= mi(o.exitYear, o.exitMonth || 12)));
}
function ownerLives(db, apt, idx) {
  const t = tenancies(db).find((x) => x.apt === apt && x.from <= idx && idx <= x.to);
  if (!t) return false;
  const r = t.resident;
  if (r.role === 'בעלים') return true;
  const home = [r.userId, r.user2Id, ...(r.others || []).map((o) => o.userId)].filter(Boolean);
  return ownersAt(db, apt, idx).some((o) => o.userId && home.includes(o.userId));
}
// the special collections that are part of what an apartment's home owes in a month: those asked from whoever lives there,
// and owner charges when the owner lives there
function collectionsOf(db, apt, y, m) {
  return (db.collections || []).filter((c) => c.y === y && c.m === m && (!c.apts || c.apts.includes(apt)) && (c.payer !== 'owner' || ownerLives(db, apt, mi(y, m))));
}
// the separate owner charges (a recorded owner who does not live there) and what was paid on each, oldest first
function ownerCharges(db) {
  const out = [];
  const list = (db.collections || []).filter((c) => c.payer === 'owner').sort((a, b) => mi(a.y, a.m) - mi(b.y, b.m) || a.id - b.id);
  for (const c of list) {
    const idx = mi(c.y, c.m);
    for (const x of db.apartments) {
      if (c.apts && !c.apts.includes(x.apt)) continue;
      const own = ownersAt(db, x.apt, idx);
      if (!own.length || ownerLives(db, x.apt, idx)) continue;
      const paid = (db.ownerPayments || []).filter((p) => String(p.collectionId) === String(c.id) && p.apt === x.apt).reduce((s, p) => s + p.amount, 0);
      out.push({ collectionId: c.id, apt: x.apt, y: c.y, m: c.m, reason: c.reason, amount: c.amount, paid, owners: joinNames(own.map((o) => ({ first: o.first, last: o.last }))).join(', ') });
    }
  }
  return out;
}
// split an owner's payment over their unpaid charges, oldest first; null when it is more than they owe
function allocateOwner(charges, amount) {
  let rest = amount; const parts = [];
  for (const c of charges) {
    const part = Math.min(rest, c.amount - c.paid);
    if (part > 0.005) { parts.push({ collectionId: c.collectionId, apt: c.apt, y: c.y, m: c.m, amount: part }); rest -= part; }
  }
  return rest > 0.005 ? null : parts;
}
// who a collection of month (y, m) would charge among apts (null = every apartment): apartments with nobody living there
// that month owe nothing
// payer 'owner': charged = apartments whose owner lives there or is recorded; separate = those charged on an owner account
function collectionApts(db, y, m, apts, payer) {
  const idx = mi(y, m); const ts = tenancies(db); const start = startOf(db);
  const charged = []; const empty = []; const separate = [];
  for (const a of apts || db.apartments.map((x) => x.apt)) {
    const home = idx >= start && ts.some((t) => t.apt === a && t.from <= idx && idx <= t.to);
    if (payer !== 'owner') { (home ? charged : empty).push(a); continue; }
    if (home && ownerLives(db, a, idx)) charged.push(a);
    else if (ownersAt(db, a, idx).length) { charged.push(a); separate.push(a); } else empty.push(a);
  }
  return payer === 'owner' ? { charged, empty, separate } : { charged, empty };
}
// [9, 10, 11, 40] -> "9-11, 40"
function ranges(list) {
  const s = [...list].sort((a, b) => a - b); const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i; while (s[j + 1] === s[j] + 1) j++;
    if (j > i + 1) { out.push(`${s[i]}-${s[j]}`); i = j; } else out.push(String(s[i]));
  }
  return out.join(', ');
}
// data from before collections (the workbook seed, old backups, the demo) keeps one-off charges as tariffs with a month
function splitSurcharges(tariffs) {
  return {
    tariffs: tariffs.filter((t) => !t.month),
    collections: tariffs.filter((t) => t.month).map((t) => ({ y: t.year, m: t.month, amount: t.amount, reason: t.note || '', apts: t.apt ? [t.apt] : null })),
  };
}

// What a tenancy owes in a month (0 outside its months)
function tenantDue(db, t, idx) {
  if (idx < t.from || idx > t.to || idx < t.start) return 0;
  const { y, m } = fromMi(idx);
  return dueFor(db, t.apt, y, m);
}

// Total paid per tenancy key. `extra` = payments not yet saved (used while proposing an import).
function paidByKey(db, ts, extra = []) {
  const map = new Map();
  for (const p of [...db.payments, ...extra]) {
    const t = ts.find((x) => x.key === p.key) || tenancyAt(ts, p.apt, mi(p.y, p.m));
    if (!t) continue;
    map.set(t.key, (map.get(t.key) || 0) + p.amount);
  }
  return map;
}

// Month-by-month coverage for one tenancy. All of its payments form one pool that fills the oldest
// unpaid month first (catch-up lump sums cover arrears, surplus covers upcoming months).
function coverage(db, t, pool, lastIdx) {
  const out = new Map();
  for (let i = Math.max(t.start, t.from); i <= lastIdx; i++) {
    if (i > t.to) break;
    const due = tenantDue(db, t, i);
    const used = Math.min(pool, due);
    pool -= used;
    out.set(i, { due, paid: used });
  }
  return { cov: out, left: pool };
}

function cellStatus(due, paid, idx, now, late = isLate()) {
  if (idx > now) return paid > 0 ? 'prepaid' : 'future';
  if (paid >= due) return 'paid';   // also a month with nothing to pay (a rate of 0): it is not a debt
  if (idx === now && !late) return 'pending';
  if (paid > 0) return 'partial';
  return idx === now ? 'pending' : 'unpaid';
}

// Owed through the current month (or through exit, for a former tenant); negative = credit. Before DUE_DAY the current
// month counts only as far as it is paid: it is not a debt yet, and paying it early is not a credit.
function balance(db, t, pool, now = nowMi(), late = isLate()) {
  let due = 0;
  for (let i = Math.max(t.start, t.from); i <= Math.min(now, t.to); i++) {
    const d = tenantDue(db, t, i);
    due += i === now && !late ? Math.min(d, Math.max(0, pool - due)) : d;
  }
  return due - pool;
}

// One row per tenancy that overlaps the year
function grid(db, year, now = nowMi(), late = isLate()) {
  const ts = tenancies(db);
  const paid = paidByKey(db, ts);
  const rows = [];
  for (const t of ts) {
    if (!(t.from <= mi(year, 12) && t.to >= mi(year, 1))) continue;
    const pool = paid.get(t.key) || 0;
    const bal = balance(db, t, pool, now, late);
    const { cov } = coverage(db, t, pool, mi(year, 12));
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const idx = mi(year, m);
      if (idx < t.start || idx < t.from || idx > t.to) { months.push({ m, due: 0, paid: 0, status: 'na' }); continue; }
      const c = cov.get(idx) || { due: 0, paid: 0 };
      months.push({ m, due: c.due, paid: c.paid, status: cellStatus(c.due, c.paid, idx, now, late) });
    }
    rows.push({
      key: t.key, apt: t.apt, name: joinNames(householdOf(t.resident)).join(', '), last: t.resident.last,
      role: t.resident.role, left: t.to !== Infinity, from: fromMi(t.from), to: t.to === Infinity ? null : fromMi(t.to),
      months, debt: Math.max(0, bal), balance: bal,
    });
  }
  // an apartment nobody has been recorded in yet is still on the board, with nothing due
  const has = new Set(ts.map((t) => t.apt));
  for (const a of db.apartments) {
    if (has.has(a.apt)) continue;
    rows.push({ key: `vacant-${a.apt}`, apt: a.apt, name: 'אין דייר', last: '', role: '', left: false, vacant: true, from: fromMi(startOf(db)), to: null,
      months: Array.from({ length: 12 }, (_, i) => ({ m: i + 1, due: 0, paid: 0, status: 'na' })), debt: 0, balance: 0 });
  }
  return rows.sort((a, b) => a.apt - b.apt || (a.from.y * 12 + a.from.m) - (b.from.y * 12 + b.from.m));
}

// What the building collected (payments) and spent (expenses) per year, newest year first, for every year that has either.
// Pending payments are not payments yet and are not in db.payments, so they are never counted here.
function yearlySummary(db) {
  const ys = new Map();
  const row = (y) => { if (!ys.has(y)) ys.set(y, { y, collected: 0, spent: 0 }); return ys.get(y); };
  for (const p of [...db.payments, ...(db.ownerPayments || [])]) row(p.y).collected += p.amount;
  for (const e of db.expenses || []) if (e.y) row(e.y).spent += e.amount;
  return [...ys.values()].map((r) => ({ ...r, balance: r.collected - r.spent })).sort((a, b) => b.y - a.y);
}

module.exports = { joinNames, householdOf, yearlySummary, startOf, mi, fromMi, nowMi, DUE_DAY, isLate, tenancies, tenancyAt, rateStart, rateAt, dueFor, ownersAt, ownerLives, ownerCharges, allocateOwner, collectionsOf, collectionApts, ranges, splitSurcharges, tenantDue, paidByKey, coverage, grid, balance, cellStatus };
