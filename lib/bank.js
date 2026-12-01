// Parse the bank "עובר ושב" export (.xlsx) into transactions
const XLSX = require('xlsx');

function parseBank(buffer) {
  const wb = XLSX.read(buffer, { type: typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer) ? 'buffer' : 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const head = rows.findIndex((r) => r && String(r[0] || '').trim() === 'תאריך');
  if (head < 0) throw new Error('לא נמצאה שורת כותרת "תאריך" בקובץ הבנק');
  const out = [];
  for (const r of rows.slice(head + 1)) {
    if (!(r[0] instanceof Date)) continue;
    const d = new Date(r[0].getTime() + 12 * 3600e3); // xlsx lib returns local midnight minus a few seconds/hours
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const amount = Number(r[3]);
    if (isNaN(amount)) continue;
    const desc = String(r[2] || '').trim();
    const ref = String(r[5] || '').trim();
    const refNum = parseInt(ref, 10);
    const day = (v) => { if (!(v instanceof Date)) return null; const x = new Date(v.getTime() + 12 * 3600e3); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    const num = (v) => { const n = Number(v); return v === null || v === '' || isNaN(n) ? null : n; };
    const text = (v) => (v === null || v === undefined ? null : String(v).trim() || null);
    out.push({
      key: `${date}|${ref}|${amount}`, date, desc, amount, ref,
      refKey: isNaN(refNum) ? null : `${d.getFullYear()}|${refNum}`,
      // the rest of the row, as the bank wrote it (kept by record_bank_rows so the original data can be read back)
      valueDate: day(r[1]), balance: num(r[4]), fee: text(r[6]), channel: text(r[7]),
      raw: r.map((v) => (v instanceof Date ? day(v) : v)),
    });
  }
  return out;
}

// The account the file belongs to, from its header ("חשבון: 0111222333 | name"). Returns { number, name } (number '' when the file has none).
function parseBankAccount(buffer) {
  const wb = XLSX.read(buffer, { type: typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer) ? 'buffer' : 'array', cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
  for (const r of rows.slice(0, 15)) {
    const m = /^\s*חשבון\s*:\s*([\d-]+)\s*(?:\|\s*(.*))?$/.exec(String((r && r[0]) || ''));
    if (m) return { number: m[1], name: (m[2] || '').trim() };
  }
  return { number: '', name: '' };
}
// account numbers are the same when their digits are, leading zeros ignored
const accountDigits = (a) => String(a || '').replace(/\D/g, '').replace(/^0+/, '');
const sameAccount = (a, b) => !!accountDigits(a) && accountDigits(a) === accountDigits(b);

// The balance after the newest row: the row of the latest date that no other row of that day follows
// (a row follows another when its balance minus its amount is the other's balance). rows: { date, amount, balance }.
function currentBalance(rows) {
  const withBal = (rows || []).filter((r) => r.balance !== null && r.balance !== undefined);
  if (!withBal.length) return null;
  const last = withBal.reduce((m, r) => (String(r.date) > m ? String(r.date) : m), '');
  const day = withBal.filter((r) => String(r.date) === last);
  const newest = day.find((c) => !day.some((o) => o !== c && Math.abs(o.balance - o.amount - c.balance) < 0.005)) || day[0];
  return { amount: newest.balance, date: last };
}

// What became of a stored bank row, read from the other tables: a payment (apartments and months), a credit waiting for
// approval, an expense, ignored, recorded before the app kept bank rows (the workbook: a credit seen by key or reference, or a debit
// that is an expense of the same day and amount), or not imported at all.
function bankStatus(db, row) {
  const own = (db.ownerPayments || []).filter((p) => p.txKey === row.key);
  const pays = [...(db.payments || []).filter((p) => p.txKey === row.key), ...own];
  if (pays.length) return { kind: 'payment', apts: [...new Set(pays.map((p) => p.apt))], months: pays.map((p) => `${String(p.m).padStart(2, '0')}/${p.y}`), ...(own.length ? { owner: true } : {}) };
  if ((db.pending || []).some((p) => p.txKey === row.key)) return { kind: 'pending' };
  if ((db.expenses || []).some((e) => e.txKey === row.key)) return { kind: 'expense' };
  if (db.ignored && db.ignored[row.key]) return { kind: 'ignored' };
  const refNum = parseInt(row.ref, 10);
  const refKey = isNaN(refNum) ? null : `${String(row.date).slice(0, 4)}|${refNum}`;
  if ((db.bankSeen && db.bankSeen[row.key]) || (refKey && db.refSeen && db.refSeen[refKey])) return { kind: 'earlier' };
  // a debit the workbook already has as an expense (same day, same amount, no bank key on it): recorded earlier, not imported again
  if (row.amount < 0) {
    const [y, m, d] = String(row.date).split('-').map(Number);
    const e = (db.expenses || []).find((x) => !x.txKey && x.y === y && x.m === m && x.d === d && Math.abs(x.amount + row.amount) < 0.005);
    if (e) return { kind: 'earlier', expense: { category: e.category || '', desc: e.desc || '' } };
  }
  return { kind: 'none' };
}

// A cheque deposit ("הפקדת שיק שמספרה N") and its cancellation ("ביטול הפקדת שיקים : N", same amount, opposite sign, later or the same day)
// cancel each other: neither is income or an expense. Each cancellation takes the latest earlier deposit with the same cheque number and amount.
// Returns Map(key -> { pair: key of the other row, deposit: bool }).
function chequeCancellations(rows) {
  const dep = (r) => { const m = /הפקדת שיק שמספרה\s*0*(\d+)/.exec(r.desc || ''); return r.amount > 0 && m ? m[1] : null; };
  const can = (r) => { const m = /ביטול הפקדת שיקים\s*:?\s*0*(\d+)/.exec(r.desc || ''); return r.amount < 0 && m ? m[1] : null; };
  const out = new Map();
  const cancels = rows.filter((r) => can(r)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const c of cancels) {
    const n = can(c);
    const d = rows.filter((r) => dep(r) === n && !out.has(r.key) && Math.abs(r.amount + c.amount) < 0.005 && String(r.date) <= String(c.date))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (!d) continue;
    out.set(d.key, { pair: c.key, deposit: true });
    out.set(c.key, { pair: d.key, deposit: false });
  }
  return out;
}
const isChequeCancel = (desc) => /ביטול הפקדת שיקים/.test(desc || '');

module.exports = { parseBank, parseBankAccount, sameAccount, currentBalance, bankStatus, chequeCancellations, isChequeCancel };
