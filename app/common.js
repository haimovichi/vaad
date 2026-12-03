// Shared by the login / console / compact pages: session, roles, data access.
// Demo mode (?demo=super|manager|committee|tenant|apt_owner|multi) runs fully in memory from a local demo-db.json (never deployed).
window.Vaad = (function () {
  const cfg = window.VAAD_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo');
  const keep = demo ? `?demo=${encodeURIComponent(demo)}` : '';
  let sb = null;
  const client = () => {
    if (!sb) {
      if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error('חסרות הגדרות Supabase בקובץ app/config.js');
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    }
    return sb;
  };

  /* ---------- roles ---------- */
  // Platform roles: super user (one person) and buildings managers. Building roles: committee, tenant, apt_owner.
  // A person may hold any mix; what each allows is combined. The database enforces all of this; the app only shapes the UI.
  // line icons (outline, one stroke weight) drawn inline: they take the text color, so light and dark follow the theme
  const ICONS = {"clock":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6l4 2\"/>","home":"<path d=\"M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/><path d=\"M9 22V12h6v10\"/>","chart":"<path d=\"M18 20V10\"/><path d=\"M12 20V4\"/><path d=\"M6 20v-6\"/>","bank":"<path d=\"M3 22h18\"/><path d=\"M6 18v-7\"/><path d=\"M10 18v-7\"/><path d=\"M14 18v-7\"/><path d=\"M18 18v-7\"/><path d=\"M12 2l8 5H4z\"/>","receipt":"<path d=\"M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z\"/><path d=\"M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8\"/><path d=\"M12 17.5v-11\"/>","banknote":"<rect x=\"2\" y=\"6\" width=\"20\" height=\"12\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M6 12h.01M18 12h.01\"/>","apartments":"<path d=\"M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18z\"/><path d=\"M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2\"/><path d=\"M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2\"/><path d=\"M10 6h4M10 10h4M10 14h4M10 18h4\"/>","users":"<path d=\"M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M23 21v-2a4 4 0 0 0-3-3.87\"/><path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/>","megaphone":"<path d=\"M3 11l18-5v12L3 14z\"/><path d=\"M11.6 16.8a3 3 0 1 1-5.8-1.6\"/>","database":"<ellipse cx=\"12\" cy=\"5\" rx=\"9\" ry=\"3\"/><path d=\"M3 5v14a9 3 0 0 0 18 0V5\"/><path d=\"M3 12a9 3 0 0 0 18 0\"/>","pin":"<path d=\"M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z\"/><circle cx=\"12\" cy=\"10\" r=\"3\"/>","building":"<rect x=\"4\" y=\"2\" width=\"16\" height=\"20\" rx=\"2\"/><path d=\"M9 22v-4h6v4\"/><path d=\"M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01\"/>","eye":"<path d=\"M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>","undo":"<path d=\"M3 7v6h6\"/><path d=\"M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13\"/>","logout":"<path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/><path d=\"M16 17l5-5-5-5\"/><path d=\"M21 12H9\"/>","x":"<path d=\"M18 6L6 18\"/><path d=\"M6 6l12 12\"/>","check":"<path d=\"M20 6L9 17l-5-5\"/>","checkCircle":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M9 12l2 2 4-4\"/>","circle":"<circle cx=\"12\" cy=\"12\" r=\"10\"/>","alert":"<path d=\"M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3z\"/><path d=\"M12 9v4\"/><path d=\"M12 17h.01\"/>","pencil":"<path d=\"M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z\"/><path d=\"M15 5l4 4\"/>","left":"<path d=\"M15 18l-6-6 6-6\"/>","down":"<path d=\"M6 9l6 6 6-6\"/>","up":"<path d=\"M18 15l-6-6-6 6\"/>","menu":"<path d=\"M4 12h16\"/><path d=\"M4 6h16\"/><path d=\"M4 18h16\"/>","arrowLeft":"<path d=\"M19 12H5\"/><path d=\"M12 19l-7-7 7-7\"/>"};
  const ic = (n, cls) => '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[n] || '') + '</svg>';
  const ROLE_LABEL = { super: 'מנהל על', manager: 'מנהל בניין', committee: 'ועד הבית', tenant: 'דייר', apt_owner: 'בעל דירה' };
  function buildMe({ email, isSuper, isManager, managerOf, rows, buildings }) {
    const memberships = buildings.map((b) => {
      const mine = rows.filter((r) => r.building_id === b.id);
      const roles = [];
      if (isSuper) roles.push('super');
      else if (managerOf.includes(b.id)) roles.push('manager');
      for (const r of ['committee', 'tenant', 'apt_owner']) if (mine.some((x) => x.role === r)) roles.push(r);
      const manage = roles.some((r) => ['super', 'manager', 'committee'].includes(r));
      const tenantApts = mine.filter((x) => x.role === 'tenant' && x.apt).map((x) => x.apt);
      const ownerApts = mine.filter((x) => x.role === 'apt_owner' && x.apt).map((x) => x.apt);
      return {
        id: b.id, name: b.name, roles, manage,
        seesBoard: manage || roles.includes('tenant'),
        tenantApts, ownerApts, linkedApts: [...new Set([...tenantApts, ...ownerApts])].sort((a, c) => a - c),
        grantable: roles.includes('super') || roles.includes('manager') ? ['committee', 'tenant', 'apt_owner'] : roles.includes('committee') ? ['tenant', 'apt_owner'] : [],
      };
    });
    const picked = memberships.find((m) => m.id === getChosen()) || (memberships.length === 1 ? memberships[0] : null);
    return { email, isSuper, isManager, canCreate: isSuper, memberships, building: picked };
  }
  // The super user may experience the app as another role in the building he opened ("view as"): the screens, menu and buttons
  // follow that role. It only shapes the app; the database still answers as the super user (writes really happen), and it ends with the session.
  const viewKey = 'vaad-viewas';
  const getViewAs = () => { try { return JSON.parse(sessionStorage.getItem(viewKey)) || null; } catch (e) { return null; } };
  const setViewAs = (v) => { try { if (v) sessionStorage.setItem(viewKey, JSON.stringify(v)); else sessionStorage.removeItem(viewKey); } catch (e) {} };
  const VIEW_LABEL = { manager: 'מנהל בניין', committee: 'ועד הבית', tenant: 'דייר', apt_owner: 'בעל דירה' };
  function meFor(args) {
    const real = buildMe(args);
    const v = args.isSuper ? getViewAs() : null;
    if (!v || !real.building || v.b !== real.building.id) return real;
    const rows = v.role === 'committee' ? [{ building_id: v.b, role: 'committee', apt: null }]
      : v.role === 'tenant' || v.role === 'apt_owner' ? [{ building_id: v.b, role: v.role, apt: v.apt }] : [];
    const sim = buildMe({ email: args.email, isSuper: false, isManager: v.role === 'manager', managerOf: v.role === 'manager' ? [v.b] : [], rows, buildings: args.buildings });
    sim.viewAs = { ...v, label: VIEW_LABEL[v.role] + (v.apt ? ' ' + v.apt : '') }; sim.realSuper = true;
    return sim;
  }
  const chosenKey = 'vaad-building';
  // the building a person opened lasts for this browser session only: whoever belongs to several buildings picks one each time they enter
  const getChosen = () => { try { return Number(sessionStorage.getItem(chosenKey)) || null; } catch (e) { return null; } };
  const choose = (id) => { try { sessionStorage.setItem(chosenKey, String(id)); } catch (e) {} };

  const DEMOS = { // ?demo=... people, all in building 1
    super: { isSuper: true, rows: [] },
    manager: { isManager: true, managerOf: [1], rows: [] },
    committee: { rows: [{ building_id: 1, role: 'committee', apt: null }] },
    tenant: { rows: [{ building_id: 1, role: 'tenant', apt: 8 }] },
    apt_owner: { rows: [7, 8, 16].map((apt) => ({ building_id: 1, role: 'apt_owner', apt })) },
    multi: { rows: [{ building_id: 1, role: 'committee', apt: null }, { building_id: 1, role: 'tenant', apt: 8 }, { building_id: 1, role: 'apt_owner', apt: 16 }] },
  };

  // the version of the terms of use and the privacy policy (app/terms.html, app/privacy.html) people agree to; raise it when the texts change
  const TERMS_VERSION = 1;
  async function whoami() {
    if (demo) {
      const d = DEMOS[demo] || DEMOS.committee;
      return { ...meFor({ email: `${demo}@demo.com`, isSuper: !!d.isSuper, isManager: !!d.isManager, managerOf: d.managerOf || [], rows: d.rows, buildings: [{ id: 1, name: 'בניין לדוגמה' }] }), consented: true };
    }
    const { data: { session } } = await client().auth.getSession();
    if (!session) return null;
    const email = session.user.email.toLowerCase();
    const c = client();
    const me = await c.from('users').select('id').eq('email', email).maybeSingle();
    if (me.error) throw new Error(heb(me.error.message));
    const [mem, sup, mgr, mb, blds] = await Promise.all([
      me.data ? c.from('members').select('building_id, role, apt').eq('user_id', me.data.id) : Promise.resolve({ data: [], error: null }),
      c.rpc('is_super'),
      c.from('managers').select('email').eq('email', email).maybeSingle(),
      c.from('manager_buildings').select('building_id').eq('email', email),
      c.from('buildings').select('id, name').order('id'),
    ]);
    for (const r of [mem, sup, mgr, mb, blds]) if (r.error) throw new Error(heb(r.error.message));
    const who = meFor({ email, isSuper: sup.data === true, isManager: !!mgr.data, managerOf: (mb.data || []).map((x) => x.building_id), rows: mem.data || [], buildings: blds.data || [] });
    const agreed = await c.from('consents').select('version').eq('email', email).eq('version', TERMS_VERSION).maybeSingle();
    if (agreed.error) throw new Error(heb(agreed.error.message));
    who.consented = !!agreed.data;
    return who;
  }
  // the person agrees to the current texts (their own row, once per version)
  async function acceptTerms() {
    const { data: { session } } = await client().auth.getSession();
    if (!session) throw new Error('צריך להתחבר מחדש');
    const { error } = await client().from('consents').upsert({ email: session.user.email.toLowerCase(), version: TERMS_VERSION }, { onConflict: 'email,version', ignoreDuplicates: true });
    if (error) throw new Error(heb(error.message));
  }
  // fill a <select> with the person's buildings (stays hidden when there is only one)
  // In-page question: ask({ text, ok, cancel, input }) -> true / the typed text (with input) / null when cancelled.
  function ask(o) {
    return new Promise((res) => {
      const bg = document.createElement('div'); bg.className = 'dlg-bg';
      const p = document.createElement('p'); p.textContent = o.text;
      const d = document.createElement('div'); d.className = 'dlg'; d.setAttribute('role', 'dialog'); d.appendChild(p);
      let inp = null; if (o.input !== undefined) { inp = document.createElement('input'); inp.placeholder = o.input || ''; d.appendChild(inp); }
      const acts = document.createElement('div'); acts.className = 'acts';
      const okB = document.createElement('button'); okB.className = 'b'; okB.textContent = o.ok || 'אישור';
      const noB = document.createElement('button'); noB.className = 'g'; noB.textContent = o.cancel || 'ביטול';
      acts.append(okB, noB); d.appendChild(acts); bg.appendChild(d); document.body.appendChild(bg);
      const done = (v) => { bg.remove(); document.removeEventListener('keydown', key, true); res(v); };
      const key = (e) => { if (e.key === 'Escape') done(null); else if (e.key === 'Enter' && inp) done(inp.value); };
      document.addEventListener('keydown', key, true);
      okB.onclick = () => done(inp ? inp.value : true); noB.onclick = () => done(null);
      bg.onclick = (e) => { if (e.target === bg) done(null); };
      (inp || okB).focus();
    });
  }
  // In-page form dialog for adding or editing one record. Vaad.form({ title, fields, ok, onSubmit }) -> true after a save, null when cancelled.
  // fields: { k, label, type: text | tel | email | number | select | check | note | custom, digits: n (digits only, at most n), build(box, notify) -> getter (custom), value, options: [{ v, t }], width, ltr, show(vals), lock(vals) + fill(vals) (disabled, showing fill), text(vals) (a note), hint }
  // extra: { label, run } is a second action (delete); the dialog closes with what run() returns, when it returns something
  // also: { type: 'section', label } (a heading); { k, type: 'fold', label (its button), text(vals) (the line beside it), once (the button goes away when pressed) } with fold: k on the fields it opens
  // onSubmit(vals) may throw: the message appears inside the dialog and the dialog stays open, so nothing typed is lost.
  function form(o) {
    return new Promise((res) => {
      const bg = document.createElement('div'); bg.className = 'dlg-bg';
      const d = document.createElement('div'); d.className = 'dlg dlg-form'; if (o.width) d.style.maxWidth = o.width + 'px'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', o.title || '');
      const h = document.createElement('h3'); h.textContent = o.title || ''; d.appendChild(h);
      const body = document.createElement('div'); body.className = 'fm'; d.appendChild(body);
      const els = {};   // key -> { box, input | get }
      const customs = []; const rowEls = []; let grp = null; const open = new Set();
      for (const f of o.fields) {
        let box = document.createElement(['note', 'custom', 'section', 'fold'].includes(f.type) ? 'div' : 'label'); let input = null;
        if (f.type === 'note') { box.className = 'mute fm-note'; }
        else if (f.type === 'custom') { box.style.display = 'contents'; }
        else if (f.type === 'section') { box.className = 'fm-sec'; box.textContent = f.label; }
        else if (f.type === 'fold') {
          box.className = 'fm-fold'; const t = document.createElement('span'); const b = document.createElement('button'); b.type = 'button'; b.className = 'g'; b.textContent = f.label; box.append(t, b);
          b.onclick = () => { if (!open.delete(f.k)) open.add(f.k); b.textContent = open.has(f.k) ? 'סגור' : f.label; b.setAttribute('aria-expanded', open.has(f.k)); sync(); };
        }
        else if (f.type === 'check') {
          box.className = 'fm-check'; input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!f.value;
          box.append(input, ' ' + f.label);
        } else {
          box.className = f.wide ? 'f wide' : 'f'; const sp = document.createElement('span'); sp.textContent = f.label; box.appendChild(sp);
          if (f.type === 'select') { input = document.createElement('select'); for (const op of f.options || []) { const e = document.createElement('option'); e.value = op.v; e.textContent = op.t; input.appendChild(e); } }
          else { input = document.createElement('input'); input.type = f.type || 'text'; if (f.type === 'tel') input.inputMode = 'tel'; }
          if (f.value != null || f.type !== 'select') input.value = f.value == null ? '' : f.value;   // a select without a default keeps its first option
          if (f.width) input.style.width = f.width + 'px'; if (f.ltr) input.style.direction = 'ltr';
          if (f.hint) { const s = document.createElement('small'); s.className = 'mute'; s.textContent = f.hint; box.appendChild(s); }
          box.appendChild(input);
        }
        // fields with the same consecutive `row` key share one row (the same context: first and last name, bank, branch and account...)
        if (f.row) {
          if (!grp || grp.key !== f.row) { const d = document.createElement('div'); d.className = 'fm-row'; body.appendChild(d); grp = { key: f.row, el: d }; rowEls.push(d); }
          grp.el.appendChild(box);
        } else { grp = null; body.appendChild(box); }
        els[f.k] = { box, input, f };
        if (f.type === 'custom') customs.push(f);
        if (f.digits && input) { input.inputMode = 'numeric'; input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, f.digits); }); }
      }
      const vals = () => { const v = {}; for (const f of o.fields) { const e = els[f.k]; if (e.input) v[f.k] = f.type === 'check' ? e.input.checked : e.input.value; else if (e.get) v[f.k] = e.get(); } return v; };
      const sync = () => { const v = vals(); for (const f of o.fields) { const e = els[f.k]; if (f.type !== 'custom') e.box.style.display = (f.show && !f.show(v)) || (f.fold && !open.has(f.fold)) || (f.once && open.has(f.k)) ? 'none' : '';
        if (f.type === 'fold') e.box.firstChild.textContent = f.text ? f.text(v) : '';
        if (f.lock && f.type === 'check') { e.input.disabled = !!f.lock(v); e.box.classList.toggle('off', e.input.disabled); }
        else if (f.lock && e.input) {   // lock(vals): shown but disabled, with fill(vals) as its value; the typed value comes back when it unlocks
          const on = !!f.lock(v);
          if (on && !e.locked) e.saved = e.input.value;
          if (on) e.input.value = f.fill ? f.fill(v) : e.saved; else if (e.locked) e.input.value = e.saved;
          e.locked = on; e.input.disabled = on;
        } if (f.type === 'note') e.box.textContent = f.text ? f.text(v) : ''; } for (const r of rowEls) r.style.display = [...r.children].every((c) => c.style.display === 'none') ? 'none' : ''; };
      const err = document.createElement('div'); err.className = 'fm-err'; err.setAttribute('role', 'alert');
      const acts = document.createElement('div'); acts.className = 'acts';
      const okB = document.createElement('button'); okB.className = 'b'; okB.textContent = o.ok || 'שמור';
      const noB = document.createElement('button'); noB.className = 'g'; noB.textContent = o.cancel || 'ביטול';
      acts.append(okB, noB);
      const exB = o.extra ? document.createElement('button') : null;
      if (exB) { exB.type = 'button'; exB.className = 'g danger'; exB.textContent = o.extra.label; acts.appendChild(exB); }
      const foot = document.createElement('div'); foot.className = 'fm-foot'; foot.append(err, acts); d.appendChild(foot); bg.appendChild(d); document.body.appendChild(bg);   // save and cancel stay in view while the fields scroll
      const done = (v) => { bg.remove(); document.removeEventListener('keydown', key, true); res(v); };
      let busy = false; let dirty = false; let asking = null;
      const leave = () => {   // Escape or a tap outside: ask first when something was changed
        if (!dirty) return done(null);
        if (asking) return;
        asking = document.createElement('div'); asking.className = 'acts fm-leave';
        const t = document.createElement('span'); t.textContent = 'לסגור בלי לשמור?';
        const yes = document.createElement('button'); yes.type = 'button'; yes.className = 'g danger'; yes.textContent = 'סגירה'; yes.onclick = () => done(null);
        const no = document.createElement('button'); no.type = 'button'; no.className = 'g'; no.textContent = 'להמשיך לערוך'; no.onclick = () => { asking.remove(); asking = null; };
        asking.append(t, no, yes); foot.prepend(asking); no.focus();
      };
      const save = async () => {
        if (busy) return; busy = true; okB.disabled = true; err.textContent = '';
        try { await o.onSubmit(vals()); done(true); } catch (e) { err.textContent = e.message; busy = false; okB.disabled = false; }
      };
      if (exB) exB.onclick = async () => {
        if (busy) return; busy = true; err.textContent = '';
        try { const r = await o.extra.run(); if (r) return done(r); } catch (e) { err.textContent = e.message; }
        busy = false;
      };
      const key = (e) => { if (e.key === 'Escape') leave(); else if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && !e.target.dataset.noSubmit) { e.preventDefault(); save(); } };
      document.addEventListener('keydown', key, true);
      const changed = () => { dirty = true; sync(); };
      d.addEventListener('input', changed); d.addEventListener('change', changed);
      okB.onclick = save; noB.onclick = () => done(null); bg.onclick = (e) => { if (e.target === bg) leave(); };
      for (const f of customs) els[f.k].get = f.build(els[f.k].box, changed);
      dirty = false;
      sync();
      const first = o.fields.find((f) => !['note', 'check', 'section', 'fold'].includes(f.type) && !f.fold && !f.noFocus && (!f.show || f.show(vals())));
      (first ? els[first.k].input : okB).focus();
    });
  }
  // Address picker: city and street come from Israel's official street list (data.gov.il); only a listed city and street are accepted.
  // get() returns "street number city" once all three are valid, else null.
  let apSeq = 0;
  function addressPicker(el, onchange) {
    const RES = '9ad3862c-8391-4b2f-84a4-2d4c68625f4b'; const API = 'https://data.gov.il/api/3/action/datastore_search';
    const id = 'ap' + (++apSeq); const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const st = 'direction:rtl;text-align:right;width:auto;margin:0';
    el.innerHTML = `<label class="f"><span>עיר</span><input class="c" list="${id}c" autocomplete="off" style="${st};width:140px"></label><label class="f"><span>רחוב</span><input class="s" list="${id}s" autocomplete="off" style="${st};width:170px"></label><label class="f"><span>מספר</span><input class="n" type="number" min="1" style="${st};width:80px"></label><datalist id="${id}c"></datalist><datalist id="${id}s"></datalist><span class="mute msg" style="font-size:13px"></span>`;
    const q = (s) => el.querySelector(s); let cities = []; let streets = []; let forCity = '';
    // loading is shown inside the field (a placeholder) so nothing on the page moves; only an error uses the text line
    const say = (t, f) => { q('.c').placeholder = ''; q('.s').placeholder = ''; if (f && !/^לא ניתן/.test(t)) { q(f).placeholder = t; q('.msg').textContent = ''; } else q('.msg').textContent = t; };
    const fetchRows = async (filters, limit) => {
      const r = await fetch(`${API}?resource_id=${RES}&limit=${limit}&fields=${encodeURIComponent('שם_ישוב,שם_רחוב,סמל_רחוב')}&filters=${encodeURIComponent(JSON.stringify(filters))}`);
      const j = await r.json(); if (!j.success) throw new Error('lookup failed'); return j.result.records;
    };
    const fill = (dl, list) => { dl.innerHTML = list.map((x) => `<option value="${x.replace(/"/g, '&quot;')}">`).join(''); };
    const get = () => { const c = norm(q('.c').value); const s = norm(q('.s').value); const n = Math.floor(+q('.n').value); return cities.includes(c) && forCity === c && streets.includes(s) && n > 0 ? `${s} ${n} ${c}` : null; };
    const changed = () => onchange && onchange(get());
    (async () => { try { say('טוען ערים…', '.c'); cities = [...new Set((await fetchRows({ 'סמל_רחוב': 9000 }, 5000)).map((r) => norm(r['שם_ישוב'])))].sort(); fill(q('datalist'), cities); say(''); } catch (e) { say('לא ניתן לטעון את רשימת הערים. בדקו חיבור ונסו שוב.'); } })();
    q('.c').oninput = async () => {
      const c = norm(q('.c').value); q('.s').value = ''; q('.n').value = ''; streets = []; forCity = '';
      changed();
      if (!cities.includes(c)) return;
      try { say('טוען רחובות…', '.s'); const rows = await fetchRows({ 'שם_ישוב': c }, 20000); streets = [...new Set(rows.filter((r) => r['סמל_רחוב'] !== 9000).map((r) => norm(r['שם_רחוב'])))].sort(); forCity = c; fill(el.querySelectorAll('datalist')[1], streets); q('.s').disabled = q('.n').disabled = false; say(''); }
      catch (e) { say('לא ניתן לטעון את רשימת הרחובות.'); }
      changed();
    };
    q('.s').oninput = changed; q('.n').oninput = changed;
    return { get, reset() { q('.c').value = q('.s').value = q('.n').value = ''; changed(); } };
  }
  const signIn = async (email) => {
    const { error } = await client().auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname.replace(/[^/]*$/, '') + 'index.html' } });
    if (error) throw new Error(heb(error.message));
  };
  // sign in with the code that came in the same email as the link (works on any device, unlike the link)
  const verifyCode = async (email, code) => {
    const { error } = await client().auth.verifyOtp({ email, token: String(code).replace(/\s+/g, ''), type: 'email' });
    if (error) throw new Error(heb(error.message));
  };
  const signOut = async () => { if (!demo) await client().auth.signOut(); location.href = 'index.html' + keep; };
  const go = (page) => { location.href = page + keep; };
  const perms = (me) => ({ canCreate: !!me.canCreate, manage: !!(me.building && me.building.manage), isSuper: !!me.isSuper, isManager: !!me.isManager, grantable: me.building ? me.building.grantable : [] });

  /* ---------- Supabase row mapping ---------- */
  const num = (v) => (v === null || v === undefined ? v : Number(v));
  const bankRowsOut = (rows) => rows.map((t) => ({ key: t.key, date: t.date, valueDate: t.valueDate, desc: t.desc, amount: t.amount, balance: t.balance, ref: t.ref, fee: t.fee, channel: t.channel, raw: t.raw }));
  const fromPayment = (r) => ({ id: r.id, key: r.key, apt: r.apt, y: r.y, m: r.m, amount: num(r.amount), method: r.method || '', date: r.paid_on, note: r.note || '', ref: r.ref || undefined, src: r.src, txKey: r.tx_key || undefined, heldBy: r.held_by || undefined });
  const fromPending = (r) => ({ id: r.id, y: r.y, m: r.m, amount: num(r.amount), method: r.method || '', date: r.paid_on, note: r.note || '', ref: r.ref || undefined, txKey: r.tx_key || undefined, payer: r.payer || '', autoComment: r.auto_comment || '' });
  const toPayment = (p) => ({ key: p.key, apt: p.apt, y: p.y, m: p.m, amount: p.amount, method: p.method, paid_on: p.date || null, note: p.note, ref: p.ref || null, src: p.src, tx_key: p.txKey || null, held_by: p.heldBy || null });
  // People live in the users table; tenancies and owners point at them. The app keeps its flat shape (first, last, phone1...).
  const fullName = (u) => [u && u.first_name, u && u.last_name].filter(Boolean).join(' ');
  const acctText = (accts, uid) => ((accts && accts.get(uid)) || []).map((x) => x.account).join(', ');   // a person's accounts as one list: "111, 222"
  const fromResident = (r, users, accts, extra) => {
    const a = users.get(r.user_id) || {}; const b = users.get(r.user2_id) || {};
    // the people of the household beyond the first two
    const others = ((extra && extra.get(r.id)) || []).map((x) => { const u = users.get(x.user_id) || {}; return { userId: x.user_id, first: u.first_name || '', last: u.last_name || '', phone: u.phone || '' }; });
    return { others, id: r.id, key: r.key, apt: r.apt, userId: r.user_id || null, user2Id: r.user2_id || null, first: a.first_name || '', last: a.last_name || '', first2: b.first_name || '', last2: b.last_name || '', phone1: a.phone || '', phone2: b.phone || '', role: r.role || '', status: r.status || '', entryMonth: r.entry_month, entryYear: r.entry_year, exitMonth: r.exit_month, exitYear: r.exit_year, account: acctText(accts, r.user_id) };
  };
  const userOut = (u, accts) => ({ id: u.id, email: u.email || '', first: u.first_name || '', last: u.last_name || '', phone: u.phone || '', account: acctText(accts, u.id) });
  const USER_COLS = { first: 'first_name', last: 'last_name', email: 'email', phone: 'phone' };
  const fromTenantRow = (r) => ({ others: (r.others || []).map((o) => ({ first: o.first || '', last: o.last || '', phone: o.phone || '' })), apt: r.apt, key: r.key, first: r.first_name || '', last: r.last_name || '', first2: r.first2 || '', last2: r.last2 || '', phone1: r.phone1 || '', phone2: r.phone2 || '', role: r.role || '' });

  async function fetchUsers() { // every user this login may read (RLS decides), 1000 per request
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client().from('users').select('*').order('id').range(from, from + 999);
      if (error) throw new Error(heb(error.message));
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  async function fetchBankAccounts() { // the accounts of every user this login may read (RLS decides)
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client().from('bank_accounts').select('*').order('id').range(from, from + 999);
      if (error) throw new Error(heb(error.message));
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  async function fetchAll(table, building) { // Supabase returns at most 1000 rows per request
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client().from(table).select('*').eq('building_id', building).order({ apartments: 'apt', meta: 'name', snapshot: 'building_id' }[table] || 'id', { ascending: true }).range(from, from + 999);
      if (error) throw new Error(heb(error.message));
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  // Errors from the database and the sign-in service arrive in English: the ones the app can cause are said in Hebrew,
  // anything else becomes a general message (the original stays in the browser console).
  // the database refuses to link a person of a building the caller does not manage (link_guard in schema.sql)
  const OTHER_BUILDING = 'האדם הזה משויך לבניין אחר. רק מנהל המערכת יכול לשייך אותו גם לבניין הזה.';
  const DB_TEXT = [
    [/belongs to another building/, OTHER_BUILDING],
    [/changed later/, 'הרשומה השתנתה אחרי השינוי הזה. בטלו קודם את השינוי המאוחר.'],
    [/already undone/, 'השינוי הזה כבר בוטל'],
    [/too old to undo/, 'אפשר לבטל שינוי שלכם עד 90 יום אחריו. למנהל המערכת אין הגבלה.'],
    [/only your own changes/, 'אפשר לבטל רק שינויים שעשיתם בעצמכם'],
    [/depends on this record/, 'אי אפשר לבטל: יש רשומות אחרות שתלויות בה (למשל תשלומים של הדיירות)'],
    [/saved from this file/, 'מהקובץ הזה כבר נשמרו תשלומים או הוצאות. בטלו קודם אותם.'],
    [/cannot be undone|no such change/, 'אי אפשר לבטל את השינוי הזה'],
    [/tied to another building/, 'אי אפשר לערוך אדם שקשור גם לבניין אחר'],
    [/overlap/, 'התאריכים חופפים לדיירות אחרת בדירה'],
    [/already an owner/, 'האדם הזה כבר רשום כבעל הדירה'],
    [/already in this household/, 'האדם הזה כבר רשום בדירה'],
    [/not in this household/, 'האדם לא רשום בדירה'],
    [/last person of a tenancy/, 'זה האדם האחרון בדירה. כדי להסיר אותו סיימו את הדיירות.'],
    [/has payments/, 'לדיירות הזו יש תשלומים'],
    [/already ended/, 'הרשומה כבר הסתיימה'],
    [/tenancy has ended/, 'הדיירות כבר הסתיימה'],
    [/exit before/, 'חודש היציאה קודם לחודש הכניסה'],
    [/bad (exit|entry|start|end) month|needs a year and a month/, 'חסרים חודש ושנה תקינים'],
    [/no such apartment/, 'אין דירה כזו בבניין'],
    [/no tenant record/, 'לדירה אין רשומת דייר'],
    [/no such (tenancy|owner)|person not found/, 'הרשומה לא נמצאה. רעננו את המסך.'],
    [/invalid email/, 'כתובת אימייל לא תקינה'],
    [/last name required/, 'שם משפחה חסר'],
    [/split over months/, 'החלוקה לחודשים לא מתאימה לסכום'],
    [/more than the owner owes/, 'הסכום גדול ממה שבעל הדירה חייב'],
    [/bank account mismatch/, 'קובץ הבנק שייך לחשבון אחר'],
    [/no bank account/, 'לבניין לא הוגדר חשבון בנק'],
    [/bank account is already set/, 'חשבון הבנק כבר הוגדר. רק מנהל המערכת יכול לשנות אותו.'],
    [/duplicate key/, 'כבר קיימת רשומה כזו'],
    [/foreign key/, 'אי אפשר: יש רשומות אחרות שתלויות ברשומה הזו'],
    [/row-level security|permission denied|not allowed/, 'אין לך הרשאה'],
    [/rate limit|security purposes/, 'נשלחו יותר מדי בקשות. נסו שוב בעוד כמה דקות.'],
    [/Failed to fetch|NetworkError|Load failed/, 'אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.'],
  ];
  const heb = (m) => {
    const text = String(m || '');
    if (/[\u0590-\u05FF]/.test(text) && !/belongs to another building/.test(text)) return text;
    const hit = DB_TEXT.find(([re]) => re.test(text));
    if (hit) return hit[1];
    console.warn('server error:', text);
    return 'הפעולה לא הצליחה. נסו שוב.';
  };

  /* ---------- stores ---------- */
  const fromCollection = (c) => ({ id: c.id, y: c.y, m: c.m, amount: Number(c.amount), reason: c.reason || '', apts: c.apts || null, payer: c.payer || 'resident' });
  const fromOwnerPayment = (p) => ({ id: p.id, collectionId: p.collection_id, apt: p.apt, y: p.y, m: p.m, amount: Number(p.amount), method: p.method || '', date: p.paid_on, note: p.note || '', ref: p.ref || undefined, src: p.src, txKey: p.tx_key || undefined });
  // amount null is meaningful (an apartment back to the base tariff), so it is not turned into a number
  const fromTariff = (t) => ({ id: t.id, year: t.year, month: t.month, apt: t.apt, fromMonth: t.from_month || null, amount: t.amount === null ? null : Number(t.amount), note: t.note || '' });
  function supabaseStore(B) {
    const c = client();
    const ok = ({ error, data }) => { if (error) throw new Error(heb(error.message)); return data; };
    let users = new Map();   // id -> users row, as last read
    let accts = new Map();   // user id -> [{ id, account }]
    const refreshUsers = async () => {
      const [us, bs] = await Promise.all([fetchUsers(), fetchBankAccounts()]);
      users = new Map(us.map((u) => [u.id, u]));
      accts = new Map(); for (const b of bs) { if (!accts.has(b.user_id)) accts.set(b.user_id, []); accts.get(b.user_id).push({ id: b.id, account: b.account }); }
    };
    // make a person's accounts equal this list ("111, 222"): removes the others, adds the new ones. Only the super user may (RLS).
    const syncAccounts = async (uid, text) => {
      const want = [...new Set(String(text || '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean))];
      const have = accts.get(uid) || [];
      const drop = have.filter((h) => !want.includes(h.account)); const add = want.filter((w) => !have.some((h) => h.account === w));
      if (!drop.length && !add.length) return;
      for (const d of drop) { const { data, error } = await c.from('bank_accounts').delete().eq('id', d.id).select(); if (error || !data.length) throw denied(); }
      let made = [];
      if (add.length) { const { data, error } = await c.from('bank_accounts').insert(add.map((account) => ({ user_id: uid, account }))).select(); if (error) throw denied(); made = data.map((b) => ({ id: b.id, account: b.account })); }
      const all = [...have.filter((h) => want.includes(h.account)), ...made];
      accts.set(uid, want.map((w) => all.find((x) => x.account === w)));
    };
    const memberOut = (m) => { const u = users.get(m.user_id); return { id: m.id, building_id: m.building_id, user_id: m.user_id, email: u ? u.email : null, role: m.role, apt: m.apt, name: fullName(u) }; };
    const setName = async (uid, name) => { // only the super user may; for anyone else the database refuses and this is ignored
      const [first, ...rest] = String(name || '').trim().split(/\s+/);
      if (!first) return;
      await c.from('users').update({ first_name: first, last_name: rest.join(' ') || null }).eq('id', uid).select();
    };
    const denied = () => new Error('רק מנהל העל יכול לערוך פרטי אנשים');
    return {
      async load() {
        const [[apts, res, own, tar, pay, meta, pend, exp, rpl, col, opay]] = await Promise.all([Promise.all(['apartments', 'residents', 'owners', 'tariffs', 'payments', 'meta', 'pending_payments', 'expenses', 'resident_people', 'collections', 'owner_payments'].map((t) => fetchAll(t, B))), refreshUsers()]);
        const m = Object.fromEntries(meta.map((r) => [r.name, r.value]));
        const extra = new Map(); for (const x of rpl) { if (!extra.has(x.resident_id)) extra.set(x.resident_id, []); extra.get(x.resident_id).push(x); }
        return {
          apartments: apts.map((a) => ({ apt: a.apt, floor: a.floor || '', rooms: a.rooms, sqm: a.sqm })),
          residents: res.map((r) => fromResident(r, users, accts, extra)),
          owners: own.map((o) => { const u = users.get(o.user_id) || {}; return { id: o.id, apt: o.apt, userId: o.user_id || null, first: u.first_name || '', last: u.last_name || '', phone: u.phone || '', account: acctText(accts, o.user_id), note: o.note || '', entryYear: o.entry_year || null, entryMonth: o.entry_month || null, exitYear: o.exit_year || null, exitMonth: o.exit_month || null }; }),
          tariffs: tar.map(fromTariff),
          collections: col.map(fromCollection),
          ownerPayments: opay.map(fromOwnerPayment),
          payments: pay.map(fromPayment), pending: pend.map(fromPending), expenses: exp.map((e) => ({ id: e.id, y: e.y, m: e.m, d: e.d, category: e.category || '', desc: e.descr || '', amount: num(e.amount), method: e.method || '', note: e.note || '', comment: e.comment || '', source: e.source || 'workbook', txKey: e.tx_key || undefined })),
          bankSeen: m.bankSeen || {}, refSeen: m.refSeen || {}, aliases: m.aliases || {}, ignored: m.ignored || {},
          settings: Object.assign({ title: 'ועד הבית', showNames: false, showDebt: true }, m.settings || {}),
        };
      },
      async addPayments(rows) {
        const out = [];
        for (let i = 0; i < rows.length; i += 200) out.push(...ok(await c.from('payments').insert(rows.slice(i, i + 200).map((r) => ({ ...toPayment(r), building_id: B }))).select()));
        return out.sort((a, b) => a.id - b.id).map(fromPayment);
      },
      async exportAll() { // every table of this building, as stored (the format scripts/restore-backup.js reads)
        const tables = {};
        for (const t of ['apartments', 'residents', 'resident_people', 'owners', 'tariffs', 'collections', 'owner_payments', 'payments', 'pending_payments', 'expenses', 'bank_transactions', 'meta', 'snapshot']) tables[t] = await fetchAll(t, B);
        tables.members = ok(await c.from('members').select('*').eq('building_id', B).order('id'));
        tables.money_log = ok(await c.rpc('money_history', { b: B, lim: null }));   // kept in the file; restore does not load it back
        const ids = new Set(); // the people this building refers to (users belong to no building)
        for (const r of tables.residents) { ids.add(r.user_id); ids.add(r.user2_id); }
        for (const x of tables.resident_people) ids.add(x.user_id);
        for (const o of tables.owners) ids.add(o.user_id);
        for (const m of tables.members) ids.add(m.user_id);
        const want = [...ids].filter(Boolean); tables.users = [];
        for (let i = 0; i < want.length; i += 100) tables.users.push(...ok(await c.from('users').select('*').in('id', want.slice(i, i + 100))));
        tables.users.sort((a, b) => a.id - b.id);
        tables.bank_accounts = [];
        for (let i = 0; i < want.length; i += 100) tables.bank_accounts.push(...ok(await c.from('bank_accounts').select('*').in('user_id', want.slice(i, i + 100))));
        tables.bank_accounts.sort((a, b) => a.id - b.id);
        const b = ok(await c.from('buildings').select('*').eq('id', B).maybeSingle());
        return { building: { id: B, name: b ? b.name : String(B) }, tables };
      },
      async deletePayment(id) { ok(await c.from('payments').delete().eq('id', id).eq('building_id', B)); },
      async addTenancy(t) {
        const { data, error } = await c.rpc('add_tenancy', { b: B, a: t.apt, p_first: t.first, p_last: t.last, p_phone: t.phone, p_role: t.role, entry_y: t.entryYear, entry_m: t.entryMonth, exit_y: t.exitYear, exit_m: t.exitMonth, p_email: t.email || null, p_uid: t.userId || null });
        if (error) throw new Error(heb(error.message) === OTHER_BUILDING ? OTHER_BUILDING : /overlap/.test(error.message) ? 'התאריכים חופפים לדיירות אחרת בדירה' : error.code === '42501' ? 'אין לך הרשאה להוסיף דיירים' : heb(error.message));
        return data;
      },
      async addOwner(o) {
        const { data, error } = await c.rpc('add_owner', { b: B, a: o.apt, p_first: o.first, p_last: o.last, p_phone: o.phone, p_email: o.email || null, entry_y: o.entryYear ?? null, entry_m: o.entryMonth ?? null, p_uid: o.userId || null });
        if (error) throw new Error(heb(error.message) === OTHER_BUILDING ? OTHER_BUILDING : /already an owner/.test(error.message) ? 'האדם הזה כבר רשום כבעל הדירה' : error.code === '42501' ? 'אין לך הרשאה להוסיף בעלי דירות' : heb(error.message));
        return data;
      },
      async removeOwner(id) { ok(await c.rpc('remove_owner', { b: B, owner_id: Number(id) })); },
      async endOwner(id, y, m) { ok(await c.rpc('end_owner', { b: B, owner_id: Number(id), exit_y: y, exit_m: m })); },
      async addHouseholdMember(key, p) {
        const { error } = await c.rpc('add_household_member', { b: B, tenancy_key: key, p_first: p.first, p_last: p.last, p_phone: p.phone, p_email: p.email || null, p_uid: p.userId || null });
        if (error) throw new Error(heb(error.message) === OTHER_BUILDING ? OTHER_BUILDING : /already in this household/.test(error.message) ? 'האדם הזה כבר רשום בדירה' : error.code === '42501' ? 'אין לך הרשאה להוסיף דיירים' : heb(error.message));
      },
      async removeHouseholdMember(key, userId) {
        const { error } = await c.rpc('remove_household_member', { b: B, tenancy_key: key, uid: userId });
        if (error) throw new Error(/last person/.test(error.message) ? 'זה האדם האחרון בדירה. כדי להסיר אותו סיימו את הדיירות.' : error.code === '42501' ? 'אין לך הרשאה' : heb(error.message));
      },
      async endTenancy(key, y, m) { ok(await c.rpc('end_tenancy', { b: B, tenancy_key: key, exit_y: y, exit_m: m })); },
      async editTenancy(key, t) {
        const { error } = await c.rpc('edit_tenancy', { b: B, tenancy_key: key, a: t.apt, p_role: t.role, entry_y: t.entryYear, entry_m: t.entryMonth, exit_y: t.exitYear, exit_m: t.exitMonth });
        if (error) throw new Error(/overlap/.test(error.message) ? 'התאריכים חופפים לדיירות אחרת בדירה' : /has payments/.test(error.message) ? 'לדיירות הזו יש תשלומים, אי אפשר להעביר אותה לדירה אחרת' : error.code === '42501' ? 'אין לך הרשאה' : heb(error.message));
      },
      async removeTenancy(key) {
        const { error } = await c.rpc('remove_tenancy', { b: B, tenancy_key: key });
        if (error) throw new Error(/has payments/.test(error.message) ? 'לדיירות הזו יש תשלומים, אי אפשר להסיר אותה' : error.code === '42501' ? 'רק מנהל על יכול להסיר רשומה' : heb(error.message));
      },
      async editOwner(id, o) {
        const { error } = await c.rpc('edit_owner', { b: B, owner_id: Number(id), a: o.apt, entry_y: o.entryYear, entry_m: o.entryMonth, exit_y: o.exitYear, exit_m: o.exitMonth });
        if (error) throw new Error(/already an owner/.test(error.message) ? 'האדם הזה כבר רשום כבעל הדירה' : error.code === '42501' ? 'אין לך הרשאה' : heb(error.message));
      },
      async syncLogin(uid) { ok(await c.rpc('sync_person_login', { b: B, uid })); },
      // the steps of one save of a person, done by the database as one transaction (all or none)
      async applyOps(ops) {
        const { error } = await c.rpc('apply_ops', { b: B, ops });
        if (error) throw new Error(/another building/.test(error.message) || error.code !== '42501' ? heb(error.message) : 'אין לך הרשאה');
        await refreshUsers();
      },
      async editPerson(uid, first, last, phone) {
        if (!uid) throw new Error('אין אדם רשום בדיירות הזו');
        const { error } = await c.rpc('edit_person', { b: B, uid, p_first: first, p_last: last, p_phone: phone });
        if (error) throw new Error(error.code === '42501' ? 'אי אפשר לערוך אדם שקשור גם לבניין אחר' : heb(error.message));
      },
      async setExpenseComment(id, comment) {
        const { data, error } = await c.from('expenses').update({ comment }).eq('id', id).eq('building_id', B).select('id');
        if (error || !data.length) throw new Error('אין לך הרשאה לערוך את ההערה');
      },
      async addTariff(t) {
        const row = ok(await c.from('tariffs').insert({ building_id: B, year: t.year, month: t.month, apt: t.apt, from_month: t.fromMonth, amount: t.amount, note: t.note || null }).select().single());
        return fromTariff(row);
      },
      async updateTariff(id, t) { ok(await c.from('tariffs').update({ amount: t.amount, note: t.note || null }).eq('id', id).eq('building_id', B)); },
      async deleteTariff(id) { ok(await c.from('tariffs').delete().eq('id', id).eq('building_id', B)); },
      async addCollection(x) { return fromCollection(ok(await c.from('collections').insert({ building_id: B, y: x.y, m: x.m, amount: x.amount, reason: x.reason, apts: x.apts, payer: x.payer }).select().single())); },
      async updateCollection(id, x) { ok(await c.from('collections').update({ y: x.y, m: x.m, amount: x.amount, reason: x.reason, apts: x.apts, payer: x.payer }).eq('id', id).eq('building_id', B)); },
      async deleteCollection(id) { ok(await c.from('collections').delete().eq('id', id).eq('building_id', B)); },
      // a resident's own special collections (their apartments, their months)
      async getMyCollections() { return ok(await c.rpc('my_collections', { b: B })).map((r) => ({ y: r.y, m: r.m, apt: r.apt, amount: num(r.amount), reason: r.reason || '' })); },
      async addApartment(a) {
        const { error } = await c.from('apartments').insert({ building_id: B, apt: a.apt, floor: a.floor || null, rooms: a.rooms, sqm: a.sqm });
        if (error) throw new Error(error.code === '23505' ? `דירה ${a.apt} כבר קיימת בבניין` : error.code === '42501' ? 'אין לך הרשאה להוסיף דירות' : heb(error.message));
      },
      async updateApartment(a) {
        const { error } = await c.from('apartments').update({ floor: a.floor || null, rooms: a.rooms, sqm: a.sqm }).eq('building_id', B).eq('apt', a.apt);
        if (error) throw new Error(error.code === '42501' ? 'אין לך הרשאה לשנות דירות' : heb(error.message));
      },
      async proposeCredits(list) { return ok(await c.rpc('propose_credits', { b: B, credits: list.map((t) => ({ key: t.key, date: t.date, desc: t.desc, amount: t.amount, apt: t.apt || null })) })); },
      async saveImport(items) { return ok(await c.rpc('save_import', { b: B, items })); },
      async saveBankFile(rows, acct, setAccount, items) { return ok(await c.rpc('save_bank_file', { b: B, acct, set_account: setAccount, items, rows: bankRowsOut(rows) })); },
      async bankAccount() { const b = ok(await c.from('buildings').select('bank_account').eq('id', B).maybeSingle()); return b ? b.bank_account || '' : ''; },
      async bankCode() { const b = ok(await c.from('buildings').select('bank_code').eq('id', B).maybeSingle()); return b ? b.bank_code || '' : ''; },
      async setBankAccount(a) { ok(await c.rpc('set_bank_account', { b: B, acct: a })); },
      async recentBank() { return ok(await c.from('bank_transactions').select('tx_date, amount, balance').eq('building_id', B).order('tx_date', { ascending: false }).limit(40)).map((r) => ({ date: r.tx_date, amount: num(r.amount), balance: r.balance === null ? null : num(r.balance) })); },
      async recordBank(rows, acct) { return ok(await c.rpc('record_bank_rows', { b: B, acct, rows: bankRowsOut(rows) })); },
      async bankRows() { return (await fetchAll('bank_transactions', B)).map((r) => ({ id: r.id, key: r.tx_key, date: r.tx_date, valueDate: r.value_date, desc: r.descr, amount: num(r.amount), balance: r.balance === null ? null : num(r.balance), ref: r.ref || '', fee: r.fee || '', channel: r.channel || '', raw: r.raw, uploadedAt: r.uploaded_at, uploadedBy: r.uploaded_by || '' })); },
      async approvePending(id, apt, learn) { ok(await c.rpc('approve_pending', { pid: id, a: apt, learn })); },
      async ignorePending(id) { ok(await c.rpc('ignore_pending', { pid: id })); },
      // an apartment owner's own separate charges and payments
      async getMyOwnerAccount() {
        const [charges, paid] = await Promise.all([c.rpc('my_owner_charges', { b: B }).then(ok), c.rpc('my_owner_payments', { b: B }).then(ok)]);
        return { charges: charges.map((r) => ({ apt: r.apt, y: r.y, m: r.m, reason: r.reason || '', amount: num(r.amount), paid: num(r.paid) })), payments: paid.map((r) => ({ apt: r.apt, amount: num(r.amount), method: r.method || '', date: r.paid_on })) };
      },
      async getMoneyHistory() { return ok(await c.rpc('money_history', { b: B })); },
      async undoChange(id) { return ok(await c.rpc('undo_change', { b: B, entry: id })); },
      async approvePendingOwner(id, apt) { ok(await c.rpc('approve_pending_owner', { pid: id, a: apt })); },
      async addOwnerPayments(rows) { ok(await c.from('owner_payments').insert(rows.map((p) => ({ building_id: B, collection_id: p.collectionId, apt: p.apt, y: p.y, m: p.m, amount: p.amount, method: p.method, paid_on: p.date || null, note: p.note || null, ref: p.ref || null, src: p.src, tx_key: p.txKey || null })))); },
      async deleteOwnerPayment(id) { ok(await c.from('owner_payments').delete().eq('id', id).eq('building_id', B)); },
      async updateResident(r) { // status: the building's staff; a person's details: the super user (RLS enforces it)
        ok(await c.from('residents').update({ status: r.status }).eq('id', r.id).eq('building_id', B));
        const save = async (uid, f, force) => {
          const old = (uid && users.get(uid)) || null;
          if (!old) {
            if (!Object.values(f).some(Boolean) && !force) return null;
            const { data, error } = await c.from('users').insert(f).select().single();
            if (error) throw denied();
            users.set(data.id, data); return data.id;
          }
          if (Object.keys(f).every((k) => (old[k] || '') === (f[k] || ''))) return uid;
          const { data, error } = await c.from('users').update(f).eq('id', uid).select();
          if (error || !data.length) throw denied();
          users.set(uid, data[0]); return uid;
        };
        const a = await save(r.userId || null, { first_name: r.first || null, last_name: r.last || null, phone: r.phone1 || null }, !!r.account);
        const b = await save(r.user2Id || null, { first_name: r.first2 || null, last_name: r.last2 || null, phone: r.phone2 || null });
        if (a) await syncAccounts(a, r.account);
        else if (r.account) throw denied();
        if (a !== (r.userId || null) || b !== (r.user2Id || null)) ok(await c.from('residents').update({ user_id: a, user2_id: b }).eq('id', r.id).eq('building_id', B));
        r.userId = a; r.user2Id = b;
      },
      async saveMeta(name, value) { ok(await c.from('meta').upsert({ building_id: B, name, value }, { onConflict: 'building_id,name' })); },
      async saveSnapshot(data) { ok(await c.from('snapshot').upsert({ building_id: B, data, updated_at: new Date().toISOString() }, { onConflict: 'building_id' })); },
      // what this person may see of the board: everything for tenants and managers, only their own apartments for apartment owners
      async getBoard() { return ok(await c.rpc('my_snapshot', { b: B })); },
      async getAptPayments(apt, year) {
        const { data, error } = await c.rpc('apt_payments', { b: B, a: apt, yr: year });
        if (error) throw new Error(heb(error.message));
        return data.map((r) => ({ y: r.y, m: r.m, amount: num(r.amount), method: r.method || '', date: r.paid_on }));
      },
      async getAptTenants() { return ok(await c.rpc('apt_tenants', { b: B })).map(fromTenantRow); },
      async listMembers() {
        const [rows] = await Promise.all([c.from('members').select('*').eq('building_id', B).order('id').then(ok), refreshUsers()]);
        return rows.map(memberOut).sort((x, y) => String(x.email || x.name).localeCompare(String(y.email || y.name)) || x.role.localeCompare(y.role) || (x.apt || 0) - (y.apt || 0));
      },
      async listPeople() { // RLS decides what is visible: the super user sees every building, a manager only theirs
        const members = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await c.from('members').select('*').order('id').range(from, from + 999);
          if (error) throw new Error(heb(error.message));
          members.push(...data);
          if (data.length < 1000) break;
        }
        await refreshUsers();
        // everyone who owns or rents in any building, so a person with no tie anywhere can be told apart
        const linked = new Set();
        for (const [table, cols] of [['owners', 'user_id'], ['residents', 'user_id, user2_id'], ['resident_people', 'user_id']]) {
          for (let from = 0; ; from += 1000) {
            const { data, error } = await c.from(table).select(cols).order('id').range(from, from + 999);
            if (error) throw new Error(heb(error.message));
            data.forEach((r) => Object.values(r).forEach((id) => { if (id) linked.add(id); }));
            if (data.length < 1000) break;
          }
        }
        return { members: members.map(memberOut), managers: await this.listManagers(), users: [...users.values()].map((u) => userOut(u, accts)), linked: [...linked] };
      },
      async addUser(u) { // the super user adds a person (with or without an email)
        const row = {}; for (const [k, col] of Object.entries(USER_COLS)) row[col] = String(u[k] || '').trim() || null;
        if (row.email) row.email = row.email.toLowerCase();
        const { data, error } = await c.from('users').insert(row).select().single();
        if (error) throw error.code === '23505' ? new Error('כתובת האימייל כבר קיימת') : denied();
        users.set(data.id, data);
        await syncAccounts(data.id, u.account);
        return userOut(data, accts);
      },
      async deletePerson(id) {
        const { error } = await c.rpc('delete_person', { uid: id });
        if (error) throw new Error(/apartment record/.test(error.message) ? 'אי אפשר למחוק: יש לאדם רשומת דירה' : /has a role/.test(error.message) ? 'אי אפשר למחוק: יש לאדם תפקיד' : error.code === '42501' ? 'אין לך הרשאה' : heb(error.message));
        users.delete(id);
      },
      async updateUser(id, patch) {
        const row = {}; for (const [k, col] of Object.entries(USER_COLS)) if (k in patch) row[col] = String(patch[k] || '').trim() || null;
        if (row.email) row.email = row.email.toLowerCase();
        let cur = users.get(id);
        if (Object.keys(row).length) {
          const { data, error } = await c.from('users').update(row).eq('id', id).select();
          if (error) throw new Error(error.code === '23505' ? 'כתובת האימייל כבר קיימת' : heb(error.message));
          if (!data.length) throw denied();
          cur = data[0]; users.set(cur.id, cur);
        }
        if ('account' in patch) await syncAccounts(id, patch.account);
        return userOut(cur, accts);
      },
      async addMember(m) {
        const uid = ok(await c.rpc('user_for_email', { e: m.email }));
        if (m.name) await setName(uid, m.name);
        const row = ok(await c.from('members').insert({ building_id: B, user_id: uid, role: m.role, apt: m.apt }).select().single());
        await refreshUsers();
        return memberOut(row);
      },
      async updateMember(id, patch) {
        const row = ok(await c.from('members').select('*').eq('id', id).eq('building_id', B).single());
        await refreshUsers();
        const u = users.get(row.user_id);
        if ('name' in patch && String(patch.name || '') !== fullName(u)) {
          const [first, ...rest] = String(patch.name || '').trim().split(/\s+/);
          const { data, error } = await c.from('users').update({ first_name: first || null, last_name: rest.join(' ') || null }).eq('id', row.user_id).select();
          if (error || !data.length) throw denied();
        }
        const out = 'apt' in patch ? ok(await c.from('members').update({ apt: patch.apt }).eq('id', id).eq('building_id', B).select().single()) : row;
        await refreshUsers();
        return memberOut(out);
      },
      async deleteMember(id) { ok(await c.from('members').delete().eq('id', id).eq('building_id', B)); },
      async listManagers() {
        const [m, mb] = [ok(await c.from('managers').select('email').order('email')), ok(await c.from('manager_buildings').select('email, building_id'))];
        return m.map((x) => ({ email: x.email, buildings: mb.filter((y) => y.email === x.email).map((y) => y.building_id) }));
      },
      async addManager(e) { ok(await c.from('managers').insert({ email: e })); await c.from('users').upsert({ email: e }, { onConflict: 'email', ignoreDuplicates: true }); return { email: e, buildings: [] }; },
      async removeManager(e) { ok(await c.from('managers').delete().eq('email', e)); },
      async addManagerBuilding(e, id) { ok(await c.from('manager_buildings').insert({ email: e, building_id: id })); },
      async removeManagerBuilding(e, id) { ok(await c.from('manager_buildings').delete().eq('email', e).eq('building_id', id)); },
      async createBuilding(name, acct, apts, bank) { return ok(await c.rpc('create_building', { nm: name, acct: acct || null, apts: apts || null, bank: bank || null })); },
      async renameBuilding(id, name) { ok(await c.from('buildings').update({ name }).eq('id', id)); },
      async buildingCounts(id) { return ok(await c.rpc('building_counts', { b: id })); },
      // read only; counted per building, so no answer is cut at the 1000-row limit
      async buildingStatus(ids) {
        const count = async (table, id) => { const { count: n, error } = await c.from(table).select('*', { count: 'exact', head: true }).eq('building_id', id); if (error) throw new Error(heb(error.message)); return n || 0; };
        return Promise.all(ids.map(async (id) => {
          const [apts, pending, snap] = await Promise.all([count('apartments', id), count('pending_payments', id), c.from('snapshot').select('data').eq('building_id', id).maybeSingle()]);
          return { id, apts, pending, board: (ok(snap) || {}).data || null };
        }));
      },
      async deleteBuilding(id, confirm) { ok(await c.rpc('delete_building', { b: id, confirm: confirm || null })); },
    };
  }

  function demoStore(B, me) {
    let db = null; let snap = null; let nextId = 100000;
    let members = [
      { id: 1, user_id: 1, email: 'committee@demo.com', role: 'committee', apt: null, name: 'חבר ועד' },
      { id: 2, user_id: 2, email: 'tenant@demo.com', role: 'tenant', apt: 8, name: 'דייר' },
      { id: 3, user_id: 3, email: 'owner@demo.com', role: 'apt_owner', apt: 16, name: 'בעל דירה' },
    ];
    let managers = [{ email: 'manager@demo.com', buildings: [1] }];
    let users = [{ id: 1, email: 'committee@demo.com', first: 'חבר', last: 'ועד', phone: '050-1111111', account: '' }, { id: 2, email: 'tenant@demo.com', first: 'דייר', last: '', phone: '', account: '' }, { id: 3, email: 'owner@demo.com', first: 'בעל', last: 'דירה', phone: '', account: '' }, { id: 4, email: '', first: 'דייר', last: 'בלי אימייל', phone: '052-2222222', account: '12345' }];
    const uOf = (id) => users.find((u) => u.id === id);
    let buildings = [{ id: 1, name: 'בניין לדוגמה' }];
    const ownedBy = (d) => new Set((me && me.building ? me.building.ownerApts : []));
    return {
      async load() {
        if (!db) {
          db = await (await fetch('demo-db.json')).json();
          const split = window.VaadLib.calc.splitSurcharges(db.tariffs);
          db.tariffs = split.tariffs; db.collections = split.collections.map((x) => ({ ...x, id: nextId++ }));
          db.ownerPayments = [];
          (db.expenses || []).forEach((e, i) => { e.id = e.id || i + 1; });
          if (params.get('empty')) for (const k of ['apartments', 'residents', 'owners', 'tariffs', 'collections', 'ownerPayments', 'payments', 'expenses']) db[k] = [];   // demo of a building nobody has set up yet
          // the same person (same name and phone) is one user, however many apartments they own or rent
          const person = (first, last, phone, account) => {
            if (!(first || last || phone)) return null;
            let u = users.find((x) => x.first === first && x.last === last && (x.phone === phone || !x.phone || !phone) && !x.email);
            if (!u) { u = { id: nextId++, email: '', first, last, phone, account: account || '' }; users = users.concat(u); } else if (account && !u.account.includes(account)) u.account = [u.account, account].filter(Boolean).join(', ');
            return u.id;
          };
          db.pending = db.pending || [   // two waiting credits, so the approval screen can be tried in demo mode
            { id: nextId++, y: 2026, m: 10, amount: 570, method: 'העברה בנקאית', date: '2026-10-09', note: 'בנק: העברה כהן', txKey: 'demo-1', payer: 'כהן', autoComment: 'הצעה: דירה 8 (שם משפחה בלבד)' },
            { id: nextId++, y: 2026, m: 10, amount: 300, method: 'העברה בנקאית', date: '2026-10-12', note: 'בנק: העברה אלמוני', txKey: 'demo-2', payer: 'אלמוני', autoComment: 'לא זוהה' }];
          for (const o of db.owners) o.userId = person(o.first, o.last, o.phone, o.account);
          for (const r of db.residents) { r.userId = person(r.first, r.last, r.phone1, r.account); r.user2Id = person(r.first2, r.last2, r.phone2, ''); }
          for (const o of db.owners) {   // an owner with no start takes the start of the apartment's first tenant, as the database does
            if (o.entryYear || o.exitYear) continue;
            const first = db.residents.filter((r) => r.apt === o.apt && r.entryYear).sort((a, b) => a.entryYear * 12 + (a.entryMonth || 1) - b.entryYear * 12 - (b.entryMonth || 1))[0];
            if (first) { o.entryYear = first.entryYear; o.entryMonth = first.entryMonth || 1; }
          }
        }
        return db;
      },
      async addPayments(rows) { return rows.map((r) => ({ ...r, id: nextId++ })); },
      async exportAll() { const d = await this.load(); return { building: { id: 1, name: 'demo' }, tables: { apartments: d.apartments, residents: d.residents, owners: d.owners, tariffs: d.tariffs, collections: d.collections || [], owner_payments: d.ownerPayments || [], payments: d.payments, expenses: d.expenses || [], meta: [], members }, demo: true }; },
      async deletePayment() {}, async updateResident() {}, async saveMeta() {},
      async addApartment() {},
      async updateApartment() {},
      async setExpenseComment() {},
      async addTenancy(t) {
        const d = await this.load();
        let key = `${t.apt}-${t.last}`; let n = 1; while (d.residents.some((r) => r.key === key)) key = `${t.apt}-${t.last}-${++n}`;
        d.residents.push({ id: nextId++, key, apt: t.apt, userId: null, user2Id: null, first: t.first, last: t.last, first2: '', last2: '', phone1: t.phone, phone2: '', role: t.role, status: t.exitYear ? 'עזב' : 'פעיל', entryMonth: t.entryMonth, entryYear: t.entryYear, exitMonth: t.exitMonth, exitYear: t.exitYear, account: '' });
        return key;
      },
      async addOwner(o) {
        const d = await this.load();
        if (d.owners.some((x) => x.apt === o.apt && x.first === o.first && x.last === o.last && !x.exitYear)) throw new Error('האדם הזה כבר רשום כבעל הדירה');
        const row = { id: nextId++, apt: o.apt, userId: null, first: o.first, last: o.last, phone: o.phone, account: '', note: '', entryYear: o.entryYear ?? null, entryMonth: o.entryMonth ?? null, exitYear: null, exitMonth: null }; d.owners.push(row); return row.id;
      },
      async removeOwner(id) { const d = await this.load(); d.owners = d.owners.filter((o) => String(o.id) !== String(id)); },
      async endOwner(id, y, m) { const o = (await this.load()).owners.find((x) => String(x.id) === String(id)); o.exitYear = y; o.exitMonth = m; },
      // demo mode: the household of a tenancy is the first two people plus "others", all in memory
      async addHouseholdMember(key, p) {
        const r = (await this.load()).residents.find((x) => x.key === key); if (!r) throw new Error('לא נמצא');
        const all = [[r.first, r.last, r.phone1], [r.first2, r.last2, r.phone2], ...(r.others || []).map((o) => [o.first, o.last, o.phone])];
        if (all.some((x) => x[0] === p.first && x[1] === p.last)) throw new Error('האדם הזה כבר רשום בדירה');
        if (!r.last && !r.first) { r.first = p.first; r.last = p.last; r.phone1 = p.phone; }
        else if (!r.last2 && !r.first2) { r.first2 = p.first; r.last2 = p.last; r.phone2 = p.phone; }
        else (r.others = r.others || []).push({ userId: null, first: p.first, last: p.last, phone: p.phone });
      },
      async removeHouseholdMember(key, userId) { throw new Error('בתצוגת הדגמה אי אפשר להסיר אנשים'); },
      async endTenancy(key, y, m) { const r = (await this.load()).residents.find((x) => x.key === key); r.status = 'עזב'; r.exitYear = y; r.exitMonth = m; },
      async editTenancy(key, t) {
        const r = (await this.load()).residents.find((x) => x.key === key);
        Object.assign(r, { apt: t.apt, role: t.role, entryYear: t.entryYear, entryMonth: t.entryMonth, exitYear: t.exitYear, exitMonth: t.exitMonth, status: t.exitYear ? 'עזב' : 'פעיל' });
      },
      async removeTenancy(key) { const d = await this.load(); d.residents = d.residents.filter((x) => x.key !== key); },
      async editOwner(id, o) { const x = (await this.load()).owners.find((y) => String(y.id) === String(id)); Object.assign(x, { apt: o.apt, entryYear: o.entryYear, entryMonth: o.entryMonth, exitYear: o.exitYear, exitMonth: o.exitMonth }); },
      async editPerson() {},
      async syncLogin() {},
      // the same, in memory: one by one, and put back as it was when a step fails
      async applyOps(ops) {
        const d = await this.load(); const keep = JSON.parse(JSON.stringify(d));
        try { for (const o of ops) await this[o.op](...o.args); } catch (e) { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, keep); throw e; }
      },
      async addTariff(t) { return { ...t, id: nextId++ }; }, async updateTariff() {}, async deleteTariff() {},
      async addCollection(x) { return { ...x, id: nextId++ }; }, async updateCollection() {}, async deleteCollection() {},
      async getMoneyHistory() { return (await this.load()).history || []; },
      async undoChange() { throw new Error('בתצוגת ההדגמה אי אפשר לבטל שינויים'); },
      async getMyOwnerAccount() {
        const d = await this.load(); const own = new Set(me.building ? me.building.ownerApts : []);
        return { charges: window.VaadLib.calc.ownerCharges(d).filter((x) => own.has(x.apt)), payments: (d.ownerPayments || []).filter((p) => own.has(p.apt)) };
      },
      async addOwnerPayments(rows) { const d = await this.load(); d.ownerPayments = (d.ownerPayments || []).concat(rows.map((r) => ({ ...r, id: nextId++ }))); },
      async deleteOwnerPayment() {},
      async approvePendingOwner(id, apt) {
        const d = await this.load(); const it = d.pending.find((x) => x.id === id);
        if (!it) throw new Error('לא נמצא');
        const calc = window.VaadLib.calc;
        const parts = calc.allocateOwner(calc.ownerCharges(d).filter((c) => c.apt === apt), it.amount);
        if (!parts) throw new Error('more than the owner owes');
        await this.addOwnerPayments(parts.map((p) => ({ ...p, method: it.method, date: it.date, note: it.note, ref: it.ref, src: 'bank', txKey: it.txKey })));
        d.pending = d.pending.filter((x) => x.id !== id);
      },
      async getMyCollections() {
        const d = await this.load();
        const mine = [...new Set(me.building ? me.building.linkedApts : [])];
        return (d.collections || []).flatMap((x) => mine.filter((a) => window.VaadLib.calc.collectionsOf({ ...d, collections: [x] }, a, x.y, x.m).length).map((apt) => ({ y: x.y, m: x.m, apt, amount: x.amount, reason: x.reason })));
      },
      // demo mode only: the same rules as the server functions propose_credits and save_import, in memory
      async proposeCredits(list) {
        const d = await this.load(); const M = window.VaadLib.match;
        const forced = list.filter((t) => t.apt);
        if (forced.length) return forced.map((t) => { const r = M.allocateFor(d, t.apt, t.amount, t.date); return { key: t.key, apt: t.apt, how: 'נבחרה ידנית', sure: true, candidates: [], tenancy: r ? r.key : null, allocations: r ? r.allocations : [] }; });
        const items = M.propose({ ...d, bankSeen: {}, refSeen: {}, ignored: {} }, JSON.parse(JSON.stringify(list))).items;
        return items.map((it) => ({ key: it.key, apt: it.apt, how: it.how, sure: it.sure, candidates: it.candidates || [], tenancy: it.tenancy || null, allocations: it.allocations }));
      },
      async recordBank(rows) { // demo mode: kept in memory for this visit
        const d = await this.load(); d.bankRows = d.bankRows || []; let n = 0;
        for (const t of rows) if (!d.bankRows.some((r) => r.key === t.key)) { d.bankRows.push({ id: nextId++, key: t.key, date: t.date, valueDate: t.valueDate, desc: t.desc, amount: t.amount, balance: t.balance, ref: t.ref, fee: t.fee || '', channel: t.channel || '', raw: t.raw, uploadedAt: new Date().toISOString(), uploadedBy: 'demo' }); n++; }
        return n;
      },
      async bankRows() { const d = await this.load(); return d.bankRows || []; },
      async saveBankFile(rows, acct, setAccount, items) {
        if (setAccount && !(await this.bankAccount())) await this.setBankAccount(acct);
        const n = await this.recordBank(rows); return { ...(await this.saveImport(items)), rows: n };
      },
      async bankAccount() { return (await this.load()).bankAccount || ''; },
      async bankCode() { return ''; },
      async setBankAccount(a) { (await this.load()).bankAccount = a; },
      async recentBank() { return [...(await this.bankRows())].sort((x, y) => y.date.localeCompare(x.date)).slice(0, 40); },
      async saveImport(items) {
        const d = await this.load(); const M = window.VaadLib.match; const out = { added: 0, pending: 0, ignored: 0, expenses: 0 };
        out.merged = 0; out.expensesMerged = 0; out.feesReplaced = 0;
        for (const it of items) {
          if (it.replaceFees) { d.expenses = d.expenses.filter((e) => !it.replaceFees.includes(e.id)); out.feesReplaced += it.replaceFees.length; continue; }
          if (it.mergePayments) {
            const rows = d.payments.filter((p) => it.mergePayments.includes(p.id));
            if (rows.length !== it.mergePayments.length || Math.abs(rows.reduce((s, p) => s + p.amount, 0) - it.amount) > 0.01) throw new Error('התשלומים לעדכון לא מתאימים לסכום בבנק');
            for (const p of rows) { p.txKey = it.key; p.date = p.date || it.date; p.ref = p.ref || it.ref || undefined; p.src = 'bank'; p.note = p.note || `בנק: ${it.desc.slice(0, 60)}`; }
            d.bankSeen[it.key] = true; if (it.refKey) d.refSeen[it.refKey] = true; out.merged++; continue;
          }
          if (it.mergeExpense) {
            const e = d.expenses.find((x) => x.id === it.mergeExpense); const [y, mo, dd] = it.date.split('-').map(Number);
            if (!e || e.txKey || e.y !== y || e.m !== mo || Math.abs(e.amount - it.amount) >= 1.5) throw new Error('ההוצאה לעדכון לא נמצאה');
            Object.assign(e, { d: dd, amount: it.amount, desc: it.desc.slice(0, 200), txKey: it.key, source: 'bank' });
            d.bankSeen[it.key] = true; if (it.refKey) d.refSeen[it.refKey] = true; out.expensesMerged++; continue;
          }
          if (d.bankSeen[it.key] || d.ignored[it.key] || (it.refKey && d.refSeen[it.refKey]) || d.payments.some((p) => p.txKey === it.key) || d.pending.some((p) => p.txKey === it.key) || d.expenses.some((e) => e.txKey === it.key)) continue;
          if (it.ignore) { d.ignored[it.key] = true; out.ignored++; continue; }
          if (it.expense) {
            const [y, mo, dd] = it.date.split('-').map(Number);
            d.expenses.push({ id: nextId++, y, m: mo, d: dd, category: '', desc: it.desc.slice(0, 200), amount: it.amount, method: 'העברה בנקאית', note: '', comment: '', source: 'bank', txKey: it.key });
            d.bankSeen[it.key] = true; if (it.refKey) d.refSeen[it.refKey] = true;
            out.expenses++; continue;
          }
          if (it.splits && it.splits.length) {
            const sum = it.splits.reduce((s, sp) => s + sp.allocations.reduce((a, x) => a + x.amount, 0), 0);
            if (Math.abs(sum - it.amount) > 0.01) throw new Error('החלוקה בין הדירות לא מתאימה לסכום');
            for (const sp of it.splits) {
              const r = M.allocateFor(d, +sp.apt, 1, it.date); if (!r) throw new Error('לדירה אין רשומת דייר');
              for (const a of sp.allocations) d.payments.push({ id: nextId++, key: r.key, apt: +sp.apt, y: a.y, m: a.m, amount: a.amount, method: 'העברה בנקאית', date: it.date, note: `בנק: ${it.desc.slice(0, 60)}`, ref: it.ref, src: 'bank', txKey: it.key });
            }
            d.bankSeen[it.key] = true; if (it.refKey) d.refSeen[it.refKey] = true; out.added++; continue;
          }
          if (it.apt) {
            const total = it.allocations.reduce((a, x) => a + x.amount, 0);
            if (Math.abs(total - it.amount) > 0.01) throw new Error('החלוקה לחודשים לא מתאימה לסכום');
            const r = M.allocateFor(d, +it.apt, it.amount, it.date);
            if (!r) throw new Error('לדירה אין רשומת דייר');
            for (const a of it.allocations) d.payments.push({ id: nextId++, key: r.key, apt: +it.apt, y: a.y, m: a.m, amount: a.amount, method: 'העברה בנקאית', date: it.date, note: `בנק: ${it.desc.slice(0, 60)}`, ref: it.ref, src: 'bank', txKey: it.key });
            d.bankSeen[it.key] = true; if (it.refKey) d.refSeen[it.refKey] = true;
            if (it.learn) d.aliases[M.payerKey(it.desc)] = +it.apt;
            out.added++;
          } else {
            const m = M.matchPayer(d, M.buildIndex(d), it);
            const cmt = m.how === 'לא זוהה' ? 'לא זוהה' : m.apt ? `הצעה: דירה ${m.apt} (${m.how})` : `דירות אפשריות: ${(m.candidates || []).join(', ')} (${m.how})`;
            const [y, mo] = it.date.split('-').map(Number);
            d.pending.push({ id: nextId++, y, m: mo, amount: it.amount, method: 'העברה בנקאית', date: it.date, note: `בנק: ${it.desc.slice(0, 60)}`, ref: it.ref, txKey: it.key, payer: M.payerKey(it.desc), autoComment: cmt });
            d.bankSeen[it.key] = true; if (it.refKey) d.refSeen[it.refKey] = true;
            out.pending++;
          }
        }
        return out;
      },
      async approvePending(id, apt, learn) {
        const d = await this.load(); const it = d.pending.find((x) => x.id === id);
        if (!it) throw new Error('לא נמצא');
        const r = window.VaadLib.match.allocateFor(d, apt, it.amount, it.date || `${it.y}-${String(it.m).padStart(2, '0')}-01`);
        if (!r) throw new Error('לדירה אין רשומת דייר');
        for (const a of r.allocations) d.payments.push({ id: nextId++, key: r.key, apt, y: a.y, m: a.m, amount: a.amount, method: it.method, date: it.date, note: it.note, ref: it.ref, src: 'bank', txKey: it.txKey });
        if (learn && it.payer) d.aliases[it.payer] = apt;
        d.pending = d.pending.filter((x) => x.id !== id);
      },
      async ignorePending(id) {
        const d = await this.load(); const it = d.pending.find((x) => x.id === id);
        if (!it) throw new Error('לא נמצא');
        if (it.txKey) d.ignored[it.txKey] = true;
        d.pending = d.pending.filter((x) => x.id !== id);
      },
      async saveSnapshot(d) { snap = d; },
      async getBoard() {
        const s = snap || window.VaadLib.snapshot.snapshot(await this.load());
        if (me.building.seesBoard) return s;
        const own = ownedBy();
        if (!own.size) return null;
        return { ...s, grids: Object.fromEntries(Object.entries(s.grids).map(([y, rows]) => [y, rows.filter((r) => own.has(r.apt))])) };
      },
      async getAptPayments(apt, year) {
        const d = await this.load();
        const live = new Set(d.residents.filter((r) => r.apt === apt && r.status !== 'עזב').map((r) => r.key));
        return d.payments.filter((p) => p.apt === apt && p.y === year && live.has(p.key)).map((p) => ({ y: p.y, m: p.m, amount: p.amount, method: p.method || '', date: p.date })).sort((a, b) => a.m - b.m);
      },
      async getAptTenants() {
        const d = await this.load(); const own = ownedBy();
        return d.residents.filter((r) => own.has(r.apt) && r.status !== 'עזב').map((r) => ({ apt: r.apt, key: r.key, first: r.first, last: r.last, first2: r.first2, last2: r.last2, phone1: r.phone1, phone2: r.phone2, role: r.role }));
      },
      async listMembers() { return members; },
      async listPeople() { return { members: members.map((m) => ({ ...m, building_id: 1 })), managers, users }; },
      async addUser(u) { const row = { id: nextId++, email: u.email || '', first: u.first || '', last: u.last || '', phone: u.phone || '', account: u.account || '' }; users = users.concat(row); return row; },
      async deletePerson(id) {
        const d = await this.load(); const u = users.find((x) => x.id === id); if (!u) throw new Error('לא נמצא');
        if (d.owners.some((o) => o.userId === id) || d.residents.some((r) => [r.userId, r.user2Id, ...(r.others || []).map((o) => o.userId)].includes(id))) throw new Error('אי אפשר למחוק: יש לאדם רשומת דירה');
        if (members.some((m) => m.user_id === id) || managers.some((m) => u.email && m.email === u.email && m.buildings.length)) throw new Error('אי אפשר למחוק: יש לאדם תפקיד');
        users = users.filter((x) => x.id !== id);
      },
      async updateUser(id, patch) { users = users.map((x) => (x.id === id ? { ...x, ...patch } : x)); return uOf(id); },
      async addMember(m) { let u = users.find((x) => x.email === m.email); if (!u) { u = { id: nextId++, email: m.email, first: '', last: '', phone: '', account: '' }; users = users.concat(u); } const row = { ...m, id: nextId++, user_id: u.id }; members = members.concat(row); return row; },
      async updateMember(id, patch) { members = members.map((x) => (x.id === id ? { ...x, ...patch } : x)); return members.find((x) => x.id === id); },
      async deleteMember(id) { members = members.filter((x) => x.id !== id); },
      async listManagers() { return managers; },
      async addManager(e) { managers = managers.concat({ email: e, buildings: [] }); return { email: e, buildings: [] }; },
      async removeManager(e) { managers = managers.filter((x) => x.email !== e); },
      async addManagerBuilding(e, id) { managers = managers.map((x) => (x.email === e ? { ...x, buildings: [...x.buildings, id] } : x)); },
      async removeManagerBuilding(e, id) { managers = managers.map((x) => (x.email === e ? { ...x, buildings: x.buildings.filter((b) => b !== id) } : x)); },
      async renameBuilding(id, name) { buildings = buildings.map((b) => (b.id === id ? { ...b, name } : b)); },
      async buildingCounts() { return { payments: 0, pending: 0, expenses: 0, bank: 0 }; },
      async buildingStatus(ids) {
        const d = await this.load(); const board = snap || window.VaadLib.snapshot.snapshot(d);
        return ids.map((id) => ({ id, apts: d.apartments.length, pending: (d.pending || []).length, board }));
      },
      async deleteBuilding(id) { buildings = buildings.filter((b) => b.id !== id); },
      async createBuilding(name) { const id = Math.max(...buildings.map((b) => b.id)) + 1; buildings = buildings.concat({ id, name }); return id; },
    };
  }

  const store = (building, me) => (demo ? demoStore(building, me) : supabaseStore(building));
  return { ic, demo, keep, client, whoami, acceptTerms, TERMS_VERSION, addressPicker, buildMe, ask, form, choose, setViewAs, VIEW_LABEL, verifyCode, signIn, signOut, go, store, perms, ROLE_LABEL };
})();

// Text cells (td.l) align by their language: Hebrew to the right, English (emails, phone numbers, bank accounts) to the left.
// A cell decides by its own text; headers stay centered.
(() => {
  const HEB = /[֐-׿]/; let queued = false;
  const isLeft = (c) => { const t = c.textContent; return !HEB.test(t) && (/[A-Za-z]/.test(t) || (!!c.querySelector('[dir="ltr"]') && /[0-9]/.test(t))); };
  const fix = () => {
    queued = false;
    for (const table of document.querySelectorAll('table.t')) {
      const rows = [...table.rows]; const head = rows.find((r) => r.querySelector('th'));
      if (!head) continue;
      const n = head.cells.length;
      for (const r of rows) {
        if (r === head || r.cells.length !== n) continue;
        [...r.cells].forEach((c) => {
          if (!c.classList.contains('l')) return;
          const l = isLeft(c); c.style.textAlign = l ? 'left' : ''; c.style.paddingLeft = l ? '28px' : '';
        });
      }
    }
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(fix); } }).observe(document.documentElement, { childList: true, subtree: true });
})();
