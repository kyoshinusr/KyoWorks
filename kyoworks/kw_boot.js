// KyoWorks start: ask the local server (scripts/kyoworks_serve.py) for the imported model export. With one, the 3D app (kw.js);
// without one (first launch, or the saved path is gone), only the import screen (kw_import.js).
import { api, showImport, importUI } from './kw_import.js';

const Q = new URLSearchParams(location.search);
// the app window (scripts/kyoworks_serve.py --app): OPEN IN BROWSER in the top bar; a web view without WebGL 2 hands the
// page to the default browser (which shows why) and the window closes
if (Q.get('app') === 'window') {
  document.body.classList.add('inwindow');
  let gl2 = false; try { gl2 = !!document.createElement('canvas').getContext('webgl2'); } catch (_) { gl2 = false; }
  if (!gl2) {
    const m = document.createElement('div'); m.className = 'fallback'; m.textContent = 'THIS WINDOW HAS NO WEBGL 2: OPENING KYOWORKS IN YOUR BROWSER'; document.body.append(m);
    await api('api/fallback', {});
    await new Promise(() => {}); // the window closes
  }
  const ob = document.querySelector('#top [data-act=browser]'); // also on the import screen, before kw.js wires the top bar
  if (ob) ob.onclick = () => api('api/open', {});
}
if (Q.get('note') === 'webgl2') {
  const n = document.createElement('span'); n.className = 'note'; n.textContent = 'OPENED IN THE BROWSER: THE APP WINDOW HAS NO WEBGL 2';
  const top = document.getElementById('top'), cars = top && top.querySelector('[data-act=cars]'); if (top) top.insertBefore(n, cars || null);
}
// page errors go to kyoworks.log in the app data (the ? screen's COPY DIAGNOSTIC INFO includes its last lines)
const logged = new Set();
const logError = (m) => { const t = String(m).slice(0, 600); if (logged.has(t) || logged.size > 30) return; logged.add(t); api('api/log', { msg: t }).catch(() => {}); };
addEventListener('error', (e) => logError(`${e.message} at ${(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno}`));
addEventListener('unhandledrejection', (e) => logError('unhandled: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));

const st = (await api('api/models')).j;
window.KW_VERSION = st.version || '';
// Remembered UI state (filters, favourites, units, tab, plate text...): the page keeps it in localStorage under kw* keys,
// but the app's port (and so the storage's origin) changes every run, so the server keeps the copy that lasts (kyoworks.json
// "ui", POST /api/prefs). Seeded here before the app reads it; every kw* write is sent back, batched.
const UI_KEY = /^kw[A-Za-z]{1,20}(:[a-z0-9]{1,40})?$/;
try {
  for (const [k, v] of Object.entries(st.ui || {})) if (UI_KEY.test(k) && typeof v === 'string') localStorage.setItem(k, v);
  let timer = 0;
  const flush = () => { timer = 0; const ui = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (UI_KEY.test(k)) ui[k] = localStorage.getItem(k).slice(0, 8000); }
    fetch('api/prefs', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ui }) }).catch(() => {}); };
  const later = () => { if (!timer) timer = setTimeout(flush, 400); };
  for (const m of ['setItem', 'removeItem']) {
    const orig = Storage.prototype[m];
    Storage.prototype[m] = function (k, ...a) { const r = orig.call(this, k, ...a); if (this === window.localStorage && UI_KEY.test(String(k))) later(); return r; };
  }
  addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); flush(); } });
} catch (_) { /* no storage: this run only */ }
// the app failed to start (the car's files, the 3D view): say so, with what to try, in place of a blank window
function startError(e) {
  const msg = String(e && (e.message || e) || 'unknown error').slice(0, 300);
  const sec = document.getElementById('stopped'), body = sec.querySelector('.ibody');
  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  const btns = el('div', 'ibtns'), btn = (t, f) => { const b = el('button', '', t); b.onclick = f; btns.append(b); return b; };
  btn('RELOAD', () => location.reload());
  btn('CHANGE MODELS', () => { document.body.classList.remove('stopped'); sec.hidden = true; showImport(st, { cancel: false }); });
  const cp = btn('COPY DIAGNOSTIC INFO', async () => { const d = await fetch('api/diag').then((r) => r.json()).catch(() => ({})); d.startError = msg;
    try { await navigator.clipboard.writeText(JSON.stringify(d, null, 1)); cp.textContent = 'COPIED'; } catch (_) { cp.textContent = 'SEE KYOWORKS.LOG IN APP DATA'; } });
  body.replaceChildren(el('div', 'ititle', 'KYOWORKS COULD NOT START'),
    el('p', 'lead', 'The car or the 3D view failed to load. Reload to try again. If it keeps happening, the model files may be damaged or from another export: change models, or copy the diagnostic info into a bug report.'),
    el('p', 'lead mono', msg), btns);
  sec.hidden = false; document.body.classList.add('stopped');
}
if (st.state === 'ok') {
  try { await import('./kw.js'); } catch (e) { logError('start: ' + (e && e.stack || e)); startError(e); }
}
else showImport(st, { cancel: false });

// ?selftest=import&fixture=<path>: the import screen end to end (scripts/kyoworks_selftest.py). Phase 1 runs on the import
// screen (a bad path, then the fixture), the page reloads, phase 2 checks the loaded car and Change models; results in the title.
if (Q.get('selftest') === 'import') (async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 15000) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const v = fn(); if (v) return v; await wait(100); } return null; };
  const out = JSON.parse(sessionStorage.getItem('kwSelftest') || '{}');
  const ui = importUI.el();
  const statusText = () => [...ui.status.querySelectorAll('.irow')].map((r) => r.textContent).join(' | ');
  try {
    if (st.state !== 'ok') {
      out.first = { state: st.state, screen: !ui.root.hidden, appHidden: document.body.classList.contains('importing'), cancel: !ui.cancel.hidden,
        buttons: [...ui.root.querySelectorAll('button:not([hidden])')].map((b) => b.textContent.trim()), status: statusText(),
        links: ui.root.querySelectorAll('a').length };
      ui.path.value = 'C:\\no\\such\\folder\\models.zip'; await importUI.load(ui.path.value); out.badPath = statusText();
      ui.path.value = Q.get('fixture') || ''; sessionStorage.setItem('kwSelftest', JSON.stringify(out));
      await importUI.load(ui.path.value); // reloads on success
      await wait(3000); out.error = 'no reload after a good path: ' + statusText();
    } else {
      out.reloaded = { state: st.state, cars: st.cars, path: st.path };
      await until(() => window.KW && window.__ready);
      out.loaded = { car: (document.getElementById('car') || {}).textContent, screen: !ui.root.hidden };
      document.querySelector('#top [data-act=models]').click(); await wait(300);
      out.change = { screen: !ui.root.hidden, cancel: !ui.cancel.hidden, status: statusText() };
      ui.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(100);
      out.afterCancel = { screen: !ui.root.hidden };
      sessionStorage.removeItem('kwSelftest');
      out.quitButtons = { top: !!document.querySelector('#top [data-act=quit]'), importScreen: !!ui.root.querySelector('[data-imp=quit]') };
      document.querySelector('#top [data-act=quit]').click(); await wait(800);
      out.quit = { stopped: !document.getElementById('stopped').hidden, appHidden: document.body.classList.contains('stopped'),
        ping: (await api('api/ping')).status };
    }
  } catch (e) { out.error = String(e && e.stack || e); }
  if (st.state === 'ok' || out.error) document.title = 'SELFTEST ' + JSON.stringify(out);
})();
