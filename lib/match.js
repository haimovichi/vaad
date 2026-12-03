// Match a bank credit to an apartment, and propose how to split it across months.
const { tenancies, tenancyAt, tenantDue, paidByKey, coverage, mi, fromMi, ownerCharges } = require('./calc');
const { chequeCancellations, isChequeCancel } = require('./bank');

const norm = (s) => String(s || '').replace(/["'׳״]/g, '').replace(/\s+/g, ' ').trim();
const strip0 = (s) => String(s || '').replace(/\D/g, '').replace(/^0+/, '');

function payerKey(desc) {
  return norm(desc).replace(/^(העברה|הוק)\s+/, '').replace(/חשבון.*$/, '').replace(/\d[\d-]*/g, '').replace(/\s+/g, ' ').trim();
}

function buildIndex(db) {
  const accounts = new Map();   // account -> [{ apt, live }]: live = the months a tenant lived there (null for an owner)
  // a person may pay from several accounts: the app joins a person's rows of bank_accounts into one comma-separated list
  const add = (acc, apt, live) => String(acc || '').split(/[,;]+/).forEach((a) => { const k = strip0(a); if (k.length >= 5) { if (!accounts.has(k)) accounts.set(k, []); accounts.get(k).push({ apt, live }); } });
  db.owners.forEach((o) => add(o.account, o.apt, null));
  tenancies(db).forEach((t) => add(t.resident.account, t.apt, { from: t.from, to: t.to, left: t.resident.status === 'עזב' }));
  const people = []; // {apt, first, last, weight}
  const push = (apt, first, last) => { if (last) people.push({ apt, first: norm(first), last: norm(last) }); };
  db.residents.filter((r) => r.status !== 'עזב').forEach((r) => { push(r.apt, r.first, r.last); push(r.apt, r.first2, r.last2); (r.others || []).forEach((o) => push(r.apt, o.first, o.last)); });
  db.owners.forEach((o) => push(o.apt, o.first, o.last));
  return { accounts, people };
}

function matchPayer(db, idx, tx) {
  const key = payerKey(tx.desc);
  if (db.aliases[key]) return { apt: db.aliases[key], how: 'זכור מתיקון קודם', sure: true };

  // an account goes to the apartment its holder lived in on the payment date (the tenant pays the monthly fee); owners and former
  // tenants with the same account count only when no tenant living there then has it, and then only as a suggestion
  const acc = /\d{2,3}-\d{3}-\d{4}-(\d{5,9})/.exec(tx.desc);
  const hits = acc ? idx.accounts.get(strip0(acc[1])) || [] : [];
  if (hits.length) {
    const [y, m] = String(tx.date || '').split('-').map(Number); const at = y && m ? mi(y, m) : null;
    const uniq = (xs) => [...new Set(xs)].sort((a, b) => a - b);
    const live = uniq(hits.filter((h) => h.live && (at === null ? !h.live.left : h.live.from <= at && at <= h.live.to && !(h.live.left && h.live.to === Infinity))).map((h) => h.apt));
    const all = uniq(hits.map((h) => h.apt));
    if (live.length === 1) return { apt: live[0], how: 'מספר חשבון של הדייר', sure: true };
    if (live.length > 1) return { apt: null, how: 'כמה דירות לאותו חשבון', candidates: live, sure: false };
    if (all.length === 1) return { apt: all[0], how: 'מספר חשבון של בעל הדירה או של דייר לשעבר', sure: false };
    return { apt: null, how: 'כמה דירות לאותו חשבון', candidates: all, sure: false };
  }

  const hint = /דירה\s*(\d{1,2})/.exec(tx.desc);
  if (hint && db.apartments.some((a) => a.apt === +hint[1])) return { apt: +hint[1], how: 'הערה בהעברה', sure: true };

  const text = norm(tx.desc);
  const full = new Set(); const lastOnly = new Set();
  for (const p of idx.people) {
    if (p.last.length < 3 || !text.includes(p.last)) continue;
    if (p.first && text.includes(p.first)) full.add(p.apt); else lastOnly.add(p.apt);
  }
  if (full.size === 1) return { apt: [...full][0], how: 'שם מלא', sure: true };
  if (full.size > 1) return { apt: null, how: 'כמה דירות לאותו שם', candidates: [...full], sure: false };
  if (lastOnly.size === 1) return { apt: [...lastOnly][0], how: 'שם משפחה בלבד', sure: false };
  if (lastOnly.size > 1) return { apt: null, how: 'כמה דירות לאותו שם', candidates: [...lastOnly], sure: false };
  return { apt: null, how: 'לא זוהה', sure: false };
}

// Split an amount over a tenancy's months: transaction month, then unpaid months of the last 6 months,
// then upcoming months. `pool` = what the tenancy has already paid in total.
function allocate(db, t, amount, dateStr, pool) {
  const [y, m] = dateStr.split('-').map(Number);
  const txIdx = mi(y, m);
  const { cov } = coverage(db, t, pool, txIdx + 24);
  const remaining = (i) => { const c = cov.get(i); return c ? c.due - c.paid : 0; };
  const order = [txIdx];
  for (let i = txIdx - 6; i < txIdx; i++) order.push(i);
  for (let i = txIdx + 1; i <= txIdx + 24; i++) order.push(i);
  const out = []; let left = amount;
  for (const i of order) {
    if (left <= 0) break;
    const r = remaining(i);
    if (r <= 0) continue;
    const take = Math.min(left, r);
    out.push({ ...fromMi(i), amount: take });
    left -= take;
  }
  if (left > 0) out.push({ ...fromMi(txIdx), amount: left }); // nothing due anywhere: park on the transaction month
  return out;
}

// The workbook only carries bank reference numbers for recent entries. Older rows are presumed
// already recorded: suggest importing only what comes after the latest bank row we can prove is recorded.
function suggestedFrom(db, txs) {
  const proven = txs.filter((t) => db.bankSeen[t.key] || (t.refKey && db.refSeen[t.refKey])).map((t) => t.date);
  if (!proven.length) return null;
  const last = proven.sort().pop();
  const d = new Date(last + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Allocation for an apartment picked by hand in the UI
function allocateFor(db, apt, amount, dateStr) {
  const ts = tenancies(db);
  const [y, m] = dateStr.split('-').map(Number);
  const t = tenancyAt(ts, apt, mi(y, m));
  if (!t) return null;
  const pool = paidByKey(db, ts).get(t.key) || 0;
  return { key: t.key, tenant: `${t.resident.first} ${t.resident.last}`, allocations: allocate(db, t, amount, dateStr, pool) };
}

// The credits of a bank file that are still to be decided, oldest first: debits, rows already recorded or ignored, and
// rows before the cut-off date are set aside (and counted).
function freshCredits(db, txs, from = null) {
  const fresh = []; const expenses = []; let known = 0; let debits = 0; let before = 0;
  const seen = (tx) => db.bankSeen[tx.key] || db.ignored[tx.key] || (tx.refKey && db.refSeen[tx.refKey]);
  const cancelled = chequeCancellations(txs);
  for (const tx of [...txs].sort((a, b) => a.date.localeCompare(b.date))) {
    // a cheque deposit and its cancellation cancel each other; a cancellation is never an expense, even when its deposit is in another file
    if (cancelled.has(tx.key) || isChequeCancel(tx.desc)) { if (tx.amount < 0) debits++; else known++; continue; }
    if (tx.amount <= 0) {   // a debit: proposed as an expense unless it is already recorded or before the cut-off
      debits++;
      if (tx.amount < 0 && !seen(tx) && !(from && tx.date < from)) expenses.push({ ...tx, amount: -tx.amount });
      continue;
    }
    if (seen(tx)) { known++; continue; }
    if (from && tx.date < from) { before++; continue; }
    fresh.push(tx);
  }
  return { fresh, expenses, known, debits, before };
}

function propose(db, txs, from = null) {
  const idx = buildIndex(db);
  const ts = tenancies(db);
  const pools = paidByKey(db, ts);
  const items = [];
  const { fresh, known, debits, before } = freshCredits(db, txs, from);
  // while an apartment has an unpaid owner charge, its credits always wait for the committee: they may be the owner's
  const owing = new Set(ownerCharges(db).filter((c) => c.amount - c.paid > 0.005).map((c) => c.apt));
  for (const tx of fresh) {
    let mt = matchPayer(db, idx, tx);
    if (owing.has(mt.apt) || (mt.candidates || []).some((a) => owing.has(a))) mt = { ...mt, sure: false, how: `${mt.how} · חיוב בעלים פתוח` };
    const item = { ...tx, payer: payerKey(tx.desc), apt: mt.apt, how: mt.how, sure: mt.sure, candidates: mt.candidates || [], allocations: [] };
    if (mt.apt) {
      const [ty, tm] = tx.date.split('-').map(Number);
      const t = tenancyAt(ts, mt.apt, mi(ty, tm));
      item.tenancy = t.key; item.tenant = `${t.resident.first} ${t.resident.last}`;
      item.allocations = allocate(db, t, tx.amount, tx.date, pools.get(t.key) || 0);
      pools.set(t.key, (pools.get(t.key) || 0) + tx.amount);
    }
    items.push(item);
  }
  return { items, known, debits, before };
}

module.exports = { allocateFor, suggestedFrom, freshCredits, propose, allocate, payerKey, matchPayer, buildIndex };
