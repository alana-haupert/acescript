'use strict';
// ACE portal: sign-in and roles, home page, schedule, campaign info, announcement, and People (supervisors).
// Depends on js/app.js for: $, db, CFG, isObj, sameTime, clone, supervisor, campaigns, dirty, refresh, route, setSupervisor.
//
// Supabase (see supabase/migrations/20261223120000_ace_staff_and_content.sql):
//   rpc ace_me()                 -> { role, name, must_change_password } for the signed-in person
//   table ace_content            -> rows 'schedule', 'campaigns', 'announcement' (staff read, supervisors write)
//   table ace_staff              -> people and roles (supervisors read all)
//   function staff-admin         -> add person / reset password / remove (supabase/functions/staff-admin)

(() => {
  const FOUNDERS = ['alana.haupert@usu.edu', 'jonathan.young@usu.edu'];
  const ROLE_NAMES = { caller: 'Caller', lead: 'Lead', supervisor: 'Supervisor' };
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const KEYS = ['schedule', 'campaigns', 'announcement'];

  const store = {};          // key -> { data, at } as last loaded / published
  const drafts = {};         // key -> supervisor's working copy
  const dirtyKeys = new Set();
  let contentError = '';
  let me = null;

  /* ---------- Small helpers ---------- */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const newId = () => Math.random().toString(36).slice(2, 10);
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function parseYmd(s) { const [y, m, d] = (s || '').split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null; }
  const fmtDate = s => { const d = parseYmd(s); return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
  const todayName = () => DAYS[(new Date().getDay() + 6) % 7];
  const lines = t => (t || '').split('\n').map(x => x.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean);

  function authMsg(t) { $('authMsg').textContent = t || ''; }
  function pubStatus(key, t) { document.querySelectorAll(`[data-status="${key}"]`).forEach(p => { p.textContent = t || ''; }); }

  /* ---------- Sign-in ---------- */
  function showAuthStep(step, intro) {
    $('authTitle').textContent = { signin: 'Sign in', password: 'Choose your password', none: 'No access yet' }[step];
    $('authIntro').textContent = intro;
    $('signinForm').hidden = step !== 'signin';
    $('pwForm').hidden = step !== 'password';
    $('noAccess').hidden = step !== 'none';
  }

  async function afterSignIn() {
    const { data: { user } } = await db.auth.getUser();
    if (!user) { showAuthStep('signin', 'Sign in with your USU email and the password your supervisor gave you.'); return; }
    const { data, error } = await db.rpc('ace_me');
    if (error) {
      // Before the database setup is run, fall back to the original supervisor list so supervisors can still get in.
      if (/ace_me|function|schema cache/i.test(error.message)) {
        const { data: sup } = await db.from('supervisors').select('user_id').eq('user_id', user.id).maybeSingle();
        const founder = FOUNDERS.includes((user.email || '').toLowerCase());
        if (sup || founder) { contentError = 'setup'; return enter(user, { role: 'supervisor', name: '' }); }
        showAuthStep('none', 'The portal is still being set up. Please check back soon.');
        return;
      }
      authMsg('Could not check your access: ' + error.message);
      return;
    }
    if (!data?.role) { showAuthStep('none', 'You are signed in, but your account is not on the ACE staff list yet. Ask a supervisor to add you.'); return; }
    if (data.must_change_password) {
      showAuthStep('password', 'Welcome! Please replace your temporary password with one only you know. Use at least 8 characters.');
      $('pwNew').focus();
      return;
    }
    enter(user, data);
  }

  async function enter(user, info) {
    me = { email: (user.email || '').toLowerCase(), role: info.role, name: info.name || '' };
    window.aceUser = me;
    authMsg('');
    setSupervisor(me.role === 'supervisor');
    $('navSup').hidden = me.role !== 'supervisor';
    $('whoName').textContent = (me.name || me.email) + ' · ' + (ROLE_NAMES[me.role] || me.role);
    route();
    await refresh({ force: true });
    await loadContent({ force: true });
    route();
  }

  $('signinForm').onsubmit = async e => {
    e.preventDefault();
    if (!db) { authMsg('Shared backend not configured. See README.md.'); return; }
    authMsg('Signing in…');
    const { error } = await db.auth.signInWithPassword({ email: $('siEmail').value.trim().toLowerCase(), password: $('siPassword').value });
    $('siPassword').value = '';
    if (error) { authMsg(/invalid/i.test(error.message) ? 'That email and password don’t match. Check them, or ask a supervisor to reset your password.' : error.message); return; }
    authMsg('');
    await afterSignIn();
  };

  $('pwForm').onsubmit = async e => {
    e.preventDefault();
    const pw = $('pwNew').value;
    if (pw.length < 8) { authMsg('Please use at least 8 characters.'); return; }
    if (pw !== $('pwConfirm').value) { authMsg('The two passwords don’t match.'); return; }
    authMsg('Saving…');
    const { error } = await db.auth.updateUser({ password: pw });
    if (error) { authMsg(/different|same/i.test(error.message) ? 'Please choose a password different from the temporary one.' : error.message); return; }
    await db.rpc('ace_password_changed');
    $('pwNew').value = $('pwConfirm').value = '';
    authMsg('');
    await afterSignIn();
  };

  async function signOut() {
    if ((dirty || dirtyKeys.size) && !confirm('You have unpublished changes. Sign out and discard them?')) return;
    dirtyKeys.clear();
    window.removeEventListener('beforeunload', warnUnsaved);
    if (db) await db.auth.signOut();
    location.hash = '';
    location.reload();
  }
  $('signOutTop').onclick = signOut;
  $('noAccessOut').onclick = signOut;

  /* ---------- Shared content ---------- */
  function normalize(key, data) {
    const d = isObj(data) ? data : {};
    if (key === 'schedule') {
      const byDay = new Map((Array.isArray(d.days) ? d.days : []).filter(isObj).map(x => [x.day, x]));
      return {
        title: d.title || 'Schedule', note: d.note || '',
        days: DAYS.map(day => ({
          day,
          sessions: (byDay.get(day)?.sessions || []).filter(isObj).map(s => ({
            label: s.label || '', time: s.time || '', lead: s.lead || '',
            callers: Array.isArray(s.callers) ? s.callers.map(String) : lines(String(s.callers || ''))
          }))
        }))
      };
    }
    if (key === 'campaigns') {
      return {
        campaigns: (Array.isArray(d.campaigns) ? d.campaigns : []).filter(isObj).map(c => ({
          id: c.id || newId(), name: c.name || '', start: c.start || '', end: c.end || '',
          goalDollars: c.goalDollars || '', goalDonors: c.goalDonors || '', overview: c.overview || '', audience: c.audience || '',
          funds: (Array.isArray(c.funds) ? c.funds : []).filter(isObj).map(f => ({ name: f.name || '', points: f.points || '' }))
        }))
      };
    }
    return { text: typeof d.text === 'string' ? d.text : '' };
  }
  const data = key => store[key]?.data || normalize(key, null);

  async function loadContent({ force = false } = {}) {
    if (!db || !me) return;
    const { data: rows, error } = await db.from('ace_content').select('key,data,updated_at');
    if (error) {
      contentError = /schema cache|does not exist/i.test(error.message) ? 'setup' : error.message;
      KEYS.forEach(k => { if (!drafts[k]) drafts[k] = normalize(k, null); });
      renderAll();
      return;
    }
    contentError = '';
    let changed = force;
    for (const row of rows || []) {
      if (!KEYS.includes(row.key)) continue;
      if (!force && store[row.key] && sameTime(row.updated_at, store[row.key].at)) continue;
      store[row.key] = { data: normalize(row.key, row.data), at: row.updated_at };
      if (!dirtyKeys.has(row.key)) drafts[row.key] = clone(store[row.key].data);
      changed = true;
    }
    KEYS.forEach(k => { if (!drafts[k]) drafts[k] = normalize(k, null); });
    if (changed) renderAll();
  }

  function markDirtyKey(key) {
    dirtyKeys.add(key);
    pubStatus(key, 'Unpublished changes. Nobody else sees them until you publish.');
  }

  function validate(key, d) {
    const out = [];
    if (key === 'campaigns') d.campaigns.forEach((c, i) => {
      if (!c.name.trim()) out.push(`Campaign ${i + 1} needs a name.`);
      if (c.start && c.end && c.end < c.start) out.push(`${c.name || 'Campaign ' + (i + 1)} ends before it starts.`);
    });
    return out;
  }

  async function publish(key) {
    if (!supervisor) { pubStatus(key, 'Only supervisors can publish.'); return; }
    if (contentError === 'setup') { pubStatus(key, 'Not published: the portal’s database setup hasn’t been run yet (see README.md).'); return; }
    const problems = validate(key, drafts[key]);
    if (problems.length) { pubStatus(key, 'Not published. ' + problems.join(' ')); return; }
    const { data: live, error: readErr } = await db.from('ace_content').select('updated_at').eq('key', key).maybeSingle();
    if (readErr) { pubStatus(key, 'Could not publish: ' + readErr.message); return; }
    if (live && store[key] && !sameTime(live.updated_at, store[key].at)) {
      pubStatus(key, 'Not published: another supervisor changed this after you opened the page. Note your changes, click “Discard changes”, then make them again.');
      return;
    }
    const stamp = new Date().toISOString();
    const { data: saved, error } = await db.from('ace_content').upsert({ key, data: drafts[key], updated_at: stamp }).select('updated_at').maybeSingle();
    if (error) { pubStatus(key, 'Could not publish: ' + error.message); return; }
    store[key] = { data: clone(drafts[key]), at: saved?.updated_at || stamp };
    dirtyKeys.delete(key);
    renderAll();
    pubStatus(key, 'Published for everyone.');
  }

  function discard(key) {
    if (dirtyKeys.has(key) && !confirm('Discard your unpublished changes?')) return;
    dirtyKeys.delete(key);
    drafts[key] = clone(data(key));
    renderEditors();
    pubStatus(key, '');
  }
  document.querySelectorAll('[data-publish]').forEach(b => { b.onclick = () => publish(b.dataset.publish); });
  document.querySelectorAll('[data-discard]').forEach(b => { b.onclick = () => discard(b.dataset.discard); });

  function warnUnsaved(e) { if (dirtyKeys.size) { e.preventDefault(); e.returnValue = ''; } }
  window.addEventListener('beforeunload', warnUnsaved);

  /* ---------- Schedule: names and hours ---------- */
  // "Mary (4:30-7:30)" -> { person: 'Mary', range: '4:30-7:30' }
  function entry(text) {
    const m = String(text).match(/^(.*?)\s*\((.*)\)\s*$/);
    return m ? { person: m[1].trim(), range: m[2].trim(), text: String(text).trim() } : { person: String(text).trim(), range: '', text: String(text).trim() };
  }
  // Hours between two times, e.g. "3:00 - 5:00pm" -> 2, "9am-12pm" -> 3. Null if it can't tell.
  function hoursOf(t) {
    const m = (t || '').match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (!m) return null;
    let s = +m[1] + (+m[2] || 0) / 60, e = +m[4] + (+m[5] || 0) / 60;
    const sap = (m[3] || '').toLowerCase(), eap = (m[6] || '').toLowerCase();
    if (eap === 'pm' && e < 12) e += 12;
    if (eap === 'am' && e >= 12) e -= 12;
    if (sap === 'pm' && s < 12) s += 12;
    else if (sap === 'am' && s >= 12) s -= 12;
    else if (!sap && eap === 'pm' && s < 12 && s + 12 <= e) s += 12;
    if (e <= s) e += 12;
    return e - s;
  }
  // One entry per person per day per time range, so someone listed in two blocks for one stretch counts once.
  function shiftsByPerson(sched) {
    const out = new Map();
    for (const d of sched.days) {
      const seen = new Set();
      for (const s of d.sessions) {
        for (const raw of [s.lead, ...s.callers].filter(Boolean)) {
          const en = entry(raw);
          if (!en.person) continue;
          const range = en.range && hoursOf(en.range) != null ? en.range : s.time;
          const k = en.person.toLowerCase() + '|' + range;
          if (seen.has(k)) continue;
          seen.add(k);
          if (!out.has(en.person)) out.set(en.person, []);
          out.get(en.person).push({ day: d.day, hours: hoursOf(range) || 0 });
        }
      }
    }
    return out;
  }
  const fmtHours = h => (Math.round(h * 100) / 100).toString();

  /* ---------- Schedule page ---------- */
  function sessionCard(s, who, compact) {
    const card = el('div', 'session');
    const head = el('div', 'sessionHead');
    head.append(el('span', 'sessionLabel', s.label || 'Shift'), el('span', 'sessionTime', s.time || 'Time not listed'));
    card.append(head);
    const has = n => who && entry(n).person.toLowerCase() === who.toLowerCase();
    if (s.lead) {
      const lead = el('div', 'leadLine');
      lead.append(el('span', 'leadTag', 'Lead'), el('span', 'person lead' + (has(s.lead) ? ' me' : ''), s.lead));
      card.append(lead);
    }
    const people = el('div', 'people');
    s.callers.forEach(c => people.append(el('span', 'person' + (has(c) ? ' me' : ''), c)));
    if (!s.callers.length) people.append(el('span', 'emptyNote', 'No callers listed'));
    if (!compact) card.append(people); else if (s.callers.length) card.append(people);
    if (who && !has(s.lead) && !s.callers.some(has)) card.classList.add('dim');
    return card;
  }

  function renderSchedule() {
    const sched = data('schedule');
    $('schedTitle').textContent = sched.title || 'Schedule';
    $('schedNoteText').textContent = sched.note || '';
    const byPerson = shiftsByPerson(sched);
    const names = [...byPerson.keys()].sort((a, b) => a.localeCompare(b));
    const who = $('findName').value;
    $('findName').replaceChildren(new Option('Everyone', ''), ...names.map(n => new Option(n, n)));
    $('findName').value = names.includes(who) ? who : '';
    const sel = $('findName').value;

    if (sel) {
      const list = byPerson.get(sel) || [];
      const hrs = list.reduce((a, x) => a + x.hours, 0);
      $('findSummary').textContent = `${sel}: ${list.length} shift${list.length === 1 ? '' : 's'} this week, ${fmtHours(hrs)} hours.`;
    }
    $('findSummary').hidden = !sel;

    const today = todayName();
    const rows = sched.days.filter(d => d.sessions.length || d.day !== 'Sunday').map(d => {
      const row = el('div', 'dayRow' + (d.day === today ? ' today' : ''));
      const name = el('div', 'dayName');
      name.append(el('strong', null, d.day));
      if (d.day === today) name.append(el('span', 'todayTag', 'Today'));
      const sessions = el('div', 'sessions');
      d.sessions.forEach(s => sessions.append(sessionCard(s, sel)));
      if (!d.sessions.length) sessions.append(el('p', 'emptyNote', 'No shifts'));
      if (sel && !sessions.querySelector('.session:not(.dim)')) row.classList.add('dim');
      row.append(name, sessions);
      return row;
    });
    $('dayList').replaceChildren(...rows);
    if (contentError) $('dayList').prepend(setupNote());

    const table = el('div', 'hoursGrid');
    let total = 0;
    names.forEach(n => {
      const h = byPerson.get(n).reduce((a, x) => a + x.hours, 0);
      total += h;
      const r = el('div', 'hoursRow' + (n === sel ? ' me' : ''));
      r.append(el('span', null, n), el('span', 'num', fmtHours(h)));
      table.append(r);
    });
    const t = el('div', 'hoursRow total');
    t.append(el('span', null, 'Total weekly hours'), el('span', 'num', fmtHours(total)));
    table.append(t);
    $('hoursTable').replaceChildren(table);
  }
  $('findName').onchange = renderSchedule;

  function setupNote() {
    return el('p', 'setupNote', contentError === 'setup'
      ? 'The portal’s database setup hasn’t been run yet, so there is nothing to show here. A supervisor needs to finish setup (see README.md).'
      : 'Could not load the latest information: ' + contentError);
  }

  /* ---------- Campaigns page ---------- */
  function campStatus(c) {
    const t = ymd(new Date());
    if (!c.start || !c.end) return null;
    if (c.start <= t && t <= c.end) return { cls: 'now', text: 'Running now' };
    if (c.start > t) return { cls: 'soon', text: 'Upcoming' };
    return { cls: 'past', text: 'Ended' };
  }
  function campDates(c) {
    if (c.start && c.end) return fmtDate(c.start) + ' – ' + fmtDate(c.end);
    if (c.start) return 'Starts ' + fmtDate(c.start);
    if (c.end) return 'Ends ' + fmtDate(c.end);
    return '';
  }
  function metaItems(c) {
    const out = [];
    const d = campDates(c);
    if (d) out.push(['Dates', d]);
    if (c.goalDollars) out.push(['Dollar goal', c.goalDollars]);
    if (c.goalDonors) out.push(['Donor goal', c.goalDonors]);
    return out;
  }
  function metaRow(c) {
    const row = el('div', 'campMeta');
    metaItems(c).forEach(([k, v]) => { const m = el('div', 'metaItem'); m.append(el('span', 'metaKey', k), el('strong', null, v)); row.append(m); });
    return row;
  }
  function statusPill(c) { const st = campStatus(c); return st ? el('span', 'statusPill ' + st.cls, st.text) : null; }

  function renderCampaigns() {
    const list = data('campaigns').campaigns;
    $('campJump').replaceChildren(...(list.length > 1 ? list.map(c => {
      const a = el('a', 'campChipLink', c.name || 'Untitled'); a.href = '#campaigns'; a.onclick = e => { e.preventDefault(); document.getElementById('camp-' + c.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; return a;
    }) : []));
    const cards = list.map(c => {
      const card = el('article', 'card campCard'); card.id = 'camp-' + c.id;
      const head = el('div', 'campHead');
      head.append(el('h2', null, c.name || 'Untitled campaign'));
      const pill = statusPill(c); if (pill) head.append(pill);
      card.append(head);
      if (metaItems(c).length) card.append(metaRow(c));
      let any = metaItems(c).length > 0;
      if (c.overview) { any = true; card.append(el('h3', null, 'Overview'), el('p', 'prose', c.overview)); }
      if (c.audience) { any = true; card.append(el('h3', null, 'Who we’re calling'), el('p', 'prose', c.audience)); }
      const funds = c.funds.filter(f => f.name || f.points);
      if (funds.length) {
        any = true;
        card.append(el('h3', null, 'Funds and talking points'));
        const grid = el('div', 'fundGrid');
        funds.forEach(f => {
          const box = el('div', 'fund');
          box.append(el('h4', null, f.name || 'Fund'));
          const pts = lines(f.points);
          if (pts.length) { const ul = el('ul'); pts.forEach(p => ul.append(el('li', null, p))); box.append(ul); }
          else box.append(el('p', 'emptyNote', 'Talking points coming soon.'));
          grid.append(box);
        });
        card.append(grid);
      }
      if (!any) card.append(el('p', 'emptyNote', 'Details coming soon. Supervisors add them in Supervisor tools → Campaign info.'));
      return card;
    });
    if (!cards.length) cards.push(el('p', 'card emptyNote', 'No campaigns yet. Supervisors add them in Supervisor tools → Campaign info.'));
    $('campList').replaceChildren(...cards);
    if (contentError) $('campList').prepend(setupNote());
  }

  /* ---------- Home page ---------- */
  function renderHome() {
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const first = (me?.name || '').split(' ')[0];
    $('homeTitle').textContent = hello + (first ? ', ' + first : '') + '!';
    $('homeDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

    const text = data('announcement').text.trim();
    $('homeAnnounce').hidden = !text;
    $('homeAnnounceText').textContent = text;

    const sched = data('schedule');
    const today = sched.days.find(d => d.day === todayName());
    const box = [];
    if (today && today.sessions.length) today.sessions.forEach(s => box.push(sessionCard(s, '', true)));
    else {
      box.push(el('p', 'emptyNote', 'No shifts scheduled today.'));
      const idx = DAYS.indexOf(todayName());
      for (let i = 1; i < 7; i++) {
        const d = sched.days[(idx + i) % 7];
        if (d.sessions.length) { box.push(el('p', 'nextShift', `Next shifts: ${d.day}, ${d.sessions.map(s => s.time || s.label).join(' and ')}.`)); break; }
      }
    }
    $('homeToday').replaceChildren(...box);

    const list = data('campaigns').campaigns;
    const t = ymd(new Date());
    let c = list.find(x => x.start && x.end && x.start <= t && t <= x.end);
    let label = c ? null : 'Coming up';
    if (!c) c = list.filter(x => x.start && x.start > t).sort((a, b) => a.start.localeCompare(b.start))[0];
    if (!c) { c = list[0]; label = null; }
    const out = [];
    if (!c) out.push(el('p', 'emptyNote', 'No campaign information yet.'));
    else {
      const head = el('div', 'campHead');
      head.append(el('h3', 'campName', c.name || 'Untitled campaign'));
      const pill = statusPill(c); if (pill) head.append(pill); else if (label) head.append(el('span', 'statusPill soon', label));
      out.push(head);
      if (metaItems(c).length) out.push(metaRow(c));
      if (c.overview) out.push(el('p', 'prose clamp', c.overview));
      const a = el('a', 'linkBtn', 'Funds and talking points →'); a.href = '#campaigns';
      out.push(a);
    }
    $('homeCampaign').replaceChildren(...out);
    if (contentError) $('homeToday').prepend(setupNote());
  }

  /* ---------- Supervisor editors ---------- */
  function field(label, type, value, onInput, opts = {}) {
    const wrap = el('div', opts.cls || null);
    const id = 'pf_' + newId();
    const lab = el('label', null, label); lab.htmlFor = id;
    const input = el(type === 'textarea' ? 'textarea' : 'input');
    input.id = id;
    if (type !== 'textarea') input.type = type;
    if (opts.rows) input.rows = opts.rows;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    input.value = value || '';
    input.addEventListener('input', () => onInput(input.value));
    wrap.append(lab, input);
    return wrap;
  }
  function smallBtn(text, cls, onClick, label) {
    const b = el('button', 'control ' + (cls || ''), text); b.type = 'button'; b.onclick = onClick;
    if (label) { b.setAttribute('aria-label', label); b.title = label; }
    return b;
  }

  function renderScheduleEditor() {
    const d = drafts.schedule; if (!d) return;
    const dirtyNow = () => markDirtyKey('schedule');
    $('schedTitleIn').value = d.title; $('schedTitleIn').oninput = () => { d.title = $('schedTitleIn').value; dirtyNow(); };
    $('schedNoteIn').value = d.note; $('schedNoteIn').oninput = () => { d.note = $('schedNoteIn').value; dirtyNow(); };
    $('schedDays').replaceChildren(...d.days.map(day => {
      const card = el('div', 'card dayEdit');
      card.append(el('h3', null, day.day));
      day.sessions.forEach((s, i) => {
        const row = el('div', 'sessionEdit');
        row.append(
          field('Shift name', 'text', s.label, v => { s.label = v; dirtyNow(); }, { placeholder: 'e.g., Afternoon' }),
          field('Time', 'text', s.time, v => { s.time = v; dirtyNow(); }, { placeholder: 'e.g., 3:00 - 5:00pm' }),
          field('Lead', 'text', s.lead, v => { s.lead = v; dirtyNow(); }, { placeholder: 'Optional' }),
          field('Callers (one per line)', 'textarea', s.callers.join('\n'), v => { s.callers = lines(v); dirtyNow(); }, { rows: 4, cls: 'wideField' }),
          smallBtn('✕', 'danger', () => { day.sessions.splice(i, 1); dirtyNow(); renderScheduleEditor(); }, `Remove ${day.day} shift ${i + 1}`)
        );
        card.append(row);
      });
      card.append(smallBtn('+ Add shift', '', () => {
        const last = day.sessions[day.sessions.length - 1];
        day.sessions.push({ label: last ? 'Evening' : 'Afternoon', time: '', lead: '', callers: [] });
        dirtyNow(); renderScheduleEditor();
      }));
      return card;
    }));
  }

  function renderCampaignEditor() {
    const d = drafts.campaigns; if (!d) return;
    const dirtyNow = () => markDirtyKey('campaigns');
    $('campEdit').replaceChildren(...d.campaigns.map((c, i) => {
      const card = el('div', 'card campEdit');
      const head = el('div', 'cardHead');
      head.append(el('h3', null, c.name || 'New campaign'), smallBtn('Remove campaign', 'danger', () => {
        if (!confirm(`Remove ${c.name || 'this campaign'} from the Campaigns page?`)) return;
        d.campaigns.splice(i, 1); dirtyNow(); renderCampaignEditor();
      }));
      card.append(head);
      const g1 = el('div', 'campEditGrid');
      g1.append(
        field('Campaign name', 'text', c.name, v => { c.name = v; head.firstChild.textContent = v || 'New campaign'; dirtyNow(); }),
        field('Start date', 'date', c.start, v => { c.start = v; dirtyNow(); }),
        field('End date', 'date', c.end, v => { c.end = v; dirtyNow(); }),
        field('Dollar goal', 'text', c.goalDollars, v => { c.goalDollars = v; dirtyNow(); }, { placeholder: 'e.g., $25,000' }),
        field('Donor goal', 'text', c.goalDonors, v => { c.goalDonors = v; dirtyNow(); }, { placeholder: 'e.g., 300 donors' })
      );
      card.append(g1,
        field('Overview: what this campaign is and why it matters', 'textarea', c.overview, v => { c.overview = v; dirtyNow(); }, { rows: 4 }),
        field('Who we’re calling', 'textarea', c.audience, v => { c.audience = v; dirtyNow(); }, { rows: 2, placeholder: 'e.g., LYBUNT and SYBUNT alumni' }));
      card.append(el('strong', 'sub', 'Funds and talking points'));
      c.funds.forEach((f, j) => {
        const row = el('div', 'fundEdit');
        row.append(
          field('Fund name', 'text', f.name, v => { f.name = v; dirtyNow(); }),
          field('Talking points (one per line)', 'textarea', f.points, v => { f.points = v; dirtyNow(); }, { rows: 4, cls: 'wideField' }),
          smallBtn('✕', 'danger', () => { c.funds.splice(j, 1); dirtyNow(); renderCampaignEditor(); }, `Remove fund ${f.name || j + 1}`)
        );
        card.append(row);
      });
      card.append(smallBtn('+ Add fund', '', () => { c.funds.push({ name: '', points: '' }); dirtyNow(); renderCampaignEditor(); }));
      return card;
    }));
  }
  $('addCamp').onclick = () => {
    drafts.campaigns.campaigns.push({ id: newId(), name: '', start: '', end: '', goalDollars: '', goalDonors: '', overview: '', audience: '', funds: [] });
    markDirtyKey('campaigns'); renderCampaignEditor();
  };

  function renderAnnouncementEditor() {
    if (!drafts.announcement) return;
    $('announceIn').value = drafts.announcement.text;
  }
  $('announceIn').oninput = () => { drafts.announcement.text = $('announceIn').value; markDirtyKey('announcement'); };

  function renderEditors() {
    if (!supervisor) return;
    renderScheduleEditor();
    renderCampaignEditor();
    renderAnnouncementEditor();
  }

  function renderAll() {
    if (!me) return;
    renderHome();
    renderSchedule();
    renderCampaigns();
    // Don't redraw an editor someone is typing in.
    if (supervisor) {
      if (!dirtyKeys.has('schedule')) renderScheduleEditor();
      if (!dirtyKeys.has('campaigns')) renderCampaignEditor();
      if (!dirtyKeys.has('announcement')) renderAnnouncementEditor();
    }
  }

  /* ---------- People (supervisors) ---------- */
  function peopleStatus(t) { $('peopleStatus').textContent = t || ''; }

  async function callAdmin(body) {
    const { data: res, error } = await db.functions.invoke('staff-admin', { body });
    if (!error) return res;
    let msg = error.message;
    try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch (e) { /* not JSON */ }
    if (/Failed to send|fetch|404|not found/i.test(msg)) msg = 'The staff-admin function isn’t set up yet (see README.md).';
    throw Error(msg);
  }

  function showTempPw(email, password, intro, shared) {
    const box = $('tempPw');
    if (shared) {
      const p = el('p'); p.append(el('strong', null, intro + ' '), document.createTextNode(email + ' can now sign in with the starting password. They’ll be asked to choose their own the first time they sign in.'));
      box.replaceChildren(p, el('p', 'hint', 'Send them the site link and the starting password yourself, for example by Teams or email.'));
      box.hidden = false;
      return;
    }
    const code = el('code', null, password);
    const copy = smallBtn('Copy password', '', async () => {
      try { await navigator.clipboard.writeText(password); copy.textContent = 'Copied'; } catch (e) { copy.textContent = 'Select and copy it'; }
    });
    const p1 = el('p'); p1.append(el('strong', null, intro + ' '), document.createTextNode('Temporary password for ' + email + ': '), code, document.createTextNode(' '), copy);
    const p2 = el('p', 'hint', 'Send it to them yourself (for example by Teams or email), along with the site link. They’ll choose their own password the first time they sign in. This password won’t be shown again.');
    box.replaceChildren(p1, p2);
    box.hidden = false;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function loadStartPw() {
    const { data: row, error } = await db.from('ace_settings').select('value').eq('key', 'starting_password').maybeSingle();
    if (error) { $('startPwStatus').textContent = 'Could not load the starting password: ' + error.message; return; }
    $('startPw').value = row?.value || '';
    $('startPwStatus').textContent = row?.value ? '' : 'Not set yet. Until you set one, each new person gets their own random temporary password instead.';
  }
  $('startPwForm').onsubmit = async e => {
    e.preventDefault();
    const v = $('startPw').value.trim();
    if (v.length < 8) { $('startPwStatus').textContent = 'Please use at least 8 characters.'; return; }
    const { error } = await db.from('ace_settings').upsert({ key: 'starting_password', value: v, updated_at: new Date().toISOString() });
    $('startPwStatus').textContent = error ? 'Could not save: ' + error.message : 'Saved. People you add or reset from now on will use this password.';
  };

  async function loadPeople() {
    if (!supervisor || !db) return;
    loadStartPw();
    const { data: rows, error } = await db.from('ace_staff').select('user_id,email,name,role,must_change_password').order('name');
    if (error) { peopleStatus(/schema cache|does not exist/i.test(error.message) ? 'The portal’s database setup hasn’t been run yet (see README.md).' : 'Could not load people: ' + error.message); return; }
    peopleStatus('');
    const table = el('div', 'peopleTable');
    const head = el('div', 'peopleRow head');
    ['Name', 'Email', 'Role', 'Status', ''].forEach(h => head.append(el('span', null, h)));
    table.append(head);
    const founderNote = el('p', 'hint', 'Founding supervisors (always supervisors, can’t be removed): ' + FOUNDERS.join(', ') + '.');
    for (const r of rows) {
      const founder = FOUNDERS.includes(r.email.toLowerCase());
      const row = el('div', 'peopleRow');
      const role = el('select'); role.setAttribute('aria-label', 'Role for ' + (r.name || r.email));
      Object.entries(ROLE_NAMES).forEach(([v, t]) => role.append(new Option(t, v)));
      role.value = r.role; role.disabled = founder;
      role.onchange = async () => {
        const { error: upErr } = await db.from('ace_staff').update({ role: role.value }).eq('user_id', r.user_id);
        peopleStatus(upErr ? 'Could not change role: ' + upErr.message : `${r.name || r.email} is now a ${ROLE_NAMES[role.value].toLowerCase()}.`);
        if (upErr) role.value = r.role; else r.role = role.value;
      };
      const actions = el('span', 'peopleActions');
      actions.append(smallBtn('Reset password', '', async () => {
        if (!confirm(`Reset ${r.name || r.email}'s password to the starting password? Their current password will stop working, and they'll choose a new one when they sign in.`)) return;
        try { const res = await callAdmin({ action: 'reset', user_id: r.user_id }); showTempPw(res.email, res.password, 'Password reset.', res.shared); loadPeople(); }
        catch (e) { peopleStatus(e.message); }
      }));
      if (!founder && r.user_id) actions.append(smallBtn('Remove', 'danger', async () => {
        if (!confirm(`Remove ${r.name || r.email}? They won’t be able to sign in any more.`)) return;
        try { await callAdmin({ action: 'remove', user_id: r.user_id }); peopleStatus(`${r.name || r.email} was removed.`); loadPeople(); }
        catch (e) { peopleStatus(e.message); }
      }));
      row.append(el('span', 'pName', r.name || '—'), el('span', 'pEmail', r.email), role,
        el('span', 'pStatus', r.must_change_password ? 'Hasn’t set a password yet' : 'Active'), actions);
      table.append(row);
    }
    if (!rows.length) table.append(el('p', 'emptyNote', 'Nobody added yet.'));
    $('peopleList').replaceChildren(founderNote, table);
  }

  $('peopleAdd').onsubmit = async e => {
    e.preventDefault();
    const body = { action: 'create', name: $('paName').value.trim(), email: $('paEmail').value.trim().toLowerCase(), role: $('paRole').value };
    peopleStatus('Adding…');
    try {
      const res = await callAdmin(body);
      $('peopleAdd').reset();
      peopleStatus('');
      showTempPw(res.email, res.password, 'Added.', res.shared);
      loadPeople();
    } catch (err) { peopleStatus(err.message); $('tempPw').hidden = true; }
  };

  /* ---------- Routing hook & startup ---------- */
  window.onRoute = key => {
    if (key === 'home') renderHome();
    if (key === 'supervisor') { renderEditors(); loadPeople(); }
  };

  async function start() {
    showAuthStep('signin', 'Sign in with your USU email and the password your supervisor gave you.');
    if (!db) { authMsg('Shared backend not configured. See README.md.'); return; }
    const { data: { session } } = await db.auth.getSession();
    if (session) await afterSignIn();
    setInterval(() => { if (me) loadContent(); }, CFG.REFRESH_MS || 30000);
  }
  start();
})();
