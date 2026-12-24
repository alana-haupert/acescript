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
  const KEYS = ['schedule', 'campaigns', 'announcement', 'planned_giving', 'links', 'contact'];
  const CONTACT_DEFAULT = { intro: 'Questions about your schedule, a shift or the portal? Here’s who to reach.', contacts: [{ name: 'ACE Call Center', role: 'Call center phone line', details: [{ label: 'Phone', value: '(435) 797-0863' }], note: '' }] };
  const LINKS_DEFAULT = [
    { id: 'absorb', group: 'Training sites', title: 'Learn Blue (USU Absorb)', url: 'https://usu.myabsorb.com/#/dashboard', desc: 'USU’s training system: your assigned courses and progress.' },
    { id: 'callermax', group: 'Training sites', title: 'CallerMax Learning', url: 'https://learning.callermax.com/', desc: 'Online training courses for callers.' }
  ];
  const STEPS_DEFAULT = [
    { id: 'learnblue', title: 'Complete your Learn Blue training', url: 'https://usu.myabsorb.com/#/dashboard', button: 'Open Learn Blue',
      text: 'Start in Learn Blue (USU Absorb). Sign in and finish any training assigned to you there before moving on.', note: '' },
    { id: 'callermax', title: 'Complete your CallerMax training', url: 'https://learning.callermax.com/', button: 'Open CallerMax Learning',
      text: 'Once your Learn Blue training is done, complete your caller training in CallerMax Learning.',
      note: 'CallerMax training is renewed at the beginning of each semester, so you’ll complete it again at the start of every new semester.' },
    { id: 'binder', binder: true, title: 'Review the training binder', button: 'Open training binder (PDF)',
      text: 'Read through the ACE handbook: policies, training, schedule, payroll, attendance and practice for common objections.', note: '' }
  ];

  const SCHED_REMINDER = 'Want to pick up an extra shift or change shifts? First, let your lead know. Each shift can have up to 6 people, including the lead.';
  const MAX_PER_SHIFT = 6;
  // People on a shift, counting the lead and each caller once.
  // "Afternoon · 3:00 - 5:00pm" -> "afternoon": the shift's name without its hours.
  // The usual shifts, offered on the shift report and time off forms even on days the schedule doesn't list them.
  const STD_SHIFTS = [{ label: 'Morning', time: '9:00am - 12:00pm' }, { label: 'Afternoon', time: '3:00 - 5:00pm' }, { label: 'Evening', time: '5:30 - 8:30pm' }];
  const shiftPart = n => String(n || '').split(' · ')[0].trim().toLowerCase();
  const shiftSize = s => new Set([s.lead, ...s.callers].filter(Boolean).map(x => entry(x).person.toLowerCase()).filter(Boolean)).size;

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
    me = { id: user.id, email: (user.email || '').toLowerCase(), role: info.role, name: info.name || '' };
    window.aceUser = me;
    authMsg('');
    setSupervisor(me.role === 'supervisor');
    $('navSup').hidden = me.role !== 'supervisor';
    document.querySelectorAll('.supOnly').forEach(e => { e.hidden = me.role !== 'supervisor'; });
    document.querySelectorAll('.leadOnly').forEach(e => { e.hidden = !['lead', 'supervisor'].includes(me.role); });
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
      const normDays = list => { const byDay = new Map((Array.isArray(list) ? list : []).filter(isObj).map(x => [x.day, x])); return DAYS.map(day => ({
          day,
          sessions: (byDay.get(day)?.sessions || []).filter(isObj).map(s => ({
            label: s.label || '', time: s.time || '', lead: s.lead || '',
            callers: Array.isArray(s.callers) ? s.callers.map(String) : lines(String(s.callers || ''))
          }))
        })); };
      const weeks = {};
      if (isObj(d.weeks)) for (const [k, w] of Object.entries(d.weeks)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && isObj(w)) weeks[k] = { note: w.note || '', days: normDays(w.days) };
      return { title: d.title || 'Schedule', note: d.note || '', reminder: typeof d.reminder === 'string' ? d.reminder : SCHED_REMINDER, days: normDays(d.days), weeks };
    }
    if (key === 'campaigns') {
      return {
        campaigns: (Array.isArray(d.campaigns) ? d.campaigns : []).filter(isObj).map(c => ({
          id: c.id || newId(), name: c.name || '', start: c.start || '', end: c.end || '',
          goalDollars: c.goalDollars || '', goalDonors: c.goalDonors || '', firstAsk: c.firstAsk || '', secondAsk: c.secondAsk || '', overview: c.overview || '', audience: c.audience || '',
          funds: (Array.isArray(c.funds) ? c.funds : []).filter(isObj).map(f => ({ name: f.name || '', points: f.points || '', url: f.url || '' })),
          links: (Array.isArray(c.links) ? c.links : []).filter(isObj).map(l => ({ name: l.name || '', url: l.url || '' }))
        }))
      };
    }
    if (key === 'planned_giving') {
      const base = window.PG_DEFAULT || {};
      const src = Object.keys(d).length ? d : base;
      const str = k => typeof src[k] === 'string' ? src[k] : (base[k] || '');
      const arr = (k, f) => (Array.isArray(src[k]) ? src[k] : []).filter(isObj).map(f);
      const strs = k => (Array.isArray(src[k]) ? src[k] : []).map(String);
      return {
        siteUrl: str('siteUrl'), siteText: str('siteText'), whatIs: str('whatIs'), oneLiner: str('oneLiner'),
        typesIntro: str('typesIntro'), alreadyIncluded: str('alreadyIncluded'), cuesIntro: str('cuesIntro'),
        types: arr('types', t => ({ name: t.name || '', desc: t.desc || '', why: t.why || '' })),
        dos: strs('dos'), donts: strs('donts'),
        cues: arr('cues', c => ({ hear: c.hear || '', say: c.say || '' })),
        responses: arr('responses', r => ({ title: r.title || '', text: r.text || '' }))
      };
    }
    if (key === 'links') {
      const src = Array.isArray(d.links) ? d.links : LINKS_DEFAULT;
      const steps = Array.isArray(d.steps) ? d.steps : STEPS_DEFAULT;
      return {
        steps: steps.filter(isObj).map(s => ({ id: s.id || newId(), title: s.title || '', text: s.text || '', url: s.binder ? '' : s.url || '', button: s.button || '', note: s.note || '', ...(s.binder ? { binder: true } : {}) })),
        links: src.filter(isObj).map(l => ({ id: l.id || newId(), group: l.group || '', title: l.title || '', url: l.url || '', desc: l.desc || '' }))
      };
    }
    if (key === 'contact') {
      const src = Array.isArray(d.contacts) ? d : CONTACT_DEFAULT;
      return { intro: typeof src.intro === 'string' ? src.intro : CONTACT_DEFAULT.intro, contacts: src.contacts.filter(isObj).map(c => ({ name: c.name || '', role: c.role || '', note: c.note || '',
        // Each contact has any number of labelled details (Office phone, Personal email…). Older data had fixed fields.
        details: Array.isArray(c.details) ? c.details.filter(isObj).map(x => ({ label: x.label || '', value: x.value || '' }))
          : [['Email', c.email], ['Phone', c.phone], ['Hours', c.hours]].filter(([, v]) => v).map(([label, value]) => ({ label, value })) })) };
    }
    // Announcements: a list of posts. (Older data held a single "text" message.)
    let items = (Array.isArray(d.items) ? d.items : []).filter(isObj).map(a => ({
      id: a.id || newId(), title: a.title || '', text: a.text || '', from: a.from || '', posted: a.posted || '', until: a.until || '', pinned: !!a.pinned
    }));
    if (!items.length && typeof d.text === 'string' && d.text.trim()) items = [{ id: newId(), title: 'Announcement', text: d.text.trim(), from: '', posted: '', until: '', pinned: false }];
    return { items };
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
    if (key === 'contact') d.contacts.forEach((c, i) => c.details.forEach(x => { if (/email/i.test(x.label) && x.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.value)) out.push((c.name || 'Contact ' + (i + 1)) + ': “' + x.value + '” doesn’t look like an email address.'); }));
    if (key === 'planned_giving' && d.siteUrl && !/^https:\/\/\S+$/.test(d.siteUrl)) out.push('The website link must start with https://.');
    if (key === 'schedule') {
      const check = (days, where) => days.forEach(day => day.sessions.forEach(s => {
        const n = shiftSize(s);
        if (n > MAX_PER_SHIFT) out.push(`${day.day} ${s.label || 'shift'} (${where}) has ${n} people; the limit is ${MAX_PER_SHIFT} including the lead.`);
      }));
      check(d.days, 'regular schedule');
      Object.entries(d.weeks).forEach(([k, w]) => check(w.days, 'week of ' + fmtDate(k)));
    }
    if (key === 'campaigns') d.campaigns.forEach((c, i) => {
      if (!c.name.trim()) out.push(`Campaign ${i + 1} needs a name.`);
      if (c.start && c.end && c.end < c.start) out.push(`${c.name || 'Campaign ' + (i + 1)} ends before it starts.`);
      const bad = u => u && !/^https:\/\/\S+$/.test(u);
      if (c.links.some(l => bad(l.url)) || c.funds.some(f => bad(f.url))) out.push(`${c.name || 'Campaign ' + (i + 1)}: links must start with https://.`);
      if (c.links.some(l => l.name.trim() && !l.url)) out.push(`${c.name || 'Campaign ' + (i + 1)}: a link has a name but no web address.`);
    });
    if (key === 'links') d.steps.forEach((s, i) => {
      if (!s.title.trim()) out.push(`Step ${i + 1} needs a title.`);
      if (s.url && !/^https:\/\/\S+$/.test(s.url)) out.push(`Step ${i + 1}: the web address must start with https://.`);
    });
    if (key === 'links') d.links.forEach((l, i) => {
      if (!l.title.trim()) out.push(`Link ${i + 1} needs a name.`);
      if (!/^https:\/\/\S+$/.test(l.url)) out.push(`${l.title || 'Link ' + (i + 1)}: the web address must start with https://.`);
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
    if (key === 'campaigns') {   // published campaigns go in date order (earliest first); ones with no dates go last
      const when = c => c.start || c.end || '';
      drafts.campaigns.campaigns = drafts.campaigns.campaigns.map((c, i) => [c, i]).sort(([a, i], [b, j]) => (!when(a) - !when(b)) || when(a).localeCompare(when(b)) || (a.end || '').localeCompare(b.end || '') || i - j).map(([c]) => c);
    }
    const before = key === 'campaigns' ? (data('campaigns')?.campaigns || []) : [];
    const stamp = new Date().toISOString();
    const { data: saved, error } = await db.from('ace_content').upsert({ key, data: drafts[key], updated_at: stamp }).select('updated_at').maybeSingle();
    if (error) { pubStatus(key, 'Could not publish: ' + error.message); return; }
    store[key] = { data: clone(drafts[key]), at: saved?.updated_at || stamp };
    dirtyKeys.delete(key);
    renderAll();
    let extra = '';
    if (key === 'campaigns' && window.aceSyncScriptCampaigns) {   // each campaign also gets a call-script campaign
      const now = drafts.campaigns.campaigns, names = now.map(c => (c.name || '').trim()).filter(Boolean);
      const renames = now.map(c => [(before.find(o => o.id === c.id)?.name || '').trim(), (c.name || '').trim()]).filter(([f, t]) => f && t && f !== t);
      try { extra = await window.aceSyncScriptCampaigns(names, renames); } catch (err) { extra = ' Call scripts were not updated: ' + err.message; }
    }
    pubStatus(key, 'Published for everyone.' + extra);
  }

  // The Call scripts "Add a script" dialog can start a campaign; it also gets a blank Campaign information entry.
  window.aceInfoCampaignNames = () => (data('campaigns').campaigns || []).map(c => (c.name || '').trim()).filter(Boolean);
  window.aceAddInfoCampaign = async name => {
    if (!supervisor || !db) return false;
    if (window.aceInfoCampaignNames().some(n => n.toLowerCase() === name.toLowerCase())) return true;
    const { data: live, error } = await db.from('ace_content').select('updated_at').eq('key', 'campaigns').maybeSingle();
    if (error || (live && store.campaigns && !sameTime(live.updated_at, store.campaigns.at))) return false;
    const blank = { id: newId(), name, start: '', end: '', goalDollars: '', goalDonors: '', firstAsk: '', secondAsk: '', overview: '', audience: '', funds: [], links: [] };
    const next = clone(data('campaigns')); next.campaigns = (next.campaigns || []).concat(blank);
    const stamp = new Date().toISOString();
    const { data: saved, error: upErr } = await db.from('ace_content').upsert({ key: 'campaigns', data: next, updated_at: stamp }).select('updated_at').maybeSingle();
    if (upErr) return false;
    store.campaigns = { data: normalize('campaigns', next), at: saved?.updated_at || stamp };
    if (dirtyKeys.has('campaigns')) drafts.campaigns.campaigns.push(clone(blank)); else drafts.campaigns = clone(store.campaigns.data);
    renderAll();
    return true;
  };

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

  // Weeks run Monday to Sunday. A week can have its own plan; otherwise the regular schedule applies.
  const mondayOf = d => { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - (m.getDay() + 6) % 7); return m; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const weekKey = dateOrYmd => ymd(mondayOf(typeof dateOrYmd === 'string' ? parseYmd(dateOrYmd) || new Date() : dateOrYmd));
  function schedFor(monYmd, sched = data('schedule')) {
    const w = sched.weeks[monYmd];
    return { title: sched.title, note: w ? (w.note || sched.note) : sched.note, days: w ? w.days : sched.days, custom: !!w };
  }
  const weekRange = monYmd => fmtDate(monYmd) + ' – ' + fmtDate(ymd(addDays(parseYmd(monYmd), 6)));
  let viewWeek = '';         // Monday of the week shown on the Schedule page

  /* ---------- Schedule page ---------- */
  // mark (supervisors only): { of(name) -> {cls, tag} | null, noReport: bool }
  function personChip(text, cls, mark, flagAt) {
    const chip = el('span', cls, text);
    if (flagAt && isMine(entry(text).person)) {   // your own name: click to flag (or unflag) this shift
      const f = myFlagFor(flagAt.day, flagAt.s);
      chip.classList.add('mine'); chip.tabIndex = 0; chip.setAttribute('role', 'button');
      chip.setAttribute('aria-label', (f ? 'Flagged: ' : 'Flag ') + flagAt.day + ' ' + (flagAt.s.label || 'shift') + (f ? '. Open to remove the flag.' : ' as a shift you don’t want'));
      chip.title = f ? 'You flagged this shift. Click to see or remove the flag.' : 'Click to flag this as a shift you keep getting but don’t want';
      if (f) chip.append(el('span', 'flagTag', '⚑ Flagged'));
      chip.onclick = () => flagDialog(flagAt.day, flagAt.s);
      chip.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flagDialog(flagAt.day, flagAt.s); } };
    }
    const m = mark && mark.of(text);
    if (m) { chip.classList.add('st-' + m.cls); chip.append(el('span', 'attTag', m.tag)); chip.title = m.title; }
    return chip;
  }
  /* ---------- Flagging an unwanted repeated shift ---------- */
  let myFlags = null;   // the signed-in person's open flags
  const isMine = person => {
    const p = String(person || '').trim().toLowerCase(); if (!p || !me) return false;
    const full = (me.name || '').trim().toLowerCase(), first = full.split(' ')[0] || (window.aceMyFirstName ? window.aceMyFirstName().toLowerCase() : '');
    return p === full || p === first;
  };
  const myFlagFor = (day, s) => (myFlags || []).find(f => f.day === day && f.shift === shiftPart(s.label));
  async function loadMyFlags() {
    if (!db || !me) return;
    const { data: rows, error } = await db.from('ace_shift_flags').select('id,day,shift,label,note,created_at').eq('user_id', me.id).is('resolved_at', null);
    if (error) return;
    myFlags = rows || [];
    renderSchedule();
  }
  function flagDialog(day, s) {
    let dlg = $('flagDlg');
    if (!dlg) { dlg = el('dialog', 'flagDlg'); dlg.id = 'flagDlg'; document.body.append(dlg); }
    const shiftText = day + ' ' + (s.label || 'shift') + (s.time ? ' (' + s.time + ')' : '');
    const f = myFlagFor(day, s);
    const status = el('p', 'pubStatus'); status.setAttribute('role', 'status');
    const close = smallBtn(f ? 'Close' : 'Cancel', null, () => dlg.close());
    if (f) {
      const kids = [el('h2', null, '⚑ Flagged Shift'), el('p', null, 'You flagged ' + shiftText + ' on ' + new Date(f.created_at).toLocaleDateString() + ' as a shift you keep getting but would rather not work. Your supervisor sees this when making the schedule.')];
      if (f.note) kids.push(el('p', 'avNote', '“' + f.note + '”'));
      const row = el('div', 'btnRow');
      row.append(smallBtn('Remove flag', 'danger', async () => {
        const { error } = await db.from('ace_shift_flags').delete().eq('id', f.id);
        if (error) { status.textContent = 'Could not remove the flag: ' + error.message; return; }
        dlg.close(); loadMyFlags();
      }), close);
      dlg.replaceChildren(...kids, row, status);
    } else {
      const lab = el('label', null, 'Anything your supervisor should know? (optional)'); const note = el('textarea'); note.rows = 3; note.maxLength = 500; note.id = 'flagNote'; lab.htmlFor = 'flagNote';
      note.placeholder = 'e.g., I have class right before and can’t make it on time';
      const row = el('div', 'btnRow');
      row.append(smallBtn('⚑ Flag this shift', 'primary', async () => {
        const { error } = await db.from('ace_shift_flags').insert({ user_id: me.id, day, shift: shiftPart(s.label) || 'shift', label: (s.label || 'Shift') + (s.time ? ' · ' + s.time : ''), note: note.value.trim() });
        if (error) { status.textContent = /duplicate|unique/i.test(error.message) ? 'You’ve already flagged this shift.' : 'Could not flag it: ' + error.message; return; }
        dlg.close(); loadMyFlags();
      }), close);
      dlg.replaceChildren(el('h2', null, 'Flag this shift?'),
        el('p', null, 'Is ' + shiftText + ' a shift you keep getting but would rather not work? Flag it and your supervisor will see it when making the schedule. This flags the weekly shift, not just this week.'),
        lab, note, row, status);
    }
    dlg.showModal();
  }
  function sessionCard(s, who, compact, mark, day) {
    const card = el('div', 'session');
    const head = el('div', 'sessionHead');
    const label = el('span', 'sessionLabel', s.label || 'Shift');
    if (shiftSize(s) >= MAX_PER_SHIFT) label.append(el('span', 'fullTag', 'Full'));
    if (mark && mark.noReport) label.append(el('span', 'noRep', 'No report'));
    head.append(label, el('span', 'sessionTime', s.time || 'Time not listed'));
    card.append(head);
    const has = n => who && entry(n).person.toLowerCase() === who.toLowerCase();
    if (s.lead) {
      const lead = el('div', 'leadLine');
      lead.append(el('span', 'leadTag', 'Lead'), personChip(s.lead, 'person lead' + (has(s.lead) ? ' me' : ''), mark, day && { day, s }));
      card.append(lead);
    }
    const people = el('div', 'people');
    s.callers.forEach(c => people.append(personChip(c, 'person' + (has(c) ? ' me' : ''), mark, day && { day, s })));
    if (!s.callers.length) people.append(el('span', 'emptyNote', 'No callers listed'));
    if (!compact) card.append(people); else if (s.callers.length) card.append(people);
    if (who && !has(s.lead) && !s.callers.some(has)) card.classList.add('dim');
    return card;
  }

  function renderSchedule() {
    if (!$('printPanel').hidden) setTimeout(() => { renderPrintColors(); renderPrintSheet(); });
    const thisWeek = weekKey(new Date());
    if (!viewWeek) viewWeek = thisWeek;
    const sched = schedFor(viewWeek);
    $('wkLabel').textContent = (viewWeek === thisWeek ? 'This week: ' : 'Week of ') + weekRange(viewWeek);
    $('wkTag').hidden = !sched.custom;
    $('wkThis').disabled = viewWeek === thisWeek;
    $('schedTitle').textContent = 'Schedule';
    const reminder = data('schedule').reminder.trim();
    $('schedReminder').hidden = !reminder;
    $('schedReminderText').textContent = reminder;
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
      $('findSummary').textContent = `${sel}: ${list.length} shift${list.length === 1 ? '' : 's'} that week, ${fmtHours(hrs)} hours.`;
    }
    $('findSummary').hidden = !sel;
    if (me && db && myFlags === null) { myFlags = []; loadMyFlags(); }
    $('flagHint').hidden = !(me && db && sched.days.some(d => d.sessions.some(s => [s.lead, ...s.callers].filter(Boolean).some(x => isMine(entry(x).person)))));

    const today = viewWeek === thisWeek ? todayName() : '';
    const seesMarks = canSeeMarks();
    const att = seesMarks ? schedAtt[viewWeek] : null;
    if (seesMarks && !att) loadSchedAtt(viewWeek);
    const ready = att && att.status;
    $('attLegend').hidden = !ready || viewWeek > thisWeek && !att.anyOff;
    const markFor = (d, s) => {
      if (!ready) return null;
      const date = ymd(addDays(parseYmd(viewWeek), DAYS.indexOf(d.day)));
      const key = date + '|' + shiftKey(s);
      const past = date < ymd(new Date());
      return {
        noReport: past && !att.reported.has(key),
        of: text => {
          const person = entry(text).person;
          const r = att.status.get(key + '|' + person.toLowerCase());
          const off = att.offFor(person, date, shiftName(s));
          if (r && r.status === 'absent' && !off) return { cls: 'absent', tag: 'No-show', title: person + ' did not come in' + (contactText(r) ? ' (' + contactText(r).toLowerCase() + ')' : '') };
          if (r && r.status === 'calledoff' && !off) return { cls: 'calledoff', tag: 'Called off', title: person + ' called off' + (r.note ? ': ' + r.note : '') };
          if (off) return { cls: 'off', tag: 'Time off', title: person + ' had approved time off' };
          if (r && r.status === 'late') return { cls: 'late', tag: r.minutes ? 'Late ' + r.minutes + 'm' : 'Late', title: person + ' came in late' };
          if (r && r.status === 'present') return { cls: 'present', tag: '✓ Here', title: person + ' came to this shift' };
          return null;
        }
      };
    };
    const rows = sched.days.filter(d => d.sessions.length || d.day !== 'Sunday').map(d => {
      const row = el('div', 'dayRow' + (d.day === today ? ' today' : ''));
      const name = el('div', 'dayName');
      name.append(el('strong', null, d.day));
      if (d.day === today) name.append(el('span', 'todayTag', 'Today'));
      const sessions = el('div', 'sessions');
      d.sessions.forEach(s => sessions.append(sessionCard(s, sel, false, markFor(d, s), me && db ? d.day : '')));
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

  // Shift report results and approved time off for one week, for the schedule marks leads and supervisors see.
  const canSeeMarks = () => !!db && (supervisor || me?.role === 'lead');
  const schedAtt = {};   // Monday -> 'loading' | { status, reported, offFor, anyOff } | { error }
  async function loadSchedAtt(week) {
    if (!canSeeMarks() || schedAtt[week]) return;
    schedAtt[week] = 'loading';
    const to = ymd(addDays(parseYmd(week), 6));
    const { data: marks, error } = await db.rpc('ace_schedule_marks', { p_from: week, p_to: to });
    if (error || !marks) { schedAtt[week] = { error: true }; return; }
    const rep = { data: marks.reports || [] };
    const rank = { present: 3, late: 2, calledoff: 1.5, absent: 1 };
    const status = new Map(), reported = new Set();
    for (const r of rep.data || []) {
      reported.add(r.shift_date + '|' + r.shift_key);
      for (const a of r.attendance || []) {
        if (!a.name || !(a.status in rank)) continue;
        const k = r.shift_date + '|' + r.shift_key + '|' + a.name.trim().toLowerCase();
        const prev = status.get(k);
        if (!prev || rank[a.status] > rank[prev.status]) status.set(k, { status: a.status, minutes: +a.minutes || 0, note: a.note || '', contacted: a.contacted || '' });
      }
    }
    // Same name matching as the Attendance page: a full name, or a first name only one person has.
    const firstCount = new Map();
    (marks.names || []).forEach(n => { const f = n.split(' ')[0].toLowerCase(); if (f) firstCount.set(f, (firstCount.get(f) || 0) + 1); });
    const offs = marks.off || [];
    const offFor = (person, date, shiftLabel) => offs.some(t => {
      const n = (t.name || '').trim().toLowerCase(), p = person.toLowerCase();
      const same = n === p || (!p.includes(' ') && n.split(' ')[0] === p && firstCount.get(p) === 1);
      return same && t.start_date <= date && date <= t.end_date && (!t.shift || shiftPart(t.shift) === shiftPart(shiftLabel));
    });
    schedAtt[week] = { status, reported, offFor, anyOff: offs.length > 0 };
    if (viewWeek === week && !$('scheduleView').hidden) renderSchedule();
  }

  /* ---------- Printing the schedule (landscape, custom colors) ---------- */
  const PRINT_KEY = 'acePrintColors';
  const PRINT_DEFAULTS = { header: '#12283c', lead: '#00709c', shifts: ['#00a0df', '#f0b44d', '#6cc24a', '#9b6dd6', '#e8697d', '#2bb5a8'] };
  const loadPrintColors = () => { try { return { ...PRINT_DEFAULTS, ...JSON.parse(localStorage.getItem(PRINT_KEY) || '{}') }; } catch (e) { return { ...PRINT_DEFAULTS }; } };
  let printColors = loadPrintColors();
  const savePrintColors = () => { try { localStorage.setItem(PRINT_KEY, JSON.stringify(printColors)); } catch (e) { /* blocked */ } };
  // Readable text on a colored background, and a pale tint of a color for cell backgrounds.
  function textOn(hex) {
    const n = parseInt(hex.slice(1), 16), c = [n >> 16, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2] > .4 ? '#12283c' : '#ffffff';
  }
  function tint(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    return '#' + [n >> 16, n >> 8 & 255, n & 255].map(v => Math.round(v + (255 - v) * amt).toString(16).padStart(2, '0')).join('');
  }
  const shiftLabels = days => { const out = []; days.forEach(d => d.sessions.forEach(s => { const l = s.label || 'Shift'; if (!out.includes(l)) out.push(l); })); return out; };
  const shiftColor = (labels, l) => printColors.byLabel?.[l] || printColors.shifts[labels.indexOf(l) % printColors.shifts.length];

  function renderPrintColors() {
    const labels = shiftLabels(schedFor(viewWeek).days);
    const pick = (label, value, onChange) => {
      const wrap = el('label', 'colorPick');
      const input = el('input'); input.type = 'color'; input.value = value;
      input.oninput = () => { onChange(input.value); savePrintColors(); renderPrintSheet(); };
      wrap.append(input, document.createTextNode(' ' + label));
      return wrap;
    };
    $('printColors').replaceChildren(
      pick('Header', printColors.header, v => { printColors.header = v; }),
      pick('Lead names', printColors.lead, v => { printColors.lead = v; }),
      ...labels.map(l => pick(l + ' shifts', shiftColor(labels, l), v => { printColors.byLabel = { ...(printColors.byLabel || {}), [l]: v }; })));
  }

  function renderPrintSheet() {
    const sched = schedFor(viewWeek);
    const days = sched.days.filter(d => d.sessions.length || d.day !== 'Sunday');
    const labels = shiftLabels(days);
    const sheet = $('printSheet');
    const head = el('div', 'psHead');
    head.style.background = printColors.header; head.style.color = textOn(printColors.header);
    const t = el('div'); t.append(el('strong', 'psTitle', 'Schedule'), el('span', 'psWeek', 'Week of ' + weekRange(viewWeek)));
    head.append(t);
    if (sched.note) head.append(el('span', 'psNote', sched.note));
    const table = el('table', 'psTable');
    const tr0 = el('tr'); tr0.append(el('th', 'psCorner'));
    days.forEach((d, i) => {
      const th = el('th', null, d.day);
      th.append(el('span', 'psDate', fmtDate(ymd(addDays(parseYmd(viewWeek), DAYS.indexOf(d.day)))).replace(/, \d{4}$/, '')));
      th.style.background = tint(printColors.header, .82); th.style.color = '#12283c';
      tr0.append(th);
    });
    const thead = el('thead'); thead.append(tr0);
    const tbody = el('tbody');
    labels.forEach(l => {
      const color = shiftColor(labels, l);
      const tr = el('tr');
      const th = el('th', 'psShift', l); th.style.background = color; th.style.color = textOn(color);
      tr.append(th);
      days.forEach(d => {
        const td = el('td');
        td.style.background = tint(color, .85); td.style.borderTop = '3px solid ' + color;
        d.sessions.filter(s => (s.label || 'Shift') === l).forEach(s => {
          const box = el('div', 'psCell');
          if (s.time) box.append(el('div', 'psTime', s.time));
          if (s.lead) { const lead = el('div', 'psLead'); lead.append(el('span', null, 'Lead: '), el('strong', null, s.lead)); lead.style.color = printColors.lead; box.append(lead); }
          const ul = el('ul'); s.callers.forEach(c => ul.append(el('li', null, c))); box.append(ul);
          td.append(box);
        });
        if (!td.children.length) td.append(el('span', 'psEmpty', '—'));
        tr.append(td);
      });
      tbody.append(tr);
    });
    table.append(thead, tbody);
    sheet.replaceChildren(head, labels.length ? table : el('p', 'emptyNote', 'No shifts this week.'));
  }

  function openPrint(open) {
    $('printPanel').hidden = !open;
    $('wkPrint').setAttribute('aria-expanded', String(open));
    if (open) { renderPrintColors(); renderPrintSheet(); }
  }
  $('wkPrint').onclick = () => openPrint($('printPanel').hidden);
  $('printClose').onclick = () => openPrint(false);
  $('printReset').onclick = () => { printColors = { ...PRINT_DEFAULTS }; savePrintColors(); renderPrintColors(); renderPrintSheet(); };
  $('printGo').onclick = () => {
    renderPrintSheet();
    const page = el('style'); page.id = 'printPage'; page.textContent = '@page{size:landscape;margin:.35in}';
    document.head.append(page);
    document.body.classList.add('printSched');
    const done = () => { document.body.classList.remove('printSched'); page.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(() => { if (document.body.classList.contains('printSched') && !matchMedia('print').matches) done(); }, 1000);
  };
  $('wkPrev').onclick = () => { viewWeek = ymd(addDays(parseYmd(viewWeek), -7)); renderSchedule(); };
  $('wkNext').onclick = () => { viewWeek = ymd(addDays(parseYmd(viewWeek), 7)); renderSchedule(); };
  $('wkThis').onclick = () => { viewWeek = weekKey(new Date()); renderSchedule(); };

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
    if (c.firstAsk) out.push(['First ask', c.firstAsk]);
    if (c.secondAsk) out.push(['Second ask', c.secondAsk]);
    return out;
  }
  function metaRow(c) {
    const row = el('div', 'campMeta');
    metaItems(c).forEach(([k, v]) => { const m = el('div', 'metaItem'); m.append(el('span', 'metaKey', k), el('strong', null, v)); row.append(m); });
    return row;
  }
  function statusPill(c) { const st = campStatus(c); return st ? el('span', 'statusPill ' + st.cls, st.text) : null; }

  // Campaigns grouped by date: running now (ending soonest first), upcoming (starting soonest first),
  // no dates yet (as entered), then past (most recent first).
  const CAMP_GROUPS = [['now', 'Running now'], ['soon', 'Upcoming'], ['none', 'Dates not set yet'], ['past', 'Past campaigns']];
  function campGroups(list) {
    const t = ymd(new Date());
    const groupOf = c => {
      const st = campStatus(c); if (st) return st.cls;
      if (c.start) return c.start > t ? 'soon' : 'now';     // only a start date
      if (c.end) return c.end < t ? 'past' : 'now';         // only an end date
      return 'none';
    };
    const by = { now: [], soon: [], none: [], past: [] };
    list.forEach(c => by[groupOf(c)].push(c));
    by.now.sort((a, b) => (a.end || '9999').localeCompare(b.end || '9999'));
    by.soon.sort((a, b) => (a.start || '').localeCompare(b.start || ''));
    by.past.sort((a, b) => (b.end || b.start || '').localeCompare(a.end || a.start || ''));
    return CAMP_GROUPS.map(([key, title]) => ({ key, title, list: by[key] })).filter(g => g.list.length);
  }

  /* ---------- Campaign calendar: built from each campaign's start and end dates ---------- */
  const CAL_COLORS = ['#00a0df', '#e8697d', '#6cc24a', '#f0a830', '#9b6dd6', '#2bb5a8', '#d9534f', '#5b7fd6'];
  let calMonth = null;   // first day of the month shown, 'YYYY-MM-01'
  const goCamp = id => document.getElementById('camp-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  function renderCampCal(all) {
    const box = $('campCal');
    const dated = all.filter(c => c.start || c.end).map((c, i) => ({ c, from: c.start || c.end, to: c.end || c.start, color: CAL_COLORS[i % CAL_COLORS.length] }));
    box.hidden = !dated.length;
    if (!dated.length) return;
    const today = ymd(new Date());
    if (!calMonth) calMonth = today.slice(0, 8) + '01';
    const first = parseYmd(calMonth);
    const y = first.getFullYear(), m = first.getMonth();
    const start = addDays(first, -first.getDay());                    // Sunday on or before the 1st
    const nav = el('div', 'calHead');
    const prev = smallBtn('‹', '', () => { calMonth = ymd(new Date(y, m - 1, 1)); renderCampCal(all); }, 'Previous month');
    const next = smallBtn('›', '', () => { calMonth = ymd(new Date(y, m + 1, 1)); renderCampCal(all); }, 'Next month');
    const title = el('h2', null, first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
    const todayBtn = smallBtn('Today', 'calToday', () => { calMonth = today.slice(0, 8) + '01'; renderCampCal(all); });
    nav.append(el('span', 'calIcon', '📅'), title, el('span', 'calSpacer'), prev, todayBtn, next);
    const grid = el('div', 'calGrid'); grid.setAttribute('role', 'grid');
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach(d => grid.append(el('div', 'calDow', d)));
    const cells = Math.ceil((first.getDay() + new Date(y, m + 1, 0).getDate()) / 7) * 7;
    for (let i = 0; i < cells; i++) {
      const d = addDays(start, i), k = ymd(d);
      const cell = el('div', 'calDay' + (d.getMonth() !== m ? ' out' : '') + (k === today ? ' today' : ''));
      cell.append(el('span', 'calNum', String(d.getDate())));
      dated.filter(x => x.from <= k && k <= x.to).forEach(x => {
        const isStart = k === x.from, isEnd = k === x.to, weekStart = d.getDay() === 0 || d.getDate() === 1;
        const bar = el('button', 'calBar' + (isStart ? ' first' : '') + (isEnd ? ' last' : ''));
        bar.type = 'button'; bar.style.background = x.color;
        bar.title = (x.c.name || 'Campaign') + ': ' + fmtDate(x.from) + (x.to !== x.from ? ' – ' + fmtDate(x.to) : '');
        bar.textContent = isStart || weekStart ? (x.c.name || 'Campaign') : ' ';
        bar.onclick = () => goCamp(x.c.id);
        cell.append(bar);
      });
      grid.append(cell);
    }
    // Coming up: running now and next, soonest first.
    const upcoming = dated.filter(x => x.to >= today).sort((a, b) => a.from.localeCompare(b.from));
    const ul = el('ul', 'calUpcoming');
    upcoming.forEach(x => {
      const li = el('li'); const a = el('button', 'calItem'); a.type = 'button'; a.onclick = () => goCamp(x.c.id);
      const days = Math.round((parseYmd(x.from) - parseYmd(today)) / 864e5);
      a.append(el('span', 'calDot'), el('strong', null, x.c.name || 'Campaign'), el('span', 'hint', fmtDate(x.from) + (x.to !== x.from ? ' – ' + fmtDate(x.to) : '')),
        el('span', 'calWhen' + (x.from <= today ? ' now' : ''), x.from <= today ? 'Happening now' : days === 1 ? 'Starts tomorrow' : 'Starts in ' + days + ' days'));
      a.querySelector('.calDot').style.background = x.color;
      li.append(a); ul.append(li);
    });
    const side = el('div', 'calSide');
    side.append(el('h3', null, 'Coming Up'), upcoming.length ? ul : el('p', 'emptyNote', 'No upcoming campaigns yet.'));
    const body = el('div', 'calBody'); body.append(grid, side);
    box.replaceChildren(nav, body);
  }

  function renderCampaigns() {
    const groups = campGroups(data('campaigns').campaigns);
    const list = groups.flatMap(g => g.list);
    renderCampCal(data('campaigns').campaigns);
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
      if (c.overview) { any = true; card.append(el('h3', null, 'Overview'), richNode(c.overview, 'prose')); }
      if (c.audience) { any = true; card.append(el('h3', null, 'Who We’re Calling'), richNode(c.audience, 'prose')); }
      const links = c.links.filter(l => /^https:\/\//.test(l.url));
      if (links.length) {
        any = true;
        const row = el('div', 'campLinks');
        links.forEach(l => {
          let label = l.name.trim();
          if (!label) try { label = new URL(l.url).host.replace(/^www\./, ''); } catch (e) { label = 'Link'; }
          const a = el('a', 'control', label + ' ↗'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; row.append(a);
        });
        card.append(el('h3', null, 'Links'), row);
      }
      const funds = c.funds.filter(f => f.name || f.points);
      if (funds.length) {
        any = true;
        card.append(el('h3', null, 'Funds and Talking Points'));
        const grid = el('div', 'fundGrid');
        funds.forEach(f => {
          const box = el('div', 'fund');
          box.append(el('h4', null, f.name || 'Fund'));
          const pts = isRich(f.points) ? [f.points] : lines(f.points);
          if (pts.length) box.append(richNode(f.points, 'points', true));
          else box.append(el('p', 'emptyNote', 'Talking points coming soon.'));
          if (/^https:\/\//.test(f.url)) { const a = el('a', 'fundLink', 'Fund page ↗'); a.href = f.url; a.target = '_blank'; a.rel = 'noopener'; box.append(a); }
          grid.append(box);
        });
        card.append(grid);
      }
      if (!any) card.append(el('p', 'emptyNote', 'Details coming soon. Supervisors add them in Supervisor tools → Campaign info.'));
      return card;
    });
    if (!cards.length) cards.push(el('p', 'card emptyNote', 'No campaigns yet. Supervisors add them in Supervisor tools → Campaign info.'));
    // A heading for each group, when there's more than one kind.
    if (groups.length > 1) {
      let i = 0;
      groups.forEach(g => {
        const h = el('h2', 'campGroup ' + g.key, g.title);
        h.append(el('span', 'campGroupCount', String(g.list.length)));
        cards.splice(i, 0, h); i += g.list.length + 1;
      });
    }
    $('campList').replaceChildren(...cards);
    if (contentError) $('campList').prepend(setupNote());
  }

  /* ---------- Planned giving pages ---------- */
  // Text with the planned giving site's address turned into links.
  function linked(tag, cls, text, pg) {
    const e = el(tag, cls);
    let host = '';
    try { host = new URL(pg.siteUrl).host.replace(/^www\./, ''); } catch (err) { /* no link */ }
    const parts = host ? String(text).split(host) : [String(text)];
    parts.forEach((part, i) => {
      if (i) { const a = el('a', null, host); a.href = pg.siteUrl; a.target = '_blank'; a.rel = 'noopener'; e.append(a); }
      e.append(document.createTextNode(part));
    });
    return e;
  }
  function card(title, ...kids) { const c = el('div', 'card'); if (title) c.append(el('h2', null, title)); c.append(...kids.filter(Boolean)); return c; }

  function renderPlanned() {
    const pg = data('planned_giving');
    let host = 'the planned giving site';
    try { host = new URL(pg.siteUrl).host.replace(/^www\./, ''); } catch (err) { /* keep default */ }
    $('pgHeadLink').href = pg.siteUrl || '#';
    $('pgHeadLink').textContent = host;

    const info = [];
    if (pg.siteUrl) {
      const site = el('div', 'card pgSite');
      const txt = el('div'); txt.append(el('h2', null, 'USU’s Planned Giving Site'));
      if (pg.siteText) txt.append(linked('p', null, pg.siteText, pg));
      const a = el('a', 'control primary', 'Open ' + host + ' ↗'); a.href = pg.siteUrl; a.target = '_blank'; a.rel = 'noopener';
      site.append(txt, a);
      info.push(site);
    }
    if (pg.whatIs || pg.oneLiner) {
      const one = pg.oneLiner ? el('p') : null;
      if (one) one.append(el('strong', null, 'In one sentence for a call: '), document.createTextNode('“' + pg.oneLiner + '”'));
      info.push(card('What is planned giving?', pg.whatIs ? linked('p', 'prose', pg.whatIs, pg) : null, one));
    }
    const types = pg.types.filter(t => t.name || t.desc);
    if (types.length) {
      const grid = el('div', 'pgGrid');
      types.forEach(t => {
        const it = el('div', 'pgItem');
        it.append(el('h3', null, t.name));
        if (t.desc) it.append(linked('p', null, t.desc, pg));
        if (t.why) it.append(el('p', 'pgWhy', 'Why people like it: ' + t.why));
        grid.append(it);
      });
      info.push(card('Common ways people make a planned gift', pg.typesIntro ? linked('p', 'hint', pg.typesIntro, pg) : null, grid));
    }
    if (pg.alreadyIncluded) info.push(card('If they’ve already included USU', linked('p', 'prose', pg.alreadyIncluded, pg)));
    if (pg.dos.length || pg.donts.length) {
      const two = el('div', 'twoList');
      [['Do', pg.dos], ['Don’t', pg.donts]].forEach(([h, list]) => {
        const col = el('div'); col.append(el('h3', null, h));
        const ul = el('ul'); list.filter(Boolean).forEach(x => ul.append(linked('li', null, x, pg)));
        col.append(ul); two.append(col);
      });
      const c = card('Your role on the call', two); c.classList.add('pgRules');
      info.push(c);
    }
    $('pgInfo').replaceChildren(...info);

    const cues = [];
    cues.push(card('When to bring up planned giving', pg.cuesIntro ? linked('p', null, pg.cuesIntro, pg) : null));
    const list = el('div', 'cueList');
    pg.cues.filter(c => c.hear || c.say).forEach(c => {
      const row = el('div', 'cue');
      const hear = el('div', 'cueHear'); hear.append(el('span', 'cueLabel', 'You hear'), document.createTextNode(c.hear));
      const say = linked('div', 'cueSay', c.say, pg); say.prepend(el('span', 'cueLabel', 'You could say'));
      row.append(hear, say); list.append(row);
    });
    cues.push(list);
    const resp = pg.responses.filter(r => r.title || r.text);
    if (resp.length) {
      const grid = el('div', 'pgGrid');
      resp.forEach(r => { const it = el('div', 'pgItem'); it.append(el('h3', null, r.title), linked('p', null, r.text, pg)); grid.append(it); });
      cues.push(card('How they might respond', grid));
    }
    $('pgCues').replaceChildren(...cues);
  }

  /* ---------- Training binder (private PDF in storage) ---------- */
  const BINDER = { bucket: 'ace-files', path: 'training-binder.pdf' };
  async function openBinder(statusId) {
    const status = $(statusId);
    status.textContent = '';
    if (!db || !me) { status.textContent = 'Sign in to open the training binder.'; return; }
    // Open the tab now, while the click still counts, so pop-up blockers allow it.
    const w = window.open('', '_blank');
    if (w) { try { w.document.title = 'Training binder'; w.document.body.textContent = 'Opening the training binder…'; } catch (e) { /* cross-origin */ } }
    const { data: d, error } = await db.storage.from(BINDER.bucket).createSignedUrl(BINDER.path, 3600);
    if (error || !d || !d.signedUrl) {
      if (w) w.close();
      status.textContent = /not.?found|object/i.test(error && error.message || '')
        ? 'The training binder has not been uploaded yet.' : 'Could not open the training binder. ' + (error ? error.message : '');
      return;
    }
    if (w) w.location.href = d.signedUrl; else location.href = d.signedUrl;
  }
  async function uploadBinder() {
    const status = $('binderUpStatus');
    const file = $('binderFile').files[0];
    if (!file) { status.textContent = 'Choose a PDF first.'; return; }
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { status.textContent = 'That file is not a PDF.'; return; }
    if (file.size > 20 * 1024 * 1024) { status.textContent = 'That PDF is over 20 MB. Please make it smaller.'; return; }
    $('binderUp').disabled = true; status.textContent = 'Uploading…';
    const { error } = await db.storage.from(BINDER.bucket).upload(BINDER.path, file, { upsert: true, contentType: 'application/pdf', cacheControl: '60' });
    $('binderUp').disabled = false;
    if (error) { status.textContent = 'Upload failed: ' + error.message; return; }
    $('binderFile').value = '';
    status.textContent = 'Uploaded ' + file.name + '. Everyone now gets this version.';
  }
  $('binderView').onclick = () => openBinder('binderUpStatus');
  $('binderUp').onclick = uploadBinder;

  /* ---------- Training page (stored as "links") ---------- */
  function renderLinks() {
    const steps = data('links').steps.filter(s => s.title);
    const ol = el('ol', 'stepList');
    steps.forEach(s => {
      const li = el('li', 'card step');
      const body = el('div', 'stepBody');
      body.append(el('h2', null, s.title));
      if (s.text) body.append(el('p', 'prose', s.text));
      if (s.binder) {   // the training binder is a private PDF: the button gets a short-lived link to it
        const b = el('button', 'control primary', (s.button || 'Open training binder (PDF)') + ' ↗'); b.type = 'button';
        const st = el('p', 'binderStatus'); st.id = 'binderStatus'; st.setAttribute('role', 'status');
        b.onclick = () => openBinder('binderStatus');
        body.append(b, st);
      } else if (/^https:\/\//.test(s.url)) {
        const a = el('a', 'control primary', (s.button || 'Open') + ' ↗'); a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
        body.append(a);
      }
      if (s.note) { const n = el('p', 'stepNote'); n.append(el('strong', null, 'Note: '), document.createTextNode(s.note)); body.append(n); }
      li.append(body); ol.append(li);
    });
    $('stepList').replaceChildren(...(steps.length ? [ol] : []));
    const groups = new Map();
    data('links').links.filter(l => l.title && /^https:\/\//.test(l.url)).forEach(l => {
      const g = l.group.trim() || 'General';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(l);
    });
    const out = [];
    groups.forEach((list, g) => {
      const c = el('div', 'card'); c.append(el('h2', null, g));
      const grid = el('div', 'linkGrid');
      list.forEach(l => {
        const a = el('a', 'quick linkCard'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener';
        let host = ''; try { host = new URL(l.url).host.replace(/^www\./, ''); } catch (e) { /* no host */ }
        a.append(el('strong', null, l.title + ' ↗'));
        if (l.desc) a.append(el('span', null, l.desc));
        if (host) a.append(el('span', 'linkHost', host));
        grid.append(a);
      });
      c.append(grid); out.push(c);
    });
    if (!out.length && !steps.length) out.push(el('p', 'emptyNote', 'No training links yet.'));
    $('linkList').replaceChildren(...out);
  }

  /* ---------- Home page ---------- */
  function renderHome() {
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
    const first = window.aceMyFirstName ? window.aceMyFirstName() : (me?.name || '').split(' ')[0];
    $('homeTitle').textContent = hello + (first ? ', ' + first : '') + '!';
    $('homeDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    // "You're on the Afternoon shift today" when this person is on today's schedule.
    const myName = (me?.name || '').trim().toLowerCase(), myFirst = myName.split(' ')[0];
    const mine = !myName ? [] : (schedFor(weekKey(new Date())).days.find(d => d.day === todayName())?.sessions || []).filter(x =>
      [x.lead, ...x.callers].filter(Boolean).some(r => { const p = entry(r).person.toLowerCase(); return p === myName || p === myFirst; }));
    $('homeShift').textContent = mine.length ? 'You’re on the ' + mine.map(x => (x.label || 'Shift') + ' shift').join(' and the ') + ' today' + (mine.some(x => x.time) ? ' (' + mine.map(x => x.time).filter(Boolean).join(', ') + ').' : '.') : '';
    $('homeShift').hidden = !mine.length;

    const todayKey = ymd(new Date());
    const live = data('announcement').items
      .filter(a => (a.title || a.text) && (!a.until || a.until >= todayKey))
      .sort((a, b) => (b.pinned - a.pinned) || (b.posted || '').localeCompare(a.posted || ''));
    $('homeAnnounce').hidden = !live.length && !supervisor;
    if (!live.length) $('homeAnnounceList').replaceChildren(el('p', 'emptyNote', 'No announcements right now. Only supervisors see this card until you post one.'));
    else $('homeAnnounceList').replaceChildren(...live.map(a => {
      const post = el('article', 'annPost' + (a.pinned ? ' pinned' : ''));
      const head = el('div', 'annHead');
      head.append(el('h3', null, a.title || 'Announcement'));
      if (a.pinned) head.append(el('span', 'statusPill now', 'Pinned'));
      if (a.posted) head.append(el('span', 'annDate', fmtDate(a.posted.slice(0, 10))));
      post.append(head, richNode(a.text, 'prose'));
      if (a.from.trim()) post.append(el('p', 'annFrom', 'From ' + a.from.trim()));
      return post;
    }));

    const today = schedFor(weekKey(new Date())).days.find(d => d.day === todayName());
    const box = [];
    if (today && today.sessions.length) today.sessions.forEach(s => box.push(sessionCard(s, '', true)));
    else {
      box.push(el('p', 'emptyNote', 'No shifts scheduled today.'));
      for (let i = 1; i <= 14; i++) {
        const date = addDays(new Date(), i);
        const d = schedFor(weekKey(date)).days.find(x => x.day === DAYS[(date.getDay() + 6) % 7]);
        if (d.sessions.length) { box.push(el('p', 'nextShift', `Next shifts: ${i < 7 ? d.day : fmtDate(ymd(date))}, ${d.sessions.map(s => s.time || s.label).join(' and ')}.`)); break; }
      }
    }
    $('homeToday').replaceChildren(...box);

    const list = data('campaigns').campaigns;
    const t = ymd(new Date());
    let c = list.find(x => x.start && x.end && x.start <= t && t <= x.end);
    let label = c ? null : 'Coming Up';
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
      if (c.overview) out.push(richNode(c.overview, 'prose clamp'));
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

  /* ---------- Formatted text (bold, color, size, lists) ----------
     Stored as a small, cleaned-up subset of HTML. Older plain text still works.
     Everything is rebuilt element by element from an allow-list, so scripts,
     event handlers, images and non-https links never reach the page. */
  const RICH_TAG = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', BR: 'br', P: 'p', DIV: 'div', UL: 'ul', OL: 'ol', LI: 'li', SPAN: 'span', FONT: 'span', A: 'a' };
  const RICH_DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH', 'NOSCRIPT', 'TITLE', 'META', 'LINK', 'HEAD', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'FORM', 'FRAME', 'FRAMESET']);
  const RICH_SIZES = { small: 'small', medium: '', large: 'large', 'x-large': 'x-large', 'xx-large': 'xx-large' };
  const FONT_SIZES = { 1: 'small', 2: 'small', 3: '', 4: 'large', 5: 'x-large', 6: 'xx-large', 7: 'xx-large' };
  const RICH_RE = /<\/?(b|i|u|strong|em|br|p|div|ul|ol|li|span|font|a)\b[^>]*>/i;
  const isRich = v => typeof v === 'string' && RICH_RE.test(v);
  const safeColor = c => { c = String(c || '').trim(); return /^#[0-9a-f]{3,8}$/i.test(c) || /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]+\s*)?\)$/i.test(c) ? c : ''; };
  function richClean(src, dst) {
    src.childNodes.forEach(n => {
      if (n.nodeType === 3) { dst.append(document.createTextNode(n.nodeValue)); return; }
      if (n.nodeType !== 1 || RICH_DROP.has(n.tagName)) return;
      const tag = RICH_TAG[n.tagName];
      if (!tag) { richClean(n, dst); return; }   // unknown wrapper: keep its text
      const e = document.createElement(tag);
      if (tag === 'a') {
        const href = n.getAttribute('href') || '';
        if (!/^https:\/\//i.test(href)) { richClean(n, dst); return; }
        e.href = href; e.target = '_blank'; e.rel = 'noopener';
      }
      const st = n.style || {};
      const color = safeColor(st.color || (n.tagName === 'FONT' ? n.getAttribute('color') : ''));
      if (color) e.style.color = color;
      const size = n.tagName === 'FONT' && n.getAttribute('size') ? FONT_SIZES[n.getAttribute('size')] : RICH_SIZES[String(st.fontSize || '').trim()];
      if (size) e.style.fontSize = size;
      if (tag === 'span' || tag === 'div' || tag === 'p') {
        if (/^(bold|[6-9]00)$/.test(st.fontWeight || '')) e.style.fontWeight = 'bold';
        if (st.fontStyle === 'italic') e.style.fontStyle = 'italic';
        if (/underline/.test(st.textDecoration || st.textDecorationLine || '')) e.style.textDecoration = 'underline';
      }
      richClean(n, e);
      if (tag === 'span' && !e.getAttribute('style')) { dst.append(...e.childNodes); return; }
      dst.append(e);
    });
    return dst;
  }
  // Plain text to nodes: lines starting with •, - or * become a bulleted list; asList makes every line a bullet.
  function plainNodes(text, asList, dst) {
    const rows = String(text || '').split('\n');
    let ul = null;
    rows.forEach((line, i) => {
      const bullet = asList ? line.trim() : (/^\s*[•*-]\s+/.test(line) ? line : '');
      if (bullet) {
        if (!ul) { ul = document.createElement('ul'); dst.append(ul); }
        ul.append(el('li', null, bullet.replace(/^\s*[-•*]\s*/, '').trim()));
        return;
      }
      if (asList) return;
      ul = null;
      dst.append(document.createTextNode(line));
      if (i < rows.length - 1 && !/^\s*[•*-]\s+/.test(rows[i + 1] || '')) dst.append(document.createElement('br'));
    });
    return dst;
  }
  // Text saved by an earlier version could hold escape codes such as &amp; or &nbsp; as plain text,
  // sometimes doubled (&amp;amp;). Turn them back into the characters they stand for.
  const ENT_RE = /&(amp|nbsp|lt|gt|quot|#39|#x27|apos);/;
  function unescapePlain(v) {
    let s = String(v || '');
    for (let i = 0; i < 5 && ENT_RE.test(s); i++) s = s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&(#39|#x27|apos);/g, "'").replace(/&amp;/g, '&');
    return s;
  }
  function richNode(value, cls, asList) {
    const box = el('div', 'rich ' + (cls || ''));
    if (isRich(value)) richClean(new DOMParser().parseFromString(value, 'text/html').body, box);
    else plainNodes(unescapePlain(value), asList, box);
    return box;
  }
  // Formatted text is saved as cleaned HTML. Text with no formatting at all is saved as plain text,
  // so characters like & stay as they are instead of becoming &amp;.
  function richSerialize(node) {
    const tmp = richClean(node, document.createElement('div'));
    if (!tmp.textContent.trim()) return '';
    if (!tmp.querySelector('*')) return tmp.textContent.replace(/\u00a0/g, ' ').trim();
    return tmp.innerHTML;
  }
  // An editing box with a toolbar. onInput receives the cleaned HTML ('' when empty).
  function richField(label, value, onInput, opts = {}) {
    const wrap = el('div', 'richField ' + (opts.cls || ''));
    const id = 'pf_' + newId();
    const lab = el('label', null, label); lab.id = id + '_l';
    const area = el('div', 'rtArea');
    area.contentEditable = 'true'; area.id = id;
    area.setAttribute('role', 'textbox'); area.setAttribute('aria-multiline', 'true'); area.setAttribute('aria-labelledby', lab.id);
    if (opts.rows) area.style.minHeight = (opts.rows * 1.55 + 1.4) + 'em';
    area.append(...richNode(value, '', opts.asList).childNodes);
    // Remember the last selection inside this box, however it was made (mouse, keyboard, touch),
    // so toolbar buttons act on it even after the click moves focus.
    let saved = null;
    const inArea = n => !!n && area.contains(n);
    const keep = () => {
      if (!area.isConnected && saved) { document.removeEventListener('selectionchange', keep); return; }
      const s = getSelection();
      if (s.rangeCount && inArea(s.anchorNode) && inArea(s.focusNode)) saved = s.getRangeAt(0).cloneRange();
    };
    document.addEventListener('selectionchange', keep);
    const back = () => {
      const s = getSelection();
      if (document.activeElement === area && s.rangeCount && inArea(s.anchorNode)) return;
      area.focus();
      const r = saved && inArea(saved.startContainer) && inArea(saved.endContainer) ? saved : (() => { const x = document.createRange(); x.selectNodeContents(area); x.collapse(false); return x; })();
      s.removeAllRanges(); s.addRange(r);
    };
    const changed = () => onInput(richSerialize(area));
    const listAt = () => { let n = getSelection().anchorNode; while (n && n !== area) { if (n.nodeName === 'UL' || n.nodeName === 'OL') return n.nodeName; n = n.parentNode; } return ''; };
    // Backup for browsers where the built-in list command does nothing: put the selected lines in a list ourselves.
    const manualList = tag => {
      const s = getSelection(); if (!s.rangeCount) return;
      const r = s.getRangeAt(0);
      const tmp = el('div'); tmp.style.cssText = 'position:absolute;left:-9999px;top:0;white-space:pre-wrap';
      tmp.append(r.extractContents()); document.body.append(tmp);
      const rows = tmp.innerText.split('\n').map(x => x.trim()).filter(Boolean); tmp.remove();
      const list = document.createElement(tag.toLowerCase());
      (rows.length ? rows : ['']).forEach(t => { const li = document.createElement('li'); if (t) li.textContent = t; else li.append(document.createElement('br')); list.append(li); });
      r.insertNode(list);
      const end = document.createRange(); end.selectNodeContents(list.lastChild); end.collapse(false); s.removeAllRanges(); s.addRange(end);
    };
    const run = (cmd, arg) => {
      back();
      document.execCommand('styleWithCSS', false, false);
      const want = cmd === 'insertUnorderedList' ? 'UL' : cmd === 'insertOrderedList' ? 'OL' : '';
      const before = want ? listAt() : '';
      // Edge and Chrome jump the cursor to the start of the line when making a list; put it back.
      // Count characters from the start of the box, since the browser may replace the text nodes.
      const s0 = getSelection();
      let caret = -1;
      if (want && s0.isCollapsed && s0.rangeCount) { const r = document.createRange(); r.setStart(area, 0); r.setEnd(s0.anchorNode, s0.anchorOffset); caret = r.toString().length; }
      document.execCommand(cmd, false, arg);
      if (want && before !== want && listAt() !== want) manualList(want);
      else if (caret >= 0) {
        const walk = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
        let left = caret, t = null, last = null;
        while ((t = walk.nextNode())) { last = t; if (left <= t.length) break; left -= t.length; }
        const r = document.createRange();
        if (t) r.setStart(t, left); else if (last) r.setStart(last, last.length); else r.setStart(area, 0);
        r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }
      keep(); changed();
    };
    area.addEventListener('input', e => {
      // Typing "- " or "* " at the start of a line starts a bulleted list.
      if (e.inputType === 'insertText' && e.data === ' ' && !listAt()) {
        const s = getSelection(); const n = s.anchorNode;
        if (n && n.nodeType === 3 && /^\s*[-*•][ \u00a0]$/.test(n.data.slice(0, s.anchorOffset)) && (!n.previousSibling || n.previousSibling.nodeName === 'BR')) {
          const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, s.anchorOffset); s.removeAllRanges(); s.addRange(r);
          document.execCommand('delete');
          run('insertUnorderedList');
          return;
        }
      }
      changed();
    });
    area.addEventListener('paste', e => {
      e.preventDefault();
      const html = e.clipboardData.getData('text/html');
      const box = html ? richClean(new DOMParser().parseFromString(html, 'text/html').body, document.createElement('div')) : plainNodes(e.clipboardData.getData('text/plain'), false, document.createElement('div'));
      document.execCommand('insertHTML', false, box.innerHTML);
    });
    const bar = el('div', 'rtBar'); bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', label + ' formatting');
    const btn = (html, title, cmd, arg) => {
      const b = el('button', 'rtBtn'); b.type = 'button'; b.innerHTML = html; b.title = title; b.setAttribute('aria-label', title);
      b.addEventListener('mousedown', e => e.preventDefault());
      b.onclick = () => run(cmd, arg); return b;
    };
    const size = el('select', 'rtSize'); size.title = 'Text size'; size.setAttribute('aria-label', 'Text size');
    [['', 'Size'], ['2', 'Small'], ['3', 'Normal'], ['4', 'Large'], ['5', 'Extra large'], ['6', 'Huge']].forEach(([v, t]) => { const o = el('option', null, t); o.value = v; size.append(o); });
    size.onchange = () => { if (size.value) run('fontSize', size.value); size.value = ''; };
    const colorWrap = el('span', 'rtColors');
    ['#193043', '#00a0df', '#0f6e3a', '#a3362b', '#c26a00', '#6b3fa0'].forEach(c => {
      const b = el('button', 'rtSwatch'); b.type = 'button'; b.style.background = c; b.title = 'Text color ' + c; b.setAttribute('aria-label', 'Text color ' + c);
      b.addEventListener('mousedown', e => e.preventDefault()); b.onclick = () => run('foreColor', c); colorWrap.append(b);
    });
    const pick = el('input', 'rtPick'); pick.type = 'color'; pick.value = '#00a0df'; pick.title = 'Pick any color'; pick.setAttribute('aria-label', 'Pick any text color');
    pick.addEventListener('mousedown', keep); pick.oninput = () => run('foreColor', pick.value);
    colorWrap.append(pick);
    bar.append(btn('<b>B</b>', 'Bold', 'bold'), btn('<i>I</i>', 'Italic', 'italic'), btn('<u>U</u>', 'Underline', 'underline'),
      size, colorWrap, btn('•&nbsp;List', 'Bulleted list', 'insertUnorderedList'), btn('1.&nbsp;List', 'Numbered list', 'insertOrderedList'),
      btn('Clear', 'Remove formatting from the selected text', 'removeFormat'));
    wrap.append(lab, bar, area);
    return wrap;
  }

  function smallBtn(text, cls, onClick, label) {
    const b = el('button', 'control ' + (cls || ''), text); b.type = 'button'; b.onclick = onClick;
    if (label) { b.setAttribute('aria-label', label); b.title = label; }
    return b;
  }

  let editWeek = 'regular';  // which schedule the editor shows: 'regular' or a Monday date

  // Approved time off (this week onward), so the editor can remind the supervisor who asked off.
  let edOff = null;
  async function loadEdOff() {
    if (!supervisor || !db) return;
    const [{ data, error }, { data: staff }] = await Promise.all([
      db.from('ace_time_off').select('user_id,start_date,end_date,shift').eq('status', 'approved').gte('end_date', weekKey(new Date())).order('start_date'),
      db.from('ace_staff').select('user_id,name,email')]);
    if (error) return;
    const names = new Map((staff || []).map(p => [p.user_id, (p.name || '').trim() || (p.email || '').split('@')[0]]));
    const firstCount = new Map();
    names.forEach(n => { const f = n.split(' ')[0].toLowerCase(); if (f) firstCount.set(f, (firstCount.get(f) || 0) + 1); });
    edOff = (data || []).map(r => ({ ...r, name: names.get(r.user_id) || 'Someone' }));
    edOff.firstCount = firstCount;
    if (!dirtyKeys.has('schedule')) renderScheduleEditor(); else renderEdOff();
  }
  // Time off that covers this person (full name, or a first name only one person has) on this date and shift.
  function edOffFor(person, date, label) {
    const p = String(person || '').trim().toLowerCase();
    if (!edOff || !p) return null;
    return edOff.find(t => {
      const n = t.name.toLowerCase();
      const same = n === p || (!p.includes(' ') && n.split(' ')[0] === p && edOff.firstCount.get(p) === 1);
      return same && t.start_date <= date && date <= t.end_date && (!t.shift || shiftPart(t.shift) === shiftPart(label));
    }) || null;
  }
  function renderEdOff() {
    const box = $('schedTimeOff');
    if (!edOff) { box.hidden = true; return; }
    const regular = editWeek === 'regular';
    const end = regular ? '9999-12-31' : ymd(addDays(parseYmd(editWeek), 6));
    const list = edOff.filter(t => regular || (t.start_date <= end && t.end_date >= editWeek));
    box.hidden = false;
    const title = regular ? 'Upcoming approved time off' : 'Approved time off this week';
    const items = list.map(t => {
      const li = el('li');
      li.append(el('strong', null, t.name), document.createTextNode(' · ' + toWhen(t)));
      if (regular) {
        const wk = weekKey(parseYmd(t.start_date) < new Date() ? new Date() : parseYmd(t.start_date));
        li.append(document.createTextNode(' '), smallBtn(drafts.schedule?.weeks?.[wk] ? 'Open that week' : 'Plan that week', '', () => {
          $('schedNewWeek').value = wk; $('schedAddWeek').onclick();
        }));
      }
      return li;
    });
    box.replaceChildren(el('h3', null, '🗓 ' + title),
      list.length ? el('ul') : el('p', 'hint', regular ? 'No one has approved time off coming up.' : 'No one has approved time off this week.'));
    if (list.length) {
      box.querySelector('ul').append(...items);
      box.append(el('p', 'hint', regular
        ? 'The regular schedule doesn’t change for time off. Plan those weeks to cover the shifts.'
        : 'Shifts below that include someone with time off are flagged.'));
    }
  }

  // Everyone's availability for the schedule editor: portal answers win over spreadsheet rows for the same person.
  let edAvail = null;
  let edFlags = null;   // open unwanted-shift flags, for the schedule editor
  async function loadEdFlags() {
    if (!supervisor || !db) return;
    const [{ data: rows, error }, { data: staff }] = await Promise.all([
      db.from('ace_shift_flags').select('id,user_id,day,shift,label,note,created_at').is('resolved_at', null).order('created_at'),
      db.from('ace_staff').select('user_id,name,email')]);
    if (error) return;
    const names = new Map((staff || []).map(p => [p.user_id, (p.name || '').trim() || (p.email || '').split('@')[0]]));
    const firstCount = new Map();
    names.forEach(n => { const f = n.split(' ')[0].toLowerCase(); if (f) firstCount.set(f, (firstCount.get(f) || 0) + 1); });
    edFlags = (rows || []).map(r => ({ ...r, name: names.get(r.user_id) || 'Someone' }));
    edFlags.firstCount = firstCount;
    if (!dirtyKeys.has('schedule')) renderScheduleEditor();
  }
  function edFlagFor(person, day, label) {
    const p = String(person || '').trim().toLowerCase();
    if (!edFlags || !p) return null;
    return edFlags.find(f => {
      const n = f.name.toLowerCase();
      return (n === p || (!p.includes(' ') && n.split(' ')[0] === p && edFlags.firstCount.get(p) === 1)) && f.day === day && f.shift === shiftPart(label);
    }) || null;
  }
  async function loadAvailAll() {
    if (!supervisor || !db) return null;
    const [{ data: rows }, { data: staff }, { data: sheet }] = await Promise.all([
      db.from('ace_availability').select('user_id,slots,notes,updated_at'),
      db.from('ace_staff').select('user_id,name,email,role'),
      db.from('ace_availability_sheet').select('*').order('name')]);
    const people = new Map((staff || []).map(p => [p.user_id, p]));
    const nameOf = id => { const p = people.get(id); return (p?.name || '').trim() || (p?.email || '').split('@')[0] || 'Someone'; };
    const list = (rows || []).map(r => ({ name: nameOf(r.user_id), user_id: r.user_id, slots: r.slots || [], notes: r.notes || '', hours: '', updated_at: r.updated_at, source: 'portal' }));
    const same = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); return a === b || a.split(' ')[0] === b || b.split(' ')[0] === a; };
    for (const r of sheet || []) {
      if (list.some(x => x.source === 'portal' && same(x.name, r.name))) continue;
      list.push({ name: r.name.trim(), id: r.id, slots: r.slots || [], notes: r.notes || '', hours: r.hours || '', start_date: r.start_date, updated_at: r.updated_at, source: 'sheet', from: r.source });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    const firstCount = new Map();
    list.forEach(x => { const f = x.name.split(' ')[0].toLowerCase(); firstCount.set(f, (firstCount.get(f) || 0) + 1); });
    // The name to write on the schedule: first name when only one person has it (the schedule uses first names).
    list.forEach(x => { const f = x.name.split(' ')[0]; x.short = firstCount.get(f.toLowerCase()) === 1 ? f : x.name; });
    list.match = person => {
      const p = String(person || '').trim().toLowerCase();
      return p ? list.find(x => x.name.toLowerCase() === p || x.short.toLowerCase() === p) || null : null;
    };
    list.staff = staff || [];
    return list;
  }
  async function loadEdAvail() {
    edAvail = await loadAvailAll();
    if (!dirtyKeys.has('schedule')) renderScheduleEditor(); else renderAvailFit();
  }
  const hasSlot = (x, day, s) => x.slots.some(k => { const [d, l] = k.split('|'); return d === day && shiftPart(l) === shiftPart(s.label || 'Shift'); });
  // Hours each person would get from the schedule being edited, next to the hours they asked for.
  function renderAvailFit() {
    const box = $('schedAvailFit');
    const d = drafts.schedule && (editWeek === 'regular' ? drafts.schedule : drafts.schedule.weeks[editWeek]);
    if (!edAvail || !edAvail.length || !d) { box.hidden = true; return; }
    const by = shiftsByPerson(d);
    const sched = new Map();
    by.forEach((list, person) => { const x = edAvail.match(person); if (x) sched.set(x, (sched.get(x) || 0) + list.reduce((a, y) => a + y.hours, 0)); });
    const t = el('table', 'fitTable');
    const hr = el('tr'); ['Person', 'Hours scheduled', 'Hours they want', 'Shifts they can work'].forEach(h => hr.append(el('th', null, h)));
    const head = el('thead'); head.append(hr); const body = el('tbody');
    edAvail.forEach(x => {
      const h = sched.get(x) || 0;
      const want = String(x.hours || '').match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
      const lo = want.length ? want[0] : null, hi = want.length ? want[want.length - 1] : null;
      const state = lo == null ? '' : h < lo ? 'under' : /\+/.test(x.hours) || h <= hi + 0.01 ? 'ok' : 'over';
      const tr = el('tr', state);
      tr.append(el('td', null, x.name), el('td', 'num', fmtHours(h) + (state === 'under' ? ' ↓' : state === 'over' ? ' ↑' : state === 'ok' ? ' ✓' : '')), el('td', null, x.hours || '—'), el('td', 'num', String(x.slots.length)));
      body.append(tr);
    });
    t.append(head, body);
    box.hidden = false;
    box.replaceChildren(el('h3', null, '⏱ Hours vs. Availability'),
      el('p', 'hint', 'From the availability questionnaire and the check-in form. ✓ in their range, ↓ fewer hours than they asked for, ↑ more. Each shift below suggests who is free.'),
      (() => { const w = el('div', 'avWrap'); w.append(t); return w; })());
  }

  /* ---------- Drag and drop scheduling ---------- */
  // Drag people from the People bar (or from another shift) onto a shift. Before placing someone, the editor
  // checks approved time off (planned weeks only), their availability and the shift size, and asks before
  // going ahead, so a supervisor can always override.
  let schedDrag = null;
  const schedExtra = new Set();   // names typed into the People bar this session          // { text, src: { s, role, i } | null } while dragging
  const samePerson = (a, b) => entry(a).person.toLowerCase() === entry(b).person.toLowerCase();
  function placeWarnings(text, day, s, date, already) {
    const person = entry(text).person, out = [];
    const x = edAvail && edAvail.length ? edAvail.match(person) : null;
    const off = date && (edOffFor(person, date, s.label) || (x && (edOffFor(x.name, date, s.label) || edOffFor(x.short, date, s.label))));
    if (off) out.push({ kind: 'off', text: person + ' has approved time off on ' + day.day + ' ' + fmtDate(date) + (off.shift ? ' (' + off.shift + ')' : '') + '.' });
    const fl = edFlagFor(person, day.day, s.label) || (x && (edFlagFor(x.name, day.day, s.label) || edFlagFor(x.short, day.day, s.label)));
    if (fl) out.push({ kind: 'flag', text: person + ' flagged ' + day.day + ' ' + (s.label || 'this shift').toLowerCase() + ' as a shift they keep getting but don’t want' + (fl.note ? ': “' + fl.note + '”' : '.') });
    if (x && !hasSlot(x, day.day, s)) out.push({ kind: 'unlisted', text: person + ' didn’t list ' + day.day + ' ' + (s.label || 'this shift').toLowerCase() + ' as a time they’re available.' });
    if (!already && shiftSize(s) >= MAX_PER_SHIFT) out.push({ kind: 'full', text: 'This shift already has ' + MAX_PER_SHIFT + ' people (the most allowed, including the lead).' });
    return out;
  }
  let schedMsgText = '';
  const schedMsg = t => { schedMsgText = t; const m = $('schedDragMsg'); if (m) m.textContent = t; };
  // Put someone on a shift as the lead or a caller (moving them if they came from another spot).
  function placeOnShift(text, day, s, date, role, src) {
    text = String(text || '').trim(); if (!text) return false;
    if (src && src.s === s && src.role === role) return false;
    const already = [s.lead, ...s.callers].filter(Boolean).some(x => samePerson(x, text));
    const promote = role === 'lead' && already && !(s.lead && samePerson(s.lead, text));   // a caller on this shift becomes its lead
    if (already && !(src && src.s === s) && !promote) { schedMsg(entry(text).person + ' is already on ' + day.day + ' ' + (s.label || 'this shift') + '.'); return false; }
    const warns = placeWarnings(text, day, s, date, already);
    if (warns.length && !confirm(warns.map(w => '⚠ ' + w.text).join('\n') + '\n\nSchedule ' + entry(text).person + ' on ' + day.day + ' ' + (s.label || 'this shift') + ' anyway?')) { schedMsg('Not scheduled.'); return false; }
    if (src) { if (src.role === 'lead') src.s.lead = ''; else src.s.callers.splice(src.i, 1); }
    if (role === 'lead') {
      if (s.lead && !samePerson(s.lead, text)) schedMsg(entry(s.lead).person + ' is no longer the lead on ' + day.day + ' ' + (s.label || 'this shift') + '.');
      s.callers = s.callers.filter(x => !samePerson(x, text));
      s.lead = text;
    } else s.callers.push(text);
    if (!warns.length) schedMsg(entry(text).person + ' added to ' + day.day + ' ' + (s.label || 'this shift') + (role === 'lead' ? ' as the lead.' : '.'));
    else schedMsg(entry(text).person + ' added to ' + day.day + ' ' + (s.label || 'this shift') + ' (you overrode a warning).');
    return true;
  }
  // Everyone who can be dragged: people with availability, staff, and names already on this schedule.
  function schedRoster(d) {
    const out = new Map();
    const add = (short, full, info) => { const k = short.toLowerCase(); if (short && !out.has(k)) out.set(k, { short, full: full || short, ...info }); };
    (edAvail || []).forEach(x => add(x.short, x.name, { avail: x }));
    const staff = (edAvail && edAvail.staff) || [];
    const firsts = new Map();
    staff.forEach(p => { const f = ((p.name || '').trim().split(' ')[0] || '').toLowerCase(); if (f) firsts.set(f, (firsts.get(f) || 0) + 1); });
    staff.filter(p => p.role !== 'supervisor').forEach(p => {
      const full = (p.name || '').trim() || (p.email || '').split('@')[0]; const f = full.split(' ')[0];
      if (![...out.values()].some(v => v.full.toLowerCase() === full.toLowerCase())) add(firsts.get(f.toLowerCase()) === 1 ? f : full, full, { role: p.role });
    });
    d.days.forEach(day => day.sessions.forEach(s => [s.lead, ...s.callers].filter(Boolean).forEach(x => {
      const n = entry(x).person; if (![...out.values()].some(v => v.short.toLowerCase() === n.toLowerCase() || v.full.toLowerCase() === n.toLowerCase())) add(n, n, {});
    })));
    return [...out.values()].sort((a, b) => a.short.localeCompare(b.short));
  }

  function renderScheduleEditor() {
    const all = drafts.schedule; if (!all) return;
    const dirtyNow = () => markDirtyKey('schedule');
    if (editWeek !== 'regular' && !all.weeks[editWeek]) editWeek = 'regular';
    const thisWeek = weekKey(new Date());
    const keys = Object.keys(all.weeks).sort();
    $('schedWhich').replaceChildren(new Option('Regular weekly schedule', 'regular'),
      ...keys.map(k => new Option('Week of ' + weekRange(k) + (k < thisWeek ? ' (past)' : k === thisWeek ? ' (this week)' : ''), k)));
    $('schedWhich').value = editWeek;
    const regular = editWeek === 'regular';
    const d = regular ? all : all.weeks[editWeek];
    $('schedWeekBar').hidden = regular;
    $('schedWhichHint').textContent = regular ? '' : 'You’re editing the plan for the week of ' + weekRange(editWeek) + '. It replaces the regular schedule for that week only.';
    $('schedTitleWrap').hidden = true;   // the Schedule page title is always "Schedule"
    $('schedNoteLabel').textContent = regular ? 'Note under the title' : 'Note for this week (optional)';
    $('schedTitleIn').value = all.title; $('schedTitleIn').oninput = () => { all.title = $('schedTitleIn').value; dirtyNow(); };
    $('schedNoteIn').value = d.note; $('schedNoteIn').oninput = () => { d.note = $('schedNoteIn').value; dirtyNow(); };
    $('schedReminderWrap').hidden = !regular;
    $('schedReminderIn').value = all.reminder; $('schedReminderIn').oninput = () => { all.reminder = $('schedReminderIn').value; dirtyNow(); };
    renderEdOff();
    renderAvailFit();
    const rows = [];   // every shift row, so a drag can show where someone fits
    const fitAll = text => rows.forEach(r => r.fit(text));
    {
      const bar = $('schedPeople'), by = shiftsByPerson(d);
      const hoursFor = v => { let h = 0; by.forEach((list, n) => { if (n.toLowerCase() === v.short.toLowerCase() || n.toLowerCase() === v.full.toLowerCase()) h += list.reduce((a, y) => a + y.hours, 0); }); return h; };
      const chips = el('div', 'dragPool');
      schedRoster(d).forEach(v => {
        const c = el('span', 'dragChip pool');
        c.draggable = true; c.tabIndex = 0;
        const hrs = hoursFor(v);
        c.append(el('span', null, v.short), el('small', null, hrs ? fmtHours(hrs) : '0 hrs'));
        c.title = v.full + (v.avail?.hours ? ' · wants ' + v.avail.hours + ' hrs' : '') + (v.avail ? '' : ' · no availability on file') + ' · drag onto a shift';
        c.addEventListener('dragstart', e => { schedDrag = { text: v.short, src: null }; e.dataTransfer.setData('text/plain', v.short); e.dataTransfer.effectAllowed = 'copyMove'; fitAll(v.short); document.body.classList.add('dragging'); });
        c.addEventListener('dragend', () => { schedDrag = null; fitAll(null); document.body.classList.remove('dragging'); });
        chips.append(c);
      });
      // dropping a shift's chip back here takes them off that shift
      bar.ondragover = e => { if (schedDrag && schedDrag.src) { e.preventDefault(); bar.classList.add('dropHere'); } };
      bar.ondragleave = () => bar.classList.remove('dropHere');
      bar.ondrop = e => {
        e.preventDefault(); bar.classList.remove('dropHere');
        const g = schedDrag; if (!g || !g.src) return;
        if (g.src.role === 'lead') g.src.s.lead = ''; else g.src.s.callers.splice(g.src.i, 1);
        schedMsg(entry(g.text).person + ' taken off that shift.'); dirtyNow(); renderScheduleEditor();
      };
      const other = el('form', 'inlineRow dragOther');
      const oi = el('input'); oi.placeholder = 'Someone not listed? Type a name'; oi.setAttribute('aria-label', 'Add someone who isn’t listed');
      const ob = el('button', 'control', 'Add to list'); ob.type = 'submit';
      other.append(oi, ob);
      other.onsubmit = e => { e.preventDefault(); const n = oi.value.trim(); if (!n) return; schedExtra.add(n); renderScheduleEditor(); };
      schedExtra.forEach(n => { if (![...chips.children].some(c => c.firstChild.textContent.toLowerCase() === n.toLowerCase())) {
        const c = el('span', 'dragChip pool'); c.draggable = true; c.append(el('span', null, n), el('small', null, '0 hrs')); c.title = n + ' · drag onto a shift';
        c.addEventListener('dragstart', e => { schedDrag = { text: n, src: null }; e.dataTransfer.setData('text/plain', n); fitAll(n); document.body.classList.add('dragging'); });
        c.addEventListener('dragend', () => { schedDrag = null; fitAll(null); document.body.classList.remove('dragging'); });
        chips.append(c);
      } });
      const msg = el('p', 'pubStatus', schedMsgText); msg.id = 'schedDragMsg'; msg.setAttribute('role', 'status');
      bar.replaceChildren(el('h3', null, 'People'),
        el('p', 'hint', 'Drag a name onto a shift’s Lead or Callers box. While you drag, shifts turn green if they’re available, yellow if they didn’t list that time or flagged it as a shift they don’t want, and red if they have approved time off. You’ll be asked before anyone is scheduled against a warning, so you can still schedule them. Drag a name from a shift back here to take them off. The hours next to each name are what they’re scheduled for.'),
        chips, other, msg);
    }
    $('schedDays').replaceChildren(...d.days.map(day => {
      const card = el('div', 'card dayEdit');
      const date = regular ? '' : ymd(addDays(parseYmd(editWeek), DAYS.indexOf(day.day)));
      card.append(el('h3', null, day.day));
      day.sessions.forEach((s, i) => {
        const row = el('div', 'sessionEdit dnd');
        const cap = el('p', 'capNote'); cap.setAttribute('aria-live', 'polite');
        const offNote = el('p', 'offNote'); offNote.setAttribute('aria-live', 'polite');
        const flagNote = el('p', 'flagNote'); flagNote.setAttribute('aria-live', 'polite');
        const availNote = el('div', 'availNote');
        const showCap = () => {
          const n = shiftSize(s);
          cap.textContent = n + ' of ' + MAX_PER_SHIFT + ' people, including the lead' + (n > MAX_PER_SHIFT ? ': too many, remove ' + (n - MAX_PER_SHIFT) + ' before publishing.' : n === MAX_PER_SHIFT ? ' (full).' : '.');
          cap.classList.toggle('over', n > MAX_PER_SHIFT);
          const off = date ? [s.lead, ...s.callers].filter(Boolean).map(x => entry(x).person).filter(p => edOffFor(p, date, s.label)) : [];
          offNote.textContent = off.length ? '⚠ ' + (off.length === 1 ? off[0] + ' has' : off.slice(0, -1).join(', ') + ' and ' + off[off.length - 1] + ' have') + ' approved time off for this shift.' : '';
          offNote.hidden = !off.length;
          const flagged = [s.lead, ...s.callers].filter(Boolean).map(x => entry(x).person).map(n => [n, edFlagFor(n, day.day, s.label) || (edAvail && edAvail.match && (m => m && (edFlagFor(m.name, day.day, s.label)))(edAvail.match(n)))]).filter(([, f]) => f);
          flagNote.replaceChildren(...flagged.map(([n, f]) => el('span', null, '⚑ ' + n + ' flagged this as a shift they keep getting but don’t want' + (f.note ? ': “' + f.note + '”' : '.'))));
          flagNote.hidden = !flagged.length;
          availNote.replaceChildren();
          if (edAvail && edAvail.length) {
            const on = [s.lead, ...s.callers].filter(Boolean).map(x => edAvail.match(entry(x).person)).filter(Boolean);
            const free = edAvail.filter(x => hasSlot(x, day.day, s) && !on.includes(x) && !(date && edOffFor(x.name, date, s.label)) && !(date && edOffFor(x.short, date, s.label)));
            const notListed = on.filter(x => !hasSlot(x, day.day, s)).map(x => x.short);
            const full = shiftSize(s) >= MAX_PER_SHIFT;
            availNote.append(el('span', 'availLbl', full ? (free.length ? 'Shift is full. Also available: ' + free.map(x => x.short).join(', ') : 'Shift is full.') : free.length ? 'Available:' : 'No one else listed this shift as available.'));
            if (!full) free.forEach(x => {
              const b = smallBtn('+ ' + x.short, 'availChip', () => { if (placeOnShift(x.short, day, s, date, 'caller', null)) { dirtyNow(); renderScheduleEditor(); } }, 'Add ' + x.name + ' to ' + day.day + ' ' + (s.label || 'shift'));
              b.title = x.name + (x.hours ? ' · wants ' + x.hours + ' hrs' : '') + (x.notes ? '\n' + x.notes : '');
              availNote.append(b);
            });
            if (notListed.length) availNote.append(el('span', 'availWarn', '⚠ Didn’t list this shift: ' + notListed.join(', ')));
          }
          availNote.hidden = !(edAvail && edAvail.length);
          renderAvailFit();
        };
        showCap();
        const redraw = () => { dirtyNow(); renderScheduleEditor(); };
        const where = day.day + ' ' + (s.label || 'shift ' + (i + 1));
        // a person on this shift: drag to move, ✕ to remove, double-click to edit (e.g. add their own hours)
        const chip = (text, role, idx) => {
          const warns = placeWarnings(text, day, s, date, true);
          const c = el('span', 'dragChip' + (warns.some(w => w.kind === 'off') ? ' off' : warns.length ? ' unlisted' : ''));
          c.draggable = true;
          c.append(el('span', null, (warns.length ? '⚠ ' : '') + text));
          c.title = (warns.length ? warns.map(w => w.text).join('\n') + '\n' : '') + 'Drag to move · double-click to edit';
          c.addEventListener('dragstart', e => { schedDrag = { text, src: { s, role, i: idx } }; e.dataTransfer.setData('text/plain', text); e.dataTransfer.effectAllowed = 'move'; fitAll(text); document.body.classList.add('dragging'); });
          c.addEventListener('dragend', () => { schedDrag = null; fitAll(null); document.body.classList.remove('dragging'); });
          c.addEventListener('dblclick', () => {
            const v = prompt('Edit this name (you can add their own hours in brackets, e.g. Grace (3-4:30)):', text);
            if (v === null) return;
            if (!v.trim()) { if (role === 'lead') s.lead = ''; else s.callers.splice(idx, 1); } else if (role === 'lead') s.lead = v.trim(); else s.callers[idx] = v.trim();
            redraw();
          });
          const x = el('button', 'chipX', '✕'); x.type = 'button'; x.setAttribute('aria-label', 'Take ' + entry(text).person + ' off ' + where);
          x.onclick = () => { if (role === 'lead') s.lead = ''; else s.callers.splice(idx, 1); schedMsg(entry(text).person + ' taken off ' + where + '.'); redraw(); };
          c.append(x);
          return c;
        };
        const zone = (role, label) => {
          const box = el('div', 'dropZone ' + role);
          box.append(el('span', 'zoneLbl', label));
          const list = el('div', 'zoneChips');
          if (role === 'lead') { if (s.lead) list.append(chip(s.lead, 'lead', 0)); else list.append(el('span', 'zoneEmpty', 'Drop the lead here')); }
          else { s.callers.forEach((x, j) => list.append(chip(x, 'caller', j))); if (!s.callers.length) list.append(el('span', 'zoneEmpty', 'Drop callers here')); }
          // a menu as well, for keyboards and phones (where dragging doesn't work)
          const pick = el('select', 'zonePick'); pick.setAttribute('aria-label', (role === 'lead' ? 'Choose the lead for ' : 'Add a caller to ') + where);
          pick.append(new Option(role === 'lead' ? (s.lead ? 'Change lead…' : 'Choose lead…') : '+ Add caller…', ''));
          schedRoster(d).forEach(v => { const w = placeWarnings(v.short, day, s, date, false).filter(z => z.kind !== 'full'); pick.append(new Option((w.some(z => z.kind === 'off') ? '⛔ ' : w.length ? '⚠ ' : '') + v.short, v.short)); });
          pick.append(new Option('Someone else…', '__other'));
          pick.onchange = () => {
            let v = pick.value; if (!v) return;
            if (v === '__other') { v = prompt('Name:', ''); if (!v) { pick.value = ''; return; } }
            if (placeOnShift(v, day, s, date, role, null)) redraw(); else pick.value = '';
          };
          box.append(list, pick);
          box.addEventListener('dragover', e => { if (!schedDrag) return; e.preventDefault(); e.dataTransfer.dropEffect = schedDrag.src ? 'move' : 'copy'; box.classList.add('dropHere'); });
          box.addEventListener('dragleave', () => box.classList.remove('dropHere'));
          box.addEventListener('drop', e => {
            e.preventDefault(); box.classList.remove('dropHere');
            const g = schedDrag; if (!g) return;
            schedDrag = null; document.body.classList.remove('dragging');
            if (placeOnShift(g.text, day, s, date, role, g.src)) redraw(); else fitAll(null);
          });
          return box;
        };
        const zones = el('div', 'dropZones');
        zones.append(zone('lead', 'Lead'), zone('caller', 'Callers'));
        row.fit = text => {   // while dragging: green = available, yellow = didn't list it, red = time off
          row.classList.remove('fitOk', 'fitWarn', 'fitOff');
          if (!text) return;
          const w = placeWarnings(text, day, s, date, [s.lead, ...s.callers].filter(Boolean).some(x => samePerson(x, text)));
          row.classList.add(w.some(z => z.kind === 'off') ? 'fitOff' : w.length ? 'fitWarn' : 'fitOk');
        };
        rows.push(row);
        row.append(
          field('Shift name', 'text', s.label, v => { s.label = v; dirtyNow(); }, { placeholder: 'e.g., Afternoon' }),
          field('Time', 'text', s.time, v => { s.time = v; dirtyNow(); }, { placeholder: 'e.g., 3:00 - 5:00pm' }),
          smallBtn('✕ Remove shift', 'danger', () => { if ((s.lead || s.callers.length) && !confirm('Remove ' + where + ' and everyone on it?')) return; day.sessions.splice(i, 1); redraw(); }, `Remove ${day.day} shift ${i + 1}`),
          zones, cap, offNote, flagNote, availNote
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

  $('schedWhich').onchange = () => { editWeek = $('schedWhich').value; renderScheduleEditor(); };
  $('schedAddWeek').onclick = () => {
    const picked = parseYmd($('schedNewWeek').value);
    if (!picked) { pubStatus('schedule', 'Choose a date in the week you want to plan.'); return; }
    const k = weekKey(picked), all = drafts.schedule;
    if (!all.weeks[k]) { all.weeks[k] = { note: '', days: clone(all.days) }; markDirtyKey('schedule'); }
    editWeek = k; $('schedNewWeek').value = '';
    renderScheduleEditor();
    pubStatus('schedule', 'Planning the week of ' + weekRange(k) + '. It starts as a copy of the regular schedule; change it, then click Publish schedule.');
  };
  $('schedCopyRegular').onclick = () => {
    if (editWeek === 'regular' || !confirm('Replace this week’s shifts with a copy of the regular schedule?')) return;
    drafts.schedule.weeks[editWeek].days = clone(drafts.schedule.days);
    markDirtyKey('schedule'); renderScheduleEditor();
  };
  $('schedRemoveWeek').onclick = () => {
    if (editWeek === 'regular' || !confirm('Remove the plan for the week of ' + weekRange(editWeek) + '? That week will use the regular schedule. Click Publish schedule afterwards.')) return;
    delete drafts.schedule.weeks[editWeek]; editWeek = 'regular';
    markDirtyKey('schedule'); renderScheduleEditor();
  };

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
        field('Donor goal', 'text', c.goalDonors, v => { c.goalDonors = v; dirtyNow(); }, { placeholder: 'e.g., 300 donors' }),
        field('First ask', 'text', c.firstAsk, v => { c.firstAsk = v; dirtyNow(); }, { placeholder: 'e.g., $50' }),
        field('Second ask', 'text', c.secondAsk, v => { c.secondAsk = v; dirtyNow(); }, { placeholder: 'e.g., $25' })
      );
      card.append(g1,
        richField('Overview: what this campaign is and why it matters', c.overview, v => { c.overview = v; dirtyNow(); }, { rows: 4 }),
        richField('Who We’re Calling', c.audience, v => { c.audience = v; dirtyNow(); }, { rows: 2 }));
      card.append(el('strong', 'sub', 'Funds and Talking Points'));
      c.funds.forEach((f, j) => {
        const row = el('div', 'fundEdit');
        const nameCol = el('div');
        nameCol.append(field('Fund name', 'text', f.name, v => { f.name = v; dirtyNow(); }),
          field('Fund page link (optional)', 'url', f.url, v => { f.url = v.trim(); dirtyNow(); }, { placeholder: 'https://' }));
        row.append(
          nameCol,
          richField('Talking points (use the bulleted list)', f.points, v => { f.points = v; dirtyNow(); }, { rows: 4, cls: 'wideField', asList: true }),
          smallBtn('✕', 'danger', () => { c.funds.splice(j, 1); dirtyNow(); renderCampaignEditor(); }, `Remove fund ${f.name || j + 1}`)
        );
        card.append(row);
      });
      card.append(smallBtn('+ Add fund', '', () => { c.funds.push({ name: '', points: '', url: '' }); dirtyNow(); renderCampaignEditor(); }));
      card.append(el('strong', 'sub', 'Links'), el('p', 'hint', 'Shown on the Campaigns page as buttons, e.g. the giving page or a campaign flyer. Web addresses must start with https://.'));
      c.links.forEach((l, j) => {
        const row = el('div', 'campLinkEdit');
        row.append(
          field('Button text', 'text', l.name, v => { l.name = v; dirtyNow(); }, { placeholder: 'e.g., Giving page' }),
          field('Web address', 'url', l.url, v => { l.url = v.trim(); dirtyNow(); }, { placeholder: 'https://' }),
          smallBtn('✕', 'danger', () => { c.links.splice(j, 1); dirtyNow(); renderCampaignEditor(); }, 'Remove link ' + (l.name || j + 1)));
        card.append(row);
      });
      card.append(smallBtn('+ Add link', '', () => { c.links.push({ name: '', url: '' }); dirtyNow(); renderCampaignEditor(); }));
      return card;
    }));
  }
  $('addCamp').onclick = () => {
    drafts.campaigns.campaigns.unshift({ id: newId(), name: '', start: '', end: '', goalDollars: '', goalDonors: '', firstAsk: '', secondAsk: '', overview: '', audience: '', funds: [], links: [] });
    markDirtyKey('campaigns'); renderCampaignEditor();
    const card = $('campEdit').firstElementChild;   // new campaigns open at the top; publishing puts them in date order
    if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); const inp = card.querySelector('input'); if (inp) inp.focus({ preventScroll: true }); }
  };

  function renderPlannedEditor() {
    const d = drafts.planned_giving; if (!d) return;
    const dirtyNow = () => markDirtyKey('planned_giving');
    const redraw = () => { dirtyNow(); renderPlannedEditor(); };
    const sec = (title, hint, ...kids) => { const c = el('div', 'card'); c.append(el('h3', null, title)); if (hint) c.append(el('p', 'hint', hint)); c.append(...kids); return c; };
    const listEditor = (arr, fields, blank, what) => {
      const wrap = el('div');
      arr.forEach((item, i) => {
        const row = el('div', 'listEdit');
        fields.forEach(([k, label, type, rows]) => row.append(field(label, type, item[k], v => { item[k] = v; dirtyNow(); }, { rows, cls: type === 'textarea' ? 'wideField' : null })));
        row.append(smallBtn('✕', 'danger', () => { arr.splice(i, 1); redraw(); }, 'Remove ' + what + ' ' + (i + 1)));
        wrap.append(row);
      });
      wrap.append(smallBtn('+ Add ' + what, '', () => { arr.push({ ...blank }); redraw(); }));
      return wrap;
    };
    $('pgEdit').replaceChildren(
      sec('Planned giving website', null,
        field('Website link', 'url', d.siteUrl, v => { d.siteUrl = v.trim(); dirtyNow(); }, { placeholder: 'https://www.usugiftlegacy.org/' }),
        field('Text next to the button', 'textarea', d.siteText, v => { d.siteText = v; dirtyNow(); }, { rows: 2 })),
      sec('Basics page', null,
        field('What is planned giving?', 'textarea', d.whatIs, v => { d.whatIs = v; dirtyNow(); }, { rows: 4 }),
        field('In one sentence for a call', 'textarea', d.oneLiner, v => { d.oneLiner = v; dirtyNow(); }, { rows: 2 }),
        field('Intro above the gift types', 'textarea', d.typesIntro, v => { d.typesIntro = v; dirtyNow(); }, { rows: 2 })),
      sec('Gift types', 'Each one shows as a box on the basics page.',
        listEditor(d.types, [['name', 'Name', 'text'], ['desc', 'Description', 'textarea', 3], ['why', 'Why people like it', 'textarea', 2]], { name: '', desc: '', why: '' }, 'gift type')),
      sec('If they’ve already included USU', null,
        field('What to say', 'textarea', d.alreadyIncluded, v => { d.alreadyIncluded = v; dirtyNow(); }, { rows: 3 })),
      sec('Your role on the call', 'One point per line.',
        field('Do', 'textarea', d.dos.join('\n'), v => { d.dos = lines(v); dirtyNow(); }, { rows: 5 }),
        field('Don’t', 'textarea', d.donts.join('\n'), v => { d.donts = lines(v); dirtyNow(); }, { rows: 5 })),
      sec('Cues page', null,
        field('Intro', 'textarea', d.cuesIntro, v => { d.cuesIntro = v; dirtyNow(); }, { rows: 3 })),
      sec('Cues: what callers hear, and what they could say', null,
        listEditor(d.cues, [['hear', 'You hear', 'textarea', 2], ['say', 'You could say', 'textarea', 4]], { hear: '', say: '' }, 'cue')),
      sec('How they might respond', null,
        listEditor(d.responses, [['title', 'Response', 'text'], ['text', 'What to say', 'textarea', 3]], { title: '', text: '' }, 'response'))
    );
  }

  function renderAnnouncementEditor() {
    const d = drafts.announcement; if (!d) return;
    const dirtyNow = () => markDirtyKey('announcement');
    const t = ymd(new Date());
    const sorted = d.items.slice().sort((a, b) => (b.posted || '').localeCompare(a.posted || ''));
    if (!sorted.length) { $('annList').replaceChildren(el('p', 'emptyNote', 'No announcements yet.')); return; }
    $('annList').replaceChildren(...sorted.map(a => {
      const box = el('div', 'annEdit' + (a.until && a.until < t ? ' past' : ''));
      const head = el('div', 'cardHead');
      const info = a.until && a.until < t ? 'No longer on the home page' : 'On the home page';
      head.append(el('span', 'annMeta', (a.posted ? 'Posted ' + fmtDate(a.posted.slice(0, 10)) + ' · ' : '') + info),
        smallBtn('Delete', 'danger', () => {
          if (!confirm('Delete “' + (a.title || 'this announcement') + '”? Click Save changes afterwards.')) return;
          d.items.splice(d.items.indexOf(a), 1); dirtyNow(); renderAnnouncementEditor();
        }));
      const pin = el('label', 'check'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = a.pinned;
      cb.onchange = () => { a.pinned = cb.checked; dirtyNow(); };
      pin.append(cb, document.createTextNode(' Pin to the top'));
      const opts = el('div', 'annOpts');
      opts.append(field('Remove from home page after (optional)', 'date', a.until, v => { a.until = v; dirtyNow(); }), pin);
      box.append(head,
        field('Title', 'text', a.title, v => { a.title = v; dirtyNow(); }),
        richField('Message', a.text, v => { a.text = v; dirtyNow(); }, { rows: 3 }),
        field('From (shown under the message)', 'text', a.from, v => { a.from = v; dirtyNow(); }, { placeholder: 'e.g., Alana' }),
        opts);
      return box;
    }));
  }

  /* ---------- Contact information (page + supervisor editor) ---------- */
  function renderContact() {
    const d = data('contact');
    $('contactIntro').textContent = d.intro;
    const cards = d.contacts.filter(c => c.name || c.details.some(x => x.value)).map(c => {
      const card = el('div', 'card contactCard');
      card.append(el('h2', null, c.name || 'Contact'));
      if (c.role) card.append(el('p', 'contactRole', c.role));
      const rows = el('dl', 'contactRows');
      const row = (label, node) => { rows.append(el('dt', null, label)); const dd = el('dd'); dd.append(node); rows.append(dd); };
      c.details.filter(x => x.value).forEach(x => {
        const v = x.value.trim();
        let node = document.createTextNode(v);
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { node = el('a', null, v); node.href = 'mailto:' + v; }
        else if (/^[\d\s()+.-]{7,}$/.test(v) && v.replace(/\D/g, '').length >= 7) { node = el('a', null, v); node.href = 'tel:' + v.replace(/[^\d+]/g, ''); }
        row(x.label || 'Contact', node);
      });
      if (rows.children.length) card.append(rows);
      if (c.note) card.append(el('p', 'prose', c.note));
      return card;
    });
    $('contactList').replaceChildren(...(cards.length ? cards : [el('p', 'emptyNote card', 'No contact information has been added yet.')]));
  }

  function renderContactEditor() {
    const d = drafts.contact; if (!d) return;
    const dirtyNow = () => markDirtyKey('contact');
    const redraw = () => { dirtyNow(); renderContactEditor(); };
    const intro = el('div', 'card');
    intro.append(el('h3', null, 'Page Introduction'), field('Text at the top of the page', 'textarea', d.intro, v => { d.intro = v; dirtyNow(); }, { rows: 2 }));
    const list = el('div', 'card');
    list.append(el('h3', null, 'People and Offices'), el('p', 'hint', 'Each one shows as a card. Leave a field blank to hide it.'));
    d.contacts.forEach((c, i) => {
      const row = el('div', 'listEdit contactEditRow');
      [['name', 'Name', 'e.g., ACE Call Center'], ['role', 'Role or title', 'e.g., ACE Manager']]
        .forEach(([k, label, ph]) => row.append(field(label, 'text', c[k], v => { c[k] = v.trim(); dirtyNow(); }, { placeholder: ph })));
      const dets = el('div', 'wideField contactDets');
      dets.append(el('strong', 'sub', 'Contact details'), el('p', 'hint', 'Emails and phone numbers become clickable.'));
      c.details.forEach((x, j) => {
        const line = el('div', 'contactDet');
        line.append(field('Label', 'text', x.label, v => { x.label = v.trim(); dirtyNow(); }, { placeholder: 'e.g., Office phone' }),
          field('Value', 'text', x.value, v => { x.value = v.trim(); dirtyNow(); }, { placeholder: 'e.g., (435) 797-0000' }),
          smallBtn('✕', 'danger', () => { c.details.splice(j, 1); redraw(); }, 'Remove detail ' + (j + 1)));
        dets.append(line);
      });
      dets.append(smallBtn('+ Add a detail', '', () => { c.details.push({ label: '', value: '' }); redraw(); }));
      row.append(dets);
      row.append(field('Note', 'textarea', c.note, v => { c.note = v; dirtyNow(); }, { rows: 2, cls: 'wideField' }));
      const tools = el('div', 'btnRow');
      if (i > 0) tools.append(smallBtn('↑ Move up', '', () => { d.contacts.splice(i - 1, 0, d.contacts.splice(i, 1)[0]); redraw(); }));
      tools.append(smallBtn('✕ Remove', 'danger', () => { d.contacts.splice(i, 1); redraw(); }));
      row.append(tools);
      list.append(row);
    });
    list.append(smallBtn('+ Add a contact', '', () => { d.contacts.push({ name: '', role: '', details: [{ label: 'Email', value: '' }, { label: 'Phone', value: '' }], note: '' }); redraw(); }));
    $('contactEdit').replaceChildren(intro, list);
  }

  /* ---------- Dark mode (remembered on this device) ---------- */
  function setTheme(dark) {
    if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('aceTheme', dark ? 'dark' : 'light'); } catch (e) { /* private mode */ }
    $('themeToggle').setAttribute('aria-pressed', dark);
    $('themeToggle').textContent = dark ? '☀️ Light Mode' : '🌙 Dark Mode';
  }
  setTheme(document.documentElement.dataset.theme === 'dark');
  $('themeToggle').onclick = () => setTheme(document.documentElement.dataset.theme !== 'dark');

  function renderLinksEditor() {
    const d = drafts.links; if (!d) return;
    const dirtyNow = () => markDirtyKey('links');
    const redraw = () => { dirtyNow(); renderLinksEditor(); };
    $('stepsEdit').replaceChildren(...d.steps.map((s, i) => {
      const c = el('div', 'listEdit stepEdit');
      const head = el('div', 'cardHead');
      const move = el('span', 'btnRow');
      if (i > 0) move.append(smallBtn('↑', '', () => { d.steps.splice(i - 1, 0, d.steps.splice(i, 1)[0]); redraw(); }, 'Move step ' + (i + 1) + ' up'));
      if (i < d.steps.length - 1) move.append(smallBtn('↓', '', () => { d.steps.splice(i + 1, 0, d.steps.splice(i, 1)[0]); redraw(); }, 'Move step ' + (i + 1) + ' down'));
      move.append(smallBtn('Remove', 'danger', () => { if (confirm('Remove step ' + (i + 1) + '?')) { d.steps.splice(i, 1); redraw(); } }));
      head.append(el('h3', null, 'Step ' + (i + 1)), move);
      const grid = el('div', 'linkEditGrid');
      const linkField = s.binder ? (() => { const w = el('div'); w.append(el('label', null, 'Button opens'), el('p', 'hint', 'The training binder PDF (upload a new one below).')); return w; })()
        : field('Link (optional)', 'url', s.url, v => { s.url = v.trim(); dirtyNow(); }, { placeholder: 'https://' });
      grid.append(
        field('Title', 'text', s.title, v => { s.title = v; dirtyNow(); }),
        linkField,
        field('Button text', 'text', s.button, v => { s.button = v; dirtyNow(); }, { placeholder: s.binder ? 'Open training binder (PDF)' : 'e.g., Open Learn Blue' }));
      c.append(head, grid,
        field('What to do', 'textarea', s.text, v => { s.text = v; dirtyNow(); }, { rows: 2 }),
        field('Note (optional)', 'textarea', s.note, v => { s.note = v; dirtyNow(); }, { rows: 2 }));
      return c;
    }));
    $('linksEdit').replaceChildren(...d.links.map((l, i) => {
      const c = el('div', 'card linkEdit');
      const head = el('div', 'cardHead');
      const move = el('span', 'btnRow');
      if (i > 0) move.append(smallBtn('↑', '', () => { d.links.splice(i - 1, 0, d.links.splice(i, 1)[0]); redraw(); }, 'Move ' + (l.title || 'link') + ' up'));
      if (i < d.links.length - 1) move.append(smallBtn('↓', '', () => { d.links.splice(i + 1, 0, d.links.splice(i, 1)[0]); redraw(); }, 'Move ' + (l.title || 'link') + ' down'));
      move.append(smallBtn('Remove', 'danger', () => { if (confirm('Remove ' + (l.title || 'this link') + '?')) { d.links.splice(i, 1); redraw(); } }));
      head.append(el('h3', null, l.title || 'New link'), move);
      const grid = el('div', 'linkEditGrid');
      grid.append(
        field('Name', 'text', l.title, v => { l.title = v; head.firstChild.textContent = v || 'New link'; dirtyNow(); }),
        field('Web address', 'url', l.url, v => { l.url = v.trim(); dirtyNow(); }, { placeholder: 'https://' }),
        field('Group (optional)', 'text', l.group, v => { l.group = v; dirtyNow(); }, { placeholder: 'e.g., Training sites' }));
      c.append(head, grid, field('Short description (optional)', 'text', l.desc, v => { l.desc = v; dirtyNow(); }));
      return c;
    }));
  }
  $('addStep').onclick = () => { drafts.links.steps.push({ id: newId(), title: '', text: '', url: '', button: '', note: '' }); markDirtyKey('links'); renderLinksEditor(); };
  $('addLink').onclick = () => { drafts.links.links.push({ id: newId(), group: '', title: '', url: '', desc: '' }); markDirtyKey('links'); renderLinksEditor(); };

  let annNewText = '';
  const myFirstName = () => (me?.name || '').trim().split(' ')[0];
  // lets the hidden game greet players by name: their first name, or the first part of their email if no name is on file
  window.aceMyFirstName = () => { const n = myFirstName() || (me?.email || '').split('@')[0].split(/[._-]/)[0]; return n ? n[0].toUpperCase() + n.slice(1) : ''; };
  window.aceMyUserId = () => me?.id || '';   // lets the hidden game recognize accounts with unlimited tries
  // Aggie Dash leaderboard: save a finished run, and read the whole-game top scores (both need a signed-in staff member).
  window.aceGameScore = async (level, score, coins, completed) => { if (!me || !db) return false; const { error } = await db.from('ace_game_scores').insert({ level, score, coins, completed: !!completed }); return !error; };
  // Aggie Dash levels: supervisors play them all; callers and leads get the levels released so far (3 to start).
  const GAME_DEFAULT_LEVELS = 3, GAME_ALL_LEVELS = 9;
  async function gameReleased() {
    if (!db || !me) return GAME_DEFAULT_LEVELS;
    const { data: row, error } = await db.from('ace_content').select('data').eq('key', 'game').maybeSingle();
    if (error) throw error;
    return Math.max(1, Math.min(GAME_ALL_LEVELS, +row?.data?.released || GAME_DEFAULT_LEVELS));
  }
  async function gameMyTop() { const { data, error } = await db.rpc('ace_game_my_top'); return error ? 1 : +data || 1; }
  window.aceGameMaxLevel = async () => {
    if (supervisor) return { max: GAME_ALL_LEVELS, all: true };
    const [max, top] = await Promise.all([gameReleased(), me && db ? gameMyTop() : 1]);
    return { max, all: false, top };
  };
  async function loadGameLevels() {
    const sel = $('gameLevelSel'); if (!sel) return;
    if (!sel.options.length) for (let n = 1; n <= GAME_ALL_LEVELS; n++) sel.append(new Option('Level ' + n, String(n)));
    try { sel.value = String(await gameReleased()); $('gameLevelStatus').textContent = ''; }
    catch (err) { $('gameLevelStatus').textContent = 'Could not load the game levels: ' + err.message; }
  }
  $('gameLevelForm').onsubmit = async e => {
    e.preventDefault();
    const n = +$('gameLevelSel').value;
    const { error } = await db.from('ace_content').upsert({ key: 'game', data: { released: n }, updated_at: new Date().toISOString() });
    $('gameLevelStatus').textContent = error ? 'Could not save: ' + error.message : 'Saved. Callers and leads can now play Levels 1 to ' + n + '.';
  };
  window.aceGameBoard = async () => { if (!me || !db) throw new Error('signed out'); const { data, error } = await db.rpc('ace_game_leaderboard'); if (error) throw error; return data || []; };
  const mountAnnText = () => { annNewText = ''; if ($('annFromIn')) $('annFromIn').value = myFirstName(); $('annTextWrap').replaceChildren(richField('Message', '', v => { annNewText = v; }, { rows: 4 })); };
  mountAnnText();
  $('annForm').onsubmit = async e => {
    e.preventDefault();
    if (!annNewText) { $('annStatus').textContent = 'Write a message first.'; $('annTextWrap').querySelector('.rtArea').focus(); return; }
    if (dirtyKeys.has('announcement') && !confirm('You have unsaved edits to other announcements. Posting will save those too. Continue?')) return;
    drafts.announcement.items.unshift({
      id: newId(), title: $('annTitleIn').value.trim(), text: annNewText, from: $('annFromIn').value.trim(),
      posted: new Date().toISOString(), until: $('annUntil').value, pinned: $('annPin').checked
    });
    await publish('announcement');
    if (!dirtyKeys.has('announcement')) {
      $('annForm').reset();
      mountAnnText();
      $('annStatus').textContent = 'Posted. It’s on the home page now.';
      renderAnnouncementEditor();
    } else {
      drafts.announcement.items.shift();
      $('annStatus').textContent = 'Not posted. See the message under All announcements.';
    }
  };

  function renderEditors() {
    if (!supervisor) return;
    if (!$('annFromIn').value) $('annFromIn').value = myFirstName();
    renderScheduleEditor();
    loadEdOff();
    loadEdAvail();
    loadEdFlags();
    renderCampaignEditor();
    renderPlannedEditor();
    renderAnnouncementEditor();
    renderLinksEditor();
    renderContactEditor();
  }

  function renderAll() {
    if (!me) return;
    renderHome();
    renderSchedule();
    renderCampaigns();
    renderPlanned();
    renderLinks();
    renderContact();
    if (!$('reportView').hidden) renderReportPage();
    // Don't redraw an editor someone is typing in.
    if (supervisor) {
      if (!dirtyKeys.has('schedule')) renderScheduleEditor();
      if (!dirtyKeys.has('campaigns')) renderCampaignEditor();
      if (!dirtyKeys.has('announcement')) renderAnnouncementEditor();
      if (!dirtyKeys.has('planned_giving')) renderPlannedEditor();
      if (!dirtyKeys.has('links')) renderLinksEditor();
      if (!dirtyKeys.has('contact')) renderContactEditor();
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
    loadStartPw(); loadGameLevels();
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

  /* ---------- Shift reports ---------- */
  const STATUS = { present: 'On time', late: 'Late', calledoff: 'Called off', absent: 'No-show' };
  const isLead = () => ['lead', 'supervisor'].includes(me?.role);
  let repShifts = [];        // shifts offered for the chosen date
  let repRows = [];          // attendance being edited
  let repLoadedFor = '';     // date|shift the form was last filled for
  let unread = 0;
  let repPicked = false;     // the lead chose a shift themselves

  const shiftKey = s => s ? (s.label || 'Shift') + '|' + (s.time || '') : 'other';
  const shiftName = s => s ? [s.label || 'Shift', s.time].filter(Boolean).join(' · ') : 'Other shift (not on the schedule)';
  const dayOf = ymdStr => { const d = parseYmd(ymdStr); return d ? DAYS[(d.getDay() + 6) % 7] : ''; };
  const longDate = s => { const d = parseYmd(s); return d ? d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : s; };
  function tally(att) {
    const c = { present: 0, late: 0, calledoff: 0, absent: 0 };
    (att || []).forEach(a => { if (c[a.status] != null) c[a.status]++; });
    return [c.present + ' on time', c.late + ' late', ...(c.calledoff ? [c.calledoff + ' called off'] : []), c.absent + ' no-show'].join(' · ');
  }
const contactText = a => a.contacted === 'yes' ? 'Lead tried to reach them' : a.contacted === 'no' ? 'Lead did not try to reach them' : '';
  function statusText(a) { return a.status === 'late' && a.minutes ? 'Late ' + a.minutes + ' min' : (STATUS[a.status] || a.status); }

  function repFillShifts() {
    const date = $('repDate').value;
    const day = schedFor(weekKey(date)).days.find(d => d.day === dayOf(date));
    // That day's scheduled shifts, plus any usual shift (Morning, Afternoon, Evening) it doesn't have, in that order.
    const real = day ? day.sessions : [];
    const extra = STD_SHIFTS.filter(s => !real.some(x => shiftPart(x.label) === shiftPart(s.label))).map(s => ({ label: s.label, time: s.time, lead: '', callers: [] }));
    const order = s => { const i = STD_SHIFTS.findIndex(x => shiftPart(x.label) === shiftPart(s.label)); return i < 0 ? STD_SHIFTS.length : i; };
    repShifts = [...real, ...extra].sort((a, b) => order(a) - order(b));
    const sel = $('repShift'), prev = sel.value;
    sel.replaceChildren(...repShifts.map((s, i) => new Option(shiftName(s), String(i))), new Option(shiftName(null), 'other'));
    // Default to a shift I lead that day, otherwise the first one.
    const mine = repShifts.findIndex(s => me?.name && entry(s.lead).person.toLowerCase() === me.name.split(' ')[0].toLowerCase());
    const firstReal = repShifts.findIndex(x => x.callers.length || x.lead);
    sel.value = repPicked && [...sel.options].some(o => o.value === prev) ? prev : String(mine >= 0 ? mine : firstReal >= 0 ? firstReal : repShifts.length ? 0 : 'other');
  }
  const repShift = () => $('repShift').value === 'other' ? null : repShifts[+$('repShift').value];

  async function repLoad() {
    const date = $('repDate').value, s = repShift();
    repLoadedFor = date + '|' + shiftKey(s);
    repRows = (s ? s.callers : []).map(c => ({ name: entry(c).person, hint: entry(c).range, status: 'present', minutes: '', note: '' }));
    $('repNotes').value = '';
    $('repLoaded').textContent = '';
    $('repStatus').textContent = '';
    if (db && date) {
      const { data: row } = await db.from('ace_shift_reports').select('attendance,notes,updated_at,reviewed_at')
        .eq('shift_date', date).eq('shift_key', shiftKey(s)).eq('lead_id', me.id).maybeSingle();
      if (row && repLoadedFor === date + '|' + shiftKey(s)) {
        repRows = (row.attendance || []).map(a => ({ name: a.name || '', hint: a.hint || '', status: a.status || 'present', minutes: a.minutes || '', note: a.note || '', contacted: a.contacted || '' }));
        $('repNotes').value = row.notes || '';
        $('repLoaded').textContent = 'You already sent this report (' + new Date(row.updated_at).toLocaleString() + (row.reviewed_at ? ', read by a supervisor' : '') + '). Sending again updates it.';
      }
    }
    repDrawPeople();
  }

  function repDrawPeople() {
    if (!repRows.length) { $('repPeople').replaceChildren(el('p', 'emptyNote', 'Nobody is listed for this shift. Add the people who were scheduled.')); return; }
    $('repPeople').replaceChildren(...repRows.map((r, i) => {
      const row = el('div', 'repRow');
      const who = el('div', 'repWho');
      if (r.added) {
        const inp = el('input'); inp.value = r.name; inp.placeholder = 'Name'; inp.setAttribute('aria-label', 'Name of added person ' + (i + 1));
        inp.oninput = () => { r.name = inp.value; };
        who.append(inp);
      } else {
        who.append(el('strong', null, r.name));
        if (r.hint) who.append(el('span', 'hint', ' ' + r.hint));
      }
      const seg = el('div', 'seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Attendance for ' + (r.name || 'this person'));
      const group = 'rep_' + newId();
      Object.entries(STATUS).forEach(([v, t]) => {
        const lab = el('label', 'segOpt ' + v); const rb = el('input'); rb.type = 'radio'; rb.name = group; rb.value = v; rb.checked = r.status === v;
        rb.onchange = () => {
          r.status = v; repDrawPeople();
          if (v === 'calledoff') $('repPeople').querySelectorAll('.repNote')[i]?.focus();
        };
        lab.append(rb, document.createTextNode(t)); seg.append(lab);
      });
      const mins = el('input', 'repMins'); mins.type = 'number'; mins.min = '1'; mins.max = '600'; mins.placeholder = 'Min late';
      mins.value = r.minutes; mins.hidden = r.status !== 'late'; mins.setAttribute('aria-label', 'Minutes late for ' + (r.name || 'this person'));
      mins.oninput = () => { r.minutes = mins.value; };
      const off = r.status === 'calledoff';
      const note = el('input', 'repNote' + (off ? ' needReason' : '')); note.value = r.note; note.maxLength = 500;
      note.placeholder = off ? 'Why did they call off? (required)' : 'Note (optional)';
      note.required = off;
      note.setAttribute('aria-label', (off ? 'Reason ' + (r.name || 'this person') + ' called off (required)' : 'Note about ' + (r.name || 'this person')));
      note.oninput = () => { r.note = note.value; note.classList.toggle('missing', off && !note.value.trim()); };
      if (off && r.missing && !r.note.trim()) note.classList.add('missing');
      row.append(who, seg, mins, note);
      if (r.status === 'absent') {
        const ask = el('fieldset', 'repAsk' + (r.askMissing && !r.contacted ? ' missing' : ''));
        ask.append(el('legend', null, 'Did you try to call or contact ' + (r.name.trim() || 'them') + '?'));
        const g = 'ask_' + newId();
        [['yes', 'Yes'], ['no', 'No']].forEach(([v, t]) => {
          const lab = el('label', 'askOpt'); const rb = el('input'); rb.type = 'radio'; rb.name = g; rb.value = v; rb.checked = r.contacted === v;
          rb.onchange = () => { r.contacted = v; ask.classList.remove('missing'); };
          lab.append(rb, document.createTextNode(' ' + t)); ask.append(lab);
        });
        row.append(ask);
      }
      if (r.added) row.append(smallBtn('✕', 'danger', () => { repRows.splice(i, 1); repDrawPeople(); }, 'Remove ' + (r.name || 'this person')));
      return row;
    }));
  }
  $('repAddPerson').onclick = () => { repRows.push({ name: '', hint: '', status: 'present', minutes: '', note: '', added: true }); repDrawPeople(); $('repPeople').querySelector('.repRow:last-child input')?.focus(); };
  $('repDate').onchange = () => { repPicked = false; repFillShifts(); repLoad(); };
  $('repShift').onchange = () => { repPicked = true; repLoad(); };

  $('repSend').onclick = async () => {
    const date = $('repDate').value, s = repShift();
    if (!date) { $('repStatus').textContent = 'Choose the date of the shift.'; return; }
    const attendance = repRows.filter(r => r.name.trim()).map(r => ({
      name: r.name.trim(), hint: r.hint || '', status: r.status,
      minutes: r.status === 'late' && +r.minutes > 0 ? Math.round(+r.minutes) : null, note: r.note.trim(),
      ...(r.status === 'absent' ? { contacted: r.contacted || '' } : {})
    }));
    if (!attendance.length && !$('repNotes').value.trim()) { $('repStatus').textContent = 'Add at least one person or a note before sending.'; return; }
    const noReason = repRows.filter(r => r.name.trim() && r.status === 'calledoff' && !r.note.trim());
    if (noReason.length) {
      repRows.forEach(r => { r.missing = noReason.includes(r); });
      repDrawPeople();
      $('repStatus').textContent = 'Add a reason for ' + noReason.map(r => r.name.trim()).join(', ') + ' calling off.';
      $('repPeople').querySelector('.repNote.missing')?.focus();
      return;
    }
    const noAnswer = repRows.filter(r => r.name.trim() && r.status === 'absent' && !r.contacted);
    if (noAnswer.length) {
      repRows.forEach(r => { r.askMissing = noAnswer.includes(r); });
      repDrawPeople();
      $('repStatus').textContent = 'Answer whether you tried to contact ' + noAnswer.map(r => r.name.trim()).join(', ') + '.';
      $('repPeople').querySelector('.repAsk.missing input')?.focus();
      return;
    }
    $('repSend').disabled = true;
    $('repStatus').textContent = 'Sending…';
    const { error } = await db.from('ace_shift_reports').upsert({
      shift_date: date, shift_key: shiftKey(s), shift_label: shiftName(s), lead_id: me.id,
      attendance, notes: $('repNotes').value.trim(), updated_at: new Date().toISOString()
    }, { onConflict: 'shift_date,shift_key,lead_id' });
    $('repSend').disabled = false;
    if (error) { $('repStatus').textContent = /schema cache|does not exist/i.test(error.message) ? 'Shift reports aren’t set up in the database yet (see README.md).' : 'Could not send: ' + error.message; return; }
    $('repStatus').textContent = 'Sent. The supervisors can see it now.';
    $('repLoaded').textContent = 'Sent ' + new Date().toLocaleString() + '. Sending again updates it.';
    repLoadMine();
  };

  async function repLoadMine() {
    const { data: rows, error } = await db.from('ace_shift_reports').select('shift_date,shift_key,shift_label,attendance,updated_at,reviewed_at')
      .eq('lead_id', me.id).order('shift_date', { ascending: false }).limit(10);
    if (error) { $('repMine').replaceChildren(el('p', 'emptyNote', /schema cache|does not exist/i.test(error.message) ? 'Shift reports aren’t set up in the database yet.' : 'Could not load your reports.')); return; }
    if (!rows.length) { $('repMine').replaceChildren(el('p', 'emptyNote', 'You haven’t sent any reports yet.')); return; }
    $('repMine').replaceChildren(...rows.map(r => {
      const line = el('div', 'repMineRow');
      const open = el('button', 'linkBtn', longDate(r.shift_date) + ' · ' + r.shift_label); open.type = 'button';
      open.onclick = async () => {
        $('repDate').value = r.shift_date; repFillShifts();
        const i = repShifts.findIndex(s => shiftKey(s) === r.shift_key);
        $('repShift').value = i >= 0 ? String(i) : 'other';
        repPicked = true;
        await repLoad(); window.scrollTo(0, 0);
      };
      line.append(open, el('span', 'hint', tally(r.attendance) + ' · ' + (r.reviewed_at ? 'Read by a supervisor' : 'Not read yet')));
      return line;
    }));
  }

  function renderReportPage() {
    if (!isLead() || !db) return;
    if (!$('repDate').value) $('repDate').value = ymd(new Date());
    repFillShifts();
    const want = $('repDate').value + '|' + shiftKey(repShift());
    if (want !== repLoadedFor) repLoad();
    repLoadMine();
  }

  // Supervisors: unread count, and the list.
  let unreadNotes = 0;
  let pendingTimeOff = 0, pendingAvail = 0, openFlags = 0;
  function showUnread(n) {
    unread = n;
    $('repBadge').hidden = !n; $('repBadge').textContent = n;
    $('repReadAll').disabled = !n;
    homeSupNote();
  }
  function homeSupNote() {
    if (me?.role !== 'supervisor') return;
    const n = unread, m = unreadNotes, t = pendingTimeOff, v = pendingAvail, parts = [];
    if (t) parts.push(t + ' time off request' + (t === 1 ? '' : 's') + ' to review');
    if (v) parts.push(v + ' availability change' + (v === 1 ? '' : 's') + ' to approve');
    if (openFlags) parts.push(openFlags + ' unwanted shift flag' + (openFlags === 1 ? '' : 's'));
    if (n) parts.push(n + ' unread shift report' + (n === 1 ? '' : 's'));
    if (m) parts.push(m + ' new note' + (m === 1 ? '' : 's') + '');
    $('homeReportText').textContent = parts.length ? 'You have ' + parts.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' : 'Nothing new: no time off requests, availability changes, shift reports or notes waiting. Leading a shift yourself? You can send a report too.';
    $('homeReportLink').textContent = t ? 'Review Time Off →' : v ? 'Review Availability →' : openFlags && !n && !m ? 'See Shift Flags →' : n ? 'Read Shift Reports →' : m ? 'Read Notes →' : 'Send a Shift Report →';
    $('homeReportLink').href = t || v || (openFlags && !n && !m) ? '#supervisor/timeoff' : n ? '#supervisor/reports' : m ? '#supervisor/notes' : '#report';
  }
  async function repCountUnread() {
    if (!supervisor || !db) return;
    const { count, error } = await db.from('ace_shift_reports').select('id', { count: 'exact', head: true }).is('reviewed_at', null);
    if (!error) showUnread(count || 0);
  }

  async function loadReports() {
    if (!supervisor || !db) return;
    let q = db.from('ace_shift_reports').select('*').order('shift_date', { ascending: false }).order('updated_at', { ascending: false }).limit(1000);
    if ($('repUnreadOnly').checked) q = q.is('reviewed_at', null);
    const [{ data: rows, error }, { data: staffRows }] = await Promise.all([q, db.from('ace_staff').select('user_id,name,email,role')]);
    const staffById = new Map((staffRows || []).map(p => [p.user_id, p]));
    if (error) { $('repListStatus').textContent = /schema cache|does not exist/i.test(error.message) ? 'Shift reports aren’t set up in the database yet (see README.md).' : 'Could not load reports: ' + error.message; return; }
    $('repListStatus').textContent = '';
    repCountUnread();
    if (!rows.length) { $('repList').replaceChildren(el('p', 'emptyNote card', $('repUnreadOnly').checked ? 'No unread reports.' : 'No shift reports yet.')); return; }
    const cards = rows.map(r => {
      const c = el('div', 'card repCard' + (r.reviewed_at ? '' : ' unread'));
      const head = el('div', 'cardHead');
      const title = el('div');
      const h = el('h3', null, longDate(r.shift_date) + ' · ' + r.shift_label);
      if (!r.reviewed_at) h.append(document.createTextNode(' '), el('span', 'statusPill now', 'New'));
      const who = staffById.get(r.lead_id);
      const by = el('p', 'repBy');
      by.append(el('span', null, 'Submitted by '), el('strong', null, who?.name || r.lead_name || 'Unknown'));
      const email = who?.email || '';
      if (email && email !== (who?.name || r.lead_name)) by.append(document.createTextNode(' (' + email + ')'));
      if (who?.role) by.append(document.createTextNode(' · ' + (ROLE_NAMES[who.role] || who.role)));
      title.append(h, by, el('p', 'hint', 'Sent ' + new Date(r.updated_at).toLocaleString() + (r.created_at && r.updated_at !== r.created_at ? ' (updated)' : '') + ' · ' + tally(r.attendance)));
      const btns = el('span', 'btnRow');
      btns.append(smallBtn(r.reviewed_at ? 'Mark unread' : 'Mark as read', r.reviewed_at ? '' : 'primary', async () => {
        const { error: e } = await db.from('ace_shift_reports').update(r.reviewed_at ? { reviewed_at: null, reviewed_by: null } : { reviewed_at: new Date().toISOString(), reviewed_by: me.id }).eq('id', r.id);
        if (e) $('repListStatus').textContent = 'Could not update: ' + e.message; else loadReports();
      }), smallBtn('Delete', 'danger', async () => {
        if (!confirm('Delete this shift report? This can’t be undone.')) return;
        const { error: e } = await db.from('ace_shift_reports').delete().eq('id', r.id);
        if (e) $('repListStatus').textContent = 'Could not delete: ' + e.message; else loadReports();
      }));
      head.append(title, btns);
      c.append(head);
      const att = r.attendance || [];
      if (att.length) {
        const list = el('div', 'repAtt');
        // No-shows and late people first, so they stand out.
        const order = { absent: 0, calledoff: 1, late: 2, present: 3 };
        att.slice().sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3)).forEach(a => {
          const line = el('div', 'repAttRow');
          line.append(el('span', 'repName', a.name), el('span', 'repPill ' + (a.status || ''), statusText(a)));
          if (a.status === 'absent' && contactText(a)) line.append(el('span', 'repContact ' + a.contacted, contactText(a)));
          if (a.note) line.append(el('span', 'repAttNote', (a.status === 'calledoff' ? 'Reason: ' : '') + a.note));
          list.append(line);
        });
        c.append(list);
      }
      if (r.notes) { const n = el('div', 'repNotesOut'); n.append(el('strong', null, 'Notes'), el('p', 'prose', r.notes)); c.append(n); }
      return { card: c, week: weekKey(r.shift_date), month: String(r.shift_date).slice(0, 7), unread: !r.reviewed_at };
    });
    // One week: a plain list. Several weeks: a section per week (Monday to Sunday), newest first.
    // Several months: a section per month, with its weeks inside; a year heading when there is more than one year.
    // The newest week/month and any with unread reports start open.
    const thisWeek = weekKey(new Date()), thisMonth = ymd(new Date()).slice(0, 7);
    const section = (cls, heading, items, open, kids) => {
      const nUnread = items.filter(x => x.unread).length;
      const sec = el('details', cls);
      sec.open = open || nUnread > 0;
      const sum = el('summary');
      sum.append(el('h3', null, heading), el('span', 'hint', items.length + ' report' + (items.length === 1 ? '' : 's')));
      if (nUnread) sum.append(el('span', 'statusPill now', nUnread + ' unread'));
      sec.append(sum, ...kids);
      return sec;
    };
    const weekSections = (items, firstOpen) => [...new Set(items.map(x => x.week))].map((wk, i) => {
      const inWeek = items.filter(x => x.week === wk);
      return section('repWeek', (wk === thisWeek ? 'This week: ' : 'Week of ') + weekRange(wk), inWeek, firstOpen && i === 0, inWeek.map(x => x.card));
    });
    const weeks = [...new Set(cards.map(x => x.week))], months = [...new Set(cards.map(x => x.month))];
    if (weeks.length < 2) { $('repList').replaceChildren(...cards.map(x => x.card)); return; }
    if (months.length < 2) { $('repList').replaceChildren(...weekSections(cards, true)); return; }
    const monthName = m => new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const years = [...new Set(months.map(m => m.slice(0, 4)))];
    const out = [];
    months.forEach((m, i) => {
      if (years.length > 1 && (i === 0 || months[i - 1].slice(0, 4) !== m.slice(0, 4))) out.push(el('h2', 'repYear', m.slice(0, 4)));
      const inMonth = cards.filter(x => x.month === m);
      out.push(section('repMonth', (m === thisMonth ? 'This month: ' : '') + monthName(m), inMonth, i === 0, weekSections(inMonth, i === 0)));
    });
    $('repList').replaceChildren(...out);
  }
  $('repUnreadOnly').onchange = loadReports;
  $('repReadAll').onclick = async () => {
    if (!supervisor || !db || !unread) return;
    $('repReadAll').disabled = true;
    const { error } = await db.from('ace_shift_reports').update({ reviewed_at: new Date().toISOString(), reviewed_by: me.id }).is('reviewed_at', null);
    repCountUnread(); await loadReports();
    $('repListStatus').textContent = error ? 'Could not mark them read: ' + error.message : 'All shift reports marked as read.';
  };

  /* ---------- Weekly hours (supervisors) ---------- */
  let hrsRows = [];          // last table, for the CSV download
  async function loadHours() {
    if (!supervisor || !db) return;
    const picked = parseYmd($('hrsWeek').value) || new Date();
    const mon = mondayOf(picked), sun = addDays(mon, 6);
    $('hrsWeek').value = ymd(mon);
    $('hrsRange').textContent = fmtDate(ymd(mon)) + ' – ' + fmtDate(ymd(sun));
    $('hrsStatus').textContent = 'Loading…';
    const { data: rows, error } = await db.from('ace_shift_reports').select('shift_date,shift_key,shift_label,attendance')
      .gte('shift_date', ymd(mon)).lte('shift_date', ymd(sun)).order('shift_date');
    if (error) { $('hrsStatus').textContent = /schema cache|does not exist/i.test(error.message) ? 'Shift reports aren’t set up in the database yet (see README.md).' : 'Could not load reports: ' + error.message; return; }
    $('hrsStatus').textContent = '';

    const sched = schedFor(ymd(mon));
    const people = new Map();   // lower name -> totals
    const person = name => {
      const k = name.trim().toLowerCase();
      if (!people.has(k)) people.set(k, { name: name.trim(), scheduled: 0, worked: 0, present: 0, late: 0, calledoff: 0, absent: 0, unknown: 0, slots: new Map() });
      return people.get(k);
    };
    // Scheduled hours: from the schedule, for the whole week.
    shiftsByPerson(sched).forEach((list, name) => { person(name).scheduled = list.reduce((t, x) => t + x.hours, 0); });

    // Worked hours: one slot per person per day per time range, so someone listed in two shifts
    // for one stretch (e.g. "Mary (4:30-7:30)") counts once. If two reports differ, the better one wins.
    const rank = { present: 3, late: 2, calledoff: 1.5, absent: 1 };
    const reported = new Set();
    for (const r of rows || []) {
      const dayName = dayOf(r.shift_date);
      const time = r.shift_key.includes('|') ? r.shift_key.split('|')[1] : '';
      const key = r.shift_date + '|' + r.shift_key;
      reported.add(key);
      const s = (sched.days.find(d => d.day === dayName)?.sessions || []).find(x => shiftKey(x) === r.shift_key);
      const att = (r.attendance || []).slice();
      if (s?.lead && !att.some(a => (a.name || '').toLowerCase() === entry(s.lead).person.toLowerCase()))
        att.push({ name: entry(s.lead).person, hint: entry(s.lead).range, status: 'present' });
      for (const a of att) {
        if (!a.name) continue;
        const range = a.hint && hoursOf(a.hint) != null ? a.hint : time;
        const h = hoursOf(range);
        const worked = h == null ? null : a.status === 'present' ? h : a.status === 'late' ? Math.max(0, h - (+a.minutes || 0) / 60) : 0;
        const p = person(a.name);
        const slot = r.shift_date + '|' + (range || r.shift_key);
        const prev = p.slots.get(slot);
        if (!prev || (rank[a.status] || 0) > (rank[prev.status] || 0)) p.slots.set(slot, { status: a.status, worked });
      }
    }
    people.forEach(p => p.slots.forEach(x => {
      if (x.status in rank) p[x.status]++;
      if (x.worked == null) p.unknown++; else p.worked += x.worked;
    }));

    hrsRows = [...people.values()].filter(p => p.scheduled || p.slots.size).sort((a, b) => a.name.localeCompare(b.name));
    const table = el('table', 'hrsTable');
    const thead = el('thead'), hr = el('tr');
    ['Name', 'Scheduled hours', 'Hours worked', 'On time', 'Late', 'Called off', 'No-show'].forEach(t => { const th = el('th', null, t); th.scope = 'col'; hr.append(th); });
    thead.append(hr);
    const tbody = el('tbody');
    const tot = { scheduled: 0, worked: 0, present: 0, late: 0, calledoff: 0, absent: 0 };
    hrsRows.forEach(p => {
      const tr = el('tr');
      const nameCell = el('th', null, p.name); nameCell.scope = 'row';
      if (p.unknown) nameCell.append(el('span', 'hint', ' (' + p.unknown + ' shift' + (p.unknown === 1 ? '' : 's') + ' with no time listed, not counted)'));
      const worked = el('td', 'num', fmtHours(p.worked));
      tr.append(nameCell, el('td', 'num', fmtHours(p.scheduled)), worked, el('td', 'num', p.present), el('td', 'num', p.late || ''), el('td', 'num', p.calledoff || ''), el('td', 'num' + (p.absent ? ' bad' : ''), p.absent || ''));
      tbody.append(tr);
      Object.keys(tot).forEach(k => { tot[k] += p[k]; });
    });
    const tfoot = el('tfoot'), fr = el('tr');
    const tl = el('th', null, 'Total'); tl.scope = 'row';
    fr.append(tl, el('td', 'num', fmtHours(tot.scheduled)), el('td', 'num', fmtHours(tot.worked)), el('td', 'num', tot.present), el('td', 'num', tot.late), el('td', 'num', tot.calledoff), el('td', 'num', tot.absent));
    tfoot.append(fr);
    table.append(thead, tbody, tfoot);
    $('hrsTable').replaceChildren(hrsRows.length ? table : el('p', 'emptyNote', 'Nobody on the schedule and no shift reports for this week.'));

    // Scheduled shifts, up to today, that nobody reported on.
    const today = ymd(new Date()), missing = [];
    for (let i = 0; i < 7; i++) {
      const date = ymd(addDays(mon, i));
      if (date > today) break;
      for (const s of sched.days.find(d => d.day === dayOf(date))?.sessions || [])
        if (!reported.has(date + '|' + shiftKey(s))) missing.push(longDate(date) + ' · ' + shiftName(s) + (s.lead ? ' (lead: ' + entry(s.lead).person + ')' : ''));
    }
    $('hrsMissingCard').hidden = !missing.length;
    const ul = el('ul'); missing.forEach(m => ul.append(el('li', null, m)));
    $('hrsMissing').replaceChildren(ul);
  }
  $('hrsWeek').onchange = loadHours;
  $('hrsPrev').onclick = () => { $('hrsWeek').value = ymd(addDays(parseYmd($('hrsWeek').value) || new Date(), -7)); loadHours(); };
  $('hrsNext').onclick = () => { $('hrsWeek').value = ymd(addDays(parseYmd($('hrsWeek').value) || new Date(), 7)); loadHours(); };
  /* ---------- Attendance (supervisors) ---------- */
  let attRows = [];
  async function loadAttendance() {
    if (!supervisor || !db) return;
    if (!$('attTo').value) $('attTo').value = ymd(new Date());
    if (!$('attFrom').value) $('attFrom').value = ymd(addDays(new Date(), -27));
    const from = $('attFrom').value, to = $('attTo').value;
    if (to < from) { $('attStatus').textContent = 'The “To” date is before the “From” date.'; return; }
    $('attStatus').textContent = 'Loading…';
    const [rep, off, staff] = await Promise.all([
      db.from('ace_shift_reports').select('shift_date,shift_key,shift_label,attendance').gte('shift_date', from).lte('shift_date', to).order('shift_date'),
      db.from('ace_time_off').select('user_id,start_date,end_date,shift').eq('status', 'approved').lte('start_date', to).gte('end_date', from),
      db.from('ace_staff').select('user_id,name')]);
    if (rep.error) { $('attStatus').textContent = notSetUp(rep.error) ? 'Shift reports aren’t set up in the database yet (see README.md).' : 'Could not load reports: ' + rep.error.message; return; }
    $('attStatus').textContent = '';

    // Approved time off, by name. The schedule often uses first names, so match a full name or a unique first name.
    const names = new Map((staff.data || []).map(p => [p.user_id, (p.name || '').trim()]));
    const firstCount = new Map();
    names.forEach(n => { const f = n.split(' ')[0].toLowerCase(); if (f) firstCount.set(f, (firstCount.get(f) || 0) + 1); });
    const offFor = (person, date, shiftLabel) => (off.data || []).some(t => {
      const n = (names.get(t.user_id) || '').toLowerCase(), p = person.toLowerCase();
      const same = n === p || (!p.includes(' ') && n.split(' ')[0] === p && firstCount.get(p) === 1);
      return same && t.start_date <= date && date <= t.end_date && (!t.shift || shiftPart(t.shift) === shiftPart(shiftLabel));
    });

    // One entry per person per day per time range (like Weekly hours). If two reports differ, the better one wins.
    const rank = { present: 3, late: 2, calledoff: 1.5, absent: 1 };
    const people = new Map();
    for (const r of rep.data || []) {
      const time = r.shift_key.includes('|') ? r.shift_key.split('|')[1] : '';
      for (const a of r.attendance || []) {
        if (!a.name || !(a.status in rank)) continue;
        const k = a.name.trim().toLowerCase();
        if (!people.has(k)) people.set(k, { name: a.name.trim(), slots: new Map() });
        const range = a.hint && hoursOf(a.hint) != null ? a.hint : time;
        const slot = r.shift_date + '|' + (range || r.shift_key);
        const prev = people.get(k).slots.get(slot);
        if (!prev || rank[a.status] > rank[prev.status])
          people.get(k).slots.set(slot, { date: r.shift_date, shift: r.shift_label, status: a.status, minutes: +a.minutes || 0, note: a.note || '', contacted: a.contacted || '' });
      }
    }
    attRows = [...people.values()].map(p => {
      const list = [...p.slots.values()].sort((a, b) => a.date.localeCompare(b.date));
      list.forEach(x => { if ((x.status === 'absent' || x.status === 'calledoff') && offFor(p.name, x.date, x.shift)) x.status = 'excused'; });
      const c = s => list.filter(x => x.status === s).length;
      const late = list.filter(x => x.status === 'late');
      return { name: p.name, list, shifts: list.length, present: c('present'), late: late.length, minutes: late.reduce((t, x) => t + x.minutes, 0), absent: c('absent'), calledoff: c('calledoff'), excused: c('excused') };
    }).sort((a, b) => b.absent - a.absent || b.calledoff - a.calledoff || b.late - a.late || a.name.localeCompare(b.name));

    if (!attRows.length) { $('attTable').replaceChildren(el('p', 'emptyNote', 'No shift reports between these dates.')); return; }
    const table = el('table', 'hrsTable attTable');
    const thead = el('thead'), hr = el('tr');
    ['Name', 'Shifts', 'On time', 'Late', 'Minutes late', 'Called off', 'No-shows', 'Excused', 'On time %'].forEach(t => { const th = el('th', null, t); th.scope = 'col'; hr.append(th); });
    thead.append(hr);
    const tbody = el('tbody');
    attRows.forEach(p => {
      const counted = p.shifts - p.excused - p.calledoff;
      const pct = counted ? Math.round(p.present / counted * 100) : null;
      const tr = el('tr', p.absent >= 2 || p.late >= 3 || p.calledoff >= 3 ? 'flag' : '');
      const th = el('th'); th.scope = 'row';
      const btn = el('button', 'linkBtn attName', p.name); btn.type = 'button'; btn.setAttribute('aria-expanded', 'false');
      th.append(btn);
      tr.append(th, el('td', 'num', p.shifts), el('td', 'num', p.present), el('td', 'num' + (p.late ? ' warn' : ''), p.late || ''),
        el('td', 'num', p.minutes || ''), el('td', 'num', p.calledoff || ''), el('td', 'num' + (p.absent ? ' bad' : ''), p.absent || ''), el('td', 'num', p.excused || ''), el('td', 'num', pct == null ? '—' : pct + '%'));
      const detail = el('tr', 'attDetail'); detail.hidden = true;
      const td = el('td'); td.colSpan = 9;
      const issues = p.list.filter(x => x.status !== 'present');
      if (!issues.length) td.append(el('p', 'emptyNote', 'On time for every reported shift.'));
      else {
        const ul = el('ul');
        issues.slice().reverse().forEach(x => {
          const li = el('li');
          li.append(el('span', 'repPill ' + (x.status === 'excused' ? 'present' : x.status), x.status === 'late' ? 'Late' + (x.minutes ? ' ' + x.minutes + ' min' : '') : x.status === 'absent' ? 'No-show' : x.status === 'calledoff' ? 'Called off' : 'Excused'),
            document.createTextNode(' ' + longDate(x.date) + ' · ' + x.shift));
          if (x.status === 'excused') li.append(el('span', 'hint', ' (approved time off)'));
          if (x.status === 'absent' && contactText(x)) li.append(el('span', 'hint', ' (' + contactText(x).toLowerCase() + ')'));
          if (x.note) li.append(el('span', 'attNote', (x.status === 'calledoff' ? ' — Reason: ' : ' — ') + x.note));
          ul.append(li);
        });
        td.append(ul);
      }
      detail.append(td);
      btn.onclick = () => { detail.hidden = !detail.hidden; btn.setAttribute('aria-expanded', String(!detail.hidden)); };
      tbody.append(tr, detail);
    });
    table.append(thead, tbody);
    const key = el('p', 'hint attKey', 'Highlighted: 2 or more no-shows, 3 or more call-offs, or 3 or more late arrivals, in these dates. On time % leaves out excused and called-off shifts.');
    $('attTable').replaceChildren(table, key);
  }
  $('attFrom').onchange = loadAttendance;
  $('attTo').onchange = loadAttendance;
  document.querySelectorAll('[data-att-range]').forEach(b => { b.onclick = () => { $('attTo').value = ymd(new Date()); $('attFrom').value = ymd(addDays(new Date(), 1 - +b.dataset.attRange)); loadAttendance(); }; });
  $('attCsv').onclick = () => {
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    const out = [['Name', 'Shifts', 'On time', 'Late', 'Minutes late', 'Called off', 'No-shows', 'Excused'].map(q).join(',')];
    attRows.forEach(p => out.push([p.name, p.shifts, p.present, p.late, p.minutes, p.calledoff, p.absent, p.excused].map(q).join(',')));
    out.push('');
    out.push(['Name', 'Date', 'Shift', 'What happened', 'Minutes late', 'Lead tried to contact', 'Note'].map(q).join(','));
    attRows.forEach(p => p.list.filter(x => x.status !== 'present').forEach(x => out.push([p.name, x.date, x.shift, x.status === 'absent' ? 'No-show' : x.status === 'late' ? 'Late' : x.status === 'calledoff' ? 'Called off' : 'Excused', x.minutes || '', x.status === 'absent' ? (x.contacted === 'yes' ? 'Yes' : x.contacted === 'no' ? 'No' : '') : '', x.note].map(q).join(','))));
    const a = el('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + out.join('\r\n')], { type: 'text/csv' }));
    a.download = 'ACE attendance ' + $('attFrom').value + ' to ' + $('attTo').value + '.csv';
    document.body.append(a); a.click(); a.remove();
  };

  $('hrsCsv').onclick = () => {
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    const lines = [['Name', 'Scheduled hours', 'Hours worked', 'On time', 'Late', 'Called off', 'No-show'].map(q).join(',')];
    hrsRows.forEach(p => lines.push([p.name, fmtHours(p.scheduled), fmtHours(p.worked), p.present, p.late, p.calledoff, p.absent].map(q).join(',')));
    const a = el('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }));
    a.download = 'ACE hours week of ' + $('hrsWeek').value + '.csv';
    document.body.append(a); a.click(); a.remove();
  };

  /* ---------- Notes page (callers and leads) ---------- */
  $('noteSend').onclick = async () => {
    const body = $('noteText').value.trim();
    if (!body) { $('noteStatus').textContent = 'Write your note first.'; return; }
    $('noteSend').disabled = true; $('noteStatus').textContent = 'Sending…';
    const { error } = await db.from('ace_lead_notes').insert({ from_id: me.id, body });
    $('noteSend').disabled = false;
    if (error) { $('noteStatus').textContent = /schema cache|does not exist/i.test(error.message) ? 'Notes aren’t set up in the database yet (see README.md).' : 'Could not send: ' + error.message; return; }
    $('noteText').value = '';
    $('noteStatus').textContent = 'Sent. The ACE manager will see it in Supervisor tools.';
    loadMyNotes();
  };
  async function loadMyNotes() {
    const { data: rows, error } = await db.from('ace_lead_notes').select('body,created_at,read_at').eq('from_id', me.id).order('created_at', { ascending: false }).limit(5);
    if (error || !rows?.length) { $('noteMine').replaceChildren(); return; }
    const box = el('div', 'noteMine'); box.append(el('strong', 'sub', 'Your Recent Notes'));
    rows.forEach(r => {
      const line = el('div', 'noteMineRow');
      line.append(el('p', 'prose', r.body), el('span', 'hint', new Date(r.created_at).toLocaleString() + ' · ' + (r.read_at ? 'Read' : 'Not read yet')));
      box.append(line);
    });
    $('noteMine').replaceChildren(box);
  }

  // Supervisors: notes inbox.
  async function noteCountUnread() {
    if (!supervisor || !db) return;
    const { count, error } = await db.from('ace_lead_notes').select('id', { count: 'exact', head: true }).is('read_at', null);
    if (error) return;
    unreadNotes = count || 0;
    $('noteBadge').hidden = !unreadNotes; $('noteBadge').textContent = unreadNotes;
    homeSupNote();
  }
  async function loadNotes() {
    if (!supervisor || !db) return;
    const [{ data: rows, error }, { data: staffRows }] = await Promise.all([
      db.from('ace_lead_notes').select('*').order('created_at', { ascending: false }).limit(100),
      db.from('ace_staff').select('user_id,name,email,role')]);
    if (error) { $('noteListStatus').textContent = /schema cache|does not exist/i.test(error.message) ? 'Notes aren’t set up in the database yet (see README.md).' : 'Could not load notes: ' + error.message; return; }
    $('noteListStatus').textContent = '';
    noteCountUnread();
    const staffById = new Map((staffRows || []).map(p => [p.user_id, p]));
    if (!rows.length) { $('noteList').replaceChildren(el('p', 'emptyNote', 'No notes yet.')); return; }
    $('noteList').replaceChildren(...rows.map(r => {
      const who = staffById.get(r.from_id);
      const box = el('div', 'noteItem' + (r.read_at ? '' : ' unread'));
      const head = el('div', 'cardHead');
      const by = el('p', 'repBy');
      by.append(el('span', null, 'From '), el('strong', null, who?.name || r.from_name || 'Unknown'));
      if (who?.email) by.append(document.createTextNode(' (' + who.email + ')'));
      if (who?.role) by.append(document.createTextNode(' · ' + (ROLE_NAMES[who.role] || who.role)));
      if (!r.read_at) by.append(document.createTextNode(' '), el('span', 'statusPill now', 'New'));
      const btns = el('span', 'btnRow');
      btns.append(smallBtn(r.read_at ? 'Mark unread' : 'Mark as read', r.read_at ? '' : 'primary', async () => {
        const { error: e } = await db.from('ace_lead_notes').update({ read_at: r.read_at ? null : new Date().toISOString() }).eq('id', r.id);
        if (e) $('noteListStatus').textContent = 'Could not update: ' + e.message; else loadNotes();
      }), smallBtn('Delete', 'danger', async () => {
        if (!confirm('Delete this note? This can’t be undone.')) return;
        const { error: e } = await db.from('ace_lead_notes').delete().eq('id', r.id);
        if (e) $('noteListStatus').textContent = 'Could not delete: ' + e.message; else loadNotes();
      }));
      head.append(by, btns);
      box.append(head, el('p', 'prose', r.body), el('span', 'hint', new Date(r.created_at).toLocaleString()));
      return box;
    }));
  }

  /* ---------- Time off ---------- */
  const TO_STATUS = { pending: 'Pending', approved: 'Approved', denied: 'Denied', cancelled: 'Cancelled' };
  const toWhen = r => r.start_date === r.end_date
    ? longDate(r.start_date) + ' · ' + (r.shift || 'All day')
    : fmtDate(r.start_date) + ' – ' + fmtDate(r.end_date) + ' · All day';
  const notSetUp = e => /schema cache|does not exist/i.test(e.message);

  // Morning, Afternoon and Evening are always offered. For one day, each shows that day's hours
  // (Friday's afternoon can differ), plus any other shift that day has.
  const TO_SHIFTS = STD_SHIFTS;
  function toFillShifts() {
    const date = $('toStart').value, multi = $('toEnd').value && $('toEnd').value > date;
    const day = date && !multi ? schedFor(weekKey(date)).days.find(d => d.day === dayOf(date)) : null;
    const prevPart = shiftPart($('toShift').value);
    const opts = TO_SHIFTS.map(s => {
      const real = day?.sessions.find(x => shiftPart(x.label) === shiftPart(s.label) && x.time);
      const name = shiftName(real || s);
      return new Option(multi ? s.label + ' shifts (each day)' : name, real ? name : shiftName(s));
    });
    (day?.sessions || []).forEach(x => { if (!TO_SHIFTS.some(s => shiftPart(s.label) === shiftPart(x.label))) opts.push(new Option(shiftName(x), shiftName(x))); });
    $('toShift').replaceChildren(new Option(multi ? 'All day, every day' : 'All day', ''), ...opts);
    const keep = [...$('toShift').options].find(o => o.value && shiftPart(o.value) === prevPart);
    $('toShift').value = keep ? keep.value : '';
    $('toShift').disabled = false;
  }
  $('toStart').onchange = toFillShifts;
  $('toEnd').onchange = toFillShifts;

  $('toSend').onclick = async () => {
    const start = $('toStart').value, end = $('toEnd').value || start, today = ymd(new Date());
    if (!start) { $('toStatus').textContent = 'Choose the date you need off.'; return; }
    if (start < today) { $('toStatus').textContent = 'Choose today or a later date.'; return; }
    if (end < start) { $('toStatus').textContent = 'The “through” date is before the first date.'; return; }
    $('toSend').disabled = true; $('toStatus').textContent = 'Sending…';
    const { error } = await db.from('ace_time_off').insert({ user_id: me.id, start_date: start, end_date: end, shift: $('toShift').value, reason: $('toReason').value.trim() });
    $('toSend').disabled = false;
    if (error) { $('toStatus').textContent = notSetUp(error) ? 'Time off requests aren’t set up in the database yet (see README.md).' : 'Could not send: ' + error.message; return; }
    $('toStart').value = $('toEnd').value = $('toReason').value = ''; toFillShifts();
    $('toStatus').textContent = 'Sent. You’ll see the supervisor’s answer below.';
    loadMyTimeOff();
  };

  // Telling people about decisions: shown on their home page until they dismiss it or open the Time off page.
  // Remembered per browser; a changed decision counts as new.
  const SEEN_KEY = 'aceSeenTimeOff';
  const seenDecisions = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch (e) { return new Set(); } };
  const decisionKey = r => (r.slots ? 'av:' : '') + r.id + ':' + r.status + ':' + (r.decided_at || '');
  function markAvSeen(rows) { markDecisionsSeen(rows.filter(r => r.decided_at && (r.status === 'approved' || r.status === 'denied'))); }
  function markDecisionsSeen(rows) {
    const s = seenDecisions();
    rows.filter(r => r.status === 'approved' || r.status === 'denied').forEach(r => s.add(decisionKey(r)));
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-200))); } catch (e) { /* storage full or blocked */ }
  }
  async function toCheckDecisions() {
    if (!db || !me) return;
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const { data: rows, error } = await db.from('ace_time_off').select('id,start_date,end_date,shift,status,reply,decided_at')
      .eq('user_id', me.id).in('status', ['approved', 'denied']).gte('decided_at', since).order('decided_at', { ascending: false });
    if (error) return;
    const { data: avRows } = await db.from('ace_availability_log').select('id,slots,status,reply,decided_at,created_at')
      .eq('user_id', me.id).in('status', ['approved', 'denied']).gte('decided_at', since).order('decided_at', { ascending: false });
    const seen = seenDecisions();
    const fresh = rows.concat(avRows || []).filter(r => !seen.has(decisionKey(r)));
    $('toNavBadge').hidden = !fresh.length; $('toNavBadge').textContent = fresh.length;
    $('homeTimeOff').hidden = !fresh.length;
    $('homeTimeOffList').replaceChildren(...fresh.map(r => {
      const box = el('div', 'toNote ' + r.status);
      const p = el('p');
      if (r.slots) p.append(document.createTextNode('Your availability change from '), el('strong', null, new Date(r.created_at).toLocaleDateString()), document.createTextNode(' was '), el('span', 'toPill ' + r.status, r.status === 'approved' ? 'Approved' : 'Not approved'), document.createTextNode('.'));
      else p.append(document.createTextNode('Your time off request for '), el('strong', null, toWhen(r)), document.createTextNode(' was '), el('span', 'toPill ' + r.status, r.status === 'approved' ? 'Approved' : 'Denied'), document.createTextNode('.'));
      box.append(p);
      if (r.reply) { const q = el('p', 'toReply'); q.append(el('strong', null, 'Supervisor: '), document.createTextNode(r.reply)); box.append(q); }
      box.append(smallBtn('Got it', '', () => { markDecisionsSeen([r]); toCheckDecisions(); }));
      return box;
    }));
  }

  async function loadMyTimeOff() {
    const { data: rows, error } = await db.from('ace_time_off').select('*').eq('user_id', me.id).order('start_date', { ascending: false }).limit(20);
    if (error) { $('toMine').replaceChildren(el('p', 'emptyNote', notSetUp(error) ? 'Time off requests aren’t set up yet.' : 'Could not load your requests.')); return; }
    markDecisionsSeen(rows); toCheckDecisions();
    if (!rows.length) { $('toMine').replaceChildren(el('p', 'emptyNote', 'You haven’t asked for any time off yet.')); return; }
    $('toMine').replaceChildren(...rows.map(r => {
      const row = el('div', 'toRow');
      const head = el('div', 'cardHead');
      const t = el('div'); t.append(el('strong', null, toWhen(r)), document.createTextNode(' '), el('span', 'toPill ' + r.status, TO_STATUS[r.status] || r.status));
      head.append(t);
      if (r.status === 'pending') head.append(smallBtn('Cancel request', '', async () => {
        if (!confirm('Cancel this time off request?')) return;
        const { error: e } = await db.from('ace_time_off').update({ status: 'cancelled' }).eq('id', r.id);
        if (e) $('toStatus').textContent = 'Could not cancel: ' + e.message; else loadMyTimeOff();
      }));
      row.append(head);
      if (r.reason) row.append(el('p', 'toReason', r.reason));
      if (r.reply) { const p = el('p', 'toReply'); p.append(el('strong', null, 'Supervisor: '), document.createTextNode(r.reply)); row.append(p); }
      return row;
    }));
  }

  function renderTimeOffPage() {
    if (!db || !me) return;
    toFillShifts();
    loadMyTimeOff();
    loadMyAvailability();
  }

  /* ---------- Availability ---------- */
  // The questionnaire follows the regular weekly schedule: one box per shift each day has.
  function avShifts() {
    const days = (data('schedule')?.days || []).filter(d => d.sessions.length);
    const order = l => { const i = STD_SHIFTS.findIndex(x => shiftPart(x.label) === shiftPart(l)); return i < 0 ? STD_SHIFTS.length : i; };
    const labels = [];
    days.forEach(d => d.sessions.forEach(s => { const l = (s.label || 'Shift').trim(); if (!labels.some(x => shiftPart(x) === shiftPart(l))) labels.push(l); }));
    labels.sort((a, b) => order(a) - order(b));
    return { labels, days: days.map(d => ({ day: d.day, cells: labels.map(l => { const s = d.sessions.find(x => shiftPart(x.label || 'Shift') === shiftPart(l)); return s ? { key: d.day + '|' + l, time: s.time } : null; }) })) };
  }
  // A day-by-shift table; cell(c, day) fills each cell that has a shift.
  function avTable(cell) {
    const { labels, days } = avShifts();
    if (!days.length) return el('p', 'emptyNote', 'The schedule has no shifts yet.');
    const t = el('table', 'avTable');
    const hr = el('tr'); hr.append(el('th', null, ''), ...labels.map(l => el('th', null, l)));
    const head = el('thead'); head.append(hr);
    const body = el('tbody');
    days.forEach(d => {
      const tr = el('tr'); const th = el('th', null, d.day); th.scope = 'row'; tr.append(th);
      d.cells.forEach(c => { const td = el('td'); if (c) cell(td, c, d.day); else { td.className = 'none'; td.textContent = '—'; } tr.append(td); });
      body.append(tr);
    });
    t.append(head, body);
    const wrap = el('div', 'avWrap'); wrap.append(t);
    return wrap;
  }
  // Slots in schedule order, grouped by day: "Monday: Afternoon, Evening · Friday: Afternoon".
  const avDayOrder = k => DAYS.indexOf(k.split('|')[0]) * 10 + STD_SHIFTS.findIndex(x => shiftPart(x.label) === shiftPart(k.split('|')[1]));
  function avSlotsText(slots) {
    const by = new Map();
    [...(slots || [])].sort((a, b) => avDayOrder(a) - avDayOrder(b)).forEach(k => { const [d, l] = k.split('|'); if (!by.has(d)) by.set(d, []); by.get(d).push(l); });
    return by.size ? [...by].map(([d, ls]) => d + ': ' + ls.join(', ')).join(' · ') : 'No shifts checked';
  }
  const avShort = k => { const [d, l] = k.split('|'); return d.slice(0, 3) + ' ' + l.toLowerCase(); };
  // Each saved version, newest first, with what changed from the one before.
  const AV_STATUS = { pending: ['pending', 'Waiting for approval'], approved: ['approved', 'Approved'], denied: ['denied', 'Not approved'], replaced: ['cancelled', 'Replaced by a newer change'], cancelled: ['cancelled', 'Cancelled'] };
  const avSorted = list => [...list].sort((a, b) => avDayOrder(a) - avDayOrder(b));
  function avChange(slots, base, notes) {   // what a version adds and removes, compared with the approved availability before it
    const ch = el('p', 'avLogChange');
    if (!base) { ch.append(el('span', 'hint', 'First time sent.')); return ch; }
    const added = avSorted((slots || []).filter(k => !(base.slots || []).includes(k)));
    const removed = avSorted((base.slots || []).filter(k => !(slots || []).includes(k)));
    if (added.length) ch.append(el('span', 'avAdd', '+ ' + added.map(avShort).join(', ')));
    if (removed.length) ch.append(el('span', 'avDel', '− ' + removed.map(avShort).join(', ')));
    if (!added.length && !removed.length) ch.append(el('span', 'hint', (base.notes || '') !== (notes || '') ? 'Same shifts; comments changed.' : 'No changes.'));
    return ch;
  }
  // Each version sent, newest first. opts.onEdit / opts.onCancel only on a person's own record.
  function avHistory(rows, opts = {}) {
    if (!rows || !rows.length) return el('p', 'emptyNote', 'Nothing sent yet.');
    const ul = el('ul', 'avLog');
    const currentId = (rows.find(r => !r.deleted && (r.status || 'approved') === 'approved') || {}).id;
    rows.forEach((r, i) => {
      const li = el('li');
      const head = el('div', 'avLogHead');
      head.append(el('strong', null, new Date(r.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })));
      if (r.deleted) { head.append(el('span', 'toPill denied', 'Deleted')); li.append(head, el('p', 'avLogSlots', 'Availability deleted.')); ul.append(li); return; }
      const st = r.status || 'approved';
      if (st === 'approved' && r.id === currentId) head.append(el('span', 'toPill approved', 'Current'));
      else { const [cls, label] = AV_STATUS[st] || ['cancelled', st]; head.append(el('span', 'toPill ' + cls, label)); }
      li.append(head, el('p', 'avLogSlots', avSlotsText(r.slots)));
      const base = rows.slice(i + 1).find(x => !x.deleted && (x.status || 'approved') === 'approved');
      li.append(avChange(r.slots, base, r.notes));
      if (r.notes) li.append(el('p', 'avNote', '“' + r.notes + '”'));
      if (r.reply) { const q = el('p', 'toReply'); q.append(el('strong', null, 'Supervisor: '), document.createTextNode(r.reply)); li.append(q); }
      const btns = el('div', 'btnRow');
      if (opts.onCancel && st === 'pending') btns.append(smallBtn('Cancel request', null, () => opts.onCancel(r)));
      if (opts.onEdit && r.id !== opts.inForm) btns.append(smallBtn('Edit this version', null, () => opts.onEdit(r), 'Edit your availability from ' + new Date(r.created_at).toLocaleDateString()));
      if (btns.childElementCount) li.append(btns);
      ul.append(li);
    });
    return ul;
  }

  let avMine = null;
  const avSame = (x, y) => avSorted(x.slots || []).join() === avSorted(y.slots || []).join() && (x.notes || '').trim() === (y.notes || '').trim();
  async function loadMyAvailability() {
    if (!db || !me) return;
    const [{ data: row, error }, { data: log }] = await Promise.all([
      db.from('ace_availability').select('slots,notes,updated_at').eq('user_id', me.id).maybeSingle(),
      db.from('ace_availability_log').select('id,slots,notes,created_at,deleted,status,reply,decided_at').eq('user_id', me.id).order('created_at', { ascending: false }).limit(50)]);
    if (error) { $('avStatus').textContent = notSetUp(error) ? 'Availability isn’t set up in the database yet.' : 'Could not load your availability.'; }
    const pending = (log || []).find(r => r.status === 'pending');
    avMine = row || { slots: [], notes: '' };
    const shown = pending || avMine;
    const fill = v => {
      const want = new Set(v.slots || []);
      $('avGrid').querySelectorAll('input[type=checkbox]').forEach(bx => { bx.checked = want.has(bx.value); });
      $('avNotes').value = v.notes || '';
    };
    $('avGrid').replaceChildren(avTable((td, c, day) => {
      const lab = el('label', 'avBox');
      const box = el('input'); box.type = 'checkbox'; box.value = c.key;
      box.setAttribute('aria-label', day + ' ' + c.key.split('|')[1] + (c.time ? ', ' + c.time : ''));
      lab.append(box, el('span', null, c.time || 'Available'));
      td.append(lab);
    }));
    fill(shown);
    const approvedId = ((log || []).find(r => !r.deleted && (r.status || 'approved') === 'approved') || {}).id;
    $('avMyLog').replaceChildren(avHistory(log || [], {
      inForm: pending ? pending.id : approvedId,
      onEdit: r => {   // copy an older version into the form; sending it makes a new request (the record never changes)
        fill(r);
        $('avStatus').textContent = 'Your availability from ' + new Date(r.created_at).toLocaleDateString() + ' is filled in above. Make any changes, then press Send for approval.';
        $('avCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      onCancel: async r => {
        if (!confirm('Cancel this availability change? Your approved availability stays the same.')) return;
        const { error: e } = await db.rpc('ace_availability_cancel', { p_id: r.id });
        $('avStatus').textContent = e ? 'Could not cancel: ' + e.message : 'Cancelled. Your approved availability hasn’t changed.';
        loadMyAvailability();
      }
    }));
    markAvSeen(log || []); toCheckDecisions();
    $('avUpdated').textContent = pending
      ? 'You sent a change on ' + new Date(pending.created_at).toLocaleDateString() + '. It’s waiting for a supervisor to approve it; until then you’re scheduled using your approved availability. Sending another change replaces this one.'
      : row?.updated_at ? 'Your approved availability is shown below. If it changes, update it and send it for approval.'
      : 'Let us know when you can work. A supervisor will approve it. Send a change any time your schedule changes (a new semester, a new job, classes).';
  }
  $('avSave').onclick = async () => {
    if (!db || !me) return;
    const slots = [...$('avGrid').querySelectorAll('input:checked')].map(b => b.value);
    const notes = $('avNotes').value.trim();
    if (avMine && (avMine.slots?.length || avMine.notes) && avSame({ slots, notes }, avMine)) { $('avStatus').textContent = 'That’s the same as your approved availability, so there’s nothing to send.'; return; }
    if (!slots.length && !confirm('You haven’t checked any shifts. Send that you aren’t available for any shifts?')) return;
    $('avStatus').textContent = 'Sending…';
    const { error } = await db.from('ace_availability_log').insert({ user_id: me.id, slots, notes });
    if (error) { $('avStatus').textContent = notSetUp(error) ? 'Availability isn’t set up in the database yet.' : 'Could not send: ' + error.message; return; }
    $('avStatus').textContent = 'Sent for approval. You’ll see the supervisor’s answer here and on your home page.';
    if (supervisor) { loadAvailability(); toCountPending(); }
    loadMyAvailability();
  };

  // Supervisors: unwanted shift flags, oldest first.
  async function loadFlagList() {
    if (!supervisor || !db) return;
    const [{ data: rows, error }, { data: staff }] = await Promise.all([
      db.from('ace_shift_flags').select('id,user_id,day,label,note,created_at').is('resolved_at', null).order('created_at'),
      db.from('ace_staff').select('user_id,name,email')]);
    if (error) { $('flagListStatus').textContent = notSetUp(error) ? 'Shift flags aren’t set up in the database yet.' : 'Could not load flags: ' + error.message; return; }
    const nameOf = id => { const s = (staff || []).find(x => x.user_id === id); return (s?.name || '').trim() || (s?.email || '').split('@')[0] || 'Someone'; };
    if (!rows.length) { $('flagList').replaceChildren(el('p', 'emptyNote', 'No one has flagged a shift.')); return; }
    const ul = el('ul', 'avPeopleList');
    rows.forEach(r => {
      const li = el('li');
      li.append(el('strong', null, nameOf(r.user_id)), document.createTextNode(' · ⚑ ' + r.day + ' ' + (r.label || '')), el('span', 'hint', ' · flagged ' + new Date(r.created_at).toLocaleDateString()));
      if (r.note) li.append(el('p', 'avNote', '“' + r.note + '”'));
      const row = el('div', 'btnRow');
      row.append(smallBtn('Mark handled', null, async () => {
        const { error: e } = await db.from('ace_shift_flags').update({ resolved_at: new Date().toISOString(), resolved_by: me.id }).eq('id', r.id);
        $('flagListStatus').textContent = e ? 'Could not save: ' + e.message : 'Marked handled.';
        loadFlagList(); loadEdFlags(); toCountPending();
      }, 'Mark ' + nameOf(r.user_id) + '’s ' + r.day + ' flag handled'));
      li.append(row);
      ul.append(li);
    });
    $('flagList').replaceChildren(ul);
  }

  // Supervisors: changes waiting for approval, oldest first.
  function renderAvPending(list, rows) {
    const nameOf = id => { const s = list.staff.find(x => x.user_id === id); return (s?.name || '').trim() || (s?.email || '').split('@')[0] || 'Someone'; };
    if (!rows.length) { $('avPending').replaceChildren(); return; }
    const ul = el('ul', 'avPeopleList avPendingList');
    rows.forEach(r => {
      const li = el('li');
      const cur = list.find(x => x.source === 'portal' && x.user_id === r.user_id);
      li.append(el('strong', null, nameOf(r.user_id)), el('span', 'hint', ' · sent ' + new Date(r.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })));
      li.append(el('p', 'avLogSlots', avSlotsText(r.slots)), avChange(r.slots, cur || null, r.notes));
      if (r.notes) li.append(el('p', 'avNote', '“' + r.notes + '”'));
      const btns = el('div', 'btnRow');
      const decide = async (ok) => {
        let reply = '';
        if (!ok) { reply = prompt('Not approving ' + nameOf(r.user_id) + '’s availability change. Add a note for them (optional):', ''); if (reply === null) return; }
        const { error } = await db.rpc('ace_availability_decide', { p_id: r.id, p_approve: ok, p_reply: reply });
        loadEdAvail(); toCountPending();
        await loadAvailability();
        $('avListStatus').textContent = error ? 'Could not save: ' + error.message : ok ? 'Approved. ' + nameOf(r.user_id) + '’s availability is updated.' : 'Marked not approved. ' + nameOf(r.user_id) + ' will see ' + (reply ? 'your note.' : 'that it wasn’t approved.');
      };
      btns.append(smallBtn('Approve', 'primary', () => decide(true)), smallBtn('Not approved', 'danger', () => decide(false)));
      li.append(btns);
      ul.append(li);
    });
    $('avPending').replaceChildren(el('h3', null, 'Availability Changes Waiting for Approval (' + rows.length + ')'), ul);
  }

  // Supervisors: who is available for each shift, plus everyone's comments.
  async function loadAvailability() {
    if (!supervisor || !db) return;
    const list = await loadAvailAll();
    if (!list) return;
    $('avListStatus').textContent = '';
    const { data: logRows } = await db.from('ace_availability_log').select('id,user_id,slots,notes,created_at,deleted,status,reply,decided_at').order('created_at', { ascending: false }).limit(1000);
    renderAvPending(list, (logRows || []).filter(r => r.status === 'pending').reverse());
    const logBy = new Map();
    (logRows || []).forEach(r => { if (!logBy.has(r.user_id)) logBy.set(r.user_id, []); logBy.get(r.user_id).push(r); });
    $('avSummary').replaceChildren(avTable((td, c, day) => {
      const who = list.filter(r => hasSlot(r, day, { label: c.key.split('|')[1] })).map(r => r.short);
      td.append(el('div', 'avTime', c.time || ''), el('div', 'avCount', who.length + ' available'));
      if (who.length) td.append(el('div', 'avNames', who.join(', ')));
    }));
    const missing = list.staff.filter(p => p.role !== 'supervisor' && !list.some(r => r.user_id === p.user_id || r.name.toLowerCase() === (p.name || '').trim().toLowerCase())).map(p => (p.name || '').trim() || (p.email || '').split('@')[0]).sort();
    const out = [];
    if (list.length) {
      const ul = el('ul', 'avPeopleList');
      list.forEach(r => {
        const li = el('li');
        const meta = [(r.slots.length) + ' shift' + (r.slots.length === 1 ? '' : 's'), r.hours ? 'wants ' + r.hours + ' hrs' : '', r.start_date ? 'starts ' + fmtDate(r.start_date) : '',
          r.source === 'sheet' ? 'from ' + (r.from || 'a spreadsheet') : 'answered in the portal ' + new Date(r.updated_at).toLocaleDateString()].filter(Boolean).join(' · ');
        li.append(el('strong', null, r.name), el('span', 'hint', ' · ' + meta));
        if (r.source === 'sheet') li.append(document.createTextNode(' '), smallBtn('Remove', 'danger', async () => {
          if (!confirm('Remove ' + r.name + '’s spreadsheet availability?')) return;
          const { error: e } = await db.from('ace_availability_sheet').delete().eq('id', r.id);
          if (e) $('avListStatus').textContent = 'Could not remove: ' + e.message; else { loadAvailability(); loadEdAvail(); }
        }, 'Remove ' + r.name + '’s spreadsheet availability'));
        if (r.notes) li.append(el('p', 'avNote', r.notes));
        const hist = r.user_id && logBy.get(r.user_id);
        if (hist && hist.length) {
          const det = el('details', 'avLogWrap');
          det.append(el('summary', null, 'Availability Record (' + hist.length + ' sent)'), avHistory(hist));
          li.append(det);
        }
        ul.append(li);
      });
      out.push(el('h3', null, 'Responses and Comments'), ul);
    } else out.push(el('p', 'emptyNote', 'No one has filled in their availability yet.'));
    if (missing.length) out.push(el('p', 'hint', 'Haven’t answered in the portal yet: ' + missing.join(', ')));
    $('avPeople').replaceChildren(...out);
  }


  // Supervisors
  async function toCountPending() {
    if (!supervisor || !db) return;
    const [{ count, error }, { count: avCount }, { count: flagCount }] = await Promise.all([
      db.from('ace_time_off').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      db.from('ace_availability_log').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      db.from('ace_shift_flags').select('id', { count: 'exact', head: true }).is('resolved_at', null)]);
    if (error) return;
    pendingTimeOff = count || 0; pendingAvail = avCount || 0; openFlags = flagCount || 0;
    const both = pendingTimeOff + pendingAvail;
    $('toBadge').hidden = !both; $('toBadge').textContent = both;
    homeSupNote();
  }
  async function loadTimeOff() {
    if (!supervisor || !db) return;
    let q = db.from('ace_time_off').select('*').order('start_date', { ascending: true }).limit(200);
    if ($('toPendingOnly').checked) q = q.eq('status', 'pending');
    const [{ data: rows, error }, { data: staffRows }] = await Promise.all([q, db.from('ace_staff').select('user_id,name,email,role')]);
    if (error) { $('toListStatus').textContent = notSetUp(error) ? 'Time off requests aren’t set up in the database yet (see README.md).' : 'Could not load requests: ' + error.message; return; }
    $('toListStatus').textContent = '';
    toCountPending();
    const staffById = new Map((staffRows || []).map(p => [p.user_id, p]));
    // Pending first (soonest first), then everything else (most recent first).
    const pending = rows.filter(r => r.status === 'pending');
    const rest = rows.filter(r => r.status !== 'pending').sort((a, b) => b.start_date.localeCompare(a.start_date));
    if (!rows.length) { $('toList').replaceChildren(el('p', 'card emptyNote', $('toPendingOnly').checked ? 'No pending requests.' : 'No time off requests yet.')); return; }
    $('toList').replaceChildren(...[...pending, ...rest].map(r => {
      const who = staffById.get(r.user_id);
      const c = el('div', 'card toCard ' + r.status);
      const head = el('div', 'cardHead');
      const t = el('div');
      const h = el('h3', null, toWhen(r)); h.append(document.createTextNode(' '), el('span', 'toPill ' + r.status, TO_STATUS[r.status] || r.status));
      const by = el('p', 'repBy');
      by.append(el('span', null, 'From '), el('strong', null, who?.name || r.user_name || 'Unknown'));
      if (who?.email) by.append(document.createTextNode(' (' + who.email + ')'));
      if (who?.role) by.append(document.createTextNode(' · ' + (ROLE_NAMES[who.role] || who.role)));
      t.append(h, by, el('p', 'hint', 'Asked ' + new Date(r.created_at).toLocaleString() + (r.decided_at ? ' · decided ' + new Date(r.decided_at).toLocaleString() : '')));
      head.append(t);
      head.append(smallBtn('Delete', 'danger', async () => {
        if (!confirm('Delete this request? This can’t be undone.')) return;
        const { error: e } = await db.from('ace_time_off').delete().eq('id', r.id);
        if (e) $('toListStatus').textContent = 'Could not delete: ' + e.message; else loadTimeOff();
      }));
      c.append(head);
      if (r.reason) { const p = el('p', 'toReason'); p.append(el('strong', null, 'Reason: '), document.createTextNode(r.reason)); c.append(p); }
      if (r.status === 'cancelled') { c.append(el('p', 'hint', 'They cancelled this request.')); return c; }
      const replyId = 'toReply_' + r.id;
      const lab = el('label', null, 'Reply (optional, they’ll see it)'); lab.htmlFor = replyId;
      const reply = el('textarea'); reply.id = replyId; reply.rows = 2; reply.maxLength = 2000; reply.value = r.reply || '';
      const decide = async status => {
        const { error: e } = await db.from('ace_time_off').update({ status, reply: reply.value.trim(), decided_at: new Date().toISOString(), decided_by: me.id }).eq('id', r.id);
        if (e) $('toListStatus').textContent = 'Could not save: ' + e.message; else { loadTimeOff(); loadEdOff(); }
      };
      const btns = el('div', 'btnRow');
      if (r.status !== 'approved') btns.append(smallBtn(r.status === 'denied' ? 'Change to approved' : 'Approve', 'primary', () => decide('approved')));
      if (r.status !== 'denied') btns.append(smallBtn(r.status === 'approved' ? 'Change to denied' : 'Deny', 'danger', () => decide('denied')));
      if ((r.status === 'approved' || r.status === 'denied') && who?.email) {
        const first = (who.name || '').split(' ')[0] || 'there';
        const word = r.status === 'approved' ? 'approved' : 'denied';
        const body = 'Hi ' + first + ',\n\nYour time off request for ' + toWhen(r) + ' has been ' + word + '.' + (r.reply ? '\n\n' + r.reply : '') + '\n\nThanks,\n' + (me.name || 'ACE');
        const a = el('a', 'control', '✉ Email ' + (who.name || who.email));
        a.href = 'mailto:' + encodeURIComponent(who.email) + '?subject=' + encodeURIComponent('Time off request ' + word) + '&body=' + encodeURIComponent(body);
        btns.append(a);
      }
      c.append(lab, reply, btns);
      return c;
    }));
  }
  $('toPendingOnly').onchange = loadTimeOff;

  /* ---------- Routing hook & startup ---------- */
  window.onRoute = key => {
    if (key === 'home') { renderHome(); repCountUnread(); noteCountUnread(); toCountPending(); toCheckDecisions(); }
    if (key === 'report') renderReportPage();
    if (key === 'notes') loadMyNotes();
    if (key === 'timeoff') renderTimeOffPage();
    if (key === 'training') renderLinks();
    if (key === 'schedule' && canSeeMarks()) { Object.keys(schedAtt).forEach(k => delete schedAtt[k]); renderSchedule(); }
    if (key === 'supervisor') { renderEditors(); loadPeople(); loadReports(); loadHours(); loadNotes(); loadTimeOff(); loadAvailability(); loadFlagList(); loadAttendance(); }
  };

  async function start() {
    showAuthStep('signin', 'Sign in with your USU email and the password your supervisor gave you.');
    if (!db) { authMsg('Shared backend not configured. See README.md.'); return; }
    const { data: { session } } = await db.auth.getSession();
    if (session) await afterSignIn();
    setInterval(() => { if (me) { loadContent(); repCountUnread(); noteCountUnread(); toCountPending(); toCheckDecisions(); } }, CFG.REFRESH_MS || 30000);
  }
  start();
})();
