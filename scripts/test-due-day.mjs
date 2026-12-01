// the running month is owed from the 20th: before that, what is missing for it is not a debt, and paying it is not a credit
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const calc = require('../lib/calc');
const { snapshot } = require('../lib/snapshot');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const now = calc.mi(2026, 12);
// one tenant from October 2026 at 200 a month
const db = (...paid) => ({
  apartments: [{ apt: 1 }], owners: [], expenses: [], settings: { showDebt: true },
  residents: [{ key: 'a', apt: 1, first: 'A', last: 'B', status: '', entryYear: 2026, entryMonth: 10 }],
  tariffs: [{ year: 2026, fromMonth: 1, month: null, apt: null, amount: 200 }],
  payments: paid.map((amount) => ({ key: 'a', apt: 1, y: 2026, m: 10, amount })),
});
const dec = (late, ...paid) => { const r = calc.grid(db(...paid), 2026, now, late)[0]; return [r.balance, r.debt, r.months[11].status]; };

check('the 19th is before the due day, the 20th is not', [calc.isLate(new Date(2026, 11, 19)), calc.isLate(new Date(2026, 11, 20))], [false, true]);
check('before the 20th: an unpaid month is not a debt', dec(false, 400), [0, 0, 'pending']);
check('from the 20th: it is', dec(true, 400), [200, 200, 'pending']);
check('before the 20th: earlier months are still owed', dec(false, 200), [200, 200, 'pending']);
check('before the 20th: a part payment of the month is neither debt nor credit', dec(false, 500), [0, 0, 'pending']);
check('from the 20th: the rest of a part paid month is owed', dec(true, 500), [100, 100, 'partial']);
check('before the 20th: a month paid early is paid, not credit', dec(false, 600), [0, 0, 'paid']);
check('before the 20th: money beyond the month is still credit', dec(false, 700), [-100, 0, 'paid']);
check('earlier months are shown as before', calc.grid(db(200), 2026, now, false)[0].months.slice(9, 11).map((c) => c.status), ['paid', 'unpaid']);
check('the saved board says which side of the 20th it was made on', [snapshot(db(400), now, false).late, snapshot(db(400), now, false).grids[2026][0].debt, snapshot(db(400), now, true).grids[2026][0].debt], [false, 0, 200]);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
