// the residents' saved board is rebuilt when a manager opens the app and it is from an earlier month or from before the
// day the month became due, and not otherwise
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const calc = require('../lib/calc');
const { createService } = require('../lib/service');
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`); };
const cur = calc.fromMi(calc.nowMi()); const prev = calc.fromMi(calc.nowMi() - 1);
const late = calc.isLate();
const run = async (saved, manage = true) => {
  const writes = [];
  const db = { apartments: [{ apt: 1 }], residents: [], owners: [], tariffs: [], payments: [], expenses: [], settings: {} };
  const svc = createService(db, { getBoard: async () => saved, saveSnapshot: async (d) => writes.push(d.now) }, { manage, isSuper: false, grantable: [] });
  const r = await svc.call('POST', '/api/snapshot/renew').then((x) => x.renewed, () => 'refused');
  return [r, writes];
};
check('a board from last month is rebuilt for this month', await run({ now: prev, late }), [true, [cur]]);
check('a board of this month is left alone', await run({ now: cur, late }), [false, []]);
check('a board of this month from the other side of the due day is rebuilt', await run({ now: cur, late: !late }), [true, [cur]]);
check('a board saved before there was a due day is rebuilt once', await run({ now: cur }), [true, [cur]]);
check('a building with no saved board gets one', await run(null), [true, [cur]]);
check('someone who does not manage the building rebuilds nothing', await run({ now: prev, late }, false), ['refused', []]);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
