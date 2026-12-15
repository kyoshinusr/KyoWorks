// KyoWorks import screen. KyoWorks has no car of its own: the user points it at their own model export (a zip, or the folder it
// was extracted to). scripts/kyoworks_serve.py runs the native picker, checks the export (game.json + <name>.glb/.opts.json pairs)
// and remembers the path in app data. Nothing is bundled, copied or downloaded, and the page links to no model source.
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export async function api(path, body) { // same-origin JSON; never throws: { ok, status, j }
  try {
    const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) };
  } catch (e) { return { ok: false, status: 0, j: { error: 'offline', problems: ['KyoWorks is not running. Start it again.'] } }; }
}

const ui = { busy: false, cancel: false, wired: false };
const el = () => ({ root: $('#import'), path: $('#imp-path'), status: $('#imp-status'), cancel: $('#import [data-imp=cancel]'), btns: [...document.querySelectorAll('#import button')] });

function setStatus(rows) { // rows: [[label, text, cls?]]
  const { status } = el();
  status.replaceChildren(...rows.map(([k, v, cls]) => { const r = h('div', 'irow ' + (cls || '')); r.append(h('span', 'k', k), h('span', 'v', v)); return r; }));
}
function busy(on, label) {
  ui.busy = on; for (const b of el().btns) if (b.dataset.imp !== 'cancel') b.disabled = on;
  if (on) setStatus([['WORKING', label]]);
}
function describe(st) { // the server's state as status rows
  if (!st || !st.state) return [];
  if (st.state === 'none') return [['STATUS', 'No models imported yet.']];
  if (st.state === 'missing') return [['STATUS', 'The saved model path is gone. Choose the export again.', 'warn'], ['WAS', st.path || '', 'mono']];
  if (st.state === 'ok') return [['CURRENT', `${st.cars} cars`, 'mono'], ['PATH', st.path || '', 'mono']];
  return (st.problems && st.problems.length ? st.problems : ['That export can’t be used.']).map((p) => ['PROBLEM', p, 'warn']);
}

async function load(path) {
  if (ui.busy) return;
  if (!path || !path.trim()) { setStatus([['PROBLEM', 'Choose a zip or a folder, or type its path.', 'warn']]); return; }
  busy(true, 'Checking ' + path);
  const r = await api('api/models', { path });
  busy(false);
  if (!r.ok) { setStatus(describe({ state: 'invalid', problems: r.j.problems || [r.j.error || 'refused'] })); return; }
  setStatus([['LOADED', `${r.j.cars} cars`, 'mono'], ['PATH', r.j.path, 'mono']]);
  try { sessionStorage.setItem('kwImported', '1'); } catch (_) { /* private mode */ }
  setTimeout(() => location.reload(), 350);
}
async function pick(kind) {
  if (ui.busy) return;
  busy(true, kind === 'zip' ? 'Waiting for the file picker on this PC' : 'Waiting for the folder picker on this PC');
  const r = await api('api/pick', { kind });
  busy(false);
  if (r.ok && r.j.path) { el().path.value = r.j.path; load(r.j.path); }
  else if (r.ok) setStatus([['STATUS', 'Nothing chosen.']]);
  else setStatus([['PROBLEM', r.j.error === 'busy' ? 'A picker is already open on this PC.' : 'The picker could not open here. Type or paste the path instead.', 'warn']]);
}
function hide() { const { root } = el(); root.hidden = true; document.body.classList.remove('importing'); }

function wire() {
  if (ui.wired) return; ui.wired = true;
  const { root, path } = el();
  root.addEventListener('keydown', (e) => { // the app's keys stay out while this screen is up
    e.stopPropagation();
    if (e.key === 'Enter' && e.target === path) { e.preventDefault(); load(path.value); }
    if (e.key === 'Escape' && ui.cancel) hide();
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-imp]'); if (!b || b.disabled) return;
    const a = b.dataset.imp;
    if (a === 'zip' || a === 'folder') pick(a);
    else if (a === 'load') load(path.value);
    else if (a === 'cancel') hide();
    else if (a === 'quit') quitApp();
  });
}

// status: GET /api/models; cancel: offered when a car is already loaded (Change models)
export function showImport(status, { cancel = false } = {}) {
  wire();
  const { root, path, cancel: cb } = el();
  ui.cancel = cancel; cb.hidden = !cancel;
  if (status && status.path && !path.value) path.value = status.path;
  setStatus(describe(status));
  root.hidden = false; document.body.classList.add('importing');
  path.focus();
}
// QUIT (top bar or the import screen): stop the local server, then show the stopped screen in this tab.
export async function quitApp() {
  await api('api/quit', {});
  $('#import').hidden = true; document.body.classList.remove('importing');
  $('#stopped').hidden = false; document.body.classList.add('stopped');
  document.title = 'KyoWorks stopped';
  return true;
}

export const importUI = { load, hide, el, state: () => ({ ...ui }) };
