// What loading a bank file does to what the building already has recorded. The bank file is the one to trust, and a file is always
// read from its first row: for every row the answer is one of
//   known    the row is already recorded and complete (or ignored): nothing to do
//   fill     it is recorded (same bank key) but lacks something the bank has (reference, date): the record is completed
//   match    an older record of the same payment exists with no bank key (from the workbook): that record is completed and
//            tied to the bank row, no second record is made
//   new      nothing recorded: a payment (split over months, as before), a credit waiting for approval, or an expense
// A debit is matched the same way to an expense of the same month and the same amount (to the shekel: the workbook rounds), which
// then takes the exact amount, day and description of the bank. The monthly "bank fees" row of the workbook is replaced by the bank's
// own fee rows when the file covers the start of that month.
// The result is a proposal: nothing is written until the committee approves it, and the database checks every instruction again.
const { tenancies, tenancyAt, mi } = require('./calc');
const { chequeCancellations, isChequeCancel } = require('./bank');
const { buildIndex, matchPayer } = require('./match');

const FEE_CATEGORY = 'עמלות בנק';
const FEE_ROW = 'עמלות חשבון';   // the workbook's own monthly total of the bank's fees
const isFee = (desc) => /^עמלת|מס במקור/.test(String(desc || '').trim());
const day = (s) => Date.UTC(...String(s).split('-').map((x, i) => (i === 1 ? +x - 1 : +x)));
const near = (a, b) => Math.abs(a - b) < 0.005;
const monthIdx = (p) => mi(p.y, p.m);

function plan(db, txs) {
  const out = { fresh: [], expenses: [], merges: [], expenseMerges: [], feeReplace: [], known: 0, ignored: 0, cancelled: 0 };
  const payments = db.payments || []; const expenses = db.expenses || [];
  const cancelled = chequeCancellations(txs);
  const idx = buildIndex(db); const ts = tenancies(db);
  const claimedPay = new Set(); const claimedExp = new Set(); const feeMonths = new Set();
  const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date) || String(a.key).localeCompare(String(b.key)));
  const first = sorted.length ? sorted[0].date : null;
  const seen = (tx) => (db.bankSeen && db.bankSeen[tx.key]) || (tx.refKey && db.refSeen && db.refSeen[tx.refKey]);

  // the records a credit can be completed from, for one apartment: one payment of the same amount in the month of the bank row, or
  // several consecutive months that add up to the amount, one of them that month (a lump sum recorded as one payment per month).
  // Only the month of the bank row counts: a record of the month before belongs to another bank row, one that is not in this file
  function existingFor(apt, tx) {
    const txIdx = mi(+tx.date.slice(0, 4), +tx.date.slice(5, 7));
    const t = tenancyAt(ts, apt, txIdx); if (!t) return null;
    const rows = payments.filter((p) => p.key === t.key && !p.txKey && !p.heldBy && !claimedPay.has(p));   // cash held by a member waits for his own transfer (cashFor)
    let best = null;
    for (const p of rows) {
      if (!near(p.amount, tx.amount)) continue;
      if (p.date && Math.abs(day(p.date) - day(tx.date)) > 7 * 864e5) continue;
      if (monthIdx(p) === txIdx && !best) best = { p };
    }
    if (best) return { rows: [best.p], tenancy: t };
    const win = rows.filter((p) => monthIdx(p) >= txIdx - 6 && monthIdx(p) <= txIdx + 24).sort((a, b) => monthIdx(a) - monthIdx(b) || (a.id || 0) - (b.id || 0));
    let pick = null;
    for (let k = 2; k <= 8; k++) {
      for (let s = 0; s + k <= win.length; s++) {
        const g = win.slice(s, s + k);
        if (!near(g.reduce((x, p) => x + p.amount, 0), tx.amount)) continue;
        if (!g.some((p) => monthIdx(p) === txIdx)) continue;
        const c = Math.abs((monthIdx(g[0]) + monthIdx(g[k - 1])) / 2 - txIdx);
        if (!pick || c < pick.c) pick = { g, c };
      }
    }
    return pick ? { rows: pick.g, tenancy: t } : null;
  }
  const monthsOf = (rows) => rows.map((p) => `${p.m}/${p.y}`);
  const merge = (tx, how, rows, apt, tenancy, fill) => {
    rows.forEach((p) => claimedPay.add(p));
    out.merges.push({ key: tx.key, refKey: tx.refKey, ref: tx.ref, date: tx.date, desc: tx.desc, amount: tx.amount, how, ids: rows.map((p) => p.id), apt, tenancy, months: monthsOf(rows), fill });
  };

  function credit(tx) {
    if ((db.ownerPayments || []).some((p) => p.txKey === tx.key) || (db.pending || []).some((p) => p.txKey === tx.key)) { out.known++; return; }
    const linked = payments.filter((p) => p.txKey === tx.key);
    if (linked.length) {
      const fill = {};
      if (tx.ref && linked.some((p) => !p.ref)) fill.ref = tx.ref;
      if (tx.date && linked.some((p) => !p.date)) fill.date = tx.date;
      if (Object.keys(fill).length) merge(tx, 'fill', linked, linked[0].apt, linked[0].key, fill); else out.known++;
      return;
    }
    // the same bank reference on older records without a bank key (the workbook kept the reference of recent payments)
    const rn = parseInt(tx.ref, 10);
    if (!Number.isNaN(rn)) {
      const t = mi(+tx.date.slice(0, 4), +tx.date.slice(5, 7));
      const rows = payments.filter((p) => !p.txKey && !claimedPay.has(p) && p.ref != null && parseInt(p.ref, 10) === rn && Math.abs(monthIdx(p) - t) <= 12);
      if (rows.length && near(rows.reduce((x, p) => x + p.amount, 0), tx.amount)) { merge(tx, 'ref', rows, rows[0].apt, rows[0].key, { ref: tx.ref, date: tx.date }); return; }
    }
    if (seen(tx)) { out.known++; return; }
    // the same amount for the same tenancy, in the month of the bank row
    const m = matchPayer(db, idx, tx);
    const apts = m.apt ? [m.apt] : (m.candidates || []);
    const found = apts.map((apt) => ({ apt, r: existingFor(apt, tx) })).filter((x) => x.r);
    if (found.length === 1) { const f = found[0]; merge(tx, 'amount', f.r.rows, f.apt, f.r.tenancy.key, { ref: tx.ref, date: tx.date }); return; }
    out.fresh.push(tx);
  }

  function debit(tx) {
    if (expenses.some((e) => e.txKey === tx.key) || seen(tx)) { out.known++; return; }
    const amt = -tx.amount; const y = +tx.date.slice(0, 4); const m = +tx.date.slice(5, 7); const d = +tx.date.slice(8, 10);
    const cands = expenses.filter((e) => !e.txKey && !claimedExp.has(e) && e.y === y && e.m === m && Math.abs(e.amount - amt) < 1)
      .sort((a, b) => Math.abs(a.amount - amt) - Math.abs(b.amount - amt) || Math.abs((a.d || 0) - d) - Math.abs((b.d || 0) - d));
    if (cands.length) {
      const e = cands[0]; claimedExp.add(e);
      out.expenseMerges.push({ key: tx.key, refKey: tx.refKey, ref: tx.ref, date: tx.date, desc: tx.desc, amount: amt, id: e.id, was: { amount: e.amount, d: e.d, desc: e.desc, category: e.category } });
      return;
    }
    if (isFee(tx.desc)) feeMonths.add(y * 100 + m);
    out.expenses.push({ ...tx, amount: amt });
  }

  for (const tx of sorted) {
    if (cancelled.has(tx.key) || isChequeCancel(tx.desc)) { out.cancelled++; continue; }
    if (db.ignored && db.ignored[tx.key]) { out.ignored++; continue; }
    if (tx.amount > 0) credit(tx); else if (tx.amount < 0) debit(tx);
    else out.known++;
  }

  // the workbook's monthly fee total gives way to the bank's own fee rows, for a month whose start the file covers
  for (const ym of [...feeMonths].sort()) {
    const y = Math.floor(ym / 100); const m = ym % 100;
    if (!first || first > `${y}-${String(m).padStart(2, '0')}-03`) continue;
    const rows = expenses.filter((e) => !e.txKey && !claimedExp.has(e) && e.y === y && e.m === m && e.category === FEE_CATEGORY && e.desc === FEE_ROW && (e.source || 'workbook') === 'workbook');
    if (!rows.length) continue;
    rows.forEach((e) => claimedExp.add(e));
    out.feeReplace.push({ ym, ids: rows.map((e) => e.id), total: rows.reduce((s, e) => s + e.amount, 0), bank: out.expenses.filter((e) => isFee(e.desc) && +e.date.slice(0, 4) === y && +e.date.slice(5, 7) === m).reduce((s, e) => s + e.amount, 0) });
  }
  return out;
}

// Cash that tenants gave a committee member or the manager (payments with held_by, no bank row yet) is deposited in his own account and moved to the
// building's in one transfer. For a credit from that person: the one set of his cash payments, received before the transfer, that adds up to the amount
// to the agora. A suggestion only (null when nothing, or more than one set, adds up). `claimed` keeps two credits from taking the same payments.
const DAY = 864e5;
function cashFor(db, tx, holder, claimed = new Set()) {
  const to = day(tx.date);
  const rows = (db.payments || []).filter((p) => p.heldBy && !p.txKey && !claimed.has(p) && (p.method || '') === 'מזומן' && (!holder || String(p.heldBy).toLowerCase() === String(holder).toLowerCase()))
    .map((p) => ({ p, at: p.date ? day(p.date) : Date.UTC(p.y, p.m - 1, 1) }))
    .filter((x) => x.at <= to + 3 * DAY && x.at >= to - 150 * DAY).sort((a, b) => b.p.amount - a.p.amount).slice(0, 24);
  const target = Math.round(tx.amount * 100); const found = [];
  const walk = (i, left, chosen) => {
    if (found.length > 1) return;
    if (left === 0 && chosen.length) { found.push(chosen.slice()); return; }
    if (left < 0 || i >= rows.length) return;
    for (let j = i; j < rows.length; j++) {
      const a = Math.round(rows[j].p.amount * 100); if (a > left) continue;
      chosen.push(rows[j].p); walk(j + 1, left - a, chosen); chosen.pop();
      if (found.length > 1) return;
    }
  };
  walk(0, target, []);
  return found.length === 1 ? { rows: found[0] } : null;
}

module.exports = { plan, cashFor, isFee, FEE_CATEGORY, FEE_ROW };
