// One page for everyone: a menu (bottom bar on phones, side menu on computers) and the sections the person's roles allow.
// Home = my apartment / debtors / all, with a full drill-down on every card for whoever manages the building.
(async () => {
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const fmt = (n) => Math.round(n).toLocaleString('he-IL');
const fdate = (d) => (d ? d.split('-').reverse().join('/') : '—');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MN = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יוני', 'יולי', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
const MF = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const STATUS_TXT = { paid: 'שולם', partial: 'חלקי', unpaid: 'לא שולם', pending: 'החודש, טרם שולם', prepaid: 'שולם מראש', future: 'עוד לא הגיע' };
const ROLE = { committee: 'ועד הבית', tenant: 'דייר', apt_owner: 'בעל דירה' };
const toast = (t) => { const e = $('#msg'); e.textContent = t; e.style.display = 'block'; setTimeout(() => { e.style.display = 'none'; }, 3500); };
const calc = VaadLib.calc;

/* ---------- who, and what they may see ---------- */
const ME = await Vaad.whoami();
if (!ME || !ME.building || !ME.consented) { Vaad.go('index.html'); return; }
const BLD = ME.building;
const STAFF = BLD.manage;                     // committee, buildings manager or super user: the building's full data
const BOARD = BLD.seesBoard;                  // may see every apartment's status
const PLATFORM = ME.isSuper || ME.isManager;  // may see everyone's roles
const myApts = BLD.linkedApts;                // apartments linked to this login as tenant or apartment owner
const store = Vaad.store(BLD.id, ME);
let DB = null; let SNAP = null; let SVC = null;
try {
  if (STAFF) { DB = await store.load(); SVC = VaadLib.service.createService(DB, store, Vaad.perms(ME)); } else SNAP = await store.getBoard();
} catch (e) { document.body.innerHTML = '<div class="wrap">שגיאה בטעינה: ' + esc(e.message) + '</div>'; return; }
// viewing as an apartment owner: the board shows only that owner's apartments, as the database would give them
if (ME.viewAs && ME.viewAs.role === 'apt_owner' && SNAP && SNAP.grids) {
  SNAP = { ...SNAP, grids: Object.fromEntries(Object.entries(SNAP.grids).map(([y, rows]) => [y, rows.filter((r) => r.apt === ME.viewAs.apt)])) };
}
if (!STAFF && !SNAP) { document.body.innerHTML = '<div class="wrap">עדיין לא פורסם מידע. נסו שוב מאוחר יותר.</div>'; return; }
const api = (m, u, b) => SVC.call(m, u, b);
// bring the residents' board up to this month; the screens here read the live data, so nothing waits for it
if (STAFF) api('POST', '/api/snapshot/renew').catch((e) => console.warn('board not renewed:', e.message));

/* ---------- header ---------- */
document.body.classList.toggle('staff', STAFF);
document.body.classList.add('hasmenu');
const ic = Vaad.ic;
/* ---------- narrow screens: the columns marked "opt" are hidden; a tap on the row shows them under it ---------- */
const labelFold = (t) => { const th = t.rows[0] ? [...t.rows[0].cells] : []; for (const r of t.rows) { if (r.cells.length !== th.length) continue; r.querySelectorAll('td.opt').forEach((td) => { const l = ((th[td.cellIndex] || {}).textContent || '').trim(); td.dataset.l = l ? l + ':' : ''; }); } };
document.querySelectorAll('table.t.fold').forEach((t) => new MutationObserver(() => labelFold(t)).observe(t, { childList: true, subtree: true }));
document.addEventListener('click', (e) => {
  if (!matchMedia('(max-width:600px)').matches) return;
  const tr = e.target.closest('table.fold tr');
  if (!tr || tr.querySelector('th') || !tr.querySelector('.opt') || e.target.closest('input,select,textarea,button,a,label')) return;
  tr.classList.toggle('fo');
});
$('#banner').innerHTML = ic('pin') + esc(BLD.name);
$('#banner').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(BLD.name);
document.title = BLD.name;
// a resident whose board is from an earlier month is told which month it is true for
const behind = !STAFF && SNAP.now && calc.mi(SNAP.now.y, SNAP.now.m) < calc.nowMi() && !(SNAP.viewer && SNAP.viewer.past);
$('#updated').textContent = STAFF ? '' : (behind ? `הנתונים נכונים ל${MF[SNAP.now.m - 1]} ${SNAP.now.y} · ` : '') + 'עודכן ' + SNAP.updated.split('-').reverse().join('/');

/* ---------- menu and routing: one flat list of screens, ← בית on every screen but home ---------- */
const SCREENS = [
  ['home', 'בית', 'home', '', 'home'],
  ['summary', 'גבייה מול הוצאות', 'chart', 'כספים', 'summary', () => STAFF],
  ['bank', 'תנועות בנק', 'bank', 'כספים', 'bank', () => STAFF],
  ['expenses', 'הוצאות', 'receipt', 'כספים', 'expenses', () => STAFF],
  ['tariffs', 'תעריפים', 'banknote', 'כספים', 'tariffs', () => STAFF],
  ['history', 'היסטוריית שינויים', 'clock', 'כספים', 'history', () => STAFF],
  ['apts', 'דירות', 'apartments', 'ניהול', 'people', () => STAFF],
  ['everyone', 'אנשים', 'users', 'ניהול', 'people', () => STAFF],
  ['share', 'מה הדיירים רואים', 'megaphone', 'ניהול', 'more', () => STAFF],
  ['backup', 'גיבוי נתונים', 'database', 'ניהול', 'more', () => STAFF],
];
const PANE = { apts: 'p-apts', everyone: 'p-everyone', share: 'm-share', backup: 'm-backup' };
const LEGACY = { people: 'everyone', more: 'share' };   // old #people/users style addresses
const ALIAS = { users: 'everyone' };                                          // the old roles list is now the one people table
const screens = SCREENS.filter((x) => !x[5] || x[5]());
const LOAD = { home: () => renderHome(), history: () => loadHistory(), tariffs: () => loadTariffs(), expenses: () => loadExpenses(), bank: () => loadBank(), summary: () => renderSummary(), apts: () => loadApts(), everyone: () => loadPeople(), share: () => loadShare(), backup: () => showLastBackup() };
let menuHtml = '<div class="mh"><span>תפריט</span><button id="mclose" aria-label="סגור">' + ic('x') + '</button></div>'; let grp = null;
for (const x of screens) {
  if (x[3] !== grp) { grp = x[3]; if (grp) menuHtml += `<h4>${grp}</h4>`; }
  menuHtml += `<a href="#${x[0]}" data-k="${x[0]}">${ic(x[2])} ${x[1]}</a>`;
}
// whoever belongs to several buildings switches between them from the menu (not while viewing as another role); the super user also has the platform page
const canSwitch = ME.memberships.length > 1 && !ME.viewAs;
menuHtml += '<h4>חשבון</h4><div class="who"><span dir="ltr">' + esc(ME.email) + '</span><br><span class="mute">' + BLD.roles.map((r) => Vaad.ROLE_LABEL[r]).join(', ') + '</span></div>' + (canSwitch ? '<a href="#" id="mswitch">' + ic('building') + ' החלף בניין</a>' : '') + (ME.isSuper ? '<a href="platform.html' + Vaad.keep + '">' + ic('building') + ' בניינים</a><a href="#" id="mview">' + ic('eye') + ' צפייה כתפקיד אחר</a>' : '') + (ME.viewAs ? '<a href="#" id="mviewend">' + ic('undo') + ' חזרה למנהל על</a>' : '') + '<a href="#" id="mout">' + ic('logout') + ' יציאה</a>';
$('#menu').innerHTML = menuHtml;
const setMenu = (on) => document.body.classList.toggle('mopen', on);
$('#mbtn').onclick = () => setMenu(true);
// the list of the person's buildings: a tap opens that building on its home screen (a full load, so nothing of this one stays)
function openSwitch() {
  const bg = document.createElement('div'); bg.className = 'dlg-bg';
  const many = ME.memberships.length > 8;
  const list = [...ME.memberships].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  bg.innerHTML = '<div class="dlg" role="dialog" aria-label="החלף בניין"><p><b>החלף בניין</b></p>' + (many ? '<input class="swq" placeholder="חיפוש בניין">' : '') +
    '<div class="swl">' + list.map((m) => `<button class="g${m.id === BLD.id ? ' cur' : ''}" data-b="${m.id}" data-n="${esc(m.name)}"${m.id === BLD.id ? ' aria-current="true"' : ''}><span>${esc(m.name)}</span><span class="mute">${[m.id === BLD.id ? 'הבניין הנוכחי' : '', ME.isSuper ? '' : m.roles.map((r) => Vaad.ROLE_LABEL[r]).join(', ')].filter(Boolean).join(' · ')}</span></button>`).join('') + '</div>' +
    '<div class="acts"><button class="g" data-c>ביטול</button></div></div>';
  const close = () => { bg.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  bg.onclick = (e) => {
    if (e.target === bg || e.target.closest('[data-c]')) return close();
    const b = e.target.closest('[data-b]'); if (!b) return;
    if (+b.dataset.b === BLD.id) return close();
    Vaad.choose(b.dataset.b); location.href = 'app.html' + Vaad.keep;
  };
  bg.oninput = (e) => { const q = e.target.value.trim(); bg.querySelectorAll('[data-b]').forEach((b) => b.classList.toggle('hide', !!q && !b.dataset.n.includes(q))); };
  document.addEventListener('keydown', key);
  document.body.appendChild(bg);
}
$('#menu').onclick = (e) => {
  const a = e.target.closest('a'); const c = e.target.closest('#mclose');
  if (c) return setMenu(false);
  if (!a) return;
  if (a.id === 'mout') { e.preventDefault(); return Vaad.signOut(); }
  if (a.id === 'mswitch') { e.preventDefault(); setMenu(false); return openSwitch(); }
  if (a.id === 'mview') { e.preventDefault(); setMenu(false); return openViewAs(); }
  if (a.id === 'mviewend') { e.preventDefault(); Vaad.setViewAs(null); return (location.href = 'app.html' + Vaad.keep); }
  setMenu(false);
};

/* ---------- the super user experiences the app as another role ---------- */
if (ME.viewAs) {
  const bar = document.createElement('div');
  bar.style.cssText = 'position:sticky;top:0;z-index:50;background:#7c3aed;color:#fff;padding:8px 12px;font-size:14px;text-align:center';
  bar.innerHTML = `${ic('eye')} אתם צופים כ<b>${esc(ME.viewAs.label)}</b> · פעולות נשמרות באמת · <a href="#" id="vaEnd" style="color:#fff;text-decoration:underline">חזרה למנהל על</a>`;
  document.body.prepend(bar);
  $('#vaEnd').onclick = (e) => { e.preventDefault(); Vaad.setViewAs(null); location.href = 'app.html' + Vaad.keep; };
}
function openViewAs() {
  const apts = DB ? DB.apartments.map((a) => a.apt) : [];
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:16px';
  box.innerHTML = `<div class="box pad" style="max-width:340px;width:100%"><h3>צפייה כתפקיד אחר</h3>
    <div class="mute">תראו את האפליקציה כפי שהתפקיד רואה אותה. הפעולות נשמרות באמת.</div>
    <div class="row"><select id="vaRole">${Object.entries(Vaad.VIEW_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <select id="vaApt" class="hide">${apts.map((a) => `<option>${a}</option>`).join('')}</select></div>
    <div class="row"><button class="b" id="vaGo">צפו</button><button class="g" id="vaCancel">ביטול</button></div></div>`;
  document.body.append(box);
  const sync = () => box.querySelector('#vaApt').classList.toggle('hide', !['tenant', 'apt_owner'].includes(box.querySelector('#vaRole').value));
  box.querySelector('#vaRole').onchange = sync;
  box.querySelector('#vaCancel').onclick = () => box.remove();
  box.querySelector('#vaGo').onclick = () => {
    const role = box.querySelector('#vaRole').value;
    const apt = ['tenant', 'apt_owner'].includes(role) ? +box.querySelector('#vaApt').value : null;
    Vaad.setViewAs({ b: BLD.id, role, apt });
    location.href = 'app.html' + Vaad.keep;
  };
}

const homeTabs = [...(myApts.length ? ['mine'] : []), ...(BOARD ? ['debt', 'all'] : [])];
let sec = 'home'; let sub = ''; let tab = homeTabs[0];
function route() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  let s = h[0] || 'home'; let u = h[1] || '';
  if (LEGACY[s]) s = u && PANE[u] ? u : LEGACY[s];
  if (ALIAS[s]) s = ALIAS[s];
  if (!screens.find((x) => x[0] === s)) s = 'home';
  if (s === 'home') { if (!homeTabs.includes(u)) u = homeTabs.includes(tab) ? tab : homeTabs[0]; tab = u; } else u = '';
  sec = s; sub = u;
  const def = screens.find((x) => x[0] === s);
  $$('#menu a[data-k]').forEach((a) => a.classList.toggle('on', a.dataset.k === s));
  ['home', 'bank', 'summary', 'expenses', 'tariffs', 'history', 'people', 'more'].forEach((k) => $('#sec-' + k).classList.toggle('hide', k !== def[4]));
  Object.entries(PANE).forEach(([k, id]) => $('#' + id).classList.toggle('hide', k !== s));
  document.body.classList.toggle('wide', s === 'bank');   // the bank table has many columns: it may use the whole width
  $('#scr').textContent = s === 'home' ? 'בית' : def[1];
  $('#homeBtn').classList.toggle('hide', s === 'home');
  setMenu(false);
  LOAD[s]();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

/* ================= HOME ================= */
const now = STAFF ? calc.fromMi(calc.nowMi()) : SNAP.now;
const firstYear = STAFF ? calc.fromMi(calc.startOf(DB)).y : 0;
const years = STAFF ? Array.from({ length: Math.max(1, now.y - firstYear + 1) }, (_, i) => firstYear + i) : SNAP.years;
let year = years.includes(now.y) || !years.length ? now.y : years[years.length - 1]; let openId = null;   // someone who left sees only their own years
for (const y of years) $('#year').add(new Option(y, y));
$('#year').value = year;
const VIEWER = (SNAP && SNAP.viewer) || null;   // a resident: whether they moved out, and the apartments they own today
$('#mlabels').innerHTML = MN.map((m, i) => `<span title="${MF[i]}">${i + 1}</span>`).join('');
$$('.tab').forEach((b) => { b.hidden = !homeTabs.includes(b.dataset.t); });
if (homeTabs.includes('mine')) $('.tab[data-t="mine"]').textContent = myApts.length > 1 ? 'הדירות שלי' : 'הדירה שלי';

function rowsFor(y) {
  if (STAFF) {
    const g = calc.grid(DB, y); const cnt = {}; g.forEach((r) => { cnt[r.apt] = (cnt[r.apt] || 0) + 1; });
    return g.map((r) => ({ apt: r.apt, key: r.key, name: r.name, tag: cnt[r.apt] > 1 ? (r.left ? 'דייר קודם' : 'דייר נוכחי') : undefined, left: r.left, debt: r.debt, balance: r.balance, months: r.months.map((c) => c.status), cells: r.months, vacant: r.vacant }));
  }
  return (SNAP.grids[y] || []).map((r) => ({ ...r, left: r.tag === 'דייר קודם' }));
}
function staffPayments(row, y) {
  const ts = calc.tenancies(DB); const t = ts.find((x) => x.key === row.key);
  return DB.payments.filter((p) => p.y === y && (ts.find((x) => x.key === p.key) || calc.tenancyAt(ts, p.apt, calc.mi(p.y, p.m))) === t)
    .map((p) => ({ id: p.id, y: p.y, m: p.m, amount: p.amount, method: p.method, date: p.date, src: p.src, note: p.note }))
    .sort((a, b) => a.m - b.m || String(a.date).localeCompare(String(b.date)));
}
const isOwing = (r) => r.debt > 0 || (r.debt === undefined && r.months.some((s) => s === 'unpaid' || s === 'partial'));
function badge(r) {
  if (r.vacant) return '<span class="badge b-old">ללא דייר</span>';
  const cur = r.months[now.m - 1];
  if (r.debt > 0) return `<span class="badge ${cur === 'partial' ? 'b-warn' : 'b-bad'}">חוב ${fmt(r.debt)} ₪</span>`;
  if (r.debt === undefined && isOwing(r)) return '<span class="badge b-bad">חסר תשלום</span>';
  if (r.left) return '<span class="badge b-old">שולם</span>';
  if (cur === 'pending' && year === now.y) return '<span class="badge b-wait">ממתין לחודש זה</span>';
  if (r.months.includes('prepaid')) return '<span class="badge b-pre">שולם מראש</span>';
  return '<span class="badge b-ok">שולם</span>';
}
function missing(r) {
  if (r.vacant) return '';
  const m = r.months.map((s, i) => (s === 'unpaid' || s === 'partial' ? MF[i] + (s === 'partial' ? ' (חלקי)' : '') : null)).filter(Boolean);
  if (m.length) return 'חסר: ' + m.join(', ') + '.';
  if (r.debt > 0) return 'יש חוב מחודשים בשנים קודמות.';
  if (r.months[now.m - 1] === 'pending' && year === now.y) return 'החודש הנוכחי טרם שולם.';
  return 'הכל שולם עד היום.';
}
function payTable(list, title) {
  if (!list.length) return `<div class="pays"><h3>${title}</h3><div class="foot">אין תשלומים רשומים בשנת ${year}.</div></div>`;
  const total = list.reduce((s, p) => s + p.amount, 0);
  return `<div class="pays"><h3>${title}</h3><table class="p"><tr><th>תאריך</th><th>עבור חודש</th><th>סכום</th><th>אמצעי</th></tr>` +
    list.map((p) => `<tr><td>${fdate(p.date)}</td><td>${MF[p.m - 1]}</td><td class="n">${fmt(p.amount)} ₪</td><td>${esc(p.method || '')}</td></tr>`).join('') +
    `<tr class="tot"><td colspan="2">סה״כ שולם</td><td class="n">${fmt(total)} ₪</td><td></td></tr></table>` +
    (list.some((p) => !p.date) ? '<div class="foot">תשלומים ישנים מוצגים בלי תאריך.</div>' : '') + '</div>';
}
// the owner's account of an apartment (charges asked from an owner who does not live there), apart from the resident's months
let OPEN = null;   // apartment -> what its owner still owes; read once per drawing of a screen
const ownerOpen = (apt) => {
  if (!OPEN) { OPEN = new Map(); for (const c of calc.ownerCharges(DB)) OPEN.set(c.apt, (OPEN.get(c.apt) || 0) + Math.max(0, c.amount - c.paid)); }
  return OPEN.get(apt) || 0;
};
function ownerPanel(apt) {
  const charges = calc.ownerCharges(DB).filter((c) => c.apt === apt);
  const paid = (DB.ownerPayments || []).filter((p) => p.apt === apt).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (!charges.length && !paid.length) return '';
  const open = charges.reduce((s, c) => s + Math.max(0, c.amount - c.paid), 0);
  const names = charges.length ? charges[charges.length - 1].owners : '';
  return `<div class="pays"><h3>חשבון בעל הדירה${names ? ` · ${esc(names)}` : ''}</h3><div class="balrow">${open > 0 ? `<b class="bad">חוב ${fmt(open)} ₪</b>` : '<b class="good">שולם</b>'}</div>` +
    (charges.length ? '<table class="p"><tr><th>חודש</th><th>על מה</th><th>חיוב</th><th>שולם</th></tr>' + charges.map((c) => `<tr><td>${MN[c.m - 1]} ${c.y}</td><td>${esc(c.reason)}</td><td class="n">${fmt(c.amount)} ₪</td><td class="n">${fmt(c.paid)} ₪</td></tr>`).join('') + '</table>' : '') +
    (paid.length ? '<h3>תשלומי בעל הדירה</h3><table class="p"><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th><th></th></tr>' + paid.map((p) => `<tr><td>${fdate(p.date)}</td><td class="n">${fmt(p.amount)} ₪</td><td>${esc(p.method)}${p.src === 'bank' ? ' ' + ic('bank') : ''}</td><td><button class="g" data-delown="${p.id}" aria-label="מחק">${ic('x')}</button></td></tr>`).join('') + '</table>' : '') +
    (open > 0 ? `<div class="row"><button class="b" data-ownpay="${apt}">+ תשלום של בעל הדירה</button></div>` : '') + '</div>';
}
function ownerPaymentDialog(apt) {
  const open = ownerOpen(apt);
  return Vaad.form({
    title: `תשלום של בעל דירה ${apt}`,
    ok: 'הוסף תשלום',
    fields: [
      { k: 'amount', label: 'סכום ₪', type: 'number', width: 100, value: open, row: 'how' },
      { k: 'method', label: 'אמצעי תשלום', type: 'select', options: ['מזומן', 'שיק', 'העברה בנקאית', 'הוראת קבע'].map((t) => ({ v: t, t })), row: 'how' },
      { k: 'date', label: 'תאריך', type: 'date', value: new Date().toLocaleDateString('en-CA'), row: 'how' },
      { k: 'hint', type: 'note', text: () => `בעל הדירה חייב ${fmt(open)} ₪. תשלום חלקי נזקף לחיוב הישן ביותר.` },
    ],
    onSubmit: (v) => api('POST', '/api/owner-payment', { apt, amount: v.amount, method: v.method, date: v.date || null }),
  });
}
// what the apartment's owner sees of their separate account (all years: an unpaid charge must not disappear with the year)
function myOwnerBox(account, apt) {
  const charges = account.charges.filter((c) => c.apt === apt); const paid = account.payments.filter((p) => p.apt === apt);
  if (!charges.length && !paid.length) return '';
  const open = charges.reduce((s, c) => s + Math.max(0, c.amount - c.paid), 0);
  return `<div class="pays"><h3>החיובים שלי כבעל הדירה</h3><div class="balrow">${open > 0 ? `<b class="bad">לתשלום ${fmt(open)} ₪</b>` : '<b class="good">שולם</b>'}</div>` +
    (charges.length ? '<table class="p"><tr><th>חודש</th><th>על מה</th><th>סכום</th><th>שולם</th></tr>' + charges.map((c) => `<tr><td>${MN[c.m - 1]} ${c.y}</td><td>${esc(c.reason)}</td><td class="n">${fmt(c.amount)} ₪</td><td class="n">${fmt(c.paid)} ₪</td></tr>`).join('') + '</table>' : '') +
    (paid.length ? '<h3>התשלומים שלי כבעל הדירה</h3><table class="p"><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th></tr>' + paid.map((p) => `<tr><td>${fdate(p.date)}</td><td class="n">${fmt(p.amount)} ₪</td><td>${esc(p.method)}</td></tr>`).join('') + '</table>' : '') + '</div>';
}
// full detail for whoever manages the building: exact amounts per month, balance, payments with dates, add and delete
function detailPanel(r) {
  if (r.vacant) return '<div class="pays"><div class="foot">אין דייר בדירה. הוסיפו דייר כדי לרשום תשלומים.</div></div>' + ownerPanel(r.apt);
  const list = staffPayments(r, year);
  const cells = r.cells.filter((c) => c.status !== 'na');
  const total = list.reduce((s, p) => s + p.amount, 0);
  const bal = r.balance;
  const balTxt = bal > 0 ? `<b class="bad">חוב ${fmt(bal)} ₪</b>` : bal < 0 ? `<b class="good">זכות ${fmt(-bal)} ₪</b>` : '<b>מאוזן</b>';
  const pick = cells.find((c) => ['unpaid', 'partial', 'pending'].includes(c.status)) || cells.find((c) => c.m === now.m) || cells[0];
  const sugg = pick ? Math.max(0, pick.due - pick.paid) || pick.due : '';
  PAYROW[r.key] = { cells, pick, sugg };
  return `<div class="pays"><div class="balrow">יתרה כוללת: ${balTxt}</div>` +
    (cells.length ? `<h3>חודשים ב-${year}</h3><table class="p"><tr><th>חודש</th><th>לתשלום</th><th>שולם</th><th>מצב</th></tr>` +
      cells.map((c) => `<tr><td>${MF[c.m - 1]}</td><td class="n">${fmt(c.due)} ₪${calc.collectionsOf(DB, r.apt, year, c.m).map((x) => `<br><small class="mute">כולל ${fmt(x.amount)} ₪ ${esc(x.reason)}</small>`).join('')}</td><td class="n">${fmt(c.paid)} ₪</td><td>${STATUS_TXT[c.status]}</td></tr>`).join('') + '</table>' : '') +
    `<h3>תשלומים ב-${year}</h3>` + (list.length
      ? '<table class="p"><tr><th>תאריך</th><th>עבור</th><th>סכום</th><th>אמצעי</th><th></th></tr>' +
        list.map((p) => `<tr><td>${fdate(p.date)}</td><td>${MN[p.m - 1]}</td><td class="n">${fmt(p.amount)} ₪</td><td title="${esc(p.note || '')}">${esc(p.method || '')}${p.src === 'bank' ? ' ' + ic('bank') : ''}</td><td><button class="g" data-delpay="${p.id}" aria-label="מחק">${ic('x')}</button></td></tr>`).join('') +
        `<tr class="tot"><td colspan="2">סה״כ שולם</td><td class="n">${fmt(total)} ₪</td><td colspan="2"></td></tr></table>` +
        (list.some((p) => !p.date) ? '<div class="foot">תשלומים ישנים מוצגים בלי תאריך.</div>' : '')
      : `<div class="foot">אין תשלומים רשומים בשנת ${year}.</div>`) +
    `<div class="row"><button class="b" data-addpay="${esc(r.key)}">+ הוסף תשלום</button></div></div>` + (r.left && DB.residents.some((x) => x.apt === r.apt && x.status !== 'עזב') ? '' : ownerPanel(r.apt));
}
// recording a payment for one apartment (the apartment's open panel only shows a button): month, amount, method and date in a dialog
const PAYROW = {};   // apartment key -> the months and the suggested month and amount of its panel
async function addPaymentDialog(key) {
  const c = PAYROW[key]; if (!c) return null;
  // who may hold cash: the committee of the building, and whoever is signed in when they manage it (a manager)
  let holders = [];
  try { holders = (await api('GET', '/api/members')).filter((m) => m.role === 'committee' && m.email).map((m) => ({ v: m.email.toLowerCase(), t: m.name || m.email })); } catch (e) { holders = []; }
  const me = String(ME.email || '').toLowerCase();
  if (STAFF && me && !holders.some((h) => h.v === me)) holders.unshift({ v: me, t: 'אני' });
  return Vaad.form({
    title: 'הוספת תשלום',
    ok: 'הוסף תשלום',
    fields: [
      { k: 'm', label: 'חודש', type: 'select', options: c.cells.map((x) => ({ v: String(x.m), t: MF[x.m - 1] })), value: c.pick ? String(c.pick.m) : undefined, row: 'for' },
      { k: 'amount', label: 'סכום ₪', type: 'number', width: 100, value: c.sugg, row: 'for' },
      { k: 'method', label: 'אמצעי תשלום', type: 'select', options: ['מזומן', 'שיק', 'העברה בנקאית', 'הוראת קבע'].map((t) => ({ v: t, t })), row: 'how' },
      { k: 'date', label: 'תאריך', type: 'date', value: new Date().toLocaleDateString('en-CA'), row: 'how' },
      { k: 'heldBy', label: 'התקבל אצל', type: 'select', options: [{ v: '', t: 'הופקד כבר בחשבון הבניין' }, ...holders], value: holders.some((h) => h.v === me) ? me : '', show: (v) => v.method === 'מזומן' },
    ],
    onSubmit: (v) => api('POST', '/api/payment', { key, y: year, m: +v.m, amount: v.amount, method: v.method, date: v.date || null, heldBy: v.method === 'מזומן' ? v.heldBy || null : null }),
  });
}
const idOf = (r) => r.key || (r.apt + '|' + (r.tag || ''));
function card(r, withMore) {
  const open = withMore && openId === idOf(r);
  const more = withMore ? `<div class="more">${esc(missing(r))}${STAFF && open ? detailPanel(r) : ''}</div>` : '';
  return `<div class="card ${open ? 'open' : ''}" data-id="${esc(idOf(r))}"><div class="top"><div class="num">${r.apt}</div>
    <div class="who">${esc(r.name || 'דירה ' + r.apt)}<small>${r.tag || ''}${STAFF && !r.left && ownerOpen(r.apt) > 0 ? ` · חוב בעלים ${fmt(ownerOpen(r.apt))} ₪` : ''}</small></div>${badge(r)}</div>
    <div class="strip">${r.months.map((s, i) => `<i class="${s}" title="${MF[i]}"></i>`).join('')}</div>${more}</div>`;
}
const ownsNow = (a) => !VIEWER || VIEWER.ownedNow.includes(a);
async function tenantsOfMyApartments() {
  const owned = new Set(BLD.ownerApts.filter(ownsNow));
  if (!owned.size) return [];
  if (STAFF) return DB.residents.filter((r) => owned.has(r.apt) && r.status !== 'עזב');
  return store.getAptTenants();
}
const telLink = (p) => (p ? `<a class="tel" href="tel:${esc(p.replace(/[^\d+]/g, ''))}">${esc(p)}</a>` : '');
function tenantsBox(list, apt) {
  const here = list.filter((r) => r.apt === apt);
  if (!here.length) return '<div class="pays"><h3>הדייר בדירה</h3><div class="foot">אין דייר רשום בדירה כרגע.</div></div>';
  return '<div class="pays"><h3>הדייר בדירה</h3>' + here.map((r) => `<div class="res"><div>${esc(r.first)} ${esc(r.last)}${r.first2 ? ` ו${esc(r.first2)} ${esc(r.last2 || r.last)}` : ''}${(r.others || []).map((o) => `, ${esc(o.first)} ${esc(o.last)}`).join('')}<small>${esc(r.role || '')}</small></div><div>${telLink(r.phone1)}${r.phone2 ? '<br>' + telLink(r.phone2) : ''}${(r.others || []).filter((o) => o.phone).map((o) => '<br>' + telLink(o.phone)).join('')}</div></div>`).join('') + '</div>';
}

let seq = 0;
// what a committee enters first in a new building; it disappears when all three are done
function renderChecklist() {
  const box = $('#checklist');
  const steps = STAFF ? [
    ['הגדירו תעריף חודשי', DB.tariffs.some((t) => !t.month && !t.apt), '#tariffs'],
    ['הוסיפו את הדיירים', DB.residents.length > 0, '#apts'],
    ['רשמו את בעלי הדירות', DB.owners.length > 0, '#apts'],
  ] : [];
  box.classList.toggle('hide', !steps.length || steps.every((x) => x[1]));
  box.classList.add('checklist');
  box.innerHTML = '<h3>להתחיל להפעיל את הבניין</h3><div class="mute">שלושה צעדים ראשונים:</div><ul style="padding-inline-start:20px;margin:8px 0 0">' +
    steps.map((x) => `<li class="${x[1] ? 'done' : ''}">${x[1] ? ic('checkCircle', 'ok') : ic('circle')} <a href="${x[2]}">${x[0]}</a></li>`).join('') + '</ul>';
}
async function renderHome() {
  OPEN = null;
  updatePend();
  renderChecklist();
  $$('.tab').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
  const all = rowsFor(year); const listed = all.filter((r) => !r.left); const current = listed.filter((r) => !r.vacant); const idx = now.m - 1;
  if (!STAFF && !all.length && !(tab === 'mine' && BLD.ownerApts.length)) {   // a building nobody has set up yet
    $('#sum').innerHTML = ''; $('#q').hidden = true; $('#mlabels').style.display = 'none'; $('#oldBox').style.display = 'none';
    $('#list').innerHTML = '<div class="empty">הבניין עוד לא הוגדר. כשהוועד ישלים, התשלומים יופיעו כאן.</div>';
    return;
  }
  const paidNow = current.filter((r) => ['paid', 'prepaid'].includes(r.months[idx])).length;
  const owing = new Set(all.filter(isOwing).map((r) => r.apt)).size;
  $('#sum').innerHTML = BOARD && year === now.y && !(VIEWER && VIEWER.past) ? `<div><small>שילמו ${MF[idx]}</small><b>${paidNow} מתוך ${current.length}</b></div><div><small>דירות עם חוב</small><b class="${owing ? 'bad' : ''}">${owing}</b></div>` : '';
  if (STAFF && BOARD && year === now.y) refreshBankInfo().then((i) => { if (i && i.balance && !$('#balBox')) $('#sum').insertAdjacentHTML('beforeend', `<div id="balBox"><small>יתרת הבנק (${fdate(i.balance.date)})</small><b class="${i.balance.amount < 0 ? 'bad' : ''}">${fmt(i.balance.amount)} ₪</b></div>`); });
  $('#q').hidden = tab !== 'all';
  $('#mlabels').style.display = tab === 'mine' && !myApts.length ? 'none' : '';
  const my = ++seq;
  $('#oldBox').style.display = 'none';

  if (tab === 'mine') {
    if (!myApts.length) { $('#list').innerHTML = `<div class="empty">אין דירה מקושרת לחשבון הזה.<br>${BLD.grantable.includes('tenant') ? 'אפשר לקשר דירה בתפריט "אנשים".' : 'בקשו מוועד הבית לקשר את הדירה שלכם.'}</div>`; return; }
    const rowOf = (a) => listed.find((r) => r.apt === a);
    $('#list').innerHTML = myApts.map((a) => `<div class="aptsec" data-apt="${a}">${rowOf(a) ? card(rowOf(a), false) : `<div class="empty">${STAFF ? `דירה ${a} לא נמצאה` : `דירה ${a}: אין תשלומים להצגה בשנה הזו`}</div>`}<div class="tn"></div><div class="own"></div><div class="cl"></div><div class="pp"><div class="pays foot">טוען תשלומים…</div></div></div>`).join('');
    let tenants = []; let tenErr = '';
    let charges = [];
    if (!STAFF) { try { charges = await store.getMyCollections(); } catch (e) { /* the list is extra: the payments still show */ } }
    let account = { charges: [], payments: [] };
    if (!STAFF && BLD.ownerApts.length) { try { account = await store.getMyOwnerAccount(); } catch (e) { toast('לא הצלחנו לטעון את חשבון בעל הדירה: ' + e.message); } }
    if (my !== seq) return;
    try { tenants = await tenantsOfMyApartments(); } catch (e) { tenErr = e.message; }
    for (const a of myApts) {
      const sec2 = $(`.aptsec[data-apt="${a}"]`); if (!sec2) continue;
      if (BLD.ownerApts.includes(a) && ownsNow(a)) sec2.querySelector('.tn').innerHTML = tenErr ? `<div class="pays foot">לא הצלחנו לטעון את פרטי הדייר: ${esc(tenErr)}</div>` : tenantsBox(tenants, a);
      sec2.querySelector('.own').innerHTML = myOwnerBox(account, a);
      const mine = charges.filter((c) => c.apt === a && c.y === year);
      if (mine.length) sec2.querySelector('.cl').innerHTML = `<div class="pays"><h3>גבייה מיוחדת ב-${year}</h3><table class="p"><tr><th>חודש</th><th>על מה</th><th>סכום</th></tr>` +
        mine.map((c) => `<tr><td>${MF[c.m - 1]}</td><td>${esc(c.reason)}</td><td class="n">${fmt(c.amount)} ₪</td></tr>`).join('') + '</table></div>';
      const title = BLD.tenantApts.includes(a) ? 'התשלומים שלי ב-' + year : (ownsNow(a) ? 'תשלומי הדייר הנוכחי ב-' : 'תשלומים בדירה ב-') + year;
      try {
        if (STAFF) sec2.querySelector('.pp').innerHTML = rowOf(a) ? detailPanel(rowOf(a)) : '';
        else { const list = await store.getAptPayments(a, year); if (my !== seq) return; sec2.querySelector('.pp').innerHTML = payTable(list, title); }
      } catch (e) { if (my === seq) sec2.querySelector('.pp').innerHTML = '<div class="pays foot">לא הצלחנו לטעון תשלומים: ' + esc(e.message) + '</div>'; }
    }
    return;
  }
  if (tab === 'debt') {
    const owe = all.filter(isOwing).sort((a, b) => (b.debt || 0) - (a.debt || 0) || a.apt - b.apt);
    $('#list').innerHTML = owe.map((r) => card(r, true)).join('') || '<div class="empty">אין חייבים. כולם שילמו</div>';
    return;
  }
  const q = $('#q').value.trim();
  const match = (r) => !q || String(r.apt) === q || (r.name || '').includes(q);
  const cur = listed.filter(match).sort((a, b) => (isOwing(b) ? 1 : 0) - (isOwing(a) ? 1 : 0) || a.apt - b.apt);
  $('#list').innerHTML = cur.map((r) => card(r, true)).join('') || '<div class="empty">לא נמצאו דירות</div>';
  const old = all.filter((r) => r.left && match(r));
  $('#oldBox').style.display = old.length ? '' : 'none';
  $('#oldSum').textContent = `דיירים קודמים (${old.length})`;
  $('#oldList').innerHTML = old.map((r) => card(r, true)).join('');
}
$$('.tab').forEach((b) => { b.onclick = () => { openId = null; location.hash = '#home/' + b.dataset.t; }; });
$('#year').onchange = (e) => { year = +e.target.value; openId = null; renderHome(); };
$('#q').oninput = renderHome;
$('#sec-home').addEventListener('click', async (e) => {
  const ap = e.target.closest('[data-addpay]');
  if (ap) { if (await addPaymentDialog(ap.dataset.addpay)) { toast('התשלום נוסף'); renderHome(); } return; }
  const del = e.target.closest('[data-delpay]');
  if (del) {
    if (!(await Vaad.ask({ ok: 'מחק', text: 'למחוק את התשלום?' }))) return;
    try { await api('DELETE', '/api/payment/' + del.dataset.delpay); toast('התשלום נמחק'); renderHome(); } catch (err) { toast(err.message); }
    return;
  }
  const own = e.target.closest('[data-ownpay]');
  if (own) { if (await ownerPaymentDialog(+own.dataset.ownpay)) { toast('התשלום נוסף'); renderHome(); } return; }
  const delOwn = e.target.closest('[data-delown]');
  if (delOwn) {
    if (!(await Vaad.ask({ ok: 'מחק', text: 'למחוק את התשלום של בעל הדירה?' }))) return;
    try { await api('DELETE', '/api/owner-payment/' + delOwn.dataset.delown); toast('התשלום נמחק'); renderHome(); } catch (err) { toast(err.message); }
    return;
  }
  const c = e.target.closest('.card[data-id]');
  if (!c || tab === 'mine' || e.target.closest('.more')) return;
  openId = openId === c.dataset.id ? null : c.dataset.id; renderHome();
});

/* ================= BANK FILE UPLOAD (tnuot: the review of an open file; nothing is stored until the save) ================= */
let IMP = null; let FILE = null;
const MCACHE = new Map();   // months of a tenancy around a date: due and still open
$('#bankFile').onchange = (e) => { FILE = e.target.files[0]; preview(); };
// while a file is under review, the stored rows and their filters step aside
const reviewing = (on) => { $('#sec-bank').classList.toggle('reviewing', !!on); stickTops(); };
// a file that is not loaded: say why where it stays visible, and forget it
function rejectFile(msg) {
  FILE = null; $('#bankFile').value = ''; IMP = null; reviewing(false);
  ['#impCard', '#impSureCard', '#expCard', '#mrgCard', '#impActions'].forEach((s) => $(s).classList.add('hide'));
  $('#impInfo').innerHTML = `<b class="bad">${esc(msg)}</b>`; toast(msg);
}
async function preview() {
  if (!FILE) return;
  const buf = await FILE.arrayBuffer();
  MCACHE.clear();
  try { IMP = await api('POST', '/api/import/preview', buf); } catch (e) { return rejectFile(e.message); }
  if (IMP.needAccount) {   // the building has no bank account yet: the file's account becomes the building's account only if the user confirms it
    const a = IMP.needAccount;
    if (!(await Vaad.ask({ ok: 'קבע וטען', text: `לבניין עוד לא הוגדר חשבון בנק.\nהקובץ שייך לחשבון ${a.number}${a.name ? `\n(${a.name})` : ''}.\nלקבוע אותו כחשבון הבנק של הבניין ולטעון את הקובץ?\nהחשבון ייקבע רק כשתשמרו.` }))) return rejectFile('הקובץ לא נטען: חשבון הבנק של הבניין לא הוגדר.');
    try { IMP = await api('POST', `/api/import/preview?account=${encodeURIComponent(a.number)}`, buf); } catch (e) { return rejectFile(e.message); }
  }
  // a credit the server is sure about goes to its apartment; any other waits for approval unless an apartment is picked here
  for (const it of IMP.items) {
    it.suggest = it.sure ? null : it.apt; it.sel = true; it.learn = false; it.manual = false; it.open = false;
    it.pick = it.sure ? String(it.apt) : '';
    it.lines = it.sure ? [{ apt: it.apt, tenancy: it.tenancy, tenant: it.tenant, amount: it.amount, allocations: it.allocations }] : null;
  }
  const nMerge = IMP.merges.length + IMP.expenseMerges.length + IMP.feeReplace.length;
  const todo = IMP.items.length || IMP.expenses.length || nMerge || IMP.newRows;
  $('#impInfo').textContent = `בקובץ ${IMP.total} תנועות, נקראו מהשורה הראשונה · רשומות ושלמות: ${IMP.known}${IMP.ignored ? ' · מדולגות: ' + IMP.ignored : ''}${IMP.newRows ? ` · שורות בנק חדשות: ${IMP.newRows}` : ''}${todo ? '. עד השמירה לא נשמר דבר.' : '. אין בו מה לשמור.'}`;
  reviewing(todo);
  renderImp();
  await loadBank();
}
const allocText = (a) => a.map((x) => `${x.m}/${x.y}:${x.amount}`).join(', ');
function parseAlloc(t) { return t.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const m = /^(\d{1,2})\/(\d{4}):(\d+(?:\.\d+)?)$/.exec(s); if (!m) throw new Error('פורמט חלוקה: 9/2026:570, 10/2026:570'); return { m: +m[1], y: +m[2], amount: +m[3] }; }); }
const round2 = (n) => Math.round(n * 100) / 100;

// who lived in an apartment in the month of a bank row (both, when it changed that month)
function aptLabel(a, date) {
  const [y, m] = date.split('-').map(Number); const idx = calc.mi(y, m);
  const names = calc.tenancies(DB).filter((t) => t.apt === a && t.from <= idx && idx <= t.to).map((t) => calc.joinNames(calc.householdOf(t.resident)).join(', '));
  return names.length ? `${a} · ${names.join(' / ')}` : `${a}`;
}
function aptOptions(date, sel, first) {
  const apts = DB.apartments.map((a) => a.apt).sort((x, y) => x - y);
  const order = first ? [first, ...apts.filter((a) => a !== first)] : apts;
  return order.map((a) => `<option value="${a}"${String(a) === String(sel) ? ' selected' : ''}>${esc(aptLabel(a, date))}${a === first ? ' (הצעה)' : ''}</option>`).join('');
}
function monthsText(al) {
  const by = new Map();
  for (const a of [...al].sort((p, q) => p.y - q.y || p.m - q.m)) { if (!by.has(a.y)) by.set(a.y, []); by.get(a.y).push(a.m); }
  return [...by].map(([y, ms]) => `${ms.join(', ')}/${y}`).join(' · ') || '—';
}
function rowSummary(it) {
  if (it.pick === 'ignore') return '<span class="mute">תדולג</span>';
  if (it.pick === 'cash') return 'מקושר לתשלומי המזומן';
  if (!it.lines) return '<span class="mute">ימתין לאישור הוועד</span>';
  const s = it.lines.length > 1 || it.pick === 'split' ? it.lines.map((l) => `${l.apt || '?'}: ${fmt2(l.amount)}`).join(' · ') : monthsText(it.lines[0].allocations);
  return `${esc(s)} <button class="g det" type="button">${it.open ? 'סגור' : 'פרטים'}</button>`;
}
// what is still to place: every month amount of every apartment against the amount in the bank
function totText(it) {
  const placed = round2(it.lines.reduce((s, l) => s + l.allocations.reduce((t, a) => t + a.amount, 0), 0));
  const left = round2(it.amount - placed);
  return left === 0 ? `<b class="good">חולקו כל ${fmt2(it.amount)} ₪</b>` : `<b class="bad">חולקו ${fmt2(placed)} מתוך ${fmt2(it.amount)} ₪ · ${left > 0 ? 'נותרו' : 'עודף של'} ${fmt2(Math.abs(left))} ₪</b>`;
}
// one apartment's months: from the oldest open month (up to a year back) to a little after the payment; the debt of each, and what goes to it
function monthCells(l, date) {
  const [y, m] = date.split('-').map(Number); const tx = calc.mi(y, m);
  const al = new Map(l.allocations.map((a) => [calc.mi(a.y, a.m), a.amount]));
  const info = new Map((l.info ? l.info.months : []).map((x) => [calc.mi(x.y, x.m), x]));
  const open = [...info].filter(([i, x]) => x.open > 0 && i >= tx - 12).map(([i]) => i);
  const lo = Math.min(tx, ...open, ...al.keys()); const hi = Math.min(tx + 24, Math.max(tx + 2, ...al.keys()));
  let out = '';
  for (let i = lo; i <= hi; i++) {
    const x = info.get(i); const d = calc.fromMi(i); const v = al.get(i) || '';
    out += `<label class="mchip${v ? ' on' : ''}${i === tx ? ' tx' : ''}"><b>${d.m}/${String(d.y).slice(2)}</b><span class="mute">${x ? (x.open > 0 ? 'חוב ' + fmt2(x.open) : 'שולם') : '—'}</span><input class="mamt" inputmode="decimal" data-mi="${i}" value="${v}" aria-label="סכום לחודש ${d.m}/${d.y}"></label>`;
  }
  return `<div class="mgrid">${out}</div>`;
}
function detailHtml(it) {
  const split = it.lines.length > 1 || it.pick === 'split';
  const lines = it.lines.map((l, j) => `<div class="ln" data-j="${j}">${split
    ? `<div class="row"><select class="lapt" aria-label="דירה"><option value="">דירה</option>${aptOptions(it.date, l.apt)}</select> <input class="lamt" inputmode="decimal" style="width:90px;margin:0" value="${l.amount || ''}" aria-label="סכום לדירה"> ₪${it.lines.length > 2 ? ' <button class="g lrm" type="button" title="הסר את הדירה">✕</button>' : ''}</div>`
    : `<div class="mute">${esc(l.tenant || '')}</div>`}${l.apt ? monthCells(l, it.date) : ''}</div>`).join('');
  return `${lines}${split ? '<button class="g ladd" type="button">+ עוד דירה</button>' : ''}<div class="mtot">${totText(it)}</div>`;
}
function impRow(it, i) {
  const opts = `<option value="">— בלי דירה (ימתין לאישור)</option><option value="ignore"${it.pick === 'ignore' ? ' selected' : ''}>התעלם</option>${aptOptions(it.date, it.pick, it.suggest)}<option value="split"${it.pick === 'split' ? ' selected' : ''}>פיצול בין כמה דירות</option>${it.cash ? `<option value="cash"${it.pick === 'cash' ? ' selected' : ''}>קשר למזומן שנרשם (דירות ${it.cash.apts.join(', ')})</option>` : ''}`;
  const note = esc(it.how) + (it.sure ? '' : (it.how.includes('חיוב בעלים') ? ' · לתשלום של בעל הדירה השאירו בלי דירה ואשרו אחר כך' : '') + (it.candidates.length ? ` · דירות אפשריות: ${it.candidates.join(', ')}` : ''));
  const one = it.lines && it.lines.length === 1 && it.pick !== 'split';
  return `<tr class="${it.sure ? '' : 'warn'}" data-i="${i}">
    <td><input type="checkbox" class="sel" aria-label="לשמור את השורה"${it.sel ? ' checked' : ''}></td>
    <td class="l">${esc(it.desc.slice(0, 70))}<div class="mute">${fdate(it.date)} · ${note}</div></td>
    <td class="n">${fmt2(it.amount)}</td>
    <td class="l"><select class="apt" aria-label="דירה">${opts}</select>${it.manual && one ? `<label class="mute lrn"><input type="checkbox" class="learn"${it.learn ? ' checked' : ''}> זכור את המשלם לדירה זו</label>` : ''}</td>
    <td class="l sumc">${rowSummary(it)}</td></tr>` +
    (it.open && it.lines ? `<tr class="xr" data-d="${i}"><td colspan="5">${detailHtml(it)}</td></tr>` : '');
}
async function monthsOf(apt, date) {
  const k = apt + '|' + date;
  if (!MCACHE.has(k)) MCACHE.set(k, await api('GET', `/api/months?apt=${apt}&date=${date}`));
  return MCACHE.get(k);
}
// an apartment and an amount: who lived there, the months it goes to (the oldest debt first, as the server would), and the months around
async function fillLine(it, l) {
  l.info = null; l.allocations = []; l.tenancy = null; l.tenant = '';
  if (!l.apt) return;
  l.info = await monthsOf(l.apt, it.date);
  if (!(l.amount > 0)) return;
  const r = await api('GET', `/api/allocate?apt=${l.apt}&amount=${l.amount}&date=${it.date}`);
  l.tenancy = r.key; l.tenant = r.tenant; l.allocations = r.allocations;
}
async function ensureInfo(it) { for (const l of it.lines || []) if (l.apt && !l.info) l.info = await monthsOf(l.apt, it.date); }
function redraw(i) {
  const tr = $(`#sec-bank tr[data-i="${i}"]`); const d = $(`#sec-bank tr[data-d="${i}"]`);
  if (d) d.remove();
  tr.insertAdjacentHTML('afterend', impRow(IMP.items[i], i)); tr.remove(); countSel();
}
function countSel() {
  const n = (IMP ? IMP.items.filter((it) => it.sel).length : 0) + $$('#sec-bank .xsel:checked, #sec-bank .msel:checked').length;
  $('#impCount').textContent = `${n} נבחרו`;
}
function renderImp() {
  const nMerge = IMP.merges.length + IMP.expenseMerges.length + IMP.feeReplace.length;
  const rows = IMP.items.map((it, i) => [it, i]); const unsure = rows.filter(([it]) => !it.sure); const sure = rows.filter(([it]) => it.sure);
  const head = '<tr><th>' + ic('check') + '</th><th class="l">תיאור</th><th>סכום</th><th class="l">דירה</th><th class="l">חודשים</th></tr>';
  $('#impCard').classList.toggle('hide', !unsure.length); $('#impSureCard').classList.toggle('hide', !sure.length);
  $('#impNeed').textContent = unsure.length; $('#impSureN').textContent = sure.length;
  $('#impTable').innerHTML = head + unsure.map(([it, i]) => impRow(it, i)).join('');
  $('#impSureTable').innerHTML = head + sure.map(([it, i]) => impRow(it, i)).join('');
  $('#mrgCard').classList.toggle('hide', !nMerge); $('#mrgN').textContent = nMerge;
  const mrgRow = (kind, i, cells) => `<tr data-m="${kind}:${i}"><td><input type="checkbox" class="msel" checked></td>${cells}</tr>`;
  $('#mrgTable').innerHTML = '<tr><th>' + ic('check') + '</th><th class="hn">תאריך</th><th class="l">מה יקרה</th><th>סכום</th></tr>' +
    IMP.merges.map((m, i) => mrgRow('p', i, `<td class="hn">${fdate(m.date)}</td><td class="l">${esc(m.desc.slice(0, 70))}<div class="mute">דירה ${m.apt}${m.tenant ? ' · ' + esc(m.tenant) : ''} · ${m.how === 'fill' ? 'רשום, יושלם' : 'רשום מקודם, יקושר לבנק'} (${esc(m.months.join(', '))})${m.fill && m.fill.ref ? ' · אסמכתא ' + esc(m.fill.ref) : ''}</div></td><td>${fmt(m.amount)}</td>`)).join('') +
    IMP.expenseMerges.map((m, i) => mrgRow('e', i, `<td class="hn">${fdate(m.date)}</td><td class="l">${esc(m.desc.slice(0, 70))}<div class="mute">הוצאה קיימת${m.was.category ? ' (' + esc(m.was.category) + ')' : ''}: ${fmt2(m.was.amount)} ₪ → ${fmt2(m.amount)} ₪ לפי הבנק</div></td><td>${fmt2(m.amount)}</td>`)).join('') +
    IMP.feeReplace.map((m, i) => mrgRow('f', i, `<td class="hn">${String(m.ym % 100).padStart(2, '0')}/${Math.floor(m.ym / 100)}</td><td class="l">שורת העמלות החודשית מהקובץ הישן (${fmt2(m.total)} ₪) תוחלף בשורות העמלה מהבנק (${fmt2(m.bank)} ₪)</td><td>${fmt2(m.total)}</td>`)).join('');
  $('#expCard').classList.toggle('hide', !IMP.expenses.length); $('#expN').textContent = IMP.expenses.length;
  $('#expTable').innerHTML = '<tr><th>' + ic('check') + '</th><th>תאריך</th><th class="l">תיאור בבנק</th><th>סכום</th></tr>' +
    IMP.expenses.map((x, i) => `<tr data-x="${i}"><td><input type="checkbox" class="xsel" checked></td><td>${fdate(x.date)}</td><td class="l">${esc(x.desc.slice(0, 90))}</td><td class="n">${fmt2(x.amount)} ₪</td></tr>`).join('');
  $('#impActions').classList.toggle('hide', !(IMP.items.length || IMP.expenses.length || nMerge || IMP.newRows));
  countSel();
}
async function impChange(e) {
  const tr = e.target.closest('tr[data-i], tr[data-d]'); if (!tr) return;
  const i = +(tr.dataset.i ?? tr.dataset.d); const it = IMP.items[i]; const t = e.target;
  try {
    if (t.classList.contains('sel')) { it.sel = t.checked; return countSel(); }
    if (t.classList.contains('learn')) { it.learn = t.checked; return; }
    if (t.classList.contains('apt')) {
      const v = t.value; it.pick = v; it.manual = true; it.open = false; it.sel = true; it.learn = false; it.lines = null;
      if (v === 'split') { it.lines = [{ apt: null, amount: it.amount, allocations: [] }, { apt: null, amount: 0, allocations: [] }]; it.open = true; }
      else if (v && v !== 'ignore' && v !== 'cash') { const l = { apt: +v, amount: it.amount, allocations: [] }; it.lines = [l]; await fillLine(it, l); it.learn = true; }
      return redraw(i);
    }
    const ln = t.closest('.ln'); if (!ln) return;
    const j = +ln.dataset.j; const l = it.lines[j];
    if (t.classList.contains('lapt')) { l.apt = +t.value || null; await fillLine(it, l); return redraw(i); }
    if (t.classList.contains('lamt')) {
      l.amount = Math.max(0, round2(+t.value || 0)); await fillLine(it, l);
      if (it.lines.length === 2) { const o = it.lines[1 - j]; o.amount = Math.max(0, round2(it.amount - l.amount)); await fillLine(it, o); }   // two apartments: the other gets the rest
      return redraw(i);
    }
    if (t.classList.contains('mamt')) {   // one month's amount, typed
      const idx = +t.dataset.mi; const v = Math.max(0, round2(+t.value || 0)); const d = calc.fromMi(idx);
      l.allocations = l.allocations.filter((a) => calc.mi(a.y, a.m) !== idx);
      if (v) l.allocations.push({ y: d.y, m: d.m, amount: v });
      l.allocations.sort((a, b) => a.y - b.y || a.m - b.m);
      t.closest('.mchip').classList.toggle('on', !!v);
      tr.querySelector('.mtot').innerHTML = totText(it);
      $(`#sec-bank tr[data-i="${i}"] .sumc`).innerHTML = rowSummary(it);
    }
  } catch (err) { toast(err.message); }
}
async function impClick(e) {
  const b = e.target.closest('button'); const tr = e.target.closest('tr[data-i], tr[data-d]'); if (!b || !tr) return;
  const i = +(tr.dataset.i ?? tr.dataset.d); const it = IMP.items[i];
  try {
    if (b.classList.contains('det')) { it.open = !it.open; if (it.open) await ensureInfo(it); return redraw(i); }
    if (b.classList.contains('ladd')) { it.lines.push({ apt: null, amount: Math.max(0, round2(it.amount - it.lines.reduce((s, l) => s + l.amount, 0))), allocations: [] }); return redraw(i); }
    if (b.classList.contains('lrm')) { it.lines.splice(+b.closest('.ln').dataset.j, 1); return redraw(i); }
  } catch (err) { toast(err.message); }
}
for (const id of ['#impTable', '#impSureTable']) { $(id).onchange = impChange; $(id).onclick = impClick; }
$('#sec-bank').addEventListener('change', (e) => { if (e.target.matches('.xsel, .msel')) countSel(); });
$('#impCancel').onclick = async () => {
  await api('POST', '/api/import/cancel');
  rejectFile('הקובץ לא נשמר. אפשר לטעון אותו שוב בכל זמן.');
};
$('#commit').onclick = async () => {
  const items = [];
  try {
    IMP.items.forEach((it) => {
      if (!it.sel) return;
      const base = { key: it.key, date: it.date, desc: it.desc, amount: it.amount, ref: it.ref, refKey: it.refKey };
      if (it.pick === 'ignore') return items.push({ key: it.key, ignore: true });
      if (it.pick === 'cash' && it.cash) return items.push({ ...base, mergePayments: it.cash.ids });
      if (!it.lines) return items.push(base);   // no apartment: waits for approval
      const where = `(בשורה מ-${fdate(it.date)}, ${fmt2(it.amount)} ₪)`;
      for (const l of it.lines) {
        if (!l.apt) throw new Error(`חסרה דירה ${where}`);
        if (Math.abs(l.allocations.reduce((s, a) => s + a.amount, 0) - l.amount) > 0.005) throw new Error(`החלוקה לחודשים של דירה ${l.apt} לא מסתכמת ל-${fmt2(l.amount)} ₪ ${where}`);
      }
      if (Math.abs(it.lines.reduce((s, l) => s + l.amount, 0) - it.amount) > 0.005) throw new Error(`הסכומים של הדירות לא מסתכמים לסכום בבנק ${where}`);
      if (new Set(it.lines.map((l) => l.apt)).size !== it.lines.length) throw new Error(`דירה מופיעה פעמיים ${where}`);
      if (it.lines.length > 1) return items.push({ ...base, splits: it.lines.map((l) => ({ apt: l.apt, allocations: l.allocations })) });
      items.push({ ...base, apt: it.lines[0].apt, allocations: it.lines[0].allocations, learn: !!(it.manual && it.learn) });
    });
    $$('#expTable tr[data-x]').forEach((tr) => {
      if (!tr.querySelector('.xsel').checked) return;
      const x = IMP.expenses[tr.dataset.x];
      items.push({ key: x.key, refKey: x.refKey, ref: x.ref, date: x.date, desc: x.desc, amount: x.amount, expense: true });
    });
    $$('#mrgTable tr[data-m]').forEach((tr) => {
      if (!tr.querySelector('.msel').checked) return;
      const [kind, i] = tr.dataset.m.split(':'); const base = (m) => ({ key: m.key, refKey: m.refKey, ref: m.ref, date: m.date, desc: m.desc, amount: m.amount });
      if (kind === 'p') { const m = IMP.merges[i]; items.push({ ...base(m), mergePayments: m.ids }); }
      else if (kind === 'e') { const m = IMP.expenseMerges[i]; items.push({ ...base(m), expense: true, mergeExpense: m.id }); }
      else items.push({ replaceFees: IMP.feeReplace[i].ids });
    });
    const r = await api('POST', '/api/import/commit', { items, file: true });
    toast(`${r.rows ? `נשמרו ${r.rows} שורות בנק · ` : ''}נשמרו ${r.added} תשלומים, ${r.pending} ממתינים לאישור, ${r.expenses} הוצאות, ${r.merged || 0} רשומות הושלמו, ${(r.expensesMerged || 0) + (r.feesReplaced || 0)} הוצאות עודכנו, ${r.ignored} דולגו`);
    await preview(); updatePend();
  } catch (e) { toast(e.message); }
};
// tnuot's tables scroll with the page: their header rows stay under the top bar (and under the filters, for the stored rows)
function stickTops() {
  const s = document.documentElement.style;
  s.setProperty('--bar-h', ($('#bar') ? $('#bar').offsetHeight : 56) + 'px');
  const f = $('#bankFilters'); s.setProperty('--filt-h', ($('#sec-bank').classList.contains('reviewing') || getComputedStyle(f).position !== 'sticky' ? 0 : f.offsetHeight) + 'px');
}
window.addEventListener('resize', stickTops);

/* ================= BANK BALANCE (from the newest row of the bank file) ================= */
let BANKINFO = null;
async function refreshBankInfo() { if (!STAFF) return null; try { BANKINFO = await api('GET', '/api/bank/info'); } catch (e) { BANKINFO = null; } return BANKINFO; }
const balLine = (i) => (i && i.balance ? `${i.bank ? `בנק ${esc(i.bank)}, ` : ''}יתרת חשבון הבנק: <b class="${i.balance.amount < 0 ? 'bad' : 'good'}">${i.balance.amount < 0 ? '−' : ''}${fmt2(Math.abs(i.balance.amount))} ₪</b> <span class="mute">(לפי תנועות הבנק עד ${fdate(i.balance.date)})</span>` : '');

/* ================= COLLECTED VERSUS SPENT ================= */
function renderSummary() {
  refreshBankInfo().then((i) => { $('#sumBal').innerHTML = balLine(i); });
  const rows = calc.yearlySummary(DB);
  const tot = rows.reduce((t, r) => ({ collected: t.collected + r.collected, spent: t.spent + r.spent }), { collected: 0, spent: 0 });
  const bal = (n) => `<b class="${n < 0 ? 'bad' : 'good'}">${n < 0 ? '−' : ''}${fmt(Math.abs(n))} ₪</b>`;
  $('#sumTable').innerHTML = '<tr><th>שנה</th><th>נגבה</th><th>הוצא</th><th>הפרש</th></tr>' +
    (rows.length ? rows.map((r) => `<tr><td>${r.y}${r.y > now.y ? ' <span class="mute" title="שנה עתידית: כנראה טעות הקלדה בתשלום">' + ic('alert') + '</span>' : ''}</td><td class="n">${fmt(r.collected)} ₪</td><td class="n">${fmt(r.spent)} ₪</td><td class="n">${bal(r.collected - r.spent)}</td></tr>`).join('') +
      `<tr class="tot"><td>סה״כ</td><td class="n">${fmt(tot.collected)} ₪</td><td class="n">${fmt(tot.spent)} ₪</td><td class="n">${bal(tot.collected - tot.spent)}</td></tr>`
      : '<tr><td colspan="4" class="empty">עוד אין תשלומים או הוצאות.</td></tr>');
  const n = DB.pending.length;
  $('#sumNote').innerHTML = n ? `${n} ${n === 1 ? 'תשלום ממתין' : 'תשלומים ממתינים'} לאישור ולכן לא נספרים בסיכום. <a href="#bank" data-kind="pending">לאישור</a>` : '';
}

/* ================= BANK RECORDS (every uploaded row, as the bank wrote it) ================= */
let bList = []; let wantKind = ''; let wantYear = '';
// the year to open for the waiting credits: this year when one of them is from it, else the newest year they come from
const pendingYear = () => {
  const ys = DB.pending.map((p) => String(p.date || p.txKey || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)).sort();
  return ys.includes(String(new Date().getFullYear())) ? String(new Date().getFullYear()) : (ys.pop() || '');
};
const pendApt = (it) => { const m = /^הצעה: דירה (\d+)/.exec(it.autoComment || ''); return m ? +m[1] : ''; };
const pendOf = (r) => DB.pending.find((p) => p.txKey === r.key);
const refKeyOf = (r) => { const n = parseInt(r.ref, 10); return isNaN(n) ? null : `${r.date.slice(0, 4)}|${n}`; };
const B_KIND = { payment: 'נרשמה כתשלום', pending: 'ממתינה לאישור', expense: 'נרשמה כהוצאה', ignored: 'דולגה', earlier: 'נרשמה קודם (אקסל)', cancelled: 'שיק שהופקד ובוטל', none: 'עוד לא יובאה' };
// cash that tenants gave a committee member or the manager, not yet seen in a bank file: who holds it, how much, since when
function renderCash() {
  const rows = (DB ? DB.payments : []).filter((p) => p.heldBy && !p.txKey && p.method === 'מזומן');
  $('#cashCard').classList.toggle('hide', !rows.length);
  if (!rows.length) return;
  const days = (p) => Math.max(0, Math.floor((Date.now() - (p.date ? new Date(p.date + 'T12:00:00') : new Date(p.y, p.m - 1, 1)).getTime()) / 864e5));
  const by = new Map(); for (const p of rows) { if (!by.has(p.heldBy)) by.set(p.heldBy, []); by.get(p.heldBy).push(p); }
  const total = rows.reduce((s, p) => s + p.amount, 0);
  $('#cashTable').innerHTML = '<tr><th class="l">אצל מי</th><th>דירה</th><th>חודש</th><th>סכום</th><th>ימים</th></tr>' +
    [...by.entries()].map(([who, ps]) => `<tr class="tot"><td class="l" colspan="3"><bdi>${esc(who)}</bdi></td><td class="n">${fmt(ps.reduce((s, p) => s + p.amount, 0))} ₪</td><td></td></tr>` +
      ps.sort((a, b) => days(b) - days(a)).map((p) => `<tr><td></td><td>${p.apt}</td><td>${p.m}/${p.y}</td><td class="n">${fmt(p.amount)} ₪</td><td>${days(p)}</td></tr>`).join('')).join('') +
    `<tr class="tot"><td class="l" colspan="3">סה״כ</td><td class="n">${fmt(total)} ₪</td><td></td></tr>`;
}
async function loadBank() {
  renderCash();
  bList = await api('GET', '/api/bank');
  refreshBankInfo().then((i) => { $('#bBal').innerHTML = balLine(i); });
  const years = [...new Set(bList.map((r) => +r.date.slice(0, 4)))].sort((a, b) => b - a);
  const keep = { y: wantYear || $('#bYear').value, m: wantYear ? '' : $('#bMonth').value, k: wantKind || $('#bKind').value }; wantKind = ''; wantYear = '';
  $('#bYear').innerHTML = years.map((y) => `<option>${y}</option>`).join('');
  $('#bMonth').innerHTML = '<option value="">כל החודשים</option>' + MF.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
  const cnt = (k) => bList.filter((r) => r.status.kind === k).length;
  $('#bKind').innerHTML = `<option value="">כל המצבים (${bList.length})</option>` + Object.entries(B_KIND).map(([k, v]) => `<option value="${k}">${v} (${cnt(k)})</option>`).join('');
  // the current year unless the user picked another; with no rows this year, the newest year there is
  $('#bYear').value = keep.y && years.includes(+keep.y) ? keep.y : String(years.includes(new Date().getFullYear()) ? new Date().getFullYear() : (years[0] || '')); $('#bMonth').value = keep.m || ''; $('#bKind').value = keep.k || '';
  renderBank(); stickTops();
}
const fmt2 = (n) => n.toLocaleString('he-IL', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
function renderBank() {
  OPEN = null;
  const y = $('#bYear').value; const m = $('#bMonth').value; const k = $('#bKind').value; const dir = $('#bDir').value; const q = $('#bQ').value.trim();
  const rows = bList.filter((r) => (!y || r.date.slice(0, 4) === y) && (!m || +r.date.slice(5, 7) === +m) && (!k || r.status.kind === k)
    && (!dir || (dir === 'in' ? r.amount > 0 : r.amount < 0)) && (!q || r.desc.includes(q) || String(r.ref).includes(q)));
  const sum = (f) => rows.filter(f).reduce((s, r) => s + r.amount, 0);
  $('#bTotal').textContent = bList.length ? `${rows.length} מתוך ${bList.length} שורות · הכנסות ${fmt2(sum((r) => r.amount > 0))} ₪ · הוצאות ${fmt2(-sum((r) => r.amount < 0))} ₪` : '';
  const orphan = DB.pending.filter((p) => !bList.some((r) => r.key === p.txKey)).length;
  if (orphan) $('#bTotal').textContent += ` · ${orphan} ${orphan === 1 ? 'תשלום ממתין' : 'תשלומים ממתינים'} שהשורה שלהם לא נשמרה: העלו שוב את קובץ הבנק.`;
  const what = (s) => {
    if (s.kind === 'payment') return `${B_KIND.payment}: דירה ${s.apts.join(', ')}${s.owner ? ' (בעל הדירה)' : ''} <span class="mute">(${s.months.join(', ')})</span>`;
    if (s.kind === 'pending') return `<b class="bad">${B_KIND.pending}</b>`;
    if (s.kind === 'expense') return `<a href="#expenses">${B_KIND.expense}</a>`;
    if (s.kind === 'cancelled') return `${B_KIND.cancelled} <span class="mute">(${s.deposit ? 'ההפקדה בוטלה' : 'ביטול של הפקדה'} — לא הכנסה ולא הוצאה)</span>${s.warn ? ' <b class="bad">' + ic('alert') + ' ההפקדה כבר נרשמה — יש לבטל את הרישום</b>' : ''}`;
    if (s.kind === 'earlier' && s.expense) return `${B_KIND.earlier}: הוצאה${s.expense.category ? ' — ' + esc(s.expense.category) : ''}`;
    return s.kind === 'none' ? `<b class="bad">${B_KIND.none}</b>` : B_KIND[s.kind];
  };
  const dm = (d) => (d ? d.split('-').reverse().join('/') : '');
  $('#bankTable').innerHTML = '<tr><th>תאריך</th><th class="opt">יום ערך</th><th class="l">תיאור</th><th>זכות/חובה</th><th class="opt">יתרה</th><th class="opt">אסמכתא</th><th class="opt">עמלה</th><th class="opt">ערוץ</th><th class="l">מה קרה</th></tr>' +
    (rows.length ? rows.map((r) => `<tr data-k="${esc(r.key)}" title="הועלה ${esc((r.uploadedAt || '').slice(0, 10))} ${esc(r.uploadedBy || '')}"><td>${dm(r.date)}</td><td class="opt">${dm(r.valueDate)}</td><td class="l">${esc(r.desc)}</td><td class="n"><b class="${r.amount < 0 ? 'bad' : 'good'}">${r.amount < 0 ? '−' : ''}${fmt2(Math.abs(r.amount))}</b></td><td class="n opt">${r.balance === null || r.balance === undefined ? '' : fmt2(r.balance)}</td><td class="opt">${esc(r.ref)}</td><td class="opt">${esc(r.fee)}</td><td class="opt">${esc(r.channel)}</td><td class="l">${what(r.status)}</td></tr>${bankAct(r) ? `<tr data-k="${esc(r.key)}"><td colspan="9" class="l actrow">${bankAct(r)}</td></tr>` : ''}`).join('')
      : `<tr><td colspan="9" class="empty">${bList.length ? 'אין שורות שמתאימות לסינון.' : 'עוד לא הועלה קובץ בנק.'}</td></tr>`);
}

// what can be done to a row: a waiting credit is approved or ignored; an unlinked credit is linked to an apartment (months split like in the upload review);
// an unrecorded debit is recorded as an expense; any of them can be ignored
function bankAct(r) {
  const s = r.status;
  const aptSel = (sel) => `<select class="apt"><option value="">דירה</option>${DB.apartments.map((a) => `<option ${a.apt === sel ? 'selected' : ''}>${a.apt}</option>`).join('')}</select>`;
  const learn = '<label class="mute"><input type="checkbox" class="learn"> זכור</label>';
  const who = (apt) => `<select class="who" aria-label="לזכות מי"${ownerOpen(apt) > 0 ? '' : ' hidden'}><option value="">לזכות מי?</option><option value="resident">הדייר</option><option value="owner">בעל הדירה</option></select>`;
  if (s.kind === 'pending') { const p = pendOf(r); return p ? `${aptSel(pendApt(p))} ${who(pendApt(p))} ${learn} <button class="b ok">אשר</button> <button class="g ign">התעלם</button>` : ''; }
  if (s.kind === 'none' && r.amount > 0) return `${aptSel('')} ${who(0)} <input class="al" placeholder="9/2026:570, 10/2026:570" style="width:190px"> ${learn} <button class="b lnk">קשר</button> <button class="g ign">התעלם</button>`;
  if (s.kind === 'none' && r.amount < 0) return '<button class="b exp">רשום כהוצאה</button> <button class="g ign">התעלם</button>';
  return '';
}
$('#bankTable').onchange = async (e) => {
  const tr = e.target.closest('tr[data-k]'); if (!tr || !e.target.classList.contains('apt')) return;
  const sel = tr.querySelector('.who'); if (sel) { sel.hidden = !(ownerOpen(+e.target.value) > 0); sel.value = ''; }
  if (!tr.querySelector('.al')) return;
  const r = bList.find((x) => x.key === tr.dataset.k); const apt = +e.target.value;
  if (!apt) { tr.querySelector('.al').value = ''; return; }
  try { const a = await api('GET', `/api/allocate?apt=${apt}&amount=${r.amount}&date=${r.date}`); tr.querySelector('.al').value = allocText(a.allocations); } catch (err) { toast(err.message); }
};
$('#bankTable').onclick = async (e) => {
  const tr = e.target.closest('tr[data-k]'); const btn = e.target.closest('button'); if (!tr || !btn) return;
  const r = bList.find((x) => x.key === tr.dataset.k); const base = { key: r.key, date: r.date, desc: r.desc, ref: r.ref, refKey: refKeyOf(r) };
  const apt = +(tr.querySelector('.apt') || {}).value; const learn = !!(tr.querySelector('.learn') || {}).checked;
  const who = tr.querySelector('.who');
  try {
    if ((btn.classList.contains('ok') || btn.classList.contains('lnk')) && apt && who && !who.hidden) {
      if (!who.value) return toast('בחרו אם זה תשלום של הדייר או של בעל הדירה');
      if (who.value === 'owner') {
        const p = pendOf(r);
        await api('POST', '/api/owner-payment', btn.classList.contains('ok') ? { apt, pendingId: p.id } : { apt, amount: r.amount, date: r.date, note: `בנק: ${r.desc.slice(0, 60)}`, txKey: r.key, ref: r.ref, refKey: refKeyOf(r) });
        toast('נרשם כתשלום של בעל הדירה'); await loadBank(); updatePend(); return;
      }
    }
    if (btn.classList.contains('ok')) {
      if (!apt) return toast('בחרו דירה');
      await api('POST', '/api/pending/approve', { id: pendOf(r).id, apt, learn }); toast('התשלום אושר ונרשם');
    } else if (btn.classList.contains('ign')) {
      if (r.status.kind === 'pending') await api('POST', '/api/pending/ignore', { id: pendOf(r).id });
      else await api('POST', '/api/import/commit', { items: [{ key: r.key, ignore: true }] });
      toast('השורה דולגה');
    } else if (btn.classList.contains('lnk')) {
      if (!apt) return toast('בחרו דירה');
      const al = parseAlloc(tr.querySelector('.al').value); if (!al.length) return toast('חסרה חלוקה לחודשים');
      await api('POST', '/api/import/commit', { items: [{ ...base, amount: r.amount, apt, allocations: al, learn }] }); toast('התשלום נרשם');
    } else if (btn.classList.contains('exp')) {
      await api('POST', '/api/import/commit', { items: [{ ...base, amount: -r.amount, expense: true }] }); toast('נרשם כהוצאה');
    } else return;
    if (FILE) await preview(); else await loadBank();   // the upload review above must not keep offering what was just handled here
    updatePend();
  } catch (err) { toast(err.message); }
};
document.addEventListener('click', (e) => { if (e.target.closest('#pendBadge, [data-kind="pending"]')) { wantKind = 'pending'; wantYear = pendingYear(); } });
['#bYear', '#bMonth', '#bKind', '#bDir'].forEach((id) => { $(id).onchange = renderBank; }); $('#bQ').oninput = renderBank;

/* ================= EXPENSES (read-only) ================= */
let xList = [];
async function loadExpenses() {
  xList = await api('GET', '/api/expenses');
  const years = [...new Set(xList.map((e) => e.y))].sort((a, b) => b - a);
  if (!years.length) years.push(now.y);
  const keepY = $('#xYear').value;
  $('#xYear').innerHTML = years.map((y) => `<option>${y}</option>`).join('');
  $('#xYear').value = years.includes(+keepY) ? keepY : years[0];
  const keepC = $('#xCat').value;
  const cats = [...new Set(xList.map((e) => e.category || ''))].sort((a, b) => a.localeCompare(b, 'he'));
  $('#xCat').innerHTML = '<option value="__all">כל הקטגוריות</option>' + cats.map((c) => `<option value="${esc(c)}">${esc(c || 'ללא קטגוריה')}</option>`).join('');
  $('#xCat').value = cats.includes(keepC) || keepC === '__all' ? keepC : '__all';
  renderExpenses();
}
function renderExpenses() {
  const y = +$('#xYear').value; const cat = $('#xCat').value;
  const rows = xList.filter((e) => e.y === y && (cat === '__all' || (e.category || '') === cat))
    .sort((a, b) => a.m - b.m || (a.d || 0) - (b.d || 0) || a.id - b.id);
  const sum = (l) => l.reduce((s, e) => s + e.amount, 0);
  $('#xTotal').textContent = `סה״כ ${y}: ${fmt(sum(rows))} ₪ · ${rows.length} הוצאות`;
  let h = '<tr><th>תאריך</th><th class="l opt">קטגוריה</th><th class="l">תיאור</th><th>סכום</th><th class="opt">אמצעי</th><th class="l opt">הערה</th></tr>';
  for (let m = 1; m <= 12; m++) {
    const ms = rows.filter((e) => e.m === m); if (!ms.length) continue;
    h += `<tr><td colspan="6" class="l"><b>${MF[m - 1]}</b> <span class="mute">· ${fmt(sum(ms))} ₪</span></td></tr>`;
    h += ms.map((e) => `<tr><td>${e.d ? `${String(e.d).padStart(2, '0')}/${String(e.m).padStart(2, '0')}` : '—'}</td><td class="l opt">${esc(e.category)}</td><td class="l">${esc(e.desc)}${e.source === 'bank' ? ' ' + ic('bank') : ''}</td><td class="n">${fmt(e.amount)} ₪</td><td class="opt">${esc(e.method)}</td><td class="l opt"><input class="xc" data-id="${e.id}" value="${esc(e.comment)}" placeholder="הערה" style="width:170px"></td></tr>`).join('');
  }
  $('#xTable').innerHTML = rows.length ? h : '<tr><td class="empty">אין הוצאות בשנה ובקטגוריה שנבחרו.</td></tr>';
}
$('#xTable').onchange = async (e) => {
  const inp = e.target.closest('.xc'); if (!inp) return;
  try { await api('PUT', '/api/expense', { id: inp.dataset.id, comment: inp.value }); toast('ההערה נשמרה'); } catch (err) { toast(err.message); }
};
$('#xYear').onchange = renderExpenses; $('#xCat').onchange = renderExpenses;

/* ================= TARIFFS ================= */
const tariffWhat = (t) => (t.apt ? (t.amount === null ? `דירה ${t.apt} חוזרת לתעריף הבסיס` : `תעריף מיוחד לדירה ${t.apt}`) : 'תעריף לכל הדירות');
const monthName = (idx) => { const x = calc.fromMi(idx); return `${MF[x.m - 1]} ${x.y}`; };
const PAST_TARIFF = 'שימו לב: זה חודש שכבר עבר, החובות מאז יחושבו מחדש.';
// what saving a monthly rate from month idx would mean, in words
function ratePreview(apt, idx, amount) {
  const base = calc.rateAt(DB.tariffs, null, idx); const own = apt ? calc.rateAt(DB.tariffs, apt, idx) : null;
  const was = own && own.amount !== null ? own.amount : base ? base.amount : 0;
  const will = amount === null ? (base ? base.amount : 0) : amount;
  const next = DB.tariffs.filter((x) => !x.month && (x.apt || null) === apt && calc.rateStart(x) > idx).map(calc.rateStart).sort((a, b) => a - b)[0];
  return `מ${monthName(idx)}${apt ? ` דירה ${apt} תשלם` : ''}: ${fmt(will)} ₪ במקום ${fmt(was)} ₪, ${next ? `עד ${monthName(next - 1)}` : 'עד לשינוי הבא'}.${idx < calc.nowMi() ? ' ' + PAST_TARIFF : ''}`;
}
// add a tariff, or (with t) change the amount and note of an existing one: setting the same one again replaces it
function tariffDialog(t) {
  if (t) {
    const reset = t.amount === null;
    const from = calc.rateStart(t);
    return Vaad.form({
      title: 'עריכת תעריף',
      fields: [
        { k: 'what', type: 'note', text: () => `${tariffWhat(t)}, מ${monthName(from)}` },
        { k: 'amount', label: 'סכום ₪', type: 'number', width: 100, value: t.amount, show: () => !reset, row: 'value' },
        { k: 'note', label: 'הערה (לא חובה)', width: 200, value: t.note || '', row: 'value' },
        { k: 'past', type: 'note', text: () => (from < calc.nowMi() ? PAST_TARIFF : '') },
      ],
      onSubmit: (v) => api('POST', '/api/tariff', { year: t.year, apt: t.apt || '', fromMonth: t.fromMonth || '', reset, amount: v.amount, note: v.note }),
    });
  }
  const next = calc.fromMi(calc.nowMi() + 1);
  const aptNo = (v) => (v.kind === 'apt' ? Number(v.apt) || 0 : 0);
  const isReset = (v) => v.kind === 'apt' && v.mode === 'reset';
  return Vaad.form({
    title: 'תעריף חדש',
    ok: 'שמור',
    fields: [
      { k: 'kind', label: 'סוג', type: 'select', options: [{ v: 'base', t: 'תעריף חודשי לכל הדירות' }, { v: 'apt', t: 'תעריף מיוחד לדירה' }] },
      { k: 'apt', label: 'מספר דירה', digits: 4, width: 90, show: (v) => v.kind === 'apt', row: 'who' },
      { k: 'mode', label: 'מה משתנה', type: 'select', options: [{ v: 'amount', t: 'סכום מיוחד' }, { v: 'reset', t: 'חזרה לתעריף הבסיס' }], show: (v) => v.kind === 'apt', row: 'who' },
      { k: 'm', label: 'מחודש', type: 'select', options: MF.map((x, i) => ({ v: String(i + 1), t: x })), value: String(next.m), row: 'when' },
      { k: 'year', label: 'שנה', type: 'number', width: 90, value: next.y, row: 'when' },
      { k: 'amount', label: 'סכום ₪', type: 'number', width: 100, show: (v) => !isReset(v), row: 'value' },
      { k: 'note', label: 'הערה (לא חובה)', width: 200, row: 'value' },
      { k: 'hint', type: 'note', text: (v) => {
        const idx = calc.mi(Number(v.year) || next.y, Number(v.m));
        if (v.kind === 'apt' && !aptNo(v)) return '';
        if (!isReset(v) && v.amount === '') return '';
        return ratePreview(v.kind === 'apt' ? aptNo(v) : null, idx, isReset(v) ? null : Number(v.amount));
      } },
    ],
    onSubmit: (v) => {
      if (v.kind === 'apt' && !v.apt) throw new Error('הזינו מספר דירה');
      return api('POST', '/api/tariff', { year: v.year, fromMonth: v.m, apt: v.kind === 'apt' ? v.apt : '', reset: isReset(v), amount: v.amount, note: v.note });
    },
  });
}
/* ---------- choosing apartments: a search box, its results under it, the chosen ones below ---------- */
const LTR = (s) => '\u2066' + s + '\u2069';   // keeps "101-108" in order inside Hebrew text
const aptNames = (a) => { const t = calc.tenancyAt(calc.tenancies(DB), a, calc.nowMi()); return t ? calc.joinNames(calc.householdOf(t.resident)).join(', ') : ''; };
// a custom field for Vaad.form. value: the apartments of a collection (null = all); its result: { mode, picks }
function aptPicker(value) {
  return (box, notify) => {
    const all = DB.apartments.map((a) => a.apt).sort((a, b) => a - b);
    const except = value && value.length > all.length / 2;   // a long list reads better as "all except"
    let mode = !value ? 'all' : except ? 'not' : 'only';
    const picks = new Set(!value ? [] : except ? all.filter((a) => !value.includes(a)) : value);
    let picksMode = mode === 'all' ? 'only' : mode; let ask = null; let open = false;
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const btn = (text, run, cls = 'g') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = run; return b; };
    const wrap = el('div', 'apick'); const seg = el('div', 'seg'); const warn = el('div', 'seg');
    const body = el('div', 'apick'); const q = el('input'); q.placeholder = 'חיפוש: מספר דירה או שם'; q.setAttribute('aria-label', 'חיפוש דירה'); q.dataset.noSubmit = '1';
    const res = el('div', 'res'); const head = el('div', 'mute'); const chips = el('div', 'seg chips');
    const done = btn('סיום', () => { wrap.classList.remove('full'); q.blur(); }, 'b done');
    body.append(q, res, head, chips); wrap.append(el('div', 'mute', 'דירות'), seg, warn, body, done); box.appendChild(wrap);
    const changed = () => { draw(); notify(); };
    const add = (list) => { list.forEach((a) => picks.add(a)); picksMode = mode; q.value = ''; changed(); q.focus(); };
    const setMode = (m) => {
      if (m !== 'all' && picks.size && m !== picksMode) { ask = m; draw(); return; }   // the same picks would mean the opposite
      mode = m; if (m !== 'all') picksMode = m; ask = null; changed();
    };
    function draw() {
      seg.textContent = '';
      for (const [m, t] of [['all', 'כל הדירות'], ['only', 'רק אלה'], ['not', 'כולן חוץ מ־']]) { const b = btn(t, () => setMode(m), mode === m ? 'g on' : 'g'); b.setAttribute('aria-pressed', mode === m); seg.appendChild(b); }
      warn.textContent = ''; warn.style.display = ask ? '' : 'none';
      if (ask) warn.append(el('span', 'mute', `ההחלפה תנקה את ${picks.size} הדירות שנבחרו.`), btn('החלף', () => { picks.clear(); mode = ask; picksMode = ask; ask = null; changed(); }), btn('ביטול', () => { ask = null; draw(); }));
      body.style.display = mode === 'all' ? 'none' : '';
      res.textContent = '';
      const s = q.value.trim();
      if (s) {
        const r = s.match(/^(\d+)\s*-\s*(\d+)$/);
        const hit = r ? all.filter((a) => a >= +r[1] && a <= +r[2]) : all.filter((a) => (/^\d+$/.test(s) ? String(a).startsWith(s) : aptNames(a).includes(s)));
        if (r && hit.length) res.appendChild(btn(`הוספת ${hit.length} דירות: ${LTR(`${r[1]}-${r[2]}`)}`, () => add(hit)));
        else {
          for (const a of hit.slice(0, 5)) { const b = btn('', () => add([a])); b.append(el('span', '', `${a} · ${aptNames(a) || 'ללא דייר'}`), el('span', 'mute', picks.has(a) ? 'נבחרה' : '+')); res.appendChild(b); }
          if (hit.length > 5) res.appendChild(el('div', 'mute', `ועוד ${hit.length - 5}. המשיכו להקליד, או הקלידו טווח כמו ${LTR('101-108')}.`));
        }
        if (!hit.length) res.appendChild(el('div', 'mute', 'לא נמצאה דירה.'));
      }
      const list = [...picks].sort((a, b) => a - b);
      head.textContent = list.length ? `${mode === 'not' ? 'לא כולל' : 'נבחרו'} (${list.length})` : '';
      chips.textContent = '';
      for (const a of open ? list : list.slice(0, 10)) chips.appendChild(btn(`דירה ${a} ×`, () => { picks.delete(a); changed(); }, 'g on'));
      if (list.length > 10) chips.appendChild(btn(open ? 'הצגת פחות' : `ועוד ${list.length - 10}`, () => { open = !open; draw(); }));
      if (list.length > 1) chips.appendChild(btn('נקה הכל', () => { picks.clear(); open = false; changed(); }));
    }
    q.addEventListener('focus', () => { if (matchMedia('(max-width:600px)').matches) wrap.classList.add('full'); });
    q.addEventListener('input', draw);
    q.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; e.preventDefault(); const first = res.querySelector('button'); if (first) first.click(); });
    draw();
    return () => ({ mode, picks: [...picks] });
  };
}
// the apartments a picker's answer stands for: null = all
function pickedApts(v) {
  if (!v || v.mode === 'all' || (v.mode === 'not' && !v.picks.length)) return null;
  return v.mode === 'only' ? [...v.picks].sort((a, b) => a - b) : DB.apartments.map((a) => a.apt).filter((a) => !v.picks.includes(a)).sort((a, b) => a - b);
}
function collectionDialog(c) {
  const next = calc.fromMi(calc.nowMi() + 1);
  const when = (v) => ({ y: Number(v.year) || next.y, m: Number(v.m) });
  return Vaad.form({
    title: c ? 'עריכת גבייה מיוחדת' : 'גבייה מיוחדת',
    ok: 'שמור',
    fields: [
      { k: 'reason', label: 'על מה (הדיירים רואים)', wide: true, value: c ? c.reason : '' },
      { k: 'm', label: 'בחודש', type: 'select', options: MF.map((x, i) => ({ v: String(i + 1), t: x })), value: String(c ? c.m : next.m), row: 'when' },
      { k: 'year', label: 'שנה', type: 'number', width: 90, value: c ? c.y : next.y, row: 'when' },
      { k: 'amount', label: 'סכום לכל דירה ₪', type: 'number', width: 110, value: c ? c.amount : '', row: 'when' },
      { k: 'payer', label: 'מי משלם', type: 'select', options: [{ v: 'resident', t: 'הדייר' }, { v: 'owner', t: 'בעל הדירה' }], value: c ? c.payer || 'resident' : 'resident' },
      { k: 'apts', type: 'custom', build: aptPicker(c ? c.apts : null) },
      { k: 'hint', type: 'note', text: (v) => {
        if (!v.apts) return '';
        const { y, m } = when(v); const apts = pickedApts(v.apts);
        if (apts && !apts.length) return 'לא נבחרה אף דירה.';
        const owner = v.payer === 'owner';
        const { charged, empty, separate = [] } = calc.collectionApts(DB, y, m, apts, v.payer); const each = Number(v.amount) || 0;
        return `${charged.length} דירות × ${fmt(each)} ₪ = ${fmt(charged.length * each)} ₪.` +
          (owner && charged.length > separate.length ? ` ${charged.length - separate.length} דירות שבעל הדירה גר בהן: מתווסף לחשבון הרגיל.` : '') +
          (separate.length ? ` חשבון נפרד לבעל הדירה, הדייר לא חייב: ${LTR(calc.ranges(separate))}.` : '') +
          (empty.length ? ` ${owner ? 'בלי בעלים רשום' : 'בלי דייר בחודש הזה'}, לא יחויבו: ${LTR(calc.ranges(empty))}.` : '') + (calc.mi(y, m) < calc.nowMi() ? ' ' + PAST_TARIFF : '');
      } },
    ],
    onSubmit: (v) => {
      const { y, m } = when(v); const apts = pickedApts(v.apts);
      if (apts && !apts.length) throw new Error('בחרו לפחות דירה אחת');
      if (!calc.collectionApts(DB, y, m, apts, v.payer).charged.length) throw new Error(v.payer === 'owner' ? 'באף אחת מהדירות אין בעלים רשום' : 'באף אחת מהדירות אין דייר בחודש הזה');
      return api('POST', '/api/collection', { id: c ? c.id : '', y, m, amount: v.amount, reason: v.reason, apts, payer: v.payer });
    },
  });
}

let TARIFFS = []; let COLLECTIONS = [];
const rowActs = (kind, t) => `<td class="opt"><button class="g" data-ed${kind}="${t.id}" aria-label="עריכה">${ic('pencil')} עריכה</button> <button class="g" data-del${kind}="${t.id}" aria-label="מחק">${ic('x')}</button></td>`;
async function loadTariffs() {
  TARIFFS = await api('GET', '/api/tariffs');
  COLLECTIONS = await api('GET', '/api/collections');
  const nowIdx = calc.nowMi();
  const rates = [...TARIFFS].sort((a, b) => (a.apt || 0) - (b.apt || 0) || calc.rateStart(b) - calc.rateStart(a));
  $('#tTable').innerHTML = '<tr><th class="l">חל על</th><th>מחודש</th><th>עד</th><th>לחודש</th><th class="l opt">הערה</th><th class="opt"></th></tr>' +
    (rates.length ? rates.map((t) => {
      const from = calc.rateStart(t);
      const later = rates.filter((x) => (x.apt || 0) === (t.apt || 0) && calc.rateStart(x) > from).map(calc.rateStart).sort((a, b) => a - b)[0];
      const ended = later !== undefined && later <= nowIdx;
      const until = later !== undefined ? monthName(later - 1) : from > nowIdx ? 'עוד לא התחיל' : 'בתוקף';
      return `<tr${ended ? ' class="mute"' : ''}><td class="l">${t.apt ? `דירה ${t.apt}` : 'כל הדירות'}</td><td>${monthName(from)}</td><td>${until}</td><td class="n">${t.amount === null ? 'תעריף בסיס' : fmt(t.amount) + ' ₪'}</td><td class="l mute opt">${esc(t.note)}</td>${rowActs('tar', t)}</tr>`;
    }).join('') : '<tr><td colspan="6" class="empty">עוד לא הוגדרו תעריפים.</td></tr>');
  const cols = [...COLLECTIONS].sort((a, b) => calc.mi(b.y, b.m) - calc.mi(a.y, a.m) || String(a.reason).localeCompare(String(b.reason), 'he'));
  const which = (c) => { if (!c.apts) return 'כל הדירות'; const r = calc.ranges(c.apts); return r.length > 30 ? `<span title="${r}">${c.apts.length} דירות</span>` : `<bdi dir="ltr">${r}</bdi>`; };
  $('#cTable').innerHTML = '<tr><th>חודש</th><th class="l">על מה</th><th class="l">דירות</th><th>לדירה</th><th class="opt">סה״כ</th><th class="opt"></th></tr>' +
    (cols.length ? cols.map((c) => `<tr><td>${monthName(calc.mi(c.y, c.m))}</td><td class="l">${esc(c.reason) || '<span class="mute">ללא סיבה</span>'}${c.payer === 'owner' ? ' <small class="mute">· בעל הדירה</small>' : ''}</td><td class="l">${which(c)}</td><td class="n">${fmt(c.amount)} ₪</td><td class="n opt">${fmt(c.amount * calc.collectionApts(DB, c.y, c.m, c.apts, c.payer).charged.length)} ₪</td>${rowActs('col', c)}</tr>`).join('') : '<tr><td colspan="6" class="empty">אין גבייה מיוחדת.</td></tr>');
}
$('#tNew').onclick = async () => { if (await tariffDialog(null)) { toast('התעריף נשמר'); loadTariffs(); } };
$('#cNew').onclick = async () => { if (await collectionDialog(null)) { toast('הגבייה נשמרה'); loadTariffs(); } };
$('#sec-tariffs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-edtar],[data-deltar],[data-edcol],[data-delcol]'); if (!b) return;
  const { edtar, deltar, edcol, delcol } = b.dataset;
  const find = (list, id) => list.find((x) => String(x.id) === id);
  if (edtar) { const t = find(TARIFFS, edtar); if (t && await tariffDialog(t)) { toast('התעריף נשמר'); loadTariffs(); } return; }
  if (edcol) { const c = find(COLLECTIONS, edcol); if (c && await collectionDialog(c)) { toast('הגבייה נשמרה'); loadTariffs(); } return; }
  const t = deltar ? find(TARIFFS, deltar) : find(COLLECTIONS, delcol); if (!t) return;
  const what = deltar ? `${tariffWhat(t)}, מ${monthName(calc.rateStart(t))}.\nהסכומים לתשלום מאותו חודש יחושבו מחדש.`
    : `הגבייה "${t.reason}" של ${monthName(calc.mi(t.y, t.m))}.\nהסכומים לתשלום באותו חודש יחושבו מחדש. תשלומים שנרשמו נשארים.`;
  if (!(await Vaad.ask({ ok: 'מחק', text: `למחוק? ${what}` }))) return;
  try { await api('DELETE', `/api/${deltar ? 'tariff' : 'collection'}/${t.id}`); toast('נמחק'); loadTariffs(); } catch (err) { toast(err.message); }
});

/* ================= HISTORY OF MONEY CHANGES (written by the database, read only) ================= */
let HIST = [];
const H_WHAT = { pending_payments: ['זיכוי ממתין', 0], bank_upload: ['קובץ בנק', 0], bank_account: ['חשבון הבנק', 0], expenses: ['הוצאה', 1], payments: ['תשלום', 0], owner_payments: ['תשלום בעל דירה', 0], tariffs: ['תעריף', 0], collections: ['גבייה מיוחדת', 1], residents: ['דיירות', 1], owners: ['בעלות', 1], resident_people: ['אדם בדירה', 0] };
const H_PEOPLE = ['residents', 'owners', 'resident_people'];   // the rest are money
const H_VERB = { insert: ['נוסף', 'נוספה'], update: ['שונה', 'שונתה'], delete: ['נמחק', 'נמחקה'] };
const H_FIELD = { held_by: 'התקבל אצל', descr: 'תיאור', d: 'יום', tx_key: 'שורת בנק', source: 'מקור', category: 'קטגוריה', amount: 'סכום', apt: 'דירה', y: 'שנה', m: 'חודש', year: 'שנה', from_month: 'מחודש', reason: 'על מה', apts: 'דירות', payer: 'מי משלם', method: 'אמצעי', paid_on: 'תאריך', note: 'הערה' };
const money = (n) => Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 });
function histValue(k, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'amount') return money(v) + ' ₪';
  if (k === 'payer') return v === 'owner' ? 'בעל הדירה' : 'הדייר';
  if (k === 'paid_on') return fdate(v);
  if (k === 'source') return v === 'bank' ? 'בנק' : v === 'workbook' ? 'קובץ ישן' : String(v);
  if (Array.isArray(v)) return LTR(calc.ranges(v));
  return String(v);
}
// what a tenancy or an ownership row says, in words, to show what changed
function peopleFields(what, r) {
  const at = (y, m) => (y ? (m ? `${MF[m - 1]} ${y}` : String(y)) : '—');
  return {
    'דירה': r.apt, 'אנשים': r.names || '—',
    ...(what === 'residents' ? { 'סוג': r.role === 'בעלים' ? 'בעלים גר בדירה' : 'שוכר' } : {}),
    'כניסה': at(r.entry_year, r.entry_month), 'יציאה': at(r.exit_year, r.exit_month),
  };
}
function peopleText(h) {
  const r = h.after || h.before || {}; const who = r.names || 'ללא שם';
  if (h.what === 'resident_people') return `${h.action === 'insert' ? 'נוסף' : 'הוסר'} אדם ${h.action === 'insert' ? 'לדירה' : 'מהדירה'} ${h.apt}: ${who}`;
  const [name] = H_WHAT[h.what]; const verb = H_VERB[h.action][1];
  const f = peopleFields(h.what, r); const period = r.entry_year ? `, מ${f['כניסה']}${r.exit_year ? ` עד ${f['יציאה']}` : ''}` : r.exit_year ? `, עד ${f['יציאה']}` : '';
  const kind = h.what === 'residents' ? `, ${f['סוג']}` : '';
  const changed = h.action === 'update' ? (() => { const a = peopleFields(h.what, h.before || {}); return Object.keys(f).filter((k) => String(a[k]) !== String(f[k])).map((k) => `${k}: ${a[k]} ← ${f[k]}`); })() : [];
  return `${verb} ${name}: דירה ${r.apt}, ${who}${h.action === 'update' ? '' : kind + period}${changed.length ? ` (${changed.join(', ')})` : ''}`;
}
function histText(h) {
  const pre = h.undo_of ? 'ביטול: ' : '';
  return pre + histLine(h);
}
function histLine(h) {
  if (h.what === 'bank_upload') { const r = h.after || h.before || {}; return h.action === 'insert' ? `נשמר קובץ בנק: ${r.count} שורות חדשות` : `הוסרו שורות קובץ בנק: ${r.count}${r.kept ? ` (${r.kept} נשארו, כי רשומות משתמשות בהן)` : ''}`; }
  if (h.what === 'bank_account') return `חשבון הבנק של הבניין: ${(h.before || {}).bank_account || '—'} ← ${(h.after || {}).bank_account || '—'}`;
  if (h.what === 'pending_payments') { const r = h.after || h.before || {}; return `${H_VERB[h.action][0]} זיכוי ממתין לאישור: ${money(r.amount)} ₪, ${String(r.note || '').replace(/^בנק: /, '')}`; }
  if (H_PEOPLE.includes(h.what)) return peopleText(h);
  const [name, f] = H_WHAT[h.what] || [h.what, 0]; const r = h.after || h.before || {};
  const month = (y, m) => (m ? `${MF[m - 1]} ${y}` : String(y || ''));
  const about = h.what === 'tariffs'
    ? `${r.apt ? `דירה ${r.apt}` : 'כל הדירות'}, ${r.amount === null ? 'חזרה לתעריף הבסיס' : money(r.amount) + ' ₪'}, מ${month(r.year, r.from_month || 1)}`
    : h.what === 'collections' ? `${r.reason || 'ללא סיבה'}, ${money(r.amount)} ₪ לדירה, ${month(r.y, r.m)}`
      : h.what === 'expenses' ? `${r.category ? r.category + ', ' : ''}${r.descr || ''}, ${money(r.amount)} ₪, ${r.d ? r.d + ' ב' : ''}${month(r.y, r.m)}`
      : `דירה ${r.apt}, ${money(r.amount)} ₪, ${month(r.y, r.m)}`;
  const changed = h.action === 'update' ? Object.keys(H_FIELD).filter((k) => JSON.stringify((h.before || {})[k]) !== JSON.stringify((h.after || {})[k]))
    .map((k) => `${H_FIELD[k]}: ${histValue(k, h.before[k])} ← ${histValue(k, h.after[k])}`) : [];
  return `${H_VERB[h.action][f]} ${name}: ${about}${changed.length ? ` (${changed.join(', ')})` : ''}`;
}
function renderHistory() {
  const apt = +$('#hApt').value; const only = $('#hOnly').checked; const kind = $('#hKind').value;
  const rows = HIST.filter((h) => (!apt || h.apt === apt || ((h.after || h.before || {}).apts || []).includes(apt)) && (!only || h.action !== 'insert')
    && (!kind || (kind === 'people') === H_PEOPLE.includes(h.what)));
  $('#hTable').innerHTML = '<tr><th>מתי</th><th class="l">מה קרה</th><th class="l">מי</th><th></th></tr>' +
    (rows.length ? rows.map((h) => `<tr class="${h.undone ? 'past' : ''}"><td>${esc(new Date(h.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }))}</td><td class="l">${h.action === 'delete' && !h.undo_of ? `<b class="bad">${esc(histText(h))}</b>` : esc(histText(h))}${h.undone ? ' <span class="badge b-old">בוטל</span>' : ''}</td><td class="l">${h.who ? `<bdi>${esc(h.who)}</bdi>` : '<span class="mute">ישירות במסד הנתונים</span>'}</td><td>${h.can_undo ? `<button class="g" data-undo="${h.id}" title="ביטול השינוי">${ic('undo')} בטל</button>` : ''}</td></tr>`).join('')
      : `<tr><td colspan="4" class="empty">${HIST.length ? 'אין שורות שמתאימות לסינון.' : 'עוד לא נרשמו שינויים.'}</td></tr>`) +
    (HIST.length >= 1000 ? '<tr><td colspan="4" class="mute">מוצגים 1,000 השינויים האחרונים.</td></tr>' : '');
}
async function loadHistory() {
  try { HIST = await api('GET', '/api/history'); } catch (e) { toast(e.message); HIST = []; }
  // the residents' board is saved by whoever manages the building: the database stamps who saved it last
  store.getBoard().then((b) => {
    $('#hBoard').textContent = b && b.publishedAt ? 'לוח הדיירים פורסם לאחרונה ' + new Date(b.publishedAt).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) + (b.publishedBy ? ' על ידי ' + b.publishedBy : '') + '. הוא מתעדכן אוטומטית אחרי כל שינוי.' : '';
    $('#hBoard').classList.toggle('hide', !$('#hBoard').textContent);
  }).catch(() => $('#hBoard').classList.add('hide'));
  const keep = $('#hApt').value;
  $('#hApt').innerHTML = '<option value="">כל הדירות</option>' + DB.apartments.map((a) => `<option value="${a.apt}">דירה ${a.apt}</option>`).join('');
  $('#hApt').value = keep;
  renderHistory();
}
$('#hApt').onchange = renderHistory; $('#hOnly').onchange = renderHistory; $('#hKind').onchange = renderHistory;
// undo: the change and everything the same save did; the database refuses when the record changed since, or something depends on it
$('#hTable').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-undo]'); if (!b) return;
  const h = HIST.find((x) => String(x.id) === b.dataset.undo); if (!h) return;
  const same = h.op ? HIST.filter((x) => x.op === h.op && x.id !== h.id) : [];
  const text = `לבטל את השינוי?\n${histText(h)}` + (same.length ? `\n\nזה חלק משמירה אחת: יבוטלו יחד איתו עוד ${same.length} שינויים:\n${same.slice(0, 8).map((x) => '• ' + histText(x)).join('\n')}${same.length > 8 ? '\n…' : ''}` : '') + '\n\nהביטול יירשם בהיסטוריה, ואפשר לבטל גם אותו.';
  if (!(await Vaad.ask({ ok: 'בטל את השינוי', text }))) return;
  try { const r = await api('POST', '/api/history/undo', { id: h.id }); toast(r.undone > 1 ? `בוטלו ${r.undone} שינויים` : 'השינוי בוטל'); await loadHistory(); updatePend(); } catch (err) { toast(err.message); }
});

/* ================= WAITING PAYMENTS: the counter on the home screen (they are approved on the bank movements screen) ================= */
function updatePend() {
  const n = DB ? DB.pending.length : 0; const b = $('#pendBadge');
  b.classList.toggle('hide', !n);
  b.innerHTML = `${ic('clock')} ${n} ${n === 1 ? 'תשלום ממתין' : 'תשלומים ממתינים'} לאישור`;
}

/* ================= PEOPLE ================= */
// A person of the users table (the super user adds and edits them): name, phone, email and bank accounts.
function personDialog(u, deletable) {   // deletable: no apartment record and no role anywhere
  const edit = !!u; const val = (k) => (edit ? u[k] || '' : '');
  const canCommittee = BLD.grantable.includes('committee');   // whoever may give the committee role
  const cm = edit && u.id ? PEOPLE.members.find((m) => m.building_id === BLD.id && m.user_id === u.id && m.role === 'committee') : null;
  // buildings manager of this building: only the super user gives it; it needs an email (the login) and works for a person with no apartment
  const lc = (x) => String(x || '').trim().toLowerCase();
  const mgrOf = (email) => (email && PEOPLE.managers ? PEOPLE.managers.find((x) => lc(x.email) === lc(email)) : null);
  const mgNow = edit ? mgrOf(u.email) : null;
  const isMgr = !!(mgNow && mgNow.buildings.includes(BLD.id));
  // A new person can be tied to an apartment right away: as a tenant, an owner or both, each with its own start month (this month
  // unless changed). Tenants of an apartment that already has some either join them, or replace them (they then moved out the month
  // before); owners may be added next to the current ones (co-owners) or after they sold (their ownership then ends the month before).
  const curTen = (v) => (v.apt ? DB.residents.find((r) => r.apt === +v.apt && r.status !== 'עזב') : null);
  const curOwn = (v) => (v.apt ? DB.owners.filter((o) => o.apt === +v.apt && !o.exitYear) : []);
  const before = (y, m) => { const x = calc.fromMi(calc.mi(+y, +m) - 1); return x.m + '/' + x.y; };   // the month before a start
  const names = (list) => list.map((p) => pname(p) || '—').join(', ');
  // joining the current tenants / co-owning: the date is theirs (shown, not editable); the new person starts when they did
  const tLock = (v) => !!(curTen(v) && v.tmode !== 'replace');
  const oLock = (v) => !!(curOwn(v).length && v.omode !== 'replace');
  const oStart = (v) => curOwn(v).filter((o) => o.entryYear).map((o) => ({ y: o.entryYear, m: o.entryMonth || 1 })).sort((a, b) => calc.mi(a.y, a.m) - calc.mi(b.y, b.m))[0];
  const replacing = (v) => v.tenant && curTen(v) && v.tmode === 'replace';
  const monthOpts = MF.map((m, i) => ({ v: String(i + 1), t: m }));
  const aptOpts = [{ v: '', t: ME.isSuper || edit ? 'ללא דירה' : 'בחרו דירה' }, ...DB.apartments.map((a) => ({ v: String(a.apt), t: String(a.apt) }))];
  const tie = [
    { k: 'apt', label: edit ? 'דירה חדשה' : ME.isSuper ? 'דירה (לא חובה)' : 'דירה', type: 'select', options: aptOpts, value: '' },
    { k: 'tenant', label: 'דייר', type: 'check', value: true, show: (v) => !!v.apt, row: 'ten' },
    { k: 'tmode', type: 'select', options: [{ v: 'join', t: 'מצטרף לדיירים הנוכחיים' }, { v: 'replace', t: 'מחליף את הדיירים הנוכחיים' }], value: 'join', show: (v) => !!(v.tenant && curTen(v)), row: 'ten' },
    { k: 'tm', label: 'התחלה', type: 'select', options: monthOpts, value: String(now.m), show: (v) => !!(v.apt && v.tenant), lock: tLock, fill: (v) => { const c = curTen(v); return c && c.entryMonth ? String(c.entryMonth) : ''; }, row: 'tend' },
    { k: 'ty', label: 'שנה', type: 'number', width: 80, value: now.y, show: (v) => !!(v.apt && v.tenant), lock: tLock, fill: (v) => { const c = curTen(v); return c && c.entryYear ? String(c.entryYear) : ''; }, row: 'tend' },
    { k: 'tnote', type: 'note', text: (v) => { const c = v.tenant && curTen(v); if (!c) return ''; return replacing(v) ? `הדיירים הנוכחיים (${names(household(c))}) יסומנו כעזבו ב-${before(v.ty, v.tm)}.` : `גרים כאן: ${names(household(c))}. האדם יצטרף אליהם, בלי תאריך נפרד.`; } },
    { k: 'owner', label: 'בעלים', type: 'check', value: false, show: (v) => !!v.apt, row: 'own' },
    { k: 'omode', type: 'select', options: [{ v: 'add', t: 'שותף לבעלים הנוכחיים' }, { v: 'replace', t: 'מחליף את הבעלים הנוכחיים' }], value: 'add', show: (v) => !!(v.owner && curOwn(v).length), row: 'own' },
    { k: 'om', label: 'התחלה', type: 'select', options: monthOpts, value: String(now.m), show: (v) => !!(v.apt && v.owner), lock: oLock, fill: (v) => { const s = oStart(v); return s ? String(s.m) : ''; }, row: 'ownd' },
    { k: 'oy', label: 'שנה', type: 'number', width: 80, value: now.y, show: (v) => !!(v.apt && v.owner), lock: oLock, fill: (v) => { const s = oStart(v); return s ? String(s.y) : ''; }, row: 'ownd' },
    { k: 'onote', type: 'note', text: (v) => { const c = v.owner ? curOwn(v) : []; return c.length ? `בעלים נוכחיים: ${names(c)}. "מחליף" יסיים את הבעלות שלהם ב-${before(v.oy, v.om)}; "שותף" משאיר אותם בעלים ביחד עם האדם החדש, והוא מתחיל באותו תאריך.` : ''; } },
  ];
  // The records of an existing person: each tenancy and ownership is corrected in place (apartment, kind, start, end), or removed (super user).
  // Something that really happened (moved out, sold, moved elsewhere) is an end month here plus an apartment added below.
  const recs = edit && u.id ? [
    ...DB.residents.filter((r) => household(r).some((p) => p.userId === u.id)).map((r) => ({ t: true, rec: r, gone: r.status === 'עזב' })),
    ...DB.owners.filter((o) => o.userId === u.id).map((o) => ({ t: false, rec: o, gone: !!o.exitYear })),
  ].sort((a, c) => a.gone - c.gone || a.rec.apt - c.rec.apt) : [];
  const monthEmpty = [{ v: '', t: '—' }, ...monthOpts];
  // one line per record (it follows what is typed in it); its fields open with the button
  const recFields = recs.flatMap((x, i) => {
    const p = 'r' + i + '_'; const rec = x.rec;
    const withThem = x.t ? household(rec).filter((h) => h.userId !== u.id).map(pname).filter(Boolean) : [];
    const line = (v) => [`דירה ${v[p + 'apt']}`, !x.t ? 'בעלים' : v[p + 'role'] === 'בעלים' ? 'בעלים גר בדירה' : 'שוכר', periodOf(v[p + 'sy'], v[p + 'sm'], v[p + 'xy'], v[p + 'xm']), v[p + 'del'] ? 'תוסר בשמירה' : ''].filter(Boolean).join(' · ');
    const inside = (f) => ({ ...f, fold: p + 'fold' });
    return [
      { k: p + 'fold', type: 'fold', label: 'עריכה', text: line },
      ...[
        ...(withThem.length ? [{ k: p + 'h', type: 'note', text: () => `גר עם ${withThem.join(', ')}: השינוי חל גם עליהם` }] : []),
        { k: p + 'apt', label: 'דירה', type: 'select', options: DB.apartments.map((a) => ({ v: String(a.apt), t: String(a.apt) })), value: String(rec.apt), row: p },
        ...(x.t ? [{ k: p + 'role', label: 'סוג', type: 'select', options: [{ v: 'שוכר', t: 'שוכר' }, { v: 'בעלים', t: 'בעלים גר בדירה' }], value: rec.role === 'בעלים' ? 'בעלים' : 'שוכר', row: p }] : []),
        { k: p + 'sm', label: 'התחלה', type: 'select', options: monthEmpty, value: String(rec.entryMonth || ''), row: p + 's' },
        { k: p + 'sy', label: 'שנה', type: 'number', width: 80, value: rec.entryYear || '', row: p + 's' },
        { k: p + 'xm', label: 'סיום', type: 'select', options: monthEmpty, value: String(rec.exitYear ? rec.exitMonth || '' : ''), row: p + 's' },
        { k: p + 'xy', label: 'שנה', type: 'number', width: 80, value: rec.exitYear || '', row: p + 's' },
        ...(ME.isSuper ? [{ k: p + 'del', label: 'הסר רשומה', type: 'check', value: false }] : []),
      ].map(inside),
    ];
  });
  // roles need an email (the login): without one the box is greyed out, except to untick a role already given
  const noEmail = (v) => !(v.email || '').trim();
  const roles = [
    ...(canCommittee ? [{ k: 'committee', label: 'חבר ועד', type: 'check', value: !!cm, lock: (v) => noEmail(v) && !cm, row: 'roles' }] : []),
    ...(ME.isSuper ? [{ k: 'mgr', label: 'מנהל בניין', type: 'check', value: isMgr, lock: (v) => noEmail(v) && !isMgr, row: 'roles' }] : []),
  ];
  return Vaad.form({
    title: edit ? `עריכת ${(val('first') + ' ' + val('last')).trim() || val('email') || 'אדם'}` : 'אדם חדש',
    ok: edit ? 'שמור' : 'הוסף',
    extra: deletable && ME.isSuper ? {
      label: 'מחיקה',
      run: async () => {
        if (!(await Vaad.ask({ ok: 'מחק', text: `למחוק לצמיתות את ${(val('first') + ' ' + val('last')).trim() || val('email') || 'האדם'}? גם חשבונות הבנק הרשומים יימחקו, ואי אפשר לבטל.` }))) return null;
        await api('DELETE', '/api/user/' + u.id);
        return 'deleted';
      },
    } : null,
    fields: [
      { k: 'detSec', type: 'section', label: 'פרטים' },
      { k: 'first', label: 'שם פרטי', width: 110, value: val('first'), row: 'name' },
      { k: 'last', label: 'שם משפחה', width: 120, value: val('last'), row: 'name' },
      { k: 'phone', label: 'טלפון', type: 'tel', width: 120, ltr: true, value: val('phone'), row: 'contact' },
      ...(ME.isSuper ? [{ k: 'account', label: 'חשבונות בנק (מופרדים בפסיק)', width: 200, ltr: true, value: val('account'), show: (v) => edit || !v.apt, row: 'contact' }] : []),
      { k: 'email', label: 'אימייל (לא חובה)', type: 'email', wide: true, ltr: true, value: val('email'), ...(edit && !ME.isSuper ? { lock: () => true, fill: () => val('email'), hint: 'רק מנהל המערכת משנה אימייל של אדם קיים' } : {}) },
      ...(roles.length ? [{ k: 'roleSec', type: 'section', label: 'תפקידים' }, ...roles] : []),
      { k: 'aptSec', type: 'section', label: 'דירות' },
      ...recFields,
      // an existing person: the fields for another apartment (moved, bought, one more) open with a button; a new person has them open
      ...(edit ? [{ k: 'add', type: 'fold', label: '+ הוספת דירה', once: true }, ...tie.map((f) => ({ ...f, fold: 'add' }))] : tie),
    ],
    onSubmit: async (v) => {
      // everything this save changes is collected and sent as one batch: the server checks all of it first and then does all of it in
      // one transaction, so a failure or a broken connection in the middle leaves nothing half saved
      const steps = []; const emit = (method, url, body) => { steps.push({ method, url, body }); };
      const addTies = async () => {
        if (!v.tenant && !v.owner) throw new Error('בחרו אם האדם דייר, בעל דירה או שניהם');
        const apt = +v.apt; const joins = !!curTen(v) && v.tmode !== 'replace';
        // check the tenancy before anything is saved, so a refused date does not leave the person half added
        if (v.tenant && !joins) {
          const from = calc.mi(+v.ty, +v.tm); const prev = curTen(v);
          if (!(+v.ty >= 2000 && +v.ty <= 2100)) throw new Error('שנת כניסה לא תקינה');
          if (prev && from - 1 < calc.mi(prev.entryYear || calc.fromMi(calc.startOf(DB)).y, prev.entryMonth || calc.fromMi(calc.startOf(DB)).m)) throw new Error('חודש הכניסה חייב להיות אחרי חודש הכניסה של הדיירים הנוכחיים');
          if (calc.tenancies(DB).some((t) => t.apt === apt && t.resident !== prev && from <= t.to && t.from <= Infinity)) throw new Error('התאריכים חופפים לדיירות אחרת בדירה. סיימו קודם את הדיירות הקודמת.');
        }
        if (v.owner && !(oLock(v) && !v.oy) && !(+v.oy >= 2000 && +v.oy <= 2100)) throw new Error('שנת תחילת בעלות לא תקינה');
        const who = { apt: v.apt, first: v.first, last: v.last, phone: v.phone, ...(edit && u.id ? { userId: u.id } : {}) };   // an existing person is picked by id, not by name and phone
        // the owner goes first, so a login created here is the same person the tenancy then finds
        if (v.owner) await emit('POST', '/api/owner', { ...who, email: v.email, entryYear: v.oy, entryMonth: v.om, endPrevious: v.omode === 'replace' && curOwn(v).length > 0 });
        const login = v.owner ? {} : { email: v.email };
        if (v.tenant) {
          if (joins) await emit('POST', '/api/household', { ...who, ...login });
          else await emit('POST', '/api/tenancy', { ...who, ...login, role: v.owner ? 'בעלים' : 'שוכר', entryMonth: v.tm, entryYear: v.ty, exitMonth: '', exitYear: '', endPrevious: !!curTen(v) });
        }
      };
      if (!edit) {
        if (v.apt) await addTies();
        else { if (!ME.isSuper) throw new Error('בחרו דירה'); emit('POST', '/api/user', v); }
      } else {
        const patch = {};   // only what changed, so an untouched old-format phone is not rewritten
        for (const k of ['first', 'last', 'phone', 'email', 'account']) if ((v[k] || '').trim() !== val(k)) patch[k] = v[k];
        const gone = recs.filter((x, i) => v['r' + i + '_del']);
        if (gone.length && !(await Vaad.ask({ ok: 'הסר', text: `להסיר ${gone.length === 1 ? 'את הרשומה' : gone.length + ' רשומות'} לצמיתות? הסרה היא לרשומה שנוספה בטעות; אם האדם עבר או מכר, סמנו חודש סיום.` }))) throw new Error('לא נשמר');
        if (ME.isSuper) { if (Object.keys(patch).length) emit('PUT', '/api/user', { id: u.id, patch }); }
        else if ('first' in patch || 'last' in patch || 'phone' in patch) emit('PUT', '/api/person', { userId: u.id, first: v.first, last: v.last, phone: v.phone });
        for (const [i, x] of recs.entries()) {
          const p = 'r' + i + '_'; const rec = x.rec;
          if (v[p + 'del']) { if (x.t) emit('POST', '/api/tenancy/remove', { key: rec.key }); else emit('DELETE', '/api/owner/' + rec.id); continue; }
          const was = { apt: String(rec.apt), role: rec.role === 'בעלים' ? 'בעלים' : 'שוכר', sm: String(rec.entryMonth || ''), sy: String(rec.entryYear || ''), xm: String(rec.exitYear ? rec.exitMonth || '' : ''), xy: String(rec.exitYear || '') };
          const now1 = { apt: String(v[p + 'apt']), role: x.t ? v[p + 'role'] : '', sm: String(v[p + 'sm'] || ''), sy: String(v[p + 'sy'] || ''), xm: String(v[p + 'xm'] || ''), xy: String(v[p + 'xy'] || '') };
          if (!x.t) was.role = '';
          if (Object.keys(was).every((k) => was[k] === now1[k])) continue;
          const dates = { entryMonth: now1.sm, entryYear: now1.sy, exitMonth: now1.xm, exitYear: now1.xy };
          if (x.t) emit('PUT', '/api/tenancy', { key: rec.key, apt: now1.apt, role: now1.role, ...dates });
          else emit('PUT', '/api/owner', { id: rec.id, apt: now1.apt, ...dates });
        }
        if (v.apt) await addTies();
      }
      const em = (v.email || '').trim();
      if (ME.isSuper) {
        const mg = mgrOf(em);
        const has = !!(mg && mg.buildings.includes(BLD.id));
        if (v.mgr && em && !has) { if (!mg) emit('POST', '/api/manager', { email: em }); emit('POST', '/api/manager-building', { email: em, building_id: BLD.id }); }
        else if (!v.mgr && has) emit('DELETE', '/api/manager-building/' + encodeURIComponent(mg.email) + '~' + BLD.id);
      }
      if (canCommittee && v.committee && em && !cm) emit('POST', '/api/member', { email: em, role: 'committee', apt: '' });
      else if (canCommittee && !v.committee && cm) emit('DELETE', '/api/member/' + cm.id);
      if (steps.length) await api('POST', '/api/batch', { steps });
    },
  });
}
$('#pNew').onclick = async () => { if (await personDialog(null)) { toast('נוסף'); loadPeople(); } };

/* One table of people: each person once, with every tie they have (apartments owned, apartments rented, app access) */
let PEOPLE = null;
let PLOOSE = new Set();   // people with nothing tied to them (the super user may delete them)
async function loadPeople() {
  $('#pNew').classList.remove('hide');   // whoever manages the building adds people
  PEOPLE = await api('GET', '/api/people');
  $('#peopleNote').textContent = '';
  renderPeople();
}
const PSORT = { k: 'first', dir: 1 };   // the people table's order: last name, first name, or the lowest apartment rented / owned
const PEXP = new Set();   // people rows opened to show their details (a user id, or the email of a login without a user row)
function renderPeople() {
  const names = Object.fromEntries(ME.memberships.map((m) => [m.id, m.name]));
  const here = {};                      // user id -> ties in THIS building from the records (owners, tenancies)
  const tie = (id, t) => { if (id) (here[id] = here[id] || []).push(t); };
  DB.owners.forEach((o) => tie(o.userId, { b: BLD.id, t: `בעל דירה ${o.apt}`, k: 'owner', apt: o.apt, past: !!o.exitYear, period: periodOf(o.entryYear, o.entryMonth, o.exitYear, o.exitMonth) }));
  DB.residents.forEach((r) => {
    const gone = r.status === 'עזב'; const period = periodOf(r.entryYear, r.entryMonth, gone ? r.exitYear : 0, r.exitMonth);
    const t = { b: BLD.id, t: `דייר ${r.apt}${gone ? ` (עזב${period ? ', ' + period : ''})` : ''}`, k: gone ? 'old' : 'tenant', apt: r.apt, period };
    tie(r.userId, t); tie(r.user2Id, t); (r.others || []).forEach((o) => tie(o.userId, t));
  });
  const access = {};                    // user id -> app-access roles (any building)
  for (const m of PEOPLE.members.filter((x) => x.building_id === BLD.id)) (access[m.user_id] = access[m.user_id] || []).push({ b: m.building_id, t: ROLE[m.role] + (m.apt ? ` ${m.apt}` : ''), k: 'access', id: m.id, role: m.role });
  const chipsFor = (u) => {
    const rs = [...(here[u.id] || []), ...(access[u.id] || [])];
    const mg = u.email ? PEOPLE.managers.find((x) => x.email === u.email) : null;
    if (mg) { if (!mg.buildings.length) rs.push({ b: null, t: 'מנהל בניין (עדיין בלי בניין)', k: 'manager' }); for (const b of mg.buildings.filter((x) => x === BLD.id)) rs.push({ b, t: 'מנהל בניין', k: 'manager' }); }
    if (ME.isSuper && u.email && u.email === ME.email) rs.push({ b: null, t: 'מנהל על · כל הבניינים', k: 'super' });
    return rs;
  };
  // no apartment and no role in any building: only the super user sees these, so they can be edited and tied
  const tied = new Set([...(PEOPLE.linked || []), ...PEOPLE.members.map((m) => m.user_id)]);
  const isLoose = (u) => !!(ME.isSuper && u.id && u.email !== ME.email && !here[u.id] && !tied.has(u.id) && !PEOPLE.managers.some((x) => x.email === u.email && x.buildings.length));
  const byEmail = {};
  const people = (PEOPLE.users || []).map((u) => { if (u.email) byEmail[u.email] = u; return { u, rs: chipsFor(u), loose: isLoose(u) }; });
  PLOOSE = new Set(people.filter((p) => p.loose).map((p) => p.u.id));
  // logins that have no users row yet (a manager added by email, the super user): shown read-only
  for (const x of PEOPLE.managers) if (!byEmail[x.email]) { const u = { id: null, email: x.email, first: '', last: '', phone: '', account: '' }; byEmail[x.email] = u; people.push({ u, rs: chipsFor(u) }); }
  if (ME.isSuper && !byEmail[ME.email]) people.push({ u: { id: null, email: ME.email, first: '', last: '', phone: '', account: '' }, rs: [{ b: null, t: 'מנהל על · כל הבניינים', k: 'super' }] });
  const q = $('#pQ').value.trim().toLowerCase(); const fb = String(BLD.id); const who = $('#pWho').value;
  const he = (x, y) => String(x || '').localeCompare(String(y || ''), 'he');
  const byName = (a, c) => he(a.u.last + ' ' + a.u.first, c.u.last + ' ' + c.u.first);
  const curOf = (rs, k) => rs.filter((r) => r.k === k && !r.past);   // current ties of a kind ('tenant' or 'owner')
  const pastOf = (rs, k) => (k === 'owner' ? rs.filter((r) => r.k === 'owner' && r.past) : rs.filter((r) => r.k === 'old'));
  const lowApt = (p, k) => { const c = Math.min(...curOf(p.rs, k).map((r) => r.apt), Infinity); return c < Infinity ? c : Math.min(...pastOf(p.rs, k).map((r) => r.apt), Infinity) + 1e6; };   // lowest current apartment of that kind, then the previous ones; none sorts last
  const sortBy = PSORT.k; const dir = PSORT.dir;
  const unnamed = (p) => (p.u.first || p.u.last ? 0 : 1);   // people with no name go last
  const cmp = (a, c) => (sortBy === 'first' ? he(a.u.first + ' ' + a.u.last, c.u.first + ' ' + c.u.last) : sortBy === 'tenant' || sortBy === 'owner' ? ((x, y) => (x === y ? 0 : x === Infinity ? 1 : y === Infinity ? -1 : (x - y) * dir))(lowApt(a, sortBy), lowApt(c, sortBy)) : 0);
  const isPast = (rs) => rs.length > 0 && rs.every((r) => r.k === 'old' || (r.k === 'owner' && r.past));
  const list = people.filter(({ u, rs, loose }) => (!q || [u.first, u.last, u.email, u.phone].join(' ').toLowerCase().includes(q)) && (loose || !fb || rs.some((r) => String(r.b) === fb || r.k === 'super')) && (loose || rs.length || !fb) && (who === 'all' || (who === 'past') === isPast(rs)))
    .sort((a, c) => (a.u.email === ME.email ? -1 : c.u.email === ME.email ? 1 : 0) || (sortBy === 'tenant' || sortBy === 'owner' ? 0 : unnamed(a) - unnamed(c)) || cmp(a, c) || byName(a, c) || (a.u.email || '').localeCompare(c.u.email || ''));
  $('#pCount').textContent = `${list.length} אנשים`;
  const cell = (u, k, ltr) => `<span${ltr ? ' dir="ltr"' : ''}>${esc(u[k]) || '<span class="mute">—</span>'}</span>`;
  const chip = (r, u) => {
    if (r.k === 'access') {
      const rm = r.b === BLD.id && BLD.grantable.includes(r.role) && u.email !== ME.email ? ` <a href="#" data-rm="${r.id}" title="הסר הרשאה" style="text-decoration:none">${ic('x')}</a>` : '';
      return `<span class="chip">${r.b === BLD.id ? '' : esc(names[r.b] || 'בניין ' + r.b) + ': '}${esc(r.t)}${rm}</span>`;
    }
    return `<span class="chip${r.k === 'old' ? ' mute' : ''}">${esc(r.t)}</span>`;
  };
  const arrow = (k) => (PSORT.k === k ? ` <span class="mute">${PSORT.dir > 0 ? ic('up') : ic('down')}</span>` : '');
  const aptsOf = (list) => [...new Set(list.map((r) => r.apt))].sort((x, y) => x - y);
  // apartment numbers of one kind: the current ones, then the previous ones in grey (hover: when)
  const nums = (rs, k) => {
    const cur = aptsOf(curOf(rs, k)); const pr = pastOf(rs, k);
    const parts = [...cur.map(String), ...aptsOf(pr).filter((a) => !cur.includes(a)).map((a) => { const when = pr.filter((r) => r.apt === a).map((r) => r.period).filter(Boolean).join(' · '); return `<span class="mute"${when ? ` title="${esc(when)}"` : ''}>${a}</span>`; })];
    return parts.length ? parts.join(', ') : '<span class="mute">—</span>';
  };
  const roles = (rs) => rs.filter((r) => r.k === 'super' || r.k === 'manager' || (r.k === 'access' && r.role === 'committee')).map((r) => (r.k === 'super' ? 'מנהל על' : r.k === 'manager' ? 'מנהל בניין' : 'ועד')).join(' · ') || '<span class="mute">—</span>';
  const field = (label, html) => `<div><span class="mute">${label}:</span> ${html}</div>`;
  const nwf = (label, html) => field(label, html).replace('<div>', '<div class="nw">');   // shown on narrow screens only, where the table hides the column
  const detail = (u, rs) => {
    const acc = rs.filter((r) => r.k === 'access'); const old = rs.filter((r) => r.k === 'old');
    return '<tr class="xr"><td></td><td colspan="5" class="l"><div class="xd">' +
      nwf('טלפון', u.phone ? telLink(u.phone) : '<span class="mute">—</span>') + nwf('תפקיד', roles(rs)) + field('אימייל', cell(u, 'email', true)) + (ME.isSuper ? field('חשבונות בנק', cell(u, 'account', true)) : '') +
      (acc.length ? field('כניסה לאפליקציה', acc.map((r) => chip(r, u)).join(' ')) : u.email ? field('כניסה לאפליקציה', '<span class="mute">אין (לאימייל אין דירה או תפקיד)</span>') : '') +
      (old.length ? field('דיירים לשעבר', old.map((r) => chip(r, u)).join(' ')) : '') +
      '<div>' + (STAFF && u.id ? `<button class="g" data-pe="${u.id}">${ic('pencil')} עריכה</button> ` : '') + '</div></div></td></tr>';
  };
  $('#pTable').innerHTML = `<tr><th></th><th class="l sortable" data-s="name">שם${PSORT.k === 'last' || PSORT.k === 'first' ? ` <span class="mute">${ic('up')} ${PSORT.k === 'last' ? 'משפחה' : 'פרטי'}</span>` : ''}</th><th class="l opt">טלפון</th><th class="l sortable" data-s="tenant">דייר${arrow('tenant')}</th><th class="l sortable" data-s="owner">בעלים${arrow('owner')}</th><th class="l opt">מנהל</th></tr>` + (list.map(({ u, rs, loose }) => {
    const key = esc(String(u.id || u.email)); const open = PEXP.has(String(u.id || u.email));
    const name = (u.first + ' ' + u.last).trim();
    return `<tr class="pr${isPast(rs) ? ' past' : ''}" data-x="${key}"><td>${open ? ic('down') : ic('left')}</td><td class="l">${name ? esc(name) : u.email ? '<span dir="ltr">' + esc(u.email) + '</span>' : '<span class="mute">(ללא שם)</span>'}${u.email === ME.email ? ' <span class="mute">(אתם)</span>' : ''}${loose ? ' <span class="badge b-old">ללא שיוך</span>' : ''}</td><td class="l opt">${cell(u, 'phone', true)}</td><td class="l">${nums(rs, 'tenant')}</td><td class="l">${nums(rs, 'owner')}</td><td class="l opt">${roles(rs)}</td></tr>` + (open ? detail(u, rs) : '');
  }).join('') || '<tr><td class="mute">אין אנשים להצגה</td></tr>');
}
$('#pQ').oninput = () => PEOPLE && renderPeople();
$('#pWho').onchange = () => PEOPLE && renderPeople();
$('#pTable').onclick = async (e) => {
  const th = e.target.closest('th[data-s]');
  if (th) {
    const s = th.dataset.s;
    if (s === 'name') { PSORT.k = PSORT.k === 'last' ? 'first' : 'last'; PSORT.dir = 1; }   // the name column: last name, then first name
    else if (PSORT.k === s) PSORT.dir = -PSORT.dir; else { PSORT.k = s; PSORT.dir = 1; }
    return renderPeople();
  }
  const pe = e.target.closest('[data-pe]');
  if (pe) { const u = PEOPLE.users.find((x) => String(x.id) === pe.dataset.pe); const done = await personDialog(u, PLOOSE.has(u.id)); if (done) { toast(done === 'deleted' ? 'נמחק' : 'נשמר'); loadPeople(); } return; }
  const rm = e.target.closest('a[data-rm]');
  if (rm) { e.preventDefault(); if (!(await Vaad.ask({ ok: 'הסר', text: 'להסיר את הרשאת הכניסה?' }))) return; try { await api('DELETE', '/api/member/' + rm.dataset.rm); loadPeople(); } catch (err) { toast(err.message); } return; }
  const px = e.target.closest('tr[data-x]');
  if (px) { const k = px.dataset.x; if (PEXP.has(k)) PEXP.delete(k); else PEXP.add(k); renderPeople(); }
};

/* ---------- apartments and the people in them: owners, tenants, or both; any number per apartment ---------- */
let APTS = null;   // the last GET /api/apartments
// everyone living in a tenancy: the first two people, then the others
const household = (r) => [
  ...(r.last || r.first ? [{ userId: r.userId, first: r.first, last: r.last, phone: r.phone1 }] : []),
  ...(r.last2 || r.first2 ? [{ userId: r.user2Id, first: r.first2, last: r.last2, phone: r.phone2 }] : []),
  ...(r.others || []),
];
const pname = (p) => `${p.first || ''} ${p.last || ''}`.trim();
function editAptDialog(a) {
  return Vaad.form({
    title: `פרטי דירה ${a.apt}`,
    fields: [
      { k: 'floor', label: 'קומה', width: 70, value: floorOf(a.floor), row: 'details' },
      { k: 'rooms', label: 'חדרים', type: 'number', width: 70, value: a.rooms, row: 'details' },
      { k: 'sqm', label: 'מ״ר', type: 'number', width: 80, value: a.sqm, row: 'details' },
    ],
    onSubmit: (v) => api('PUT', '/api/apartment', { apt: a.apt, floor: v.floor, rooms: v.rooms, sqm: v.sqm }),
  });
}
const AEXP = new Set();   // records opened to show their people: an apartment number, or "apt:n" for one of its previous records
// "מ-3/2021 עד 8/2026": a tenancy or an ownership; months are optional, an open end shows nothing
const periodOf = (y1, m1, y2, m2) => { const f = (y, m) => (y ? (m ? m + '/' : '') + y : ''); const a = f(y1, m1); const b = f(y2, m2); return a || b ? (a ? 'מ-' + a : '') + (a && b ? ' ' : '') + (b ? 'עד ' + b : '') : ''; };
const floorOf = (f) => (String(f || '').trim() === 'קק' ? '0' : f);   // the ground floor is shown as 0
// first names of people who share a last name are joined: "דן ונועה ישראלי"
const joinNames = calc.joinNames;   // shared with the home view (lib/calc.js)
async function loadApts() { APTS = await api('GET', '/api/apartments'); renderApts(); }
function renderApts() {
  const d = APTS; const who = $('#aWho').value;
  const uniq = (arr) => { const seen = new Set(); return arr.filter((p) => { const k = p.userId ? 'u' + p.userId : 'n' + pname(p); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const same = (p, q) => (p.userId && q.userId ? p.userId === q.userId : pname(p) === pname(q));
  const ph = (p) => (p.phone ? ` <span class="mute" dir="ltr">${esc(p.phone)}</span>` : '');
  const line = (p, extra) => `<div>${esc(pname(p)) || '—'}${ph(p)}${extra ? ` <span class="mute">(${esc(extra)})</span>` : ''}</div>`;
  const facts = (a) => `<div class="nw mute">קומה ${esc(floorOf(a.floor)) || '—'} · חדרים ${a.rooms ?? '—'} · ${a.sqm ?? '—'} מ״ר</div>`;   // narrow screens only: the table hides these columns
  const group = (label, lines) => `<div><span class="mute">${label}:</span><div style="padding-inline-start:12px">${lines || '<span class="mute">—</span>'}</div></div>`;
  let h = '<tr><th></th><th>דירה</th><th class="opt">קומה</th><th class="opt">חדרים</th><th class="opt">מ״ר</th><th class="l">דיירים</th><th class="l">בעלים</th><th class="opt"></th></tr>';
  for (const a of d.apartments) {
    const mine = d.residents.filter((r) => r.apt === a.apt);
    const period = (r) => periodOf(r.entryYear, r.entryMonth, r.status === 'עזב' ? r.exitYear : 0, r.exitMonth);
    const of = (rs) => uniq(rs.flatMap((r) => household(r).map((p) => ({ ...p, role: r.role, period: period(r) }))));
    const curP = who !== 'past' ? of(mine.filter((r) => r.status !== 'עזב')) : [];
    const ownRecs = d.owners.filter((o) => o.apt === a.apt && (who === 'all' || (who === 'past') === !!o.exitYear)).map((o) => ({ ...o, past: !!o.exitYear, period: periodOf(o.entryYear, o.entryMonth, o.exitYear, o.exitMonth) }));
    const curO = uniq(ownRecs.filter((o) => !o.past));   // the row of the apartment itself shows only the people of now
    const ownersOnly = curO.filter((o) => !curP.some((t) => same(t, o)));   // an owner who is also the tenant is not named twice
    const tenantCell = joinNames(curP).map(esc).join('<br>');
    const ownerCell = ownersOnly.length ? joinNames(ownersOnly).map(esc).join('<br>') : curO.length ? '<span class="mute">כמו הדייר</span>' : '';
    // every previous tenancy and ownership is a record of its own under the apartment, grey, with the apartment number and the period
    const endMi = (y, m) => (y ? y * 12 + (m || 1) : 0);
    const gone = who === 'cur' ? [] : [
      ...mine.filter((r) => r.status === 'עזב').map((r) => ({ t: joinNames(household(r)).join(', ') || '—', own: false, when: period(r), e: endMi(r.exitYear, r.exitMonth), ppl: household(r).map((p) => ({ ...p, role: r.role })) })),
      ...d.owners.filter((o) => o.apt === a.apt && o.exitYear).map((o) => ({ t: pname(o) || '—', own: true, when: periodOf(o.entryYear, o.entryMonth, o.exitYear, o.exitMonth), e: endMi(o.exitYear, o.exitMonth), ppl: [o] })),
    ].sort((x, y) => y.e - x.e);
    const goneRows = gone.map((g, n) => { const k = a.apt + ':' + n; const op = AEXP.has(k); const who = esc(g.t) + (g.when ? ` <span class="mute">(${esc(g.when)})</span>` : ''); return `<tr class="past" data-x="${k}"><td>${op ? ic('down') : ic('left')}</td><td>${a.apt}</td><td class="opt">${esc(floorOf(a.floor))}</td><td class="opt">${a.rooms ?? ''}</td><td class="opt">${a.sqm ?? ''}</td><td class="l">${g.own ? '' : who}</td><td class="l">${g.own ? who : ''}</td><td class="opt"></td></tr>` + (op ? `<tr class="xr past"><td></td><td colspan="7" class="l"><div class="xd">${facts(a)}${group(g.own ? 'בעלים' : 'דיירים', g.ppl.map((p) => line(p, g.own ? g.when : [p.role, g.when].filter(Boolean).join(', '))).join(''))}</div></td></tr>` : ''); }).join('');
    if (who === 'past' && !gone.length) continue;   // only the apartments that have previous people
    const open = AEXP.has(String(a.apt));
    h += `<tr class="pr" data-x="${String(a.apt)}"><td>${open ? ic('down') : ic('left')}</td><td><b>${a.apt}</b></td><td class="opt">${esc(floorOf(a.floor))}</td><td class="opt">${a.rooms ?? ''}</td><td class="opt">${a.sqm ?? ''}</td><td class="l">${tenantCell}</td><td class="l">${ownerCell}</td><td class="opt"><button class="g" data-ea="${a.apt}" aria-label="עריכת פרטי הדירה">עריכה</button></td></tr>` +
      (open ? `<tr class="xr"><td></td><td colspan="7" class="l"><div class="xd">${facts(a)}${group('דיירים', curP.map((p) => line(p, [p.role, p.period].filter(Boolean).join(', '))).join(''))}${group('בעלים', curO.map((o) => line(o, o.period)).join(''))}<div class="nw"><button class="g" data-ea="${a.apt}" aria-label="עריכת פרטי הדירה">${ic('pencil')} עריכה</button></div></div></td></tr>` : '') + goneRows;
  }
  $('#aptTable').innerHTML = h;
}
$('#aWho').onchange = () => APTS && renderApts();
$('#aptTable').onclick = async (e) => {
  const ea = e.target.closest('[data-ea]');
  if (ea) { if (await editAptDialog(APTS.apartments.find((a) => String(a.apt) === ea.dataset.ea))) { toast('נשמר'); loadApts(); } return; }
  const px = e.target.closest('tr[data-x]');
  if (px) { const k = px.dataset.x; if (AEXP.has(k)) AEXP.delete(k); else AEXP.add(k); renderApts(); }
};

/* ================= MORE: what tenants see, backup ================= */
async function loadShare() { const s = await api('GET', '/api/settings'); $('#sTitle').value = s.title; $('#sNames').checked = s.showNames; $('#sDebt').checked = s.showDebt; }
$('#saveShare').onclick = async () => { try { await api('PUT', '/api/settings', { title: $('#sTitle').value, showNames: $('#sNames').checked, showDebt: $('#sDebt').checked }); $('#pubOut').textContent = 'נשמר, הדיירים רואים את העדכון.'; } catch (e) { toast(e.message); } };
const bkKey = () => 'vaad-lastbackup-' + BLD.id;
function showLastBackup() {
  let t = null; try { t = localStorage.getItem(bkKey()); } catch (e) { /* storage blocked */ }
  if (!t) { $('#lastBackup').textContent = 'עדיין לא הורדתם גיבוי במכשיר הזה.'; return; }
  const days = Math.floor((Date.now() - new Date(t)) / 86400000);
  $('#lastBackup').textContent = `גיבוי אחרון במכשיר הזה: ${t.slice(0, 10).split('-').reverse().join('/')}${days > 30 ? ' (לפני יותר מחודש)' : ''}`;
}
$('#dlBackup').onclick = async () => {
  try {
    const data = await api('GET', '/api/export');
    const payload = { app: 'vaad-backup', version: 1, exportedAt: new Date().toISOString(), ...data };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    const d = new Date(); const two = (n) => String(n).padStart(2, '0');   // the device's own clock, as in 2026-12-01_14-35
    a.download = `vaad-backup-b${BLD.id}-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    $('#backupOut').textContent = 'הורד: ' + Object.entries(data.tables).map(([k, v]) => `${k} ${v.length}`).join(' · ');
    try { localStorage.setItem(bkKey(), new Date().toISOString()); } catch (e) { /* storage blocked */ }
    showLastBackup();
  } catch (e) { toast(e.message); }
};

route();
})();
