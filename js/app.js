'use strict';
// USU ACE interactive calling guide.
// Depends on: js/config.js (window.ACE_CONFIG), js/script-default.js (const N), vendor/supabase.js

const $ = id => document.getElementById(id);
const CFG = window.ACE_CONFIG || {};
const clone = v => structuredClone(v);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sameTime = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);

/* ---------- State ---------- */
const defaultAsk = N.ask.script;
const defaultCampaigns = () => ({
  'End of Year': Array.from({ length: 7 }, (_, i) => ({ id: 'eoy' + (i + 1), name: 'First Ask ' + (i + 1), text: '' })),
  'Student Emergency Hardship Fund': [{ id: 'sehf', name: 'Student Emergency Hardship Fund', text: defaultAsk }]
});
let campaigns = defaultCampaigns();
let campaign = Object.keys(campaigns)[0];
let askId = campaigns[campaign][0].id;
let current = 'intro', history = [], labels = [];

let supervisor = false;
let dirty = false;          // supervisor has unpublished local edits: never overwrite them with a refresh
let publishedAt = null;     // updated_at of the shared version this page last loaded or published
let pending = null;         // newer shared version held back until the caller's current call ends

/* ---------- Backend ---------- */
const configured = /^https:\/\//.test(CFG.SUPABASE_URL || '') && !!CFG.SUPABASE_ANON_KEY && !CFG.SUPABASE_ANON_KEY.startsWith('YOUR_');
const db = configured && window.supabase
  ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { storage: window.sessionStorage, detectSessionInUrl: false } })
  : null;

function status(t) { $('status').textContent = t; if ($('seStatus')) $('seStatus').textContent = t; }
function markDirty() { dirty = true; $('draftBar').hidden = section !== 'scripts'; }
function clearDirty() { dirty = false; $('draftBar').hidden = true; }
function note(text, button) {
  $('updateNote').hidden = !text;
  $('updateNote').querySelector('span').textContent = text || '';
  $('applyUpdate').hidden = !button;
}

function applyShared(data) {
  campaigns = data.campaigns;
  publishedAt = data.updated_at;
  pending = null;
  note('');
  options();
  if (!effectiveNodes()[current]) { current = 'intro'; history = []; labels = []; }
  render();
}

async function refresh({ force = false } = {}) {
  if (!db) return;
  const { data, error } = await db.from('campaign_library').select('campaigns,updated_at').eq('id', 1).maybeSingle();
  if (error) {
    status('Unable to load shared scripts: ' + error.message);
    if (!publishedAt) note('Could not load the shared scripts right now, so the built-in default script is showing. Check your connection and reload the page.');
    return;
  }
  if (!data || !isObj(data.campaigns) || !Object.keys(data.campaigns).length) return;
  if (!force && sameTime(data.updated_at, publishedAt)) return;   // nothing new
  if (!force && dirty) return;                                     // keep the supervisor's draft
  const midCall = !force && publishedAt && current !== 'intro' && location.hash !== '#supervisor';
  if (midCall) { pending = data; note('Your supervisor published updated scripts. They will load when you start a new call.', true); return; }
  applyShared(data);
}

// Publishes the whole library. Refuses if someone else published since this page loaded,
// so one supervisor can never silently overwrite another's work.
async function persist(okMessage) {
  if (!db || !supervisor) { status('Not connected or not signed in as a supervisor. Changes have not been shared.'); return false; }
  const { data: live, error: readErr } = await db.from('campaign_library').select('updated_at').eq('id', 1).maybeSingle();
  if (readErr) { markDirty(); status('Could not publish: ' + readErr.message); return false; }
  if (live && !publishedAt) { markDirty(); status('Not published: the shared scripts have not finished loading. Use "Discard draft & reload published", then make your change again.'); return false; }
  if (live && !sameTime(live.updated_at, publishedAt)) {
    markDirty();
    status('Not published: another supervisor published changes after you opened this page. Copy any wording you need, click "Discard draft & reload published", then re-apply your change.');
    return false;
  }
  const stamp = new Date().toISOString();
  const { data: saved, error } = await db.from('campaign_library').upsert({ id: 1, campaigns, updated_at: stamp }).select('updated_at').maybeSingle();
  if (error) { markDirty(); status('Could not publish: ' + error.message); return false; }
  publishedAt = saved?.updated_at || stamp;
  clearDirty();
  status(okMessage || 'Published to all callers.');
  return true;
}

// Sign-in and roles live in js/portal.js, which calls this once it knows the person's role.
function setSupervisor(on) {
  supervisor = !!on;
  $('editTools').hidden = !supervisor;
}
$('discardDraft').onclick = async () => {
  if (!confirm('Discard your unpublished changes and load the latest published scripts?')) return;
  clearDirty();
  await refresh({ force: true });
  status('Loaded the latest published scripts.');
};

/* ---------- Script data helpers ---------- */
function selected() { return (campaigns[campaign] || []).find(a => a.id === askId); }

// Built-in steps merged with any per-ask flow overrides and custom steps.
function effectiveNodes(a = selected()) { return { ...N, ...(a?.flow?.nodes || {}) }; }

// Wording for a step: flow-editor wording > response-editor wording > built-in default.
function responseText(a, step) {
  if (a?.flow?.nodes?.[step]?.script !== undefined) return a.flow.nodes[step].script;
  if (a?.responses && Object.prototype.hasOwnProperty.call(a.responses, step)) return a.responses[step];
  return N[step]?.script || '';
}

// Editable copy of an ask's flow. Built-in steps are copied WITHOUT their wording, so later
// edits in the Response wording tab still take effect after a flow has been published.
function flowSnapshot(a) {
  const nodes = {};
  for (const [id, n] of Object.entries(N)) { const { script, ...structure } = n; nodes[id] = clone(structure); }
  Object.assign(nodes, clone(a?.flow?.nodes || {}));
  return { nodes };
}

function brokenLinks(nodes) {
  return Object.entries(nodes).flatMap(([from, n]) => (n.choices || []).filter(([, to]) => !nodes[to]).map(([, to]) => from + ' → ' + to));
}

/* ---------- Calling guide ---------- */
function fill(s) {
  const vals = {
    caller: $('caller').value.trim() || '[Student Name]',
    rank: $('rank').value.trim() || '[CLASS RANK]',
    alum: $('alum').value.trim() || '[FIRSTNAME]',
    full: $('full').value.trim() || '[FIRSTNAME LASTNAME]',
    amount: '', area: ''
  };
  return String(s || '').replace(/\{(\w+)\}/g, (_, k) => vals[k] ?? '');
}

function go(id, label) {
  if (id === 'intro' && pending) applyShared(pending);
  if (!effectiveNodes()[id]) return;
  if (id === 'intro') { history = []; labels = []; } else { history.push(current); labels.push(label); }
  current = id;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function render() {
  const nodes = effectiveNodes();
  if (!nodes[current]) { current = 'intro'; history = []; labels = []; }
  const n = nodes[current];
  $('stage').textContent = n.stage || '';
  $('title').textContent = n.title || '';
  $('hint').textContent = n.hint || 'Select the response that best matches the conversation.';
  let content = responseText(selected(), current);
  if (current === 'ask') {
    const a = selected();
    $('title').textContent = a?.name || 'Select a first ask';
    content = a?.text?.trim() || 'This first ask has not been added yet. Ask your supervisor to add the approved wording under Supervisor tools.';
    if (!a?.text?.trim()) $('hint').textContent = 'Placeholder only — do not use as a donor-facing script.';
  }
  if (current === 'gift') $('hint').textContent = 'Record the commitment in the approved USU calling system. Do not enter payment details here.';
  $('script').textContent = fill(content);
  $('choices').replaceChildren(...(n.choices || []).map(([label, target]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'choice'; b.textContent = label;
    b.onclick = () => go(target, label);
    return b;
  }));
  $('back').disabled = !history.length;
  $('trail').textContent = 'Conversation path: ' + (labels.length ? labels.join(' → ') : 'Opening');
  renderToc(nodes);
}

// Steps in the order a call normally reaches them (following buttons from the opening),
// then any steps no button leads to yet.
function stepOrder(nodes) {
  const order = [], seen = new Set(), queue = ['intro'];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id) || !nodes[id]) continue;
    seen.add(id); order.push(id);
    queue.push(...(nodes[id].choices || []).map(([, to]) => to));
  }
  return order.concat(Object.keys(nodes).filter(id => !seen.has(id)));
}

function stepTitle(id, n) { return id === 'ask' ? (selected()?.name || n.title) : (n.title || id); }

// Usual order of a call. Stages not listed here (e.g. custom steps) go just before Closing.
const STAGE_ORDER = ['Opening', 'No answer', 'Scheduling', 'Build rapport', 'First ask', 'Objection handling',
  'Gift commitment', 'Payment next steps', 'Payment objection', 'No gift today', '*', 'Closing', 'Complete'];

// Table of contents: lets anyone jump to any section without clicking through the call.
function renderToc(nodes) {
  const groups = new Map();   // stage -> step ids, in first-reached order
  for (const id of stepOrder(nodes)) {
    const stage = nodes[id].stage || 'Other';
    if (!groups.has(stage)) groups.set(stage, []);
    groups.get(stage).push(id);
  }
  const rank = s => { const i = STAGE_ORDER.indexOf(s); return i >= 0 ? i : STAGE_ORDER.indexOf('*'); };
  const stages = [...groups.keys()].sort((a, b) => rank(a) - rank(b));   // stable: unknown stages keep call order
  const items = [];
  for (const stage of stages) {
    const g = document.createElement('div');
    g.className = 'tocGroup'; g.textContent = stage;
    items.push(g);
    for (const id of groups.get(stage)) items.push(tocButton(id, nodes[id]));
  }
  $('toc').replaceChildren(...items);
}

function tocButton(id, n) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = stepTitle(id, n);
    if (id === current) b.setAttribute('aria-current', 'step');
    b.onclick = () => { if (id !== current) go(id, 'Jumped to ' + stepTitle(id, n)); };
    return b;
}

$('back').onclick = () => { if (!history.length) return; current = history.pop(); labels.pop(); render(); };
$('restart').onclick = () => {
  if (history.length && !confirm('Start a new call?')) return;
  for (const id of ['alum', 'full']) $(id).value = '';
  go('intro', '');
};
$('applyUpdate').onclick = () => { if (pending) applyShared(pending); };
['caller', 'rank', 'alum', 'full'].forEach(id => $(id).addEventListener('input', render));

function options() {
  const cs = Object.keys(campaigns);
  if (!cs.includes(campaign)) campaign = cs[0];
  $('campaign').replaceChildren(...cs.map(c => new Option(c, c)));
  $('campaign').value = campaign;
  const asks = campaigns[campaign] || [];
  if (!asks.some(a => a.id === askId)) askId = asks[0]?.id || '';
  $('firstask').replaceChildren(...asks.map(a => new Option(a.name, a.id)));
  $('firstask').value = askId;
  syncAdminPick();
  refreshFlowEditor();
}

$('campaign').onchange = () => { campaign = $('campaign').value; askId = campaigns[campaign]?.[0]?.id || ''; options(); go('intro', ''); };
$('firstask').onchange = () => { askId = $('firstask').value; syncAdminPick(); refreshFlowEditor(); render(); };

/* ---------- Supervisor: pickers, tabs, draft tracking ---------- */
function syncAdminPick() {
  for (const [src, dst] of [['campaign', 'adminCampaign'], ['firstask', 'adminAsk']]) {
    $(dst).replaceChildren(...[...$(src).options].map(o => new Option(o.text, o.value)));
    $(dst).value = $(src).value;
  }
}
$('adminCampaign').onchange = () => {
  if (!seLeave()) { $('adminCampaign').value = campaign; return; } $('campaign').value = $('adminCampaign').value; $('campaign').onchange(); };
$('adminAsk').onchange = () => {
  if (!seLeave()) { $('adminAsk').value = askId; return; } $('firstask').value = $('adminAsk').value; $('firstask').onchange(); };


// Supervisor tools sections. "Call scripts" holds the script editor; the others are one panel each.
const SECTIONS = { scripts: null, schedule: 'tabSched', campaigns: 'tabCamp', planned: 'tabPG', announcement: 'tabHome', training: 'tabLinks', reports: 'tabReports', hours: 'tabHours', attendance: 'tabAttend', notes: 'tabNotes', timeoff: 'tabTimeOff', people: 'tabPeople', contact: 'tabContact' };
let section = 'scripts';
function showSection(sec) {
  section = sec in SECTIONS ? sec : section;
  const scripts = section === 'scripts';
  document.querySelectorAll('.secBtn').forEach(b => b.dataset.sec === section ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  $('scriptEd').hidden = !scripts;
  $('scriptMore').hidden = !scripts;
  document.querySelector('.pickRow').hidden = !scripts;
  $('draftBar').hidden = !scripts || !dirty;
  for (const [k, id] of Object.entries(SECTIONS)) if (id) $(id).hidden = k !== section;
}

// Typing in any editor counts as a draft, so the 30-second refresh won't wipe it.
const draftFields = ['scriptname', 'flowTitle', 'flowText'];
$('editTools').addEventListener('input', e => {
  if (draftFields.includes(e.target.id) || e.target.closest('#flowEdges')) markDirty();
});

function requireSupervisor() {
  if (supervisor) return true;
  status('Supervisor sign-in required.');
  return false;
}

/* ---------- Call script editor: one outline of steps + one step editor ---------- */
// Wording of built-in steps lives in a.responses (and a.flow.nodes[id].script when a flow was
// published); headings, buttons and custom steps live in a.flow.nodes. Data formats are unchanged.
let seStep = 'ask';          // step open in the editor
let seEdited = false;        // editor has changes to this step that are not published yet
let seWasDirty = false;      // draft state before this step was opened, to undo a discarded edit

function flowTargets() {
  const s = $('flowScope').value;
  return s === 'all' ? Object.values(campaigns).flat() : s === 'campaign' ? (campaigns[campaign] || []) : [selected()].filter(Boolean);
}

function seCustomized(a, id) {
  if (id.startsWith('custom_')) return 'Custom step';
  if (id === 'ask') return '';
  const f = a?.flow?.nodes?.[id];
  const words = f?.script !== undefined || (a?.responses && Object.prototype.hasOwnProperty.call(a.responses, id));
  const shape = f && (f.title !== N[id]?.title || JSON.stringify(f.choices || []) !== JSON.stringify(N[id]?.choices || []));
  return words || shape ? 'Edited' : '';
}

// Ask before throwing away typed changes. Returns false if the supervisor wants to keep them.
function seLeave() {
  if (!seEdited) return true;
  if (!confirm('You have unpublished changes to this step. Discard them?')) return false;
  seEdited = false;
  if (!seWasDirty) clearDirty();
  return true;
}

function seOpen(id) {
  if (id === seStep && seEdited) return;
  if (!seLeave()) return;
  seStep = id;
  loadFlowNode();
  if (window.matchMedia('(max-width: 760px)').matches) $('seEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function refreshFlowEditor() {
  if (!effectiveNodes()[seStep]) seStep = 'ask';
  loadFlowNode();
}

function seOutline() {
  const nodes = effectiveNodes(), a = selected();
  const order = stepOrder(nodes), reached = new Set();
  for (const q = ['intro']; q.length;) { const id = q.shift(); if (reached.has(id) || !nodes[id]) continue; reached.add(id); q.push(...(nodes[id].choices || []).map(([, to]) => to)); }
  const groups = new Map();
  for (const id of order) { const st = nodes[id].stage || 'Other'; if (!groups.has(st)) groups.set(st, []); groups.get(st).push(id); }
  const rank = s => { const i = STAGE_ORDER.indexOf(s); return i >= 0 ? i : STAGE_ORDER.indexOf('*'); };
  const items = [];
  for (const st of [...groups.keys()].sort((x, y) => rank(x) - rank(y))) {
    const g = document.createElement('div'); g.className = 'tocGroup'; g.textContent = st; items.push(g);
    for (const id of groups.get(st)) {
      const n = nodes[id], b = document.createElement('button');
      b.type = 'button'; b.className = 'seItem';
      if (id === seStep) b.setAttribute('aria-current', 'step');
      const t = document.createElement('strong'); t.textContent = stepTitle(id, n);
      const s = document.createElement('small');
      const k = (n.choices || []).length, mark = seCustomized(a, id);
      s.textContent = [k ? k + ' button' + (k > 1 ? 's' : '') : 'Ends the call', mark, reached.has(id) ? '' : 'No button leads here'].filter(Boolean).join(' · ');
      if (!reached.has(id)) b.classList.add('orphan');
      b.append(t, s);
      b.onclick = () => seOpen(id);
      items.push(b);
    }
  }
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'control seAddStep'; add.textContent = '+ New step';
  add.onclick = () => { if (!seLeave()) return; const id = seNewStep(); if (id) { seStep = id; loadFlowNode(); $('flowText').focus(); } };
  items.push(add);
  $('seOutline').replaceChildren(...items);
}

function loadFlowNode() {
  const nodes = effectiveNodes(), id = seStep, n = nodes[id], a = selected();
  if (!n) return;
  const isAsk = id === 'ask', custom = id.startsWith('custom_');
  $('seStage').textContent = n.stage || 'Step';
  const mark = seCustomized(a, id);
  $('seBadge').hidden = !mark; $('seBadge').textContent = mark;
  $('seAskWrap').hidden = !isAsk;
  $('seTitleWrap').hidden = isAsk;
  $('scriptname').value = a?.name || '';
  $('flowTitle').value = n.title || '';
  $('flowTextLabel').textContent = isAsk ? 'First ask wording (exact approved text, saved for this first ask only)' : 'What the caller says';
  $('flowText').placeholder = isAsk ? 'Paste the exact approved first ask here' : '';
  $('flowText').value = isAsk ? (a?.text || '') : responseText(a, id);
  $('flowEdges').replaceChildren();
  (n.choices || []).forEach(([label, to]) => edgeRow(label, to));
  $('resetFlow').hidden = custom;
  $('resetFlow').textContent = isAsk ? 'Restore original buttons' : 'Restore original wording & buttons';
  $('deleteNode').hidden = !custom;
  $('removeask').hidden = !isAsk;
  seScopeNote();
  seEdited = false; seWasDirty = dirty;
  seOutline();
}

function seScopeNote() {
  const s = $('flowScope').value, many = flowTargets().length, plural = many === 1 ? '' : 's';
  const askNote = seStep === 'ask' ? ' The first ask wording itself is only saved for "' + (selected()?.name || '') + '".' : '';
  $('seScopeNote').textContent = s === 'all'
    ? 'Changes the general script: applies to all ' + many + ' script' + plural + ' in every campaign. New campaigns start from it too.' + askNote
    : s === 'campaign'
      ? 'Applies to all ' + many + ' first ask' + plural + ' in "' + campaign + '".' + askNote
      : 'Applies only to "' + (selected()?.name || '') + '".';
}

function seDestOptions(dest, value) {
  dest.replaceChildren();
  Object.entries(effectiveNodes()).forEach(([id, n]) => dest.add(new Option(stepTitle(id, n), id)));
  dest.add(new Option('＋ New step…', '__new'));
  dest.value = value;
}

function edgeRow(label = '', target = 'end') {
  const wrap = document.createElement('div'); wrap.className = 'edge';
  const input = document.createElement('input');
  input.placeholder = 'Button label (e.g. Not interested)'; input.value = label; input.setAttribute('aria-label', 'Response button label');
  const arrow = document.createElement('span'); arrow.className = 'edgeArrow'; arrow.textContent = 'opens';
  const dest = document.createElement('select'); dest.setAttribute('aria-label', 'Step this button opens');
  seDestOptions(dest, target);
  let last = target;
  dest.onchange = () => {
    if (dest.value !== '__new') { last = dest.value; return; }
    const id = seNewStep();
    if (!id) { dest.value = last; return; }
    for (const s of $('flowEdges').querySelectorAll('select')) seDestOptions(s, s === dest ? id : s.value);
    last = id;
  };
  const tools = document.createElement('span'); tools.className = 'edgeTools';
  const mk = (txt, title, fn, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.className = 'control ' + cls; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; tools.append(b); };
  const changed = () => { seEdited = true; markDirty(); };
  mk('↑', 'Move button up', () => { if (wrap.previousElementSibling) { wrap.parentNode.insertBefore(wrap, wrap.previousElementSibling); changed(); } });
  mk('↓', 'Move button down', () => { if (wrap.nextElementSibling) { wrap.parentNode.insertBefore(wrap.nextElementSibling, wrap); changed(); } });
  mk('Open step', 'Open the step this button leads to', () => { if (dest.value !== '__new') seOpen(dest.value); });
  mk('✕', 'Remove this button', () => { wrap.remove(); changed(); }, 'danger');
  wrap.append(input, arrow, dest, tools);
  $('flowEdges').append(wrap);
}

// Adds an empty custom step to the selected first ask's draft. It is shared with the other
// first asks when a step whose buttons lead to it is published "to every first ask".
function seNewStep() {
  if (!requireSupervisor()) return null;
  const a = selected(); if (!a) return null;
  const name = prompt('Name of the new step (e.g. "Already gave this year"):');
  if (!name?.trim()) return null;
  const id = 'custom_' + Date.now().toString(36);
  const flow = flowSnapshot(a);
  flow.nodes[id] = { stage: 'Custom step', title: name.trim(), script: '', choices: [['Close the call', 'end']] };
  a.flow = flow;
  markDirty();
  seOutline();
  status('New step "' + name.trim() + '" added to your draft. Make sure a button leads to it, then publish.');
  return id;
}

$('seChips').addEventListener('click', e => {
  const b = e.target.closest('[data-ins]'); if (!b) return;
  const t = $('flowText'), s = t.selectionStart ?? t.value.length, en = t.selectionEnd ?? s;
  t.setRangeText(b.dataset.ins, s, en, 'end'); t.focus();
  t.dispatchEvent(new Event('input', { bubbles: true }));
});
$('seEditor').addEventListener('input', () => { seEdited = true; });
$('flowScope').onchange = seScopeNote;
$('addEdge').onclick = () => { edgeRow('', 'end'); seEdited = true; markDirty(); $('flowEdges').lastElementChild.querySelector('input').focus(); };

$('deleteNode').onclick = async () => {
  if (!requireSupervisor()) return;
  const id = seStep;
  if (!id.startsWith('custom_')) { status('Built-in steps cannot be deleted.'); return; }
  if (!confirm('Delete this step and remove the buttons leading to it? This uses the "Save these changes to" choice.')) return;
  const targets = flowTargets().filter(a => a.flow?.nodes?.[id]);
  for (const a of targets) {
    delete a.flow.nodes[id];
    for (const node of Object.values(a.flow.nodes)) node.choices = (node.choices || []).filter(c => c[1] !== id);
  }
  markDirty(); seEdited = false; seStep = 'ask';
  await persist('Step deleted from ' + targets.length + ' first ask(s).');
  refreshFlowEditor(); render();
};

$('saveFlow').onclick = async () => {
  if (!requireSupervisor()) return;
  const src = selected(); if (!src) return;
  const id = seStep, text = $('flowText').value;
  const title = id === 'ask' ? (effectiveNodes(src)[id]?.title || 'First ask') : $('flowTitle').value.trim();
  if (!title) { status('Step heading is required.'); return; }
  const edges = [...$('flowEdges').children].map(w => [w.querySelector('input').value.trim(), w.querySelector('select').value]);
  if (edges.some(([label]) => !label)) { status('Every response button needs a label.'); return; }

  const srcFlow = flowSnapshot(src);
  srcFlow.nodes[id] = { ...srcFlow.nodes[id], title, choices: edges };
  if (id !== 'ask') srcFlow.nodes[id].script = text;
  const broken = brokenLinks(srcFlow.nodes);
  if (broken.length) { status('Broken links: ' + broken.join(', ')); return; }

  // Apply only the edited step to each target, so other asks keep their own wording and customizations.
  const targets = flowTargets();
  for (const a of targets) {
    if (id !== 'ask') { a.responses = a.responses || {}; a.responses[id] = text; }
    if (a === src) { a.flow = srcFlow; if (id === 'ask') { a.text = text; a.name = $('scriptname').value.trim() || a.name; } continue; }
    const f = flowSnapshot(a);
    f.nodes[id] = { ...(f.nodes[id] || clone(srcFlow.nodes[id])), title, choices: clone(edges) };
    if (id !== 'ask') f.nodes[id].script = text;
    // Bring along any custom steps the new buttons lead to (and the steps those lead to).
    const queue = edges.map(([, to]) => to);
    while (queue.length) {
      const to = queue.shift();
      if (f.nodes[to] || !srcFlow.nodes[to]) continue;
      f.nodes[to] = clone(srcFlow.nodes[to]);
      queue.push(...(f.nodes[to].choices || []).map(([, next]) => next));
    }
    a.flow = f;
  }
  if (!targets.includes(src) && id === 'ask') { src.text = text; src.name = $('scriptname').value.trim() || src.name; }
  markDirty();
  seEdited = false;
  if (await persist('"' + stepTitle(id, srcFlow.nodes[id]) + '" published for ' + targets.length + ' first ask(s).')) { options(); render(); }
};

$('resetFlow').onclick = async () => {
  const id = seStep;
  if (!requireSupervisor() || !N[id]) return;
  const what = id === 'ask' ? 'buttons' : 'wording and buttons';
  if (!confirm('Restore the original ' + what + ' for this step? This uses the "Save these changes to" choice.')) return;
  const { script, ...structure } = N[id];
  const targets = flowTargets();
  for (const a of targets) {
    if (id !== 'ask' && a.responses) delete a.responses[id];
    if (a.flow?.nodes?.[id]) a.flow.nodes[id] = clone(structure);
  }
  markDirty(); seEdited = false;
  if (await persist('Original ' + what + ' restored for ' + targets.length + ' first ask(s).')) { refreshFlowEditor(); render(); }
};

$('removeask').onclick = async () => {
  if (!requireSupervisor() || !selected() || !confirm('Delete the first ask "' + selected().name + '"?')) return;
  campaigns[campaign] = campaigns[campaign].filter(a => a.id !== askId);
  if (!campaigns[campaign].length) campaigns[campaign].push({ id: 'ask' + Date.now(), name: 'First Ask 1', text: '' });
  markDirty(); seEdited = false;
  await persist('First ask deleted.');
  options(); render();
};

$('resetAll').onclick = async () => {
  if (!requireSupervisor()) return;
  const s = $('flowScope').value, targets = flowTargets();
  if (!confirm('Restore the built-in script for ' + (s === 'all' ? 'every script in every campaign' : s === 'campaign' ? 'every first ask in "' + campaign + '"' : '"' + (selected()?.name || '') + '" only') +
    '? All edited wording, buttons and custom steps are removed. First ask wording is kept.\n\n(Change "Save these changes to" above to pick which.)')) return;
  for (const a of targets) { delete a.flow; a.responses = {}; }
  markDirty(); seEdited = false; seStep = 'ask';
  if (await persist('Built-in script restored for ' + targets.length + ' first ask(s).')) { refreshFlowEditor(); render(); }
};

$('addask').onclick = () => {
  if (!requireSupervisor() || !seLeave()) return;
  addAsk('First Ask ' + ((campaigns[campaign] || []).length + 1), '');
  markDirty();
  seStep = 'ask';
  options(); render();
  $('scriptMore').open = false;
  $('scriptname').focus(); $('scriptname').select();
  status('New first ask added to your draft. Give it a name and wording, then click Publish this step.');
};

/* ---------- Add a script (one dialog: campaign, name, wording, publish) ---------- */
const AS_NEW = '__new';
function asOpen() {
  if (!requireSupervisor() || !seLeave()) return;
  const names = [...Object.keys(campaigns)];
  for (const n of (window.aceInfoCampaignNames?.() || [])) if (!names.includes(n)) names.push(n);
  $('asCampaign').replaceChildren(...names.map(n => new Option(n, n)), new Option('＋ New campaign…', AS_NEW));
  $('asCampaign').value = campaign;
  $('asNewWrap').hidden = true; $('asNewName').value = '';
  $('asName').value = ''; $('asText').value = ''; $('asStatus').textContent = '';
  $('addScriptDlg').showModal();
  $('asName').focus();
}
$('addScript').onclick = asOpen;
$('asCancel').onclick = () => $('addScriptDlg').close();
$('asCampaign').onchange = () => { const nw = $('asCampaign').value === AS_NEW; $('asNewWrap').hidden = !nw; if (nw) $('asNewName').focus(); };

$('asSave').onclick = async () => {
  const say = t => { $('asStatus').textContent = t; };
  const isNew = $('asCampaign').value === AS_NEW;
  const camp = (isNew ? $('asNewName').value : $('asCampaign').value).trim();
  const name = $('asName').value.trim(), text = $('asText').value;
  if (!camp) { say('Type a name for the new campaign.'); return; }
  if (!name) { say('Give the script a name.'); return; }
  if (!text.trim()) { say('Paste the first ask wording.'); return; }
  const list = campaigns[camp] || [];
  if (list.some(a => a.name.trim().toLowerCase() === name.toLowerCase())) { say('"' + name + '" already exists in ' + camp + '. Pick another name, or edit it in the steps below.'); return; }
  // New scripts reuse the campaign's customized steps; an empty placeholder first ask is replaced.
  const model = list[0] || (campaigns[campaign] || [])[0];
  const ask = { id: newId(), name, text, responses: clone(model?.responses || {}) };
  if (model?.flow) ask.flow = clone(model.flow);
  const placeholder = list.length === 1 && !list[0].text.trim() && /^First Ask \d+$/.test(list[0].name);
  campaigns[camp] = (placeholder ? [] : list).concat(ask);
  campaign = camp; askId = ask.id; seStep = 'ask';
  markDirty();
  $('asSave').disabled = true;
  const ok = await persist('Script "' + name + '" published in ' + camp + '. Callers can use it now.');
  $('asSave').disabled = false;
  if (!ok) { say($('status').textContent); options(); return; }
  let extra = '';
  if (window.aceAddInfoCampaign && !(window.aceInfoCampaignNames?.() || []).some(n => n.toLowerCase() === camp.toLowerCase()))
    extra = (await window.aceAddInfoCampaign(camp)) ? ' Also added to Campaign information.' : ' (Add it to Campaign information too, so callers see its details.)';
  $('addScriptDlg').close();
  options(); render();
  status('Script "' + name + '" published in ' + camp + '. Callers can use it now.' + extra);
};

/* ---------- Backup download ---------- */
function download(name, content, type) {
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([content], { type }));
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$('export').onclick = () => {
  download('USU_ACE_campaigns.json', JSON.stringify({ format: 'usu-ace-campaigns-v1', campaigns }, null, 2), 'application/json');
  status('Downloaded backup bundle.');
};

const newId = () => 'ask' + Date.now() + Math.random().toString(36).slice(2, 8);

// New asks inherit the campaign's customized responses and flow (but keep their own first-ask wording).
function addAsk(name, text) {
  const base = name.replace(/\.[^.]+$/, '').trim() || 'Uploaded first ask';
  const model = campaigns[campaign][0];
  const ask = { id: newId(), name: base, text, responses: clone(model?.responses || {}) };
  if (model?.flow) ask.flow = clone(model.flow);
  campaigns[campaign].push(ask);
  askId = ask.id;
}

/* ---------- Campaigns come from Campaign information ---------- */
// js/portal.js calls this after Campaign information is published: each campaign there gets a
// call-script campaign of the same name (with an empty first ask), and renamed campaigns keep
// their scripts. Script campaigns are never deleted here, so no wording is lost.
window.aceSyncScriptCampaigns = async (names, renames = []) => {
  if (!db || !supervisor) return '';
  const { data: live, error } = await db.from('campaign_library').select('campaigns,updated_at').eq('id', 1).maybeSingle();
  if (error) return ' Call scripts were not updated: ' + error.message;
  const hasLive = isObj(live?.campaigns) && Object.keys(live.campaigns).length;
  const lib = hasLive ? clone(live.campaigns) : clone(campaigns);
  const added = [], renamed = [], fresh = {};
  const apply = obj => {
    let out = obj;
    for (const [from, to] of renames) {
      if (!out[from] || out[to]) continue;
      out = Object.fromEntries(Object.entries(out).map(([k, v]) => [k === from ? to : k, v]));
    }
    for (const n of names) if (!out[n]) out[n] = clone(fresh[n] ||= [{ id: newId(), name: 'First Ask 1', text: '' }]);
    return out;
  };
  for (const [from, to] of renames) if (lib[from] && !lib[to]) renamed.push(to);
  for (const n of names) if (!lib[n] && !renamed.includes(n)) added.push(n);
  if (!added.length && !renamed.length) return '';
  const next = apply(lib);
  const inSync = !hasLive || sameTime(live.updated_at, publishedAt);
  const stamp = new Date().toISOString();
  const { data: saved, error: upErr } = await db.from('campaign_library').upsert({ id: 1, campaigns: next, updated_at: stamp }).select('updated_at').maybeSingle();
  if (upErr) return ' Call scripts were not updated: ' + upErr.message;
  const at = saved?.updated_at || stamp;
  const ren = renames.find(([from]) => from === campaign);
  if (ren && renamed.includes(ren[1])) campaign = ren[1];
  if (inSync && !dirty) applyShared({ campaigns: next, updated_at: at });
  else if (inSync) { campaigns = apply(campaigns); publishedAt = at; options(); render(); }   // keep the script draft, add the campaigns to it
  return ' ' + [added.length ? 'Added to Call scripts: ' + added.join(', ') + '.' : '', renamed.length ? 'Renamed in Call scripts: ' + renamed.join(', ') + '.' : ''].filter(Boolean).join(' ');
};

/* ---------- Routing & startup ---------- */
// Pages, by the first part of the address after #. Everything needs sign-in (js/portal.js sets aceUser).
const VIEWS = { home: 'homeView', call: 'callView', schedule: 'scheduleView', campaigns: 'campaignsView', supervisor: 'adminView', 'planned-giving': 'givingView', training: 'linksView', report: 'reportView', notes: 'notesView', timeoff: 'timeoffView', contact: 'contactView', guide: 'guideView' };
const markCurrent = (id, on) => on ? $(id).setAttribute('aria-current', 'page') : $(id).removeAttribute('aria-current');
const NAV = { home: 'navHome', call: 'navCall', schedule: 'navSched', campaigns: 'navCamp', training: 'navLinks', report: 'navReport', notes: 'footNotes', contact: 'footContact', guide: 'footGuide', timeoff: 'navTimeOff', supervisor: 'navSup' };
function route() {
  const signedIn = !!window.aceUser;
  let [key, sub] = location.hash.slice(1).split('/');
  if (!VIEWS[key] || ((key === 'supervisor' || key === 'guide') && !supervisor)) key = 'home';
  if (key === 'report' && !['lead', 'supervisor'].includes(window.aceUser?.role)) key = 'home';
  $('authView').hidden = signedIn;
  $('headRight').hidden = !signedIn;
  $('siteFoot').hidden = !signedIn;
  for (const [k, id] of Object.entries(VIEWS)) $(id).hidden = !signedIn || k !== key;
  document.querySelector('.footer').hidden = !signedIn || key !== 'call';
  for (const [k, id] of Object.entries(NAV)) markCurrent(id, signedIn && k === key);
  if (!signedIn) return;
  if (key === 'supervisor') { syncAdminPick(); showSection(sub || section); }
  const cues = key === 'planned-giving' && sub === 'cues';
  $('pgInfo').hidden = cues;
  $('pgCues').hidden = !cues;
  markCurrent('pgTabInfo', key === 'planned-giving' && !cues);
  markCurrent('pgTabCues', cues);
  if (window.onRoute) window.onRoute(key);   // js/portal.js
  const target = key === 'guide' && sub && document.getElementById('g-' + sub);
  if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

if (window.matchMedia('(max-width: 760px)').matches) $('tocBox').open = false;   // keep phones from scrolling past a long list
options();
render();
route();   // shows the sign-in screen until js/portal.js signs someone in
if (db) setInterval(() => { if (window.aceUser) refresh(); }, CFG.REFRESH_MS || 30000);
