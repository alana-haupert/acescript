'use strict';
// USU ACE interactive calling guide.
// Depends on: js/config.js (window.ACE_CONFIG), js/script-default.js (const N), vendor/supabase.js, vendor/mammoth.browser.min.js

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

function status(t) { $('status').textContent = t; }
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
    content = a?.text?.trim() || 'This first ask has not been added yet. Ask your supervisor to upload or paste the approved wording under Supervisor tools.';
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
  editFields();
  refreshFlowEditor();
}

$('campaign').onchange = () => { campaign = $('campaign').value; askId = campaigns[campaign]?.[0]?.id || ''; options(); go('intro', ''); };
$('firstask').onchange = () => { askId = $('firstask').value; syncAdminPick(); editFields(); refreshFlowEditor(); render(); };

/* ---------- Supervisor: pickers, tabs, draft tracking ---------- */
function syncAdminPick() {
  for (const [src, dst] of [['campaign', 'adminCampaign'], ['firstask', 'adminAsk']]) {
    $(dst).replaceChildren(...[...$(src).options].map(o => new Option(o.text, o.value)));
    $(dst).value = $(src).value;
  }
}
$('adminCampaign').onchange = () => { $('campaign').value = $('adminCampaign').value; $('campaign').onchange(); };
$('adminAsk').onchange = () => { $('firstask').value = $('adminAsk').value; $('firstask').onchange(); };

document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => { const on = x === t; x.setAttribute('aria-selected', on); $(x.dataset.tab).hidden = !on; });
});

// Supervisor tools sections. "Call scripts" holds the script tabs; the others are one panel each.
const SECTIONS = { scripts: null, schedule: 'tabSched', campaigns: 'tabCamp', planned: 'tabPG', announcement: 'tabHome', training: 'tabLinks', reports: 'tabReports', hours: 'tabHours', attendance: 'tabAttend', notes: 'tabNotes', timeoff: 'tabTimeOff', people: 'tabPeople' };
let section = 'scripts';
function showSection(sec) {
  section = sec in SECTIONS ? sec : section;
  const scripts = section === 'scripts';
  document.querySelectorAll('.secBtn').forEach(b => b.dataset.sec === section ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  $('scriptTabs').hidden = !scripts;
  document.querySelector('.pickRow').hidden = !scripts;
  $('draftBar').hidden = !scripts || !dirty;
  const activeTab = document.querySelector('#scriptTabs .tab[aria-selected=true]');
  for (const id of ['tabAsk', 'tabResp', 'tabFlow', 'tabLib']) $(id).hidden = !scripts || activeTab?.dataset.tab !== id;
  for (const [k, id] of Object.entries(SECTIONS)) if (id) $(id).hidden = k !== section;
}

// Typing in any editor counts as a draft, so the 30-second refresh won't wipe it.
const draftFields = ['scriptname', 'editor', 'responseEditor', 'flowTitle', 'flowText'];
$('editTools').addEventListener('input', e => {
  if (draftFields.includes(e.target.id) || e.target.closest('#flowEdges')) markDirty();
});

function requireSupervisor() {
  if (supervisor) return true;
  status('Supervisor sign-in required.');
  return false;
}

/* ---------- Tab: First ask ---------- */
function editFields() {
  const a = selected();
  $('scriptname').value = a?.name || '';
  $('editor').value = a?.text || '';
  editResponse();
}

$('saveask').onclick = async () => {
  if (!requireSupervisor()) return;
  const a = selected();
  if (!a) { status('Select a first ask first.'); return; }
  a.name = $('scriptname').value.trim() || a.name;
  a.text = $('editor').value;
  markDirty();
  await persist('First ask published.');
  options(); render();
};

$('removeask').onclick = async () => {
  if (!requireSupervisor() || !selected() || !confirm('Delete this first ask?')) return;
  campaigns[campaign] = campaigns[campaign].filter(a => a.id !== askId);
  if (!campaigns[campaign].length) campaigns[campaign].push({ id: 'ask' + Date.now(), name: 'First Ask 1', text: '' });
  markDirty();
  await persist('First ask deleted.');
  options(); render();
};

/* ---------- Tab: Response wording ---------- */
$('responseStage').replaceChildren(...Object.entries(N).filter(([id]) => id !== 'ask').map(([id, n]) => new Option(n.title + ' (' + n.stage + ')', id)));
$('responseStage').value = 'objection1';

function editResponse() { $('responseEditor').value = responseText(selected(), $('responseStage').value); }
function responseTargets() { return $('responseScope').value === 'campaign' ? (campaigns[campaign] || []) : [selected()].filter(Boolean); }
$('responseStage').onchange = editResponse;
$('responseScope').onchange = editResponse;

$('saveResponse').onclick = async () => {
  if (!requireSupervisor()) return;
  const step = $('responseStage').value, text = $('responseEditor').value, targets = responseTargets();
  if (!targets.length) return;
  for (const a of targets) {
    a.responses = a.responses || {};
    a.responses[step] = text;
    if (a.flow?.nodes?.[step]) a.flow.nodes[step].script = text;   // keep flow-editor wording in step
  }
  markDirty();
  if (await persist('Response wording published for ' + targets.length + ' first ask(s).')) { editResponse(); refreshFlowEditor(); render(); }
};

$('resetResponse').onclick = async () => {
  if (!requireSupervisor() || !confirm('Restore the original wording for this step in the selected scope?')) return;
  const step = $('responseStage').value;
  for (const a of responseTargets()) {
    if (a.responses) delete a.responses[step];
    if (a.flow?.nodes?.[step]) delete a.flow.nodes[step].script;
  }
  markDirty();
  if (await persist('Original wording restored.')) { editResponse(); refreshFlowEditor(); render(); }
};

/* ---------- Tab: Branching flow ---------- */
function flowTargets() { return $('flowScope').value === 'campaign' ? (campaigns[campaign] || []) : [selected()].filter(Boolean); }

function refreshFlowEditor() {
  const nodes = effectiveNodes(), old = $('flowNode').value;
  $('flowNode').replaceChildren(...Object.entries(nodes).map(([id, n]) => new Option((n.title || id) + ' [' + id + ']', id)));
  $('flowNode').value = nodes[old] ? old : 'ask';
  loadFlowNode();
}

function loadFlowNode() {
  const id = $('flowNode').value, n = effectiveNodes()[id];
  if (!n) return;
  $('flowTitle').value = n.title || '';
  $('flowText').value = id === 'ask' ? (selected()?.text || '') : responseText(selected(), id);
  $('flowEdges').replaceChildren();
  (n.choices || []).forEach(([label, to]) => edgeRow(label, to));
  diagram();
}

function edgeRow(label = '', target = 'end') {
  const wrap = document.createElement('div'); wrap.className = 'edge';
  const input = document.createElement('input');
  input.placeholder = 'Button label (e.g. Not interested)'; input.value = label; input.setAttribute('aria-label', 'Response button label');
  const dest = document.createElement('select'); dest.setAttribute('aria-label', 'Destination step');
  Object.entries(effectiveNodes()).forEach(([id, n]) => dest.add(new Option(n.title || id, id)));
  dest.value = target;
  const del = document.createElement('button');
  del.className = 'control'; del.textContent = 'Remove response'; del.type = 'button';
  del.onclick = () => { wrap.remove(); markDirty(); };
  wrap.append(input, dest, del);
  $('flowEdges').append(wrap);
}

function diagram() {
  const host = $('flowDiagram'), nodes = effectiveNodes();
  const heading = document.createElement('strong');
  heading.textContent = 'Flow overview — select a step to edit';
  host.replaceChildren(heading);
  Object.entries(nodes).forEach(([id, n]) => {
    const card = document.createElement('div');
    card.className = 'flowCard' + (id === $('flowNode').value ? ' active' : '');
    const title = document.createElement('strong'); title.textContent = n.title || id;
    const edges = document.createElement('small');
    edges.textContent = (n.choices || []).map(([label, to]) => label + ' → ' + (nodes[to]?.title || to)).join(' · ') || 'No outgoing responses';
    card.append(title, edges);
    card.tabIndex = 0; card.setAttribute('role', 'button');
    card.onclick = () => { $('flowNode').value = id; loadFlowNode(); };
    card.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); } };
    host.append(card);
  });
}

$('flowScope').onchange = refreshFlowEditor;
$('flowNode').onchange = loadFlowNode;
$('addEdge').onclick = () => { edgeRow('', 'end'); markDirty(); };

$('addNode').onclick = () => {
  if (!requireSupervisor()) return;
  const a = selected(); if (!a) return;
  const name = prompt('Name of new script step:');
  if (!name?.trim()) return;
  const id = 'custom_' + Date.now().toString(36);
  const flow = flowSnapshot(a);
  flow.nodes[id] = { stage: 'Custom step', title: name.trim(), script: '', choices: [['Close the call', 'end']] };
  a.flow = flow;
  markDirty();
  refreshFlowEditor();
  $('flowNode').value = id; loadFlowNode();
  status('New step added to your draft. Add a button that leads to it from another step, then publish flow changes to share.');
};

$('deleteNode').onclick = () => {
  if (!requireSupervisor()) return;
  const id = $('flowNode').value;
  if (!id.startsWith('custom_')) { status('Built-in steps cannot be deleted.'); return; }
  if (!confirm('Delete this custom step and remove buttons leading to it?')) return;
  const targets = flowTargets().filter(a => a.flow?.nodes?.[id]);
  for (const a of targets) {
    delete a.flow.nodes[id];
    for (const node of Object.values(a.flow.nodes)) node.choices = (node.choices || []).filter(c => c[1] !== id);
  }
  markDirty();
  refreshFlowEditor();
  status('Step deleted from your draft (' + targets.length + ' first ask(s)). Publish flow changes to share.');
};

$('saveFlow').onclick = async () => {
  if (!requireSupervisor()) return;
  const src = selected(); if (!src) return;
  const id = $('flowNode').value, title = $('flowTitle').value.trim(), text = $('flowText').value;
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
    if (a === src) { a.flow = srcFlow; if (id === 'ask') a.text = text; continue; }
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
  markDirty();
  const scopeNote = id === 'ask' && targets.length > 1 ? ' First ask wording was changed only for "' + src.name + '"; each ask keeps its own wording.' : '';
  if (await persist('Flow published for ' + targets.length + ' first ask(s).' + scopeNote)) { options(); render(); }
};

$('resetFlow').onclick = async () => {
  if (!requireSupervisor() || !confirm('Restore the original branching flow for the selected scope? Custom steps will be removed.')) return;
  for (const a of flowTargets()) delete a.flow;
  markDirty();
  if (await persist('Default flow restored.')) { refreshFlowEditor(); render(); }
};

/* ---------- Tab: Import & campaigns ---------- */
$('addcampaign').onclick = async () => {
  if (!requireSupervisor()) return;
  let name = prompt('New campaign name:');
  if (!name?.trim()) return;
  name = name.trim();
  if (campaigns[name]) { status('That campaign already exists.'); return; }
  campaigns[name] = [{ id: 'ask' + Date.now(), name: 'First Ask 1', text: '' }];
  campaign = name;
  markDirty();
  await persist('Campaign "' + name + '" added.');
  options(); go('intro', '');
};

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

function importBundle(obj) {
  if (obj.format === 'usu-ace-campaigns-v1' && isObj(obj.campaigns)) {
    for (const [name, arr] of Object.entries(obj.campaigns)) {
      if (!Array.isArray(arr)) continue;
      const target = campaigns[name] || [];
      for (const a of arr) {
        if (typeof a?.name !== 'string' || typeof a?.text !== 'string') continue;
        const ask = { id: newId(), name: a.name, text: a.text, responses: isObj(a.responses) ? a.responses : {} };
        if (isObj(a.flow) && isObj(a.flow.nodes) && !brokenLinks({ ...N, ...a.flow.nodes }).length) ask.flow = a.flow;
        target.push(ask);
      }
      if (target.length) campaigns[name] = target;
    }
  } else if (Array.isArray(obj.firstAsks)) {
    for (const a of obj.firstAsks) if (a?.name && a?.text) addAsk(String(a.name), String(a.text));
  } else throw Error('Unsupported JSON format');
}

$('upload').onchange = async e => {
  const files = [...e.target.files];
  if (!files.length) return;
  if (!requireSupervisor()) { e.target.value = ''; return; }
  const errors = [];
  for (const f of files) {
    try {
      const ext = f.name.split('.').pop().toLowerCase();
      if (ext === 'json') importBundle(JSON.parse(await f.text()));
      else if (ext === 'txt') addAsk(f.name, await f.text());
      else if (ext === 'docx') {
        if (!window.mammoth) throw Error('Word reader failed to load. Reload the page or upload .txt.');
        const result = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
        addAsk(f.name, result.value);
      } else throw Error('Unsupported file type');
    } catch (err) { errors.push(f.name + ': ' + err.message); }
  }
  e.target.value = '';
  const ok = files.length - errors.length;
  if (ok) { markDirty(); await persist(); }
  options(); render();
  status(ok + ' file(s) imported. ' + (errors.length ? 'Errors: ' + errors.join('; ') : 'Review wording before use.') + (dirty ? ' (Not yet published — see message above.)' : ''));
};

/* ---------- Routing & startup ---------- */
// Pages, by the first part of the address after #. Everything needs sign-in (js/portal.js sets aceUser).
const VIEWS = { home: 'homeView', call: 'callView', schedule: 'scheduleView', campaigns: 'campaignsView', supervisor: 'adminView', 'planned-giving': 'givingView', training: 'linksView', report: 'reportView', notes: 'notesView', timeoff: 'timeoffView' };
const markCurrent = (id, on) => on ? $(id).setAttribute('aria-current', 'page') : $(id).removeAttribute('aria-current');
const NAV = { home: 'navHome', call: 'navCall', schedule: 'navSched', campaigns: 'navCamp', training: 'navLinks', report: 'navReport', notes: 'navNotes', timeoff: 'navTimeOff', supervisor: 'navSup' };
function route() {
  const signedIn = !!window.aceUser;
  let [key, sub] = location.hash.slice(1).split('/');
  if (!VIEWS[key] || (key === 'supervisor' && !supervisor)) key = 'home';
  if ((key === 'report' || key === 'notes') && !['lead', 'supervisor'].includes(window.aceUser?.role)) key = 'home';
  $('authView').hidden = signedIn;
  $('headRight').hidden = !signedIn;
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
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

if (window.matchMedia('(max-width: 760px)').matches) $('tocBox').open = false;   // keep phones from scrolling past a long list
options();
render();
route();   // shows the sign-in screen until js/portal.js signs someone in
if (db) setInterval(() => { if (window.aceUser) refresh(); }, CFG.REFRESH_MS || 30000);
