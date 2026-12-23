'use strict';
// Schedule page (#schedule) and the supervisor "Schedule" tab.
// Depends on js/app.js for: $, db, CFG, isObj, sameTime, supervisor, campaigns.
// Stored in Supabase table `ace_schedule` (one row, id = 1), separate from the scripts,
// so publishing the schedule never conflicts with publishing scripts.
//
// Shape: { shifts:  [{ id, date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM', callers, notes }],
//          periods: [{ id, campaign, start: 'YYYY-MM-DD', end: 'YYYY-MM-DD', notes }] }

(() => {
  const emptySchedule = () => ({ shifts: [], periods: [] });
  let sched = emptySchedule();     // published schedule shown to callers
  let draft = null;                // supervisor's working copy while editing
  let schedAt = null;              // updated_at of the version last loaded/published
  let schedDirty = false;
  let loaded = false;
  let weekStart = mondayOf(new Date());

  /* ---------- Date helpers (local time, no UTC shifting) ---------- */
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function parseYmd(s) { const [y, m, d] = (s || '').split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null; }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function mondayOf(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); }
  const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const fmtShort = d => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  function fmtTime(t) {
    if (!/^\d\d:\d\d$/.test(t || '')) return t || '';
    const [h, m] = t.split(':').map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  const newId = () => Math.random().toString(36).slice(2, 10);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function clean(data) {
    const s = isObj(data) ? data : {};
    return {
      shifts: Array.isArray(s.shifts) ? s.shifts.filter(isObj) : [],
      periods: Array.isArray(s.periods) ? s.periods.filter(isObj) : []
    };
  }

  /* ---------- Backend ---------- */
  function note(text) { $('schedNote').hidden = !text; $('schedNote').querySelector('span').textContent = text || ''; }
  function schedStatus(t) { $('schedStatus').textContent = t; }
  function markSchedDirty() { schedDirty = true; schedStatus('Unpublished schedule changes. Callers will not see them until you publish.'); }

  async function loadSchedule({ force = false } = {}) {
    if (!db) { note('Shared backend not configured, so no schedule can be shown.'); renderView(); return; }
    const { data, error } = await db.from('ace_schedule').select('data,updated_at').eq('id', 1).maybeSingle();
    if (error) {
      note(/does not exist|schema cache/i.test(error.message)
        ? 'The schedule has not been set up yet. A supervisor needs to create the ace_schedule table (see README.md).'
        : 'Could not load the schedule: ' + error.message);
      renderView();
      return;
    }
    note('');
    loaded = true;
    if (!force && data && sameTime(data.updated_at, schedAt)) return;
    sched = clean(data?.data);
    schedAt = data?.updated_at || null;
    renderView();
    if (!schedDirty) { draft = structuredClone(sched); renderEditor(); }
  }

  async function publishSchedule() {
    if (!db || !supervisor) { schedStatus('Not connected or not signed in as a supervisor. The schedule has not been shared.'); return; }
    if (!loaded) { schedStatus('Not published: the shared schedule has not loaded yet. Reload the page and try again.'); return; }
    const problems = validate(draft);
    if (problems.length) { schedStatus('Not published. ' + problems.join(' ')); return; }
    const { data: live, error: readErr } = await db.from('ace_schedule').select('updated_at').eq('id', 1).maybeSingle();
    if (readErr) { schedStatus('Could not publish: ' + readErr.message); return; }
    if (live && !sameTime(live.updated_at, schedAt)) {
      schedStatus('Not published: another supervisor changed the schedule after you opened this page. Note your changes, click "Discard schedule changes", then re-apply them.');
      return;
    }
    const tidy = {
      shifts: draft.shifts.slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)),
      periods: draft.periods.slice().sort((a, b) => (a.start || '').localeCompare(b.start || ''))
    };
    const stamp = new Date().toISOString();
    const { data: saved, error } = await db.from('ace_schedule').upsert({ id: 1, data: tidy, updated_at: stamp }).select('updated_at').maybeSingle();
    if (error) { schedStatus('Could not publish: ' + error.message); return; }
    sched = tidy;
    draft = structuredClone(tidy);
    schedAt = saved?.updated_at || stamp;
    schedDirty = false;
    renderView();
    renderEditor();
    schedStatus('Schedule published to all callers.');
  }

  function validate(s) {
    const out = [];
    s.shifts.forEach((x, i) => {
      if (!parseYmd(x.date)) out.push(`Shift ${i + 1} needs a date.`);
      else if (x.start && x.end && x.end <= x.start) out.push(`Shift ${i + 1} ends before it starts.`);
    });
    s.periods.forEach((x, i) => {
      if (!(x.campaign || '').trim()) out.push(`Campaign row ${i + 1} needs a campaign name.`);
      if (!parseYmd(x.start) || !parseYmd(x.end)) out.push(`Campaign row ${i + 1} needs a start and end date.`);
      else if (x.end < x.start) out.push(`Campaign row ${i + 1} ends before it starts.`);
    });
    return out;
  }

  /* ---------- Caller view ---------- */
  const activeOn = (p, day) => p.start <= day && day <= p.end;

  function renderView() {
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const first = ymd(days[0]), last = ymd(days[6]), today = ymd(new Date());
    $('weekLabel').textContent = 'Week of ' + fmtShort(days[0]);
    $('weekToday').hidden = ymd(mondayOf(new Date())) === first;

    // Campaigns overlapping this week
    const weekCamps = sched.periods.filter(p => p.start <= last && p.end >= first);
    $('weekCampaigns').replaceChildren(...(weekCamps.length
      ? weekCamps.map(p => {
          const c = el('div', 'campChip');
          c.append(el('strong', null, p.campaign), el('small', null, fmtShort(parseYmd(p.start)) + ' – ' + fmtShort(parseYmd(p.end))));
          if (p.notes) c.append(el('small', null, p.notes));
          return c;
        })
      : [el('p', 'empty', 'No campaigns scheduled this week.')]));

    // Day cards
    $('weekGrid').replaceChildren(...days.map(d => {
      const key = ymd(d);
      const card = el('div', 'dayCard' + (key === today ? ' today' : '') + (key < today ? ' past' : ''));
      const head = el('div', 'dayHead');
      head.append(el('strong', null, fmtDay(d)));
      if (key === today) head.append(el('span', 'todayTag', 'Today'));
      card.append(head);
      const camps = sched.periods.filter(p => activeOn(p, key));
      if (camps.length) {
        const row = el('div', 'dayCamps');
        camps.forEach(p => row.append(el('span', 'campTag', p.campaign)));
        card.append(row);
      }
      const shifts = sched.shifts.filter(s => s.date === key).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
      if (!shifts.length) card.append(el('p', 'empty', 'No shifts'));
      shifts.forEach(s => {
        const sh = el('div', 'shift');
        const time = s.start || s.end ? fmtTime(s.start) + (s.end ? ' – ' + fmtTime(s.end) : '') : 'Time TBD';
        sh.append(el('div', 'shiftTime', time));
        if (s.callers) sh.append(el('div', 'shiftCallers', s.callers));
        if (s.notes) sh.append(el('div', 'shiftNotes', s.notes));
        card.append(sh);
      });
      return card;
    }));

    // Campaign calendar: current and upcoming
    const upcoming = sched.periods.filter(p => p.start && p.end >= today).sort((a, b) => a.start.localeCompare(b.start));
    const list = el('div', 'campList');
    if (!upcoming.length) list.append(el('p', 'empty', 'No current or upcoming campaigns.'));
    upcoming.forEach(p => {
      const row = el('div', 'campRow' + (activeOn(p, today) ? ' now' : ''));
      const dates = el('div', 'campDates', fmtShort(parseYmd(p.start)) + ' – ' + fmtShort(parseYmd(p.end)));
      const body = el('div');
      body.append(el('strong', null, p.campaign));
      if (activeOn(p, today)) body.append(el('span', 'todayTag', 'Running now'));
      if (p.notes) body.append(el('small', null, p.notes));
      row.append(dates, body);
      list.append(row);
    });
    $('campaignCalendar').replaceChildren(list);
  }

  $('weekPrev').onclick = () => { weekStart = addDays(weekStart, -7); renderView(); };
  $('weekNext').onclick = () => { weekStart = addDays(weekStart, 7); renderView(); };
  $('weekToday').onclick = () => { weekStart = mondayOf(new Date()); renderView(); };

  /* ---------- Supervisor editor ---------- */
  function field(label, type, value, onInput, extra = {}) {
    const wrap = el('div');
    const id = 'sf_' + newId();
    const lab = el('label', null, label); lab.htmlFor = id;
    const input = el('input'); input.id = id; input.type = type; input.value = value || '';
    const { list, ...props } = extra;
    Object.assign(input, props);
    if (list) input.setAttribute('list', list);
    input.addEventListener('input', () => { onInput(input.value); markSchedDirty(); });
    wrap.append(lab, input);
    return wrap;
  }

  function removeBtn(label, onClick) {
    const b = el('button', 'control danger', '✕'); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
    b.onclick = onClick;
    return b;
  }

  function renderEditor() {
    if (!draft) draft = structuredClone(sched);
    $('campaignNames').replaceChildren(...Object.keys(campaigns).map(n => { const o = el('option'); o.value = n; return o; }));

    const today = ymd(new Date());
    const shiftRows = draft.shifts.map((s, i) => {
      const row = el('div', 'schedRow shiftRow' + (s.date && s.date < today ? ' past' : ''));
      row.append(
        field('Date', 'date', s.date, v => { s.date = v; }),
        field('Start', 'time', s.start, v => { s.start = v; }),
        field('End', 'time', s.end, v => { s.end = v; }),
        field('Callers', 'text', s.callers, v => { s.callers = v; }, { placeholder: 'e.g., Jordan, Sam, Priya' }),
        field('Notes', 'text', s.notes, v => { s.notes = v; }, { placeholder: 'Optional' }),
        removeBtn('Remove shift ' + (i + 1), () => { draft.shifts.splice(i, 1); markSchedDirty(); renderEditor(); })
      );
      return row;
    });
    $('shiftRows').replaceChildren(...(shiftRows.length ? shiftRows : [el('p', 'empty', 'No shifts yet.')]));

    const periodRows = draft.periods.map((p, i) => {
      const row = el('div', 'schedRow periodRow');
      row.append(
        field('Campaign', 'text', p.campaign, v => { p.campaign = v; }, { list: 'campaignNames', placeholder: 'e.g., End of Year' }),
        field('Start date', 'date', p.start, v => { p.start = v; }),
        field('End date', 'date', p.end, v => { p.end = v; }),
        field('Notes', 'text', p.notes, v => { p.notes = v; }, { placeholder: 'Optional' }),
        removeBtn('Remove campaign row ' + (i + 1), () => { draft.periods.splice(i, 1); markSchedDirty(); renderEditor(); })
      );
      return row;
    });
    $('periodRows').replaceChildren(...(periodRows.length ? periodRows : [el('p', 'empty', 'No campaign dates yet.')]));
  }

  $('addShift').onclick = () => {
    // Start a new shift on the day after the last one, with the same hours, to speed up entry.
    const last = draft.shifts[draft.shifts.length - 1];
    const date = last && parseYmd(last.date) ? ymd(addDays(parseYmd(last.date), 1)) : ymd(new Date());
    draft.shifts.push({ id: newId(), date, start: last?.start || '', end: last?.end || '', callers: '', notes: '' });
    markSchedDirty(); renderEditor();
  };
  $('addPeriod').onclick = () => {
    draft.periods.push({ id: newId(), campaign: '', start: ymd(new Date()), end: '', notes: '' });
    markSchedDirty(); renderEditor();
  };
  $('saveSchedule').onclick = publishSchedule;
  $('discardSchedule').onclick = async () => {
    if (schedDirty && !confirm('Discard your unpublished schedule changes?')) return;
    schedDirty = false;
    schedStatus('');
    await loadSchedule({ force: true });
    draft = structuredClone(sched); renderEditor();
  };

  window.addEventListener('beforeunload', e => { if (schedDirty) { e.preventDefault(); e.returnValue = ''; } });
  window.onRoute = ({ sup, sched: onSchedule }) => {
    if (onSchedule) { loadSchedule(); renderView(); }
    if (sup) renderEditor();   // picks up any newly added campaign names
  };

  /* ---------- Startup ---------- */
  renderView();
  renderEditor();
  loadSchedule({ force: true });
  if (db) setInterval(() => { if (!schedDirty) loadSchedule(); }, CFG.REFRESH_MS || 30000);
})();
