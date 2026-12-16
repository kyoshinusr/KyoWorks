// KyoWorks prototype: the user's own imported car model on a plain dark stage (no car of its own), parts mapped to SaveFlow
// slots (kw_data.js, built by scripts/kyoworks_data.py from data/families). No save editing: picks go to the build log, and
// EXPORT CODE turns the build into a Save Garage SGV2 share code (scripts/kyoworks_export.py). Import screen: kw_import.js.
// UI: a black-and-white terminal layout (docs/kyoworks-plan.md "Art direction"). Plan: docs/kyoworks-plan.md.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { KW_DATA } from './kw_data.js';
import { KW_LABELS } from './kw_labels.js';
import { showImport, api, quitApp } from './kw_import.js';
import * as PK from './kw_pack.js';

const Q = new URLSearchParams(location.search);
const SHOT = Q.get('shot');
const BENCH = Q.has('bench');
const SWEEP = Q.has('sweep') ? { errs: [] } : null; // dev: ?sweep=1 checks this car and loads the next (scripts/kyoworks_sweep.py)
if (SWEEP) {
  const keep = (k, a) => { if (SWEEP.errs.length < 20) SWEEP.errs.push(k + ' ' + a.map((x) => String(x && x.message || x)).join(' ').replace(/\s+/g, ' ').slice(0, 160)); };
  addEventListener('error', (e) => keep('error', [e.message])); addEventListener('unhandledrejection', (e) => keep('reject', [e.reason]));
  const ce = console.error.bind(console), cw = console.warn.bind(console);
  console.error = (...a) => { keep('error', a); ce(...a); }; console.warn = (...a) => { keep('warn', a); cw(...a); };
}
const REC = { on: false, t0: null, r0: 0, end: null }; // the turntable clip being recorded (photo mode; up here: the render loop runs before the module ends)
const TUNE = { shadow: Q.get('shadow') !== '0' }; // bench knob
const HOVER_COL = 0xf2f2f2; // hover outline: white (colour is kept for changed / reverted)
const DEG = Math.PI / 180;
const $ = (s, r = document) => r.querySelector(s);
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const PD = KW_DATA.parts;
const TITLES = KW_LABELS.parts; // display names live in kw_labels.js
let dev = Q.has('dev'); // D: internal names, test badges and slot kinds
const ORDER = ['body', 'hood', 'engine', 'bumper_f', 'headlights', 'wheel_lf', 'wheel_rf', 'mirrors', 'interior', 'wheel_lr', 'wheel_rr',
  'spoiler', 'taillights', 'bumper_r'];
const TABS = [['EXTERIOR', ['body', 'hood', 'bumper_f', 'bumper_r', 'headlights', 'taillights', 'mirrors', 'spoiler']],
  ['WHEELS', ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr']], ['LIVERY', ['body']], ['INTERIOR', ['interior']], ['ENGINE', ['engine']]];
const tabOf = (id) => TABS.findIndex(([, ids]) => ids.includes(id));

// ---------------------------------------------------------------- renderer, camera
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!SHOT });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping; // keeps reds red (ACES pushes them to orange)
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = TUNE.shadow;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // the shadow map is redrawn only when the car or the hood moves
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0b); // plain, the same near-black as the panels
const camera = new THREE.PerspectiveCamera(50, 1, 0.03, 60);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.minDistance = 1.0;
controls.maxDistance = 9;
controls.maxPolarAngle = 1.5;

// ---------------------------------------------------------------- textures made in code
function canvasTex(w, h, fn) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = fn((x + 0.5) / w, (y + 0.5) / h); const i = (y * w + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.max(0, Math.min(255, a * 255));
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const TEX_DOT = canvasTex(64, 64, (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2; return d > 1 ? 0 : Math.pow(1 - d, 2.2); });
const TEX_BLOB = canvasTex(64, 64, (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2; return d > 1 ? 0 : Math.pow(1 - d, 1.4) * 0.92; });

// ---------------------------------------------------------------- stage: the studio (default) or the plain dark background
// STUDIO: a seamless off-white cyclorama (floor curving up into the wall, all round), lit by the overhead spot as a soft pool
// that fades to darkness, two light stands at its edge and a few dust specks in the beam. DARK: the earlier plain stage with
// its faint grid. Top-bar toggle, remembered (localStorage kwStage). Neither draws on the car.
const STAGE = { mode: (() => { try { return localStorage.getItem('kwStage') === 'dark' ? 'dark' : 'studio'; } catch (_) { return 'studio'; } })(), studio: null, grid: null,
  night: (() => { try { return localStorage.getItem('kwNight') === 'true'; } catch (_) { return false; } })(), hemi: null, key: null, cycU: null, face: null };
function buildStudio() {
  const R = 13, C = 2.4, H = 8, pts = [];
  for (let x = 0; x < R - C; x += 0.5) pts.push(new THREE.Vector2(x, 0));
  for (let i = 0; i <= 12; i++) { const t = (i / 12) * Math.PI / 2; pts.push(new THREE.Vector2(R - C + C * Math.sin(t), C - C * Math.cos(t))); }
  pts.push(new THREE.Vector2(R, H));
  const cyc = new THREE.Mesh(new THREE.LatheGeometry(pts, 96), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: { uBase: { value: new THREE.Color(STAGE.night ? NIGHT.cyc : DAY.cyc) } }, // off-white (the reference studio)
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 uBase; varying vec3 vW;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        float d = length(vW.xz) + max(vW.y, 0.0) * 1.15;           // along the floor, then up the cove and wall
        float pool = exp(-pow(d / 3.3, 2.0));                        // the overhead spotlight pool
        float spill = exp(-pow(d / 7.5, 2.0)) * 0.16;                // its soft spill, to darkness beyond
        vec3 col = uBase * (pool * 0.92 + spill) + (hash(gl_FragCoord.xy) - 0.5) / 255.0; // dithered: no banding
        gl_FragColor = vec4(max(col, 0.0), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  cyc.position.y = -0.002; cyc.renderOrder = -2; STAGE.cycU = cyc.material.uniforms.uBase;
  const g = new THREE.Group(); g.add(cyc);
  // light stands: a tripod, a pole and a softbox whose white face looks at the car (one frame mesh and one face mesh each)
  const frameM = new THREE.MeshStandardMaterial({ color: 0x2c2c30, metalness: 0.5, roughness: 0.5 }), faceM = new THREE.MeshBasicMaterial({ color: STAGE.night ? NIGHT.face : DAY.face }); STAGE.face = faceM; // the face lit, not glaring
  const stand = (x, z, h) => {
    const parts = [];
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2, leg = new THREE.CylinderGeometry(0.012, 0.012, 0.95, 6); leg.translate(0, 0.475, 0); leg.rotateZ(0.5); leg.rotateY(a); parts.push(leg); }
    const pole = new THREE.CylinderGeometry(0.016, 0.016, h, 8); pole.translate(0, h / 2 + 0.35, 0); parts.push(pole);
    const box = new THREE.BoxGeometry(0.18, 0.62, 0.86); box.translate(0, h + 0.35, 0); parts.push(box);
    const fr = new THREE.Mesh(mergeGeometries(parts), frameM), face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.56), faceM);
    face.rotation.y = Math.PI / 2; face.position.set(0.095, h + 0.35, 0);
    const s = new THREE.Group(); s.add(fr, face); s.position.set(x, 0, z); s.lookAt(0, 0, 0); s.rotateY(-Math.PI / 2); return s;
  };
  g.add(stand(-4.7, -1.3, 1.9), stand(-1.1, -4.9, 2.2));
  // dust: a few hundred specks in the beam, still (the stage redraws only when something changes)
  const n = 260, pos = new Float32Array(n * 3); let k = 0;
  for (let i = 0; i < n; i++) { const r = Math.sqrt(Math.random()) * 1.6, a = Math.random() * Math.PI * 2, y = 0.4 + Math.random() * 2.6; pos[k++] = Math.cos(a) * r * (0.5 + y / 5); pos[k++] = y; pos[k++] = Math.sin(a) * r * (0.5 + y / 5); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.add(new THREE.Points(dg, new THREE.PointsMaterial({ map: TEX_DOT, color: 0xffffff, size: 0.012, transparent: true, opacity: 0.35, depthWrite: false })));
  return g;
}
// DAY / NIGHT (N, the ? screen's SETTINGS, the photo bar): the same lights at other settings (intensities, colours and one uniform:
// no light is added or removed, so nothing recompiles). Night: the HDRI's light and the key spot low and cool, the studio dim
// and blue, the headlights on and the tail lights glowing. Remembered (kwNight).
const DAY = { env: 1.05, hemi: [0xe8eef6, 0x202020, 0.2], key: [0xf4f7ff, 14], cyc: 0xecebe7, face: 0x9a9a96, bg: [0x050505, 0x0a0a0b] };
const NIGHT = { env: 0.22, hemi: [0x50608a, 0x040406, 0.14], key: [0xb8c8ff, 7.5], cyc: 0x4c5262, face: 0x3c3e44, bg: [0x020203, 0x040405] };
function applyDayNight() {
  const L = STAGE.night ? NIGHT : DAY;
  if (scene.environment) scene.environmentIntensity = L.env;
  if (STAGE.hemi) { STAGE.hemi.color.setHex(L.hemi[0]); STAGE.hemi.groundColor.setHex(L.hemi[1]); STAGE.hemi.intensity = L.hemi[2]; }
  if (STAGE.key) { STAGE.key.color.setHex(L.key[0]); STAGE.key.intensity = L.key[1]; }
  if (STAGE.cycU) STAGE.cycU.value.setHex(L.cyc); if (STAGE.face) STAGE.face.color.setHex(L.face);
  scene.background.setHex(L.bg[STAGE.mode === 'studio' ? 0 : 1]);
  if (typeof dirty !== 'undefined') dirty = true;
}
function setNight(on) {
  STAGE.night = !!on; try { localStorage.setItem('kwNight', String(STAGE.night)); } catch (_) { /* private mode */ }
  applyDayNight(); const b = document.querySelector('#photobar [data-p=night]'); if (b) b.firstChild.textContent = STAGE.night ? 'NIGHT' : 'DAY';
}
function setStage(mode) {
  STAGE.mode = mode === 'dark' ? 'dark' : 'studio'; try { localStorage.setItem('kwStage', STAGE.mode); } catch (_) { /* private mode */ }
  const studio = STAGE.mode === 'studio';
  if (studio && !STAGE.studio) { STAGE.studio = buildStudio(); scene.add(STAGE.studio); }
  if (STAGE.studio) STAGE.studio.visible = studio; if (STAGE.grid) STAGE.grid.visible = !studio;
  scene.background.setHex((STAGE.night ? NIGHT : DAY).bg[studio ? 0 : 1]);
  const b = document.querySelector('#top [data-act=stage]'); if (b) b.textContent = studio ? 'STUDIO' : 'DARK';
  if (typeof dirty !== 'undefined') dirty = true;
}
// Light and reflections come from the Poly Haven "garage" HDRI (kyoworks/assets, CC0, in CREDITS); one overhead spot casts the
// shadow onto an invisible floor that shows only shadow.
function buildStage() {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.55 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  // a faint 1 m grid under the car: anti-aliased 1 px lines (fwidth), fading out with distance, very low contrast
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vXZ; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vXZ = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec2 vXZ;
      void main(){
        vec2 g = abs(fract(vXZ - 0.5) - 0.5) / fwidth(vXZ);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        float fade = 1.0 - smoothstep(2.5, 10.0, length(vXZ));
        gl_FragColor = vec4(vec3(1.0), line * fade * 0.055);
      }`,
  }));
  grid.rotation.x = -Math.PI / 2; grid.position.y = 0.001; grid.renderOrder = -1; scene.add(grid); STAGE.grid = grid;
  STAGE.hemi = new THREE.HemisphereLight(0xe8eef6, 0x202020, 0.2); scene.add(STAGE.hemi);
  const key = new THREE.SpotLight(0xf4f7ff, 14, 0, 1.05, 0.8, 2); STAGE.key = key; key.position.set(0, 3.15, 0.2); key.target.position.set(0, 0, 0);
  key.castShadow = TUNE.shadow; key.shadow.mapSize.set(2048, 2048); key.shadow.camera.near = 0.5; key.shadow.camera.far = 6; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.025; key.shadow.radius = 4;
  scene.add(key, key.target);
  sweep.light = new THREE.PointLight(0xffffff, 0, 3.2, 2); scene.add(sweep.light); // the apply sweep: dark until used
}

async function loadHDR(url, desat = 0) { // Radiance .hdr (RGBE, run-length scanlines) -> half-float equirect texture; desat 0..1 toward grey
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let p = 0; const line = () => { let s = ''; while (p < buf.length && buf[p] !== 10) s += String.fromCharCode(buf[p++]); p++; return s; };
  if (!/^#\?(RADIANCE|RGBE)/.test(line())) throw new Error('not a Radiance HDR file');
  while (line() !== '') if (p >= buf.length) throw new Error('bad HDR header');
  const m = /^-Y (\d+) \+X (\d+)$/.exec(line()); if (!m) throw new Error('unsupported HDR orientation');
  const H = +m[1], W = +m[2], rgbe = new Uint8Array(W * H * 4), row = new Uint8Array(W * 4);
  for (let y = 0; y < H; y++) {
    if (buf[p] !== 2 || buf[p + 1] !== 2 || ((buf[p + 2] << 8) | buf[p + 3]) !== W) { rgbe.set(buf.subarray(p, p + W * 4), y * W * 4); p += W * 4; continue; }
    p += 4;
    for (let c = 0; c < 4; c++) for (let x = 0; x < W;) {
      let n = buf[p++];
      if (n > 128) { n -= 128; const v = buf[p++]; while (n-- > 0) row[(x++) * 4 + c] = v; } else while (n-- > 0) row[(x++) * 4 + c] = buf[p++];
    }
    rgbe.set(row, y * W * 4);
  }
  const out = new Uint16Array(W * H * 4), h1 = THREE.DataUtils.toHalfFloat(1);
  for (let i = 0; i < W * H; i++) {
    const e = rgbe[i * 4 + 3], k = e ? Math.pow(2, e - 136) : 0;
    const r = rgbe[i * 4] * k, g = rgbe[i * 4 + 1] * k, b = rgbe[i * 4 + 2] * k, l = (0.2126 * r + 0.7152 * g + 0.0722 * b) * desat, d = 1 - desat;
    out[i * 4] = THREE.DataUtils.toHalfFloat(r * d + l); out[i * 4 + 1] = THREE.DataUtils.toHalfFloat(g * d + l); out[i * 4 + 2] = THREE.DataUtils.toHalfFloat(b * d + l); out[i * 4 + 3] = h1;
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.LinearSRGBColorSpace; t.flipY = true;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
async function buildEnvironment() { // image-based light and reflections from the Poly Haven garage HDRI, mostly desaturated: neutral white light
  const hdr = await loadHDR('assets/garage_1k.hdr', 0.8);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromEquirectangular(hdr).texture; pm.dispose(); hdr.dispose(); return tex;
}

// ---------------------------------------------------------------- materials the build drives on a model (paint, glass, lenses)
const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, flatShading: true, ...extra });
const M = {
  paint: new THREE.MeshPhysicalMaterial({ color: 0xd9dade, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, flatShading: true }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, metalness: 0.3, roughness: 0.03, clearcoat: 1, flatShading: true }),
  head: std(0xdfe6ee, 0.1, 0.15, { emissive: 0xffffff, emissiveIntensity: 2 }),
  tail: std(0x5a0805, 0.1, 0.2, { emissive: 0xff1205, emissiveIntensity: 3 }),
  indF: std(0x6a3a08, 0.1, 0.2, { emissive: 0xff7a00, emissiveIntensity: 0.6 }),
  indR: std(0x6a3a08, 0.1, 0.2, { emissive: 0xff7a00, emissiveIntensity: 0.6 }),
};
M.fog = M.head.clone(); M.fog.userData.tint = new THREE.Color(1, 1, 1); // the headlight look times the fog lens colour (lensTint)
const mesh = (g, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; };

const turntable = new THREE.Group();
const car = new THREE.Group();
const bodyGroup = new THREE.Group();
const parts = {};
const pickables = [];
const wheels = [];
const lightCards = { head: [], tail: [] };

function addPart(id, meshes, outline = meshes) {
  parts[id] = { id, label: PD[id].label, meshes, outline, sphere: null };
  for (const m of meshes) { m.userData.part = id; if (!m.isSkinnedMesh) pickables.push(m); } // skinned raycasts are slow
}

const HULL = new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color(HOVER_COL) } },
  vertexShader: 'void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); mv.xyz += normalize(normalMatrix * normal) * 0.009; gl_Position = projectionMatrix * mv; }', // offset in view space: node scale does not thin it
  fragmentShader: 'uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.0); }',
  side: THREE.BackSide, depthWrite: false, toneMapped: false,
});
function setOutline(id, on) { if (id && parts[id]) for (const m of parts[id].outline) m.userData.hull.visible = on; }

// ---------------------------------------------------------------- the car: a model from the user's imported export (kyoworks_serve.py)
// The models stay on the user's disk: the server reads them in place; the repo never holds or downloads one. ?car=<name> picks one.
let MODEL = null; // { model, title, length, width, height, rimMats, rimBase, swatch, cockpit }
let CARS = []; // every car of the imported models: [{ model, name }] (/models/index.json)
let PACK = null; // the car's own option data from the models (/models/car.json: cats, geo, prints, rims)
const PACKSLOTS = []; // slots made from the car's own categories ('pack/<category id>')
const T0 = performance.now(); const TIMES = {}; // load times (ms), for KW.times() and the bench report
const PART_RULES = [
  ['hood', /^bonnet/], ['engine', /^engine/], ['spoiler', /^spoiler|^mod_spoiler/],
  ['headlights', /^headlight|^indicator_[lr]f|^drlight|^foglight/],
  ['taillights', /^taillight|^brakelight|^indicator_[lr]r|^reversinglight|^platelight/],
  ['bumper_f', /^bumper_f|^grill|^plate_f|^mod_towingf/], ['bumper_r', /^bumper_r|^plate_r|^exhaust|^mod_towingr/],
  ['mirrors', /^mirror_[lr]|^mirrorglass|^mirror_cable/],
  ['interior', /^seat|^steering|^interior|^doorcard|^handbrake|^shifter|^sunvisor|^dash|^pedal|^gear|^windscreen|^window|^mirror_mount/],
];
function modelPart(o) { // the part of a model mesh, from its own bone name (after '@') or the nearest named ancestor
  for (let n = o; n; n = n.parent) {
    const name = (n.name || '').replace(/^.*@/, '');
    const w = /^wheel_(lf|rf|lr|rr)$/.exec(name); if (w) return 'wheel_' + w[1];
    for (const [id, re] of PART_RULES) if (re.test(name)) return id;
  }
  return o.material && o.material.name === 'interior' ? 'interior' : 'body';
}
function fetchModel() { // started first thing, in parallel with the lighting: the list, the car's glb, its data and fit table
  return (async () => {
    const [r, st] = await Promise.all([fetch('models/index.json'), api('api/models')]);
    if (!r.ok) throw new Error('The model server has no imported models.');
    const list = await r.json(); CARS = list; BRANDS = null;
    const want = Q.get('car') || st.j.car || 'futo', entry = list.find((e) => e.model === want) || list.find((e) => e.model === 'akane') || list[0]; // the last car (kyoworks.json), unless ?car= names one
    if (!entry) throw new Error('The imported export lists no cars.');
    pushRecent('cars', entry.model);
    const t = performance.now();
    const glbP = fetch(`models/${entry.model}.glb`).then((x) => { if (!x.ok) throw new Error(`${entry.model}.glb: ${x.status}`); return x.arrayBuffer(); });
    const fitP = Q.has('nofit') ? Promise.resolve(null) : fetch(`models/fit.json?car=${entry.model}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    return { entry, t, glbP, fitP, packP: PK.carData(entry.model).catch(() => null) };
  })();
}
const modelFetch = fetchModel(); modelFetch.catch(() => {});
async function loadModel() { // throws when the export can't give a car (the start shows the import screen then)
  const { entry, t, glbP, packP } = await modelFetch;
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const [gltf, pk] = await Promise.all([glbP.then((b) => new GLTFLoader().parseAsync(b, '')), packP]);
  TIMES.glb = Math.round(performance.now() - t); PACK = pk;
  buildFromModel(gltf.scene, entry);
  if (PACK) packSlots();
  return true;
}
function hubFace(meshes, frameInv, ax) { // which way a rim faces along axis ax ('x' or 'z') of a frame: its spokes and hub (vertices
  const mm = new THREE.Matrix4(), p = V3(), pts = []; // within 45% of its radius) sit on the outer side of the barrel. Returns their
  for (const m of meshes) { // mean offset from the rim's middle as a share of its width (+ = toward +ax), 0 when it cannot tell
    m.updateWorldMatrix(true, false); mm.multiplyMatrices(frameInv, m.matrixWorld);
    const pos = m.geometry.attributes.position; if (!pos) continue; const st = Math.max(1, Math.floor(pos.count / 3000));
    for (let i = 0; i < pos.count; i += st) pts.push(p.fromBufferAttribute(pos, i).applyMatrix4(mm).clone());
  }
  if (pts.length < 8) return 0;
  const [a, b] = ax === 'x' ? ['y', 'z'] : ['x', 'y'];
  const bb = new THREE.Box3().setFromPoints(pts), c = bb.getCenter(V3()), wid = Math.max(1e-4, bb.max[ax] - bb.min[ax]);
  const rad = (q) => Math.hypot(q[a] - c[a], q[b] - c[b]); let rMax = 0; for (const q of pts) rMax = Math.max(rMax, rad(q));
  let sum = 0, n = 0; for (const q of pts) if (rad(q) < rMax * 0.45) { sum += q[ax] - c[ax]; n++; }
  return n ? sum / n / wid : 0;
}
function buildFromModel(root, entry) {
  const fitG = new THREE.Group(); root.rotation.y = Math.PI / 2; fitG.add(root); // glTF +z forward -> car +x
  fitG.updateMatrixWorld(true);
  const box = new THREE.Box3(), gb = new THREE.Box3();
  root.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box.union(gb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)); } });
  const c = box.getCenter(V3()), size = box.getSize(V3());
  fitG.position.set(-c.x, -box.min.y, -c.z); // tyres on the floor, centred on the turntable
  bodyGroup.add(fitG); car.add(bodyGroup); turntable.add(car); scene.add(turntable);
  turntable.updateMatrixWorld(true);
  bakeSkins(root); lensTint(root); // before the merge: it finds the fog lens by its bone name
  const combined = splitCombinedWheels(root);
  MODEL = { model: entry.model, title: entry.name, length: size.x, width: size.z, height: size.y, rimMats: [], rimBase: [], cockpit: null,
    palInt: makePal('int', [0.2, 0.45, 0.65, 0.9], INT_MODEL.map((c) => [c, 0.05, 0.62]), [1, 0.78, 1.18, 0.62, 0.5]), palExt: makePal('ext', [0.075, 0.25, 0.47, 0.72], EXT_MODEL) };
  // the model keeps its own materials; only paint, glass and light lenses are the build's (so paint, window tint and light tints show)
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.35, depthWrite: false });
  M.glass.onBeforeCompile = (sh) => injectDecals(sh, 'g'); M.glass.customProgramCacheKey = () => 'kw-glass-decals'; // window stickers
  M.paint.flatShading = false; M.paint.side = THREE.DoubleSide; M.paint.needsUpdate = true;
  // light lenses: a translucent tint layer over the model's own lens (its glass keeps its texture), not a solid flat colour
  for (const k of ['tail', 'head', 'indF', 'indR', 'fog']) Object.assign(M[k], { flatShading: false, side: THREE.DoubleSide, transparent: true, depthWrite: false, needsUpdate: true });
  MODEL.combined = combined > 0; // stand-in wheels: the factory rim from the models is drawn on them (applyRims)
  MODEL.root = root; MODEL.palette = new Map(); MODEL.byName = new Map(); MODEL.swapMeshes = []; MODEL.zoneMeshes = {}; MODEL.badgePlates = [];
  const zonesHere = new Set(PACK ? PACK.cats.map(finishZone).filter(Boolean).map((z) => z[0]) : []);
  const hideNames = new Set(); if (PACK) for (const e of Object.values(PACK.geo)) for (const n of e.hide || []) hideNames.add(n);
  const byPart = {}, outline = {}, drop = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mat = o.material, id = modelPart(o);
    if (mat.transparent && mat.opacity === 0) { drop.push(o); return; }
    carMaterial(o, id);
    for (const n of [o.name, o.userData.name]) if (n && hideNames.has(n)) { o.userData.swap = true; if (!MODEL.byName.has(n)) MODEL.byName.set(n, []); MODEL.byName.get(n).push(o); MODEL.swapMeshes.push(o); }
    const zn = o.material === M.paint && zoneOfBone(boneOf(o)); // respray zones: their painted meshes stay apart (own material)
    if (zn && zonesHere.has(zn)) tagZone(o, zn);
    const bz = !o.userData.swap && badgePlateZones(o); if (bz) { o.userData.badgePlate = bz; MODEL.badgePlates.push(o); }
    (byPart[id] ||= []).push(o);
    const want = id === 'body' ? o.material === M.paint : id.startsWith('wheel') ? /^tyre/.test(o.material.name) : id === 'interior' ? o.material === M.glass : true;
    if (want && !o.isSkinnedMesh) (outline[id] ||= []).push(o);
  });
  drop.forEach((o) => o.removeFromParent());
  // each wheel onto its own pivot (contact patch -> camber, spacing; inner -> size)
  const inv = car.matrixWorld.clone().invert();
  for (const wid of ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr']) {
    const node = root.getObjectByName(wid); if (!node || !byPart[wid]) continue;
    const wb = new THREE.Box3(); byPart[wid].forEach((m) => wb.expandByObject(m)); wb.applyMatrix4(inv);
    const ctr = wb.getCenter(V3()), sd = Math.sign(ctr.z) || 1;
    const pivot = new THREE.Group(); pivot.position.set(ctr.x, 0, ctr.z); car.add(pivot);
    const inner = new THREE.Group(); inner.position.y = ctr.y; pivot.add(inner); pivot.updateMatrixWorld(true);
    inner.attach(node);
    const tb = new THREE.Box3(); byPart[wid].forEach((m) => { if (/^tyre/.test(m.material.name)) tb.expandByObject(m); }); // skinned: posed box
    if (tb.isEmpty()) tb.copy(wb); else tb.applyMatrix4(inv);
    const ts = tb.getSize(V3()), r0 = ts.y / 2, w0 = ts.z;
    // the rim's bones hang under wheel_<c>_stock_rim (the tyre has its own copy): a group at the wheel centre moves and scales them
    const stockRim = node.getObjectByName(`${wid}_stock_rim`); let rimG = null, rim0 = 0;
    if (stockRim) {
      const rb = new THREE.Box3(); stockRim.traverse((o) => { if (o.isMesh) rb.expandByObject(o); }); rb.applyMatrix4(inv);
      rim0 = rb.isEmpty() ? 0 : stockRim.userData.ratio ? r0 * stockRim.userData.ratio : rb.getSize(V3()).y / 2;
      rimG = new THREE.Group(); inner.add(rimG); rimG.updateMatrixWorld(true); rimG.attach(stockRim);
    }
    let rimW0 = w0 * 0.8, rimC = V3();
    if (stockRim) { const rb = new THREE.Box3(); stockRim.traverse((o) => { if (o.isMesh) rb.expandByObject(o); }); if (!rb.isEmpty()) { rimW0 = rb.getSize(V3()).z; rimC = rimG.worldToLocal(rb.getCenter(V3())); } }
    let faceFix = false; // most exports give the right-hand rims as copies of the left ones, so their spokes face the car: such a rim
    if (stockRim && Math.abs(ctr.z) > 0.15) { // is turned 180 deg about the vertical axis through its centre (never mirrored: no negative scale)
      const ms = []; stockRim.traverse((o) => { if (o.isMesh) ms.push(o); });
      if (hubFace(ms, inv, 'z') * sd < -0.03) {
        const turn = new THREE.Group(), back = new THREE.Group(); turn.position.copy(rimC); back.position.copy(rimC).negate();
        rimG.add(turn); turn.add(back); turn.updateMatrixWorld(true); back.attach(stockRim); turn.rotation.y = Math.PI; faceFix = true;
      }
    }
    wheels.push({ id: wid, pivot, inner, sd, front: ctr.x > 0, baseZ: Math.abs(ctr.z), r: ctr.y, r0: r0 > 0.05 ? r0 : ctr.y, w0: w0 > 0.02 ? w0 : 0.2, rim0, rimG, out: sd,
      stockRim, rimW0, rimC, faceFix, rimClones: new Map(), calipers: [] });
  }
  for (const w of wheels) { // brake calipers: their own material so a caliper colour tints only them
    const node = root.getObjectByName(w.id.replace('wheel', 'caliper')) || car.getObjectByName(w.id.replace('wheel', 'caliper'));
    w.calNode = node || null; // the caliper bone: the model's own caliper, or the CALIPERS slot's pieces mounted on it later
  }
  const bonnet = root.getObjectByName('bonnet');
  // fixed meshes merged per part and material: ~170 model meshes cost more GPU time than their triangles
  const under = (o, top) => { for (let n = o; n; n = n.parent) if (n === top) return true; return false; };
  bodyGroup.updateMatrixWorld(true);
  const toBody = bodyGroup.matrixWorld.clone().invert(), _mm = new THREE.Matrix4();
  for (const [id, ms] of Object.entries(byPart)) {
    if (id.startsWith('wheel')) continue;
    const groups = new Map();
    for (const m of ms) {
      if (m.isSkinnedMesh || m.userData.swap || m.userData.zone || m.userData.badgePlate || (bonnet && under(m, bonnet))) continue; // swappable stock pieces stay apart (hidden by a part pick)
      const g = m.geometry, sig = [id, m.material.uuid, g.index ? 'i' : 'n', ...Object.keys(g.attributes).sort().map((k) => k + g.attributes[k].itemSize + g.attributes[k].array.constructor.name + g.attributes[k].normalized), Object.keys(g.morphAttributes).length].join('|');
      if (!groups.has(sig)) groups.set(sig, []); groups.get(sig).push(m);
    }
    for (const grp of groups.values()) {
      if (grp.length < 2) continue;
      const merged = mergeGeometries(grp.map((m) => m.geometry.clone().applyMatrix4(_mm.multiplyMatrices(toBody, m.matrixWorld))), false);
      if (!merged) continue;
      const one = new THREE.Mesh(merged, grp[0].material); one.name = `merged:${id}`; bodyGroup.add(one);
      const set = new Set(grp); grp.forEach((m) => m.removeFromParent());
      byPart[id] = byPart[id].filter((m) => !set.has(m)).concat(one);
      if (outline[id] && outline[id].some((m) => set.has(m))) outline[id] = outline[id].filter((m) => !set.has(m)).concat(one);
    }
  }
  for (const [id, ms] of Object.entries(byPart)) if (PD[id]) addPart(id, ms, outline[id] && outline[id].length ? outline[id] : ms.filter((m) => !m.isSkinnedMesh));
  const palMats = new Set(MODEL.palette.values());
  bodyGroup.traverse((m) => { if (!m.isMesh) return; if (m.material === M.paint || m.userData.baseMat === M.paint) decalAttrs(m); else if (m.material === M.glass || palMats.has(m.material) || palMats.has(m.userData.baseMat)) decalAttrs(m, 'other'); });
  if (bonnet) Object.assign(hinge, { obj: bonnet, q0: bonnet.quaternion.clone(), axis: V3(1, 0, 0), max: 0.85, sign: -1 });
  const wheel = root.getObjectByName('steeringwheel');
  if (wheel) { const sw = V3().setFromMatrixPosition(wheel.matrixWorld).applyMatrix4(inv); MODEL.cockpit = [V3(sw.x - 1.35, sw.y + 0.32, 0), V3(sw.x + 0.5, sw.y - 0.3, sw.z * 0.35)]; } // from behind the front seats: seats, dash and doors in one shot
  const blob = mesh(new THREE.PlaneGeometry(size.x + 0.4, size.z + 0.5), new THREE.MeshBasicMaterial({ map: TEX_BLOB, color: 0x000000, transparent: true, depthWrite: false, opacity: 0.55 }), 0, 0.003, 0);
  blob.rotation.x = -Math.PI / 2; car.add(blob);
}
const TYRE_LOOK = { tread: [0.82, 0.94, 1.25], sidewall: [1.3, 0.64, 1], rubber: [0.7, 0.9, 1] }; // colour x, roughness, normal x
const tyreMats = new Map();
function tyreMat(mat, part) { // the model's three tyre surfaces share one flat rubber: a worn, rough tread, a satin sidewall (its lettering
  const k = TYRE_LOOK[part] ? part : null; if (!k) return mat; // catches the light) and a dull inner barrel; one material per source
  const key = mat.uuid + k; if (tyreMats.has(key)) return tyreMats.get(key);
  const [c, r, n] = TYRE_LOOK[k], t = mat.clone(); t.color.multiplyScalar(c); t.roughness = r; if (t.normalScale) t.normalScale.multiplyScalar(n); t.name = 'tyre';
  tyreMats.set(key, t); return t;
}
function splitCombinedWheels(root) { // a few exports give a wheel as one mesh on a plain material (wheel_lf_stock_combined: the Vamos,
  const todo = []; root.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && /_stock_combined$/.test(o.name || '')) todo.push(o); }); // Tulip, bikes): drawn
  const ax = V3(), c = V3(), p = V3(), q = new THREE.Quaternion(); // as a grey disc. Split it by distance from the axle: the outer band
  for (const o of todo) { // is the tyre, the rest the rim (in a wheel_<c>_stock_rim group, so rim size, colour and offset work)
    const wid = (/^(wheel_(?:lf|rf|lr|rr))/.exec(o.name) || [])[1], g = o.geometry, pos = g.attributes.position; if (!wid || !pos) continue;
    o.updateWorldMatrix(true, false); o.getWorldQuaternion(q); ax.set(0, 0, 1).applyQuaternion(q.invert()).normalize(); // the car's lateral axis, in the mesh's frame
    if (!g.boundingBox) g.computeBoundingBox(); g.boundingBox.getCenter(c);
    const rad = (i) => { p.fromBufferAttribute(pos, i).sub(c); return p.sub(V3().copy(ax).multiplyScalar(p.dot(ax))).length(); };
    let rMax = 0; for (let i = 0; i < pos.count; i++) rMax = Math.max(rMax, rad(i));
    const cut = rMax * 0.72, idx = g.index ? g.index.array : null, n = idx ? idx.length : pos.count, tyre = [], rim = [];
    for (let t = 0; t < n; t += 3) { const v = idx ? [idx[t], idx[t + 1], idx[t + 2]] : [t, t + 1, t + 2]; ((rad(v[0]) + rad(v[1]) + rad(v[2])) / 3 > cut ? tyre : rim).push(...v); }
    if (!tyre.length || !rim.length) continue;
    const part = (list, mat, nm) => { const gg = g.clone(); gg.setIndex(list); const m = new THREE.Mesh(gg, mat); m.name = nm; m.userData.name = nm; m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale); return m; };
    const t = part(tyre, new THREE.MeshStandardMaterial({ name: 'tyre', color: new THREE.Color(0.029, 0.031, 0.034), roughness: 0.84, metalness: 0 }), o.name + '@tread');
    const rg = new THREE.Group(); rg.name = wid + '_stock_rim'; rg.userData.ratio = 0.72; /* its rim: the cut, not the disc face's full size */ rg.add(part(rim, new THREE.MeshStandardMaterial({ name: 'rim', color: new THREE.Color(0.7, 0.7, 0.72), roughness: 0.35, metalness: 0.7 }), o.name + '@rim'));
    o.parent.add(t, rg); o.removeFromParent();
  }
  return todo.length;
}
function carMaterial(o, id) { // the build's materials for a model mesh (the car's own, or a mounted part piece)
  const mat = o.material, nm = mat.name || '';
  if (/^paint/.test(nm)) o.material = M.paint;
  else if (nm === 'light_tail') o.material = M.tail;
  else if (nm === 'light_head') o.material = M.head;
  else if (nm === 'light_indicator') o.material = id === 'taillights' ? M.indR : M.indF;
  else if (nm === 'other' && /^foglight(?!case)(?!.*glass)/.test(boneOf(o) || '')) o.material = M.fog; // fog lamps: lit and tinted with the headlights, through their own lens colour
  else if (nm === 'glass') o.material = id === 'headlights' || id === 'taillights' ? (M.lensGlass ||= mat) : M.glass; // lens covers keep the model's glass (and its texture)
  else if (nm === 'tyre') o.material = tyreMat(mat, boneOf(o));
  else if (nm === 'rim') { if (!MODEL.rimMats.includes(mat)) { MODEL.rimMats.push(mat); MODEL.rimBase.push([mat.color.clone(), mat.metalness, mat.roughness]); } }
  else if (!mat.map && (nm === 'other' || nm === 'interior') && o.geometry.attributes._color_24) { // the game tints these from a palette
    const pal = id === 'interior' ? MODEL.palInt : MODEL.palExt, k = mat.uuid + pal.name;
    if (pal === MODEL.palInt) { const n = o.geometry.attributes.position.count; o.geometry.setAttribute('kwsw', new THREE.BufferAttribute(new Float32Array(n).fill(swatchOf(o)), 1)); }
    if (!MODEL.palette.has(k)) MODEL.palette.set(k, paletteMat(mat, pal)); o.material = MODEL.palette.get(k);
  }
  o.castShadow = o.material !== M.glass && o.material !== M.lensGlass && !o.material.transparent;
}
// ---------------------------------------------------------------- the car's own parts (pack slots): pieces on mount bones
// A pick of a pack slot whose option has partGeometry loads its part_*.glb pieces, mounts them on the listed bones and
// hides the stock meshes it lists. Until the pieces are loaded the old look stays (lastReady); mounted pieces are kept
// (hidden) so going back is instant. The factory option is applied at start, as the game does.
// ---------------------------------------------------------------- live materials: a respray picks one part's finish
// Respray categories (body.respray) name a body part; its painted meshes (by the bone in their name, or a mounted piece
// on that bone / from that kind of slot) get one material per zone. Finish from the option name: carbon weaves
// (triplanar, so no UVs needed), matte = rough, chrome/gold/steel = metal, plastics; a colour (#RRGGBB or a plain
// colour name) tints only that part. One shader for every zone (pre-compiled), so a hover never recompiles.
const ZONES = [['bumper_f', /front bumper/i, /^bumper_f/, 'bumper_f'], ['bumper_r', /rear bumper/i, /^bumper_r/, 'bumper_r'],
  ['bonnet', /bonnet|\bhood\b/i, /^bonnet/, 'hood'], ['boot', /\bboot\b|trunk/i, /^boot(?!light)/, 'body'], ['roof', /\broof\b/i, /^roof/, 'body'],
  ['wings', /^wings? respray|fender|arch cover/i, /^(wing_[lr][fr]|archliner|arch_)/, 'body'], ['doors', /\bdoors? respray/i, /^door_(?!handle)/, 'body'],
  ['skirt', /side skirt/i, /skirt/, 'body'], ['mirrors', /wing mirror respray$/i, /^mirror(_[lr])?$/, 'mirrors'], ['spoiler', /spoiler blade respray$/i, /^spoiler/, 'spoiler'],
  ['splitter', /front splitter/i, /splitter/, 'bumper_f'], ['diffuser', /diffuser/i, /diffuser/, 'bumper_r']];
const ZONE_ANY = new Set(['skirt', 'spoiler', 'splitter', 'diffuser']); // add-on pieces: their plastic takes the finish too, not only paint
const finishZone = (c) => { const z = c.group === 'body.respray' && ZONES.find(([, re]) => re.test(c.label)); return z ? [z[0], z[3]] : null; };
const zoneOfBone = (b) => { if (!b) return null; const z = ZONES.find(([, , re]) => re.test(b)); return z ? z[0] : null; };
const slotZone = (slot) => { const L = slot.label || ''; return /splitter/i.test(L) ? 'splitter' : /diffuser/i.test(L) ? 'diffuser' : /skirt/i.test(L) ? 'skirt' : slot.part === 'spoiler' ? 'spoiler' : null; };
function boneOf(o) { for (let n = o; n; n = n.parent) { const nm = n.userData.name || n.name || ''; const i = nm.indexOf('@'); if (i >= 0) return nm.slice(i + 1); } return null; }
function tagZone(m, z) { m.userData.zone = z; m.userData.baseMat = m.material; (MODEL.zoneMeshes[z] ||= []).push(m); }
const NAMED = { white: 'f2f2f2', black: '0d0d0d', red: '9e0f0f', gray: '6b6e72', grey: '6b6e72', silver: 'a9adb2', blue: '1d3f9a', green: '1f7a35', yellow: 'e3b80f', orange: 'd9600f', purple: '5b2a8f', pink: 'd65a9a', gold: 'c9a03a', bronze: '8c6239', brown: '5a3a22' };
function parseFinish(label) { // the option name -> a finish, 'stock' (the body paint), or null (nothing to draw)
  const L = label.toLowerCase(), hex = /#([0-9a-f]{6})\b/i.exec(label);
  if (/carbon/.test(L)) return { color: '1a1b1d', rough: /matte/.test(L) ? 0.5 : /dry/.test(L) ? 0.62 : 0.14, metal: 0.15, coat: /gloss|fibre/.test(L) ? 1 : 0.05,
    weave: /forged/.test(L) ? 3 : /plain/.test(L) ? 1 : 2, scale: /large/.test(L) ? 12 : 26 };
  if (/chrome/.test(L)) return { color: 'f4f5f6', rough: /satin/.test(L) ? 0.3 : 0.03, metal: 1, coat: 0 };
  if (/\b1[248]k gold|\bgold\b/.test(L) && !hex) return { color: 'd4a537', rough: 0.14, metal: 1, coat: 0 };
  if (/stainless|alumin|plain steel|black metal|galvani/.test(L)) return { color: /black/.test(L) ? '1c1d1f' : 'b5b8bb', rough: /galvani/.test(L) ? 0.5 : 0.33, metal: 1, coat: 0 };
  const an = /anodi[sz]ed (\w+)/.exec(L); if (an && NAMED[an[1]]) return { color: NAMED[an[1]], rough: 0.3, metal: 0.85, coat: 0 };
  if (/shiny black plastic/.test(L)) return { color: '0e0e0f', rough: 0.2, metal: 0, coat: 0.6 };
  if (/black plastic/.test(L)) return { color: '121213', rough: 0.78, metal: 0, coat: 0 };
  if (hex) return { color: hex[1], rough: /matte/.test(L) ? 0.75 : 0.32, metal: /metallic|pearl/.test(L) ? 0.5 : 0.1, coat: /matte/.test(L) ? 0 : 1 };
  const nm = Object.keys(NAMED).find((k) => new RegExp('^' + k + '$').test(L.trim())); if (nm) return { color: NAMED[nm], rough: 0.32, metal: 0.1, coat: 1 };
  if (/apply primary|painted|body colou?r|release primary|default/.test(L)) return 'stock';
  return null;
}
function weaveTex(kind) { // 64x64 grey weave: plain (checker of strands), twill (2/2 diagonal), forged (blotches)
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const cx = Math.floor(x / 8), cy = Math.floor(y / 8), u = (x % 8) / 8, v = (y % 8) / 8;
    let k;
    if (kind === 3) { const s = Math.sin(x * 0.37 + Math.sin(y * 0.21) * 3) * Math.sin(y * 0.29 + Math.sin(x * 0.17) * 2.4); k = 0.45 + 0.55 * Math.abs(s); }
    else { const over = kind === 1 ? (cx + cy) % 2 === 0 : ((cx + cy) % 4) < 2; const t = over ? u : v; k = 0.35 + 0.65 * Math.sin(Math.PI * t) * (0.75 + 0.25 * Math.sin(Math.PI * (over ? v : u))); }
    const b = Math.round(255 * k); d.set([b, b, b, 255], (y * n + x) * 4);
  }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
const WEAVES = [null, weaveTex(1), weaveTex(2), weaveTex(3)];
function finishMaterial() {
  const u = { kwWeave: { value: WEAVES[2] }, kwMix: { value: 0 }, kwScale: { value: 26 } };
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.2, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }); m.name = 'kw-finish'; m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vKwP; varying vec3 vKwN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvKwP = transformed; vKwN = objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D kwWeave; uniform float kwMix; uniform float kwScale; varying vec3 vKwP; varying vec3 vKwN;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 kwb = abs(normalize(vKwN)); kwb /= (kwb.x + kwb.y + kwb.z + 1e-5);\nfloat kwt = texture2D(kwWeave, vKwP.yz * kwScale).r * kwb.x + texture2D(kwWeave, vKwP.xz * kwScale).r * kwb.y + texture2D(kwWeave, vKwP.xy * kwScale).r * kwb.z;\ndiffuseColor.rgb *= mix(1.0, 0.3 + 1.25 * kwt, kwMix);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + kwMix * (0.5 - kwt) * 0.25, 0.02, 1.0);');
  };
  m.customProgramCacheKey = () => 'kw-finish'; return m;
}
const ZONE_MATS = {};
// ---------------------------------------------------------------- liveries and stickers: decal layers over the paint
// The paint shader has DEC_N fixed layers (compiled once): 0 = livery 1, 1 = livery 2, the rest the newest sticker and
// badge picks. A layer is the pack's texture (surface_/print_ webp) placed by its layout [uv set (1-based), scale x/y,
// offset x/y, rotation, zones] and drawn only on paint whose zone (the model's per-vertex paint zone, _color_24.a) is
// listed, blended over the paint colour by the texture's alpha. Until a texture is loaded the layer keeps its old look.
const DEC_N = 6;
const EMPTY_TEX = new THREE.DataTexture(new Uint8Array(4), 1, 1); EMPTY_TEX.needsUpdate = true;
const DEC_ZONE = new THREE.DataTexture(new Uint8Array(256 * DEC_N * 4), 256, DEC_N); DEC_ZONE.magFilter = DEC_ZONE.minFilter = THREE.NearestFilter; DEC_ZONE.needsUpdate = true;
const DECU = { kwDOn: { value: new Array(DEC_N).fill(0) }, kwDUv: { value: new Array(DEC_N).fill(2) }, kwDRot: { value: new Array(DEC_N).fill(0) },
  kwDXf: { value: Array.from({ length: DEC_N }, () => new THREE.Vector4(1, 1, 0, 0)) }, kwDRep: { value: Array.from({ length: DEC_N }, () => new THREE.Vector2(0, 0)) }, kwDZone: { value: DEC_ZONE } };
for (let i = 0; i < DEC_N; i++) DECU['kwD' + i] = { value: EMPTY_TEX };
// The decal layers go into the paint (liveries and stickers), and into the trim palette and the glass for badge and
// window prints: the zone table's red channel lists a layer's zones on paint, its green channel the badge/window zones.
const DEC_VERT = '\nattribute vec2 kwuv0; attribute vec2 kwuv1; attribute vec2 kwuv2; attribute vec2 kwuv3; attribute vec4 kwz;\nvarying vec2 vKwU0; varying vec2 vKwU1; varying vec2 vKwU2; varying vec2 vKwU3; varying float vKwZ;';
const DEC_HEAD = `\nuniform float kwDOn[${DEC_N}]; uniform float kwDUv[${DEC_N}]; uniform float kwDRot[${DEC_N}]; uniform vec4 kwDXf[${DEC_N}]; uniform vec2 kwDRep[${DEC_N}]; uniform sampler2D kwDZone;`
  + Array.from({ length: DEC_N }, (_, i) => ` uniform sampler2D kwD${i};`).join('') + '\nvarying vec2 vKwU0; varying vec2 vKwU1; varying vec2 vKwU2; varying vec2 vKwU3; varying float vKwZ;'
  + '\nvec2 kwDecUv(vec2 u, vec4 xf, float r){ vec2 q = (u - 0.5 - xf.zw) * xf.xy; float a = radians(r); return mat2(cos(a), sin(a), -sin(a), cos(a)) * q + 0.5; }';
const decFrag = (ch) => Array.from({ length: DEC_N }, (_, i) => `\nif (kwDOn[${i}] > 0.5) { vec2 u = kwDUv[${i}] < 0.5 ? vKwU0 : kwDUv[${i}] < 1.5 ? vKwU1 : kwDUv[${i}] < 2.5 ? vKwU2 : vKwU3; vec2 d = kwDecUv(u, kwDXf[${i}], kwDRot[${i}]); bool r = kwDRep[${i}].x > 0.0; if (texture2D(kwDZone, vec2((vKwZ + 0.5) / 256.0, ${((i + 0.5) / DEC_N).toFixed(5)})).${ch} > 0.5 && (r || (all(greaterThanEqual(d, vec2(0.0))) && all(lessThanEqual(d, vec2(1.0)))))) { vec4 c = texture2D(kwD${i}, r ? d * kwDRep[${i}] : d); diffuseColor.rgb = mix(diffuseColor.rgb, c.rgb, c.a); diffuseColor.a = max(diffuseColor.a, c.a); } }`).join('');
// The build's respray colours per paint zone (_color_24.a): row 0 colour + on, row 1 roughness, metalness, "body paint", clearcoat.
const ZCOL = new THREE.DataTexture(new Uint8Array(256 * 2 * 4), 256, 2); ZCOL.magFilter = ZCOL.minFilter = THREE.NearestFilter; ZCOL.needsUpdate = true;
const ZU = { kwZCol: { value: ZCOL }, kwPaintCol: { value: M.paint.color } };
function injectZones(sh, zoneExpr, paint) { // one table lookup; no recompiles when the colours change
  Object.assign(sh.uniforms, ZU);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D kwZCol; uniform vec3 kwPaintCol;')
    .replace('#include <color_fragment>', `#include <color_fragment>\nfloat kwZu = (${zoneExpr} + 0.5) / 256.0; vec4 kwZc = texture2D(kwZCol, vec2(kwZu, 0.25)); vec4 kwZm = texture2D(kwZCol, vec2(kwZu, 0.75)); bool kwZon = kwZc.a > 0.5 && kwZm.b < 0.5;\n`
      + (paint ? 'if (kwZon) diffuseColor.rgb = kwZc.rgb;' : 'if (kwZc.a > 0.5) diffuseColor.rgb = kwZm.b > 0.5 ? kwPaintCol : kwZc.rgb;'))
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (kwZon) roughnessFactor = max(kwZm.r, 0.03);')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (kwZon) metalnessFactor = kwZm.g;')
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nif (kwZon) material.clearcoat = kwZm.a;\n#endif');
}
function injectDecals(sh, ch) {
  Object.assign(sh.uniforms, DECU);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + DEC_VERT).replace('#include <begin_vertex>', '#include <begin_vertex>\nvKwU0 = kwuv0; vKwU1 = kwuv1; vKwU2 = kwuv2; vKwU3 = kwuv3; vKwZ = floor(kwz.a * 255.0 + 0.5);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + DEC_HEAD).replace('#include <color_fragment>', '#include <color_fragment>' + decFrag(ch));
}
M.paint.onBeforeCompile = (sh) => { injectDecals(sh, 'r'); injectZones(sh, 'vKwZ', true); }; // zones first: the decals draw over them
M.paint.customProgramCacheKey = () => 'kw-paint-decals-zones';
const PAINT_ZONES = new Set(), OTHER_ZONES = new Set(); // zones on paint; zones on the trim palette and glass
const OTHER_DECAL = new Set([93, 94, 95, 96, 97, 98, 99, 120, 121, 251, 252]); // badge and window zones: prints may go there off the paint
function decalAttrs(m, kind = 'paint') { // the decal inputs as attributes of their own (shared arrays, no copies): uv sets and the paint zone
  const g = m.geometry, a = g.attributes; if (a.kwz || !a._color_24) return;
  ['uv', 'uv1', 'uv2', 'uv3'].forEach((k, i) => { if (a[k]) g.setAttribute('kwuv' + i, a[k]); });
  g.setAttribute('kwz', a._color_24); const z = a._color_24, n = z.count, set = kind === 'paint' ? PAINT_ZONES : OTHER_ZONES;
  for (let i = 0; i < n; i += 3) set.add(Math.round(z.getW(i) * (z.normalized ? 255 : 1)));
}
const decalZoneOk = (z, layer) => PAINT_ZONES.has(z) || (layer !== 'livery' && OTHER_DECAL.has(z) && OTHER_ZONES.has(z));
const decShown = new Array(DEC_N).fill(null);
// A badge plate is a small flat piece painted only in badge zones: the carrier the game prints an emblem on. Without the
// emblem's art it is a bare (often chrome) square that catches the studio light, so it shows only under a drawn badge print.
const BADGE_ZONES = new Set([120, 121, 251, 252]);
function badgePlateZones(o) {
  const z = o.geometry && o.geometry.attributes._color_24; if (!z || z.count > 64) return null;
  const zs = new Set(); for (let i = 0; i < z.count; i++) zs.add(Math.round(z.getW(i) * (z.normalized ? 255 : 1)));
  return [...zs].every((v) => BADGE_ZONES.has(v)) ? [...zs] : null;
}
function showBadgePlates() {
  if (!MODEL || !MODEL.badgePlates) return;
  const on = new Set(); for (let i = 2; i < DEC_N; i++) if (decShown[i] && PK.has(decShown[i].file)) for (const z of decShown[i].lay[6]) on.add(z);
  for (const m of MODEL.badgePlates) m.visible = m.userData.badgePlate.some((z) => on.has(z));
}
function applyDecals(s) {
  const want = [s.liv[0], s.liv[1], ...Object.values(s.stk).flat().slice(-(DEC_N - 2))];
  for (let i = 0; i < DEC_N; i++) {
    let e = want[i] || null;
    if (e && !PK.has(e.file)) { PK.texture(e.file).then(() => { dirty = true; }).catch(() => {}); e = decShown[i] && PK.has(decShown[i].file) ? decShown[i] : null; } // the old look until loaded
    decShown[i] = e;
    DECU.kwDOn.value[i] = e ? 1 : 0; if (!e) continue;
    const [uv, sx, sy, ox, oy, rot, zones] = e.lay;
    DECU['kwD' + i].value = PK.peek(e.file); DECU.kwDUv.value[i] = Math.min(3, Math.max(0, (uv | 0) - 1)); DECU.kwDRot.value[i] = +rot || 0;
    DECU.kwDXf.value[i].set(+sx || 1, +sy || 1, +ox || 0, +oy || 0); DECU.kwDRep.value[i].set(e.rep ? +e.rep[0] || 1 : 0, e.rep ? +e.rep[1] || 1 : 0);
    const key = zones.join(','); if (e.zkey !== key + i) { const d = DEC_ZONE.image.data; d.fill(0, i * 1024, i * 1024 + 1024);
      for (const z of zones) if (z >= 0 && z < 256) { if (PAINT_ZONES.has(z)) d[i * 1024 + z * 4] = 255; else if (i >= 2 && OTHER_DECAL.has(z)) d[i * 1024 + z * 4 + 1] = 255; }
      DEC_ZONE.needsUpdate = true; e.zkey = key + i; }
  }
  showBadgePlates();
}

function warmHoverShaders() { // the finish and rim shaders a hover needs, compiled in the background after the first frame
  const warm = [finishMaterial(), rimMaterial(new THREE.DataTexture(new Uint8Array(4), 1, 1))].map((m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(1e-3, 1e-3, 1e-3), m); o.castShadow = o.receiveShadow = true; car.add(o); return o; });
  renderer.compileAsync(scene, camera).catch(() => {}).finally(() => { warm.forEach((o) => o.removeFromParent()); TIMES.warmed = Math.round(performance.now()); });
}
function applyFinishes(s) {
  if (!MODEL || !MODEL.zoneMeshes) return;
  for (const [z, ms] of Object.entries(MODEL.zoneMeshes)) {
    const f = s.finish[z]; let mat = null;
    if (f) {
      mat = ZONE_MATS[z] ||= finishMaterial();
      mat.color.set('#' + f.color); mat.roughness = f.rough; mat.metalness = f.metal; mat.clearcoat = Math.max(0.001, f.coat); // clearcoat stays on: one shader
      mat.userData.u.kwMix.value = f.weave ? 1 : 0; if (f.weave) { mat.userData.u.kwWeave.value = WEAVES[f.weave]; mat.userData.u.kwScale.value = f.scale; }
    }
    for (const m of ms) m.material = mat || m.userData.baseMat;
  }
}
const GROUP_PARTS = (g, label) => {
  const L = label.toLowerCase();
  if (/^interior/.test(g)) return 'interior';
  if (/^body\.front/.test(g)) return /hood|bonnet/.test(L) ? 'hood' : 'bumper_f';
  if (/^body\.rear/.test(g)) return /spoiler|wing/.test(L) ? 'spoiler' : 'bumper_r';
  if (/^body\.sides/.test(g)) return /mirror/.test(L) ? 'mirrors' : 'body';
  if (/^performance\.exhaust/.test(g)) return 'bumper_r';
  if (/^performance\.(intakes|turbo)/.test(g)) return 'engine';
  if (/^lights\.extra/.test(g)) return /front/.test(L) ? 'headlights' : 'body';
  return 'body';
};
const packLabel = (c, l) => (l.startsWith(c.label + ' \u00b7 ') ? l.slice(c.label.length + 3) : l) || 'option';
const geoOf = (w) => (PACK && w ? PACK.geo[w] : null);
const hasPieces = (e) => !!(e && ((e.pieces && e.pieces.length) || (e.hide && e.hide.length)));
const WHEEL_SEC = (g) => (/^wheels\.rims/.test(g) ? 'RIMS' : /^wheels\.colour/.test(g) ? 'RIM COLOURS' : /^wheels\.details/.test(g) ? 'RIM DETAILS'
  : /^wheels\.tyres/.test(g) ? 'TYRES' : /^wheels\.brakes/.test(g) ? 'BRAKES' : null);
const WHEEL_SECS = ['RIMS', 'RIM COLOURS', 'RIM DETAILS', 'TYRES', 'BRAKES'];
const RIM_FAMILIES = [['BIKE', /motorbike|bicycle|\bbike|\bquad|scooter/i], ['OFFROAD', /off.?road|rugged|truck|\bsuv\b|industrial|beadlock|4x4/i],
  ['LOWRIDER', /donk|wire|laced|davis|lowrider|bi.?wing|tri.?wing|spoke/i], ['MUSCLE / CLASSIC', /muscle|classic|retro|hot.?rod|steelie|vintage|[5-9]0s/i],
  ['HIGH END', /high.?end|luxury/i], ['SPORT', /sport|race|track|street|aero|speed|turbofan|forgbilt|sakiyama|sfw|torq|tuner|drift|[01]0s/i], ['STEEL / BASIC', /\buniversal\b|\bsteel\b/i], ['FROM OTHER CARS', /^$/], ['OTHER', /./]];
const rimFamily = (label) => RIM_FAMILIES.find(([, re]) => re.test(label))[0];
const RIM_REAL = new Set(['BIKE', 'OFFROAD', 'LOWRIDER', 'MUSCLE / CLASSIC', 'HIGH END', 'SPORT']);
// The rims list, sorted into the STYLE groups (docs/kyoworks-plan.md, "Rim groups"). By name first; a name with no style word
// takes the group of its neighbours in the game's own list (it lists rims in runs of one type). Rims of a vehicle KyoWorks
// lists elsewhere (a car's own rims, police and train wheels) go to FROM OTHER CARS, labelled with that vehicle and tagged
// EXPERIMENTAL; internal names get a readable one; "Rim Misc" words (nothing says what they are) are shown in dev mode only.
const RIM_FROM = [[/^rim (metro)?train (\d+)$/i, (m) => [`${m[1] ? 'Metro train' : 'Train'} wheel ${m[2]}`, m[1] ? 'a metro train' : 'a freight train']],
  [/^(\w+) police issue$/i, (m) => ['Police issue rims', `${m[1]} police cars`]], [/^police issue rims$/i, () => ['Police issue rims', 'police cars']]];
const RIM_RENAME = [[/^rim hotrod (\d+)$/i, 'Hot rod rim $1'], [/^rim universal 10 alloy (\d+)$/i, 'Universal alloy $1'], [/^rim universal steel (\d+)$/i, 'Universal steel $1']];
function rimGroups(options) { // options in the game's order -> family, label, borrowed, hidden set; returns them sorted by group
  const carNames = (CARS || []).map((c) => [c.name.replace(/^'\d\d\s+/, '').replace(new RegExp('^' + (c.make || '-') + '\\s+'), '').toLowerCase(), c.name]).filter(([k]) => k.length >= 4);
  for (const o of options) {
    const l = o.label.trim(); o.family = rimFamily(l);
    if (/^rim misc \d+$/i.test(l)) { o.hidden = true; o.internal = l; continue; }
    const fr = RIM_FROM.map(([re, f]) => { const m = re.exec(l); return m && f(m); }).find(Boolean);
    const car = !fr && o.family === 'OTHER' && !WHEEL_BRANDS.includes(l.split(/\s+/)[0]) && carNames.find(([k]) => new RegExp(`^${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(l));
    if (fr || car) { o.internal = l; o.label = fr ? `${fr[0]} \u00b7 from ${fr[1]}` : `${l} \u00b7 from ${car[1]}`; o.family = 'FROM OTHER CARS'; o.borrowed = true; continue; }
    for (const [re, to] of RIM_RENAME) if (re.test(l)) { o.internal = l; o.label = l.replace(re, to); o.family = rimFamily(o.label); }
  }
  const real = options.map((o) => (RIM_REAL.has(o.family) ? o.family : null));
  options.forEach((o, i) => { // no style word: the groups around it in the game's list, nearer ones count more
    if (o.family !== 'OTHER' || o.hidden) return;
    const vote = {}; for (let d = 1; d <= 8; d++) for (const j of [i - d, i + d]) if (real[j]) vote[real[j]] = (vote[real[j]] || 0) + 1 / d;
    const best = Object.entries(vote).sort((a, b) => b[1] - a[1])[0]; if (best) { o.family = best[0]; o.byOrder = true; }
  });
  const fi = (o) => RIM_FAMILIES.findIndex(([n]) => n === o.family);
  return options.map((o, i) => [o, i]).sort((a, b) => fi(a[0]) - fi(b[0]) || a[1] - b[1]).map(([o]) => o);
}
const WHEELSLOTS = []; let RIMSLOT = { front: null, rear: null, both: null };
const LIV_SECS = ['LIVERY 1', 'LIVERY 2', 'STICKERS', 'BADGES', 'PLATE', 'WEAR'];
const LIVSLOTS = [];
const livSec = (g) => (/^livery\.liveries\.patterns/.test(g) ? 'LIVERY 2' : /^livery\.liveries/.test(g) ? 'LIVERY 1' : /^livery\.stickers/.test(g) ? 'STICKERS'
  : /^livery\.badges/.test(g) ? 'BADGES' : /^plate\./.test(g) ? 'PLATE' : /^condition\.wear/.test(g) ? 'WEAR' : null);
function livTex(w) { // the option's texture and where it goes: a livery (decals effect) or a print (stickers, badges)
  const e = geoOf(w), ds = ((e && e.effects && e.effects.decals) || []).filter((d) => d && d.layout);
  if (ds.length) { // a tiling pattern (repeat) alone is drawn tiled; next to an atlas (".lower" + ".upper") only the atlas is: the
    const at = ds.filter((d) => !d.repeat), use = at.length ? at : ds; // game shows the atlas's shapes, not the pattern over the body
    if (!use.every((d) => PACK.have.has(d.asset))) return [{ file: null, lay: use[0].layout }]; // a layer is a stand-in: NO 3D PREVIEW, not half a livery
    return use.map((d) => ({ file: d.asset, lay: d.layout, rep: d.repeat && !at.length ? d.repeat : null }));
  }
  const p = PACK.prints[w]; if (p && p.length) return p.map((q) => ({ file: q[7], lay: q.slice(0, 7), print: p.length })); // every placement of a print
  return null;
}
const drawnTex = (o, layer) => { // placements this car can show
  const ts = (o.tex || []).filter((t) => t.file && t.lay[6].some((z) => decalZoneOk(z, layer)));
  return layer !== 'print' && ts.some((t) => t.print > 1) ? [] : ts; // a livery layer holds one texture: a print placed in several spots (Journey) would draw one, wrongly: NO 3D PREVIEW
};
// Respray categories without a body-part finish (trim, grille, handles, badges, engine bay, interior) and the interior
// textile colours: the build's words colour paint zones (the pack's region -> zone map, the chassis cabinPaint slots)
// through one lookup table in the paint and palette shaders, so the factory words replace the guessed palette too.
const RESPRAYSLOTS = [], TEXSLOTS = [], PACKLAB = new Map(); // PACKLAB: word -> 'category · option' (the word list)
const TEXTILE = /interior (primary|secondary|tertiary|quaternary) textile colou?r/i, TEX_I = { primary: 0, secondary: 1, tertiary: 2, quaternary: 3 };
const resprayPart = (c) => {
  const L = c.label.toLowerCase(), g = c.group;
  if (/^interior/.test(g)) return 'interior'; if (/^body\.engine/.test(g)) return 'engine'; if (/^lights/.test(g)) return 'headlights';
  if (/grill|front splitter|canard|front bumper/.test(L)) return 'bumper_f'; if (/diffuser|rear splitter|rear bumper/.test(L)) return 'bumper_r';
  if (/mirror/.test(L)) return 'mirrors'; if (/spoiler/.test(L)) return 'spoiler'; return 'body';
};
const cabinOf = (w) => { const e = geoOf(w); return (e && e.effects && e.effects.cabinPaint) || null; };
function textileHex(w, label) {
  const cp = cabinOf(w), c = cp && cp.colours && Object.values(cp.colours).find((v) => /^[0-9a-f]{6}$/i.test(v)); if (c) return c.toLowerCase();
  const m = /#([0-9a-f]{6})\b/i.exec(label || ''); return m ? m[1].toLowerCase() : null;
}
function matsOf(s) { // cabin material id -> colour, from the textile colour words (the pick, else the factory word)
  const out = {};
  for (const slot of TEXSLOTS) { const cp = cabinOf(s.pack[slot.id] ?? slot.factory); if (cp && cp.colours) Object.assign(out, cp.colours); }
  return out;
}
function lookOf(label) { // an option name -> a zone look, or null (nothing known: the palette stays)
  const f = parseFinish(label);
  if (f === 'stock') return /apply primary|painted|body colou?r|release primary/i.test(label) ? { paint: true } : null;
  if (f) return { c: f.color, rough: f.rough, metal: f.metal, coat: f.coat || 0 };
  const c = /indexed|apply|default/i.test(label) ? null : colourOf(label);
  return c == null ? null : { c: c.toString(16).padStart(6, '0'), rough: /satin/i.test(label) ? 0.45 : /leather/i.test(label) ? 0.5 : 0.6, metal: 0, coat: 0 };
}
function resprayLook(slot, w, mats) { // -> [[zones, look], ...]
  const opt = slot.byW.get(w); if (!opt) return [];
  const cp = cabinOf(w), out = [];
  if (cp && cp.regions) {
    for (const [r, mat] of Object.entries(cp.regions)) {
      const zs = PACK.zones[r]; if (!zs || mat == null) continue;
      const hex = (cp.colours && cp.colours[mat]) || mats[mat], lf = lookOf(opt.label);
      const look = hex ? { rough: 0.6, metal: 0, coat: 0, ...(lf && !lf.paint ? lf : {}), c: hex } : lf;
      if (look) out.push([zs, look]);
    }
    if (out.length || Object.keys(cp.regions).length) return out;
  }
  const look = lookOf(opt.label); return look && slot.zones.length ? [[slot.zones, look]] : [];
}
const zoneHere = (z) => PAINT_ZONES.has(z) || OTHER_ZONES.has(z);
let zKey = '';
function applyZones(s) {
  const mats = matsOf(s), L = new Map();
  for (const slot of RESPRAYSLOTS) { const w = s.pack[slot.id] ?? slot.factory; if (w) for (const [zs, look] of resprayLook(slot, w, mats)) for (const z of zs) L.set(z, look); }
  const key = JSON.stringify([...L]); if (key === zKey) return; zKey = key;
  const d = ZCOL.image.data, c = new THREE.Color(); d.fill(0);
  for (const [z, k] of L) {
    if (!(z >= 0 && z < 256)) continue; const i = z * 4, j = 1024 + z * 4; d[i + 3] = 255;
    if (k.paint) { d[j + 2] = 255; continue; }
    c.set('#' + k.c); d[i] = Math.round(c.r * 255); d[i + 1] = Math.round(c.g * 255); d[i + 2] = Math.round(c.b * 255);
    d[j] = Math.round(k.rough * 255); d[j + 1] = Math.round(k.metal * 255); d[j + 3] = Math.round((k.coat || 0) * 255);
  }
  ZCOL.needsUpdate = true;
}
function intHex(s) { const out = [null, null, null, null]; for (const slot of TEXSLOTS) { const w = s.pack[slot.id] ?? slot.factory, o = slot.byW.get(w); if (o) out[slot.texI] = textileHex(w, o.label); } return out; }
const PACKGRP = new Map(); // pack slot id -> its category's group ('body.roof', 'performance.engine', ...)
const grp = (s) => (s && s.pack ? PACKGRP.get(s.id) || '' : '');
function packSlots() {
  PACK.have = new Set(PACK.have || []); PACK.regions ||= {};
  for (const c of PACK.cats) PACKGRP.set('pack/' + c.id, c.group || '');
  const zs = {}, addZ = (sl) => { if (sl) for (const [r, z] of Object.entries(sl)) for (const v of z) (zs[r] ||= new Set()).add(v); };
  for (const e of Object.values(PACK.geo)) { const ef = e.effects || {}; addZ(ef.cabinPaint && ef.cabinPaint.slots); for (const v of Object.values(ef.partZoneMaps || {})) addZ(v && v.slots); } // region -> paint zones
  PACK.zones = Object.fromEntries(Object.entries(zs).map(([r, v]) => [r, [...v]]));
  const genKind = new Map(); for (const P of Object.values(PD)) for (const sl of P.slots) if (!sl.pack) for (const o of sl.options) genKind.set(o.w, sl.kind);
  let indSeen = 0;
  for (const c of PACK.cats) for (const [w, l] of c.opts) if (!PACKLAB.has(w)) PACKLAB.set(w, `${c.label} · ${packLabel(c, l)}`);
  for (const c of PACK.cats) {
    const tm = TEXTILE.exec(c.label), rz = tm ? [] : [...new Set((PACK.regions[c.label] || []).flatMap((r) => PACK.zones[r] || []))];
    const ownZones = !tm && c.opts.some(([w]) => { const cp = cabinOf(w); return cp && cp.regions && Object.keys(cp.regions).some((r) => PACK.zones[r]); }); // the options name their regions
    const fz0 = finishZone(c), fzHere = fz0 && (MODEL.zoneMeshes[fz0[0]] || []).length; // a body-part finish with no such part here: its paint zones instead
    if (tm || ((rz.length || ownZones) && /respray/i.test(c.label) && !fzHere)) {
      const slot = { id: 'pack/' + c.id, kind: tm ? 'pack_textile' : 'pack_respray', label: c.label, pack: true, zones: rz, texI: tm ? TEX_I[tm[1].toLowerCase()] : -1,
        part: resprayPart(c), factory: c.factory, options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l) })) };
      slot.byW = new Map(slot.options.map((o) => [o.w, o]));
      if (PD[slot.part]) { PD[slot.part].slots.push(slot); PACKSLOTS.push(slot); (tm ? TEXSLOTS : RESPRAYSLOTS).push(slot); }
      continue;
    }
    if (/^indicator light tint colou?r$/i.test(c.label)) { // front or rear: by the shared tint words it carries, else in list order
      const rear = c.opts.some(([w]) => genKind.get(w) === 'indicator_tint_rear') ? true : c.opts.some(([w]) => genKind.get(w) === 'indicator_tint_front') ? false : indSeen > 0; indSeen++;
      const slot = { id: 'pack/' + c.id, kind: 'pack_indtint', rear, label: rear ? 'Rear indicator tint' : 'Front indicator tint', pack: true, part: rear ? 'taillights' : 'headlights', factory: c.factory,
        options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l).replace(/\s*·\s*release surface assignment$/i, '') })) };
      if (PD[slot.part]) { PD[slot.part].slots.push(slot); PACKSLOTS.push(slot); }
      continue;
    }
    const ls = livSec(c.group);
    if (ls && !(ls === 'PLATE' && c.opts.some(([w]) => hasPieces(PACK.geo[w])))) { // the LIVERY tab: decal layers (plates with pieces stay part swaps, listed there too)
      const slot = { id: 'pack/' + c.id, kind: 'pack_livery', label: c.label, pack: true, livOnly: true, lsec: ls, layer: ls === 'LIVERY 2' ? 1 : ls === 'LIVERY 1' ? 0 : -1,
        part: 'body', factory: c.factory, options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l), tex: livTex(w) })) };
      PD.body.slots.push(slot); PACKSLOTS.push(slot); LIVSLOTS.push(slot);
      continue;
    }
    if (/^wheels\.fitment/.test(c.group) && c.opts.some(([w]) => { const e = geoOf(w); return e && e.effects && Array.isArray(e.effects.wheels); })) { // rim size / offset lists: the game's numbers
      const slot = { id: 'pack/' + c.id, kind: 'pack_fit', label: /rim_size/.test(c.group) ? 'Rim size' : /rim_offset/.test(c.group) ? 'Rim offset' : c.label, pack: true, part: 'wheel_lf', factory: c.factory,
        options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l) })) };
      for (const pid of ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr']) if (PD[pid]) PD[pid].slots.push(slot); PACKSLOTS.push(slot);
      continue;
    }
    const sec = WHEEL_SEC(c.group);
    if (sec) { // the rims panel (WHEELS tab): rims, rim colours and details, tyres, brakes
      const gl = c.group + ' ' + c.label, axle = /_r\b|_r$|rear/i.test(gl) ? 'rear' : /rims_f|_f$/i.test(c.group) ? 'front' : 'both';
      let options = c.opts.map(([w, l]) => ({ w, label: packLabel(c, l) }));
      if (sec === 'RIMS') options = rimGroups(options);
      const slot = { id: 'pack/' + c.id, kind: 'pack_wheel', label: c.label, pack: true, wsec: sec, axle, part: axle === 'rear' ? 'wheel_lr' : 'wheel_lf', factory: c.factory, options, grouped: sec === 'RIMS' };
      for (const pid of axle === 'front' ? ['wheel_lf', 'wheel_rf'] : axle === 'rear' ? ['wheel_lr', 'wheel_rr'] : ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr']) if (PD[pid]) PD[pid].slots.push(slot);
      PACKSLOTS.push(slot); WHEELSLOTS.push(slot);
      if (sec === 'RIMS' && !RIMSLOT[axle]) RIMSLOT[axle] = slot;
      continue;
    }
    const fz = finishZone(c);
    if (fz) { // a respray of one body part: its finish and colour on that part only
      const slot = { id: 'pack/' + c.id, kind: 'pack_finish', label: c.label, pack: true, zone: fz[0], part: PD[fz[1]] ? fz[1] : 'body', factory: c.factory, options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l) })) };
      if (PD[slot.part]) { PD[slot.part].slots.push(slot); PACKSLOTS.push(slot); }
      continue;
    }
    const pieces = c.opts.some(([w]) => hasPieces(PACK.geo[w]));
    if (!pieces || !/^(body|interior|performance\.(exhaust|intakes|turbo)|lights\.extra|plate)/.test(c.group)) { // listed, so its words have a slot (NO 3D PREVIEW)
      const pid = GROUP_PARTS(c.group, c.label);
      if (c.group && c.group !== 'hidden' && !/^cargo/.test(c.group) && c.opts.length > 1 && PD[pid]) {
        const slot = { id: 'pack/' + c.id, kind: 'pack_info', label: c.label, pack: true, part: pid, factory: c.factory, options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l) })) };
        PD[pid].slots.push(slot); PACKSLOTS.push(slot);
      }
      continue;
    }
    const pid = GROUP_PARTS(c.group, c.label); if (!PD[pid]) continue;
    const slot = { id: 'pack/' + c.id, kind: 'pack_part', label: c.label, pack: true, part: pid, factory: c.factory, options: c.opts.map(([w, l]) => ({ w, label: packLabel(c, l) })),
      plate: c.group === 'plate.style' ? 'style' : c.group === 'plate.frame' ? 'frame' : null };
    PD[pid].slots.push(slot); PACKSLOTS.push(slot);
    if (ls === 'PLATE') { slot.lsec = 'PLATE'; LIVSLOTS.push(slot); }
  }
}
const swapObjs = new Map(), shownSwap = [], lastReady = {}, loading = new Set();
const pieceFiles = (e) => (e.pieces || []).filter((p) => p.asset).map((p) => p.asset + '.glb');
function piecesReady(e) { return pieceFiles(e).every(PK.has); }
function loadPieces(e) {
  const files = pieceFiles(e).filter((f) => !PK.has(f) && !loading.has(f)); if (!files.length) return;
  files.forEach((f) => loading.add(f));
  const t = performance.now();
  Promise.all(files.map((f) => PK.glb(f).catch(() => null))).then(() => { files.forEach((f) => loading.delete(f)); TIMES.lastPiece = Math.round(performance.now() - t); dirty = true; });
}
function mountPieces(slot, e) {
  const out = [];
  for (const p of e.pieces || []) {
    const tpl = p.asset && PK.peek(p.asset + '.glb'); if (!tpl) continue;
    const mount = MODEL.root.getObjectByName(p.mount) || car.getObjectByName(p.mount); if (!mount) continue; // wheel bones live on their pivots
    if (!tpl.userData.baked) { bakeSkins(tpl); tpl.userData.baked = true; }
    const o = tpl.clone(true);
    if (p.matrix) { o.matrix.fromArray(p.matrix); o.matrix.decompose(o.position, o.quaternion, o.scale); }
    const zs = slotZone(slot) || zoneOfBone(p.mount);
    o.userData.mount = p.mount; o.userData.plate = slot.plate || null;
    o.traverse((m) => { if (m.isMesh) { carMaterial(m, slot.part); m.userData.part = slot.part; if (m.material === M.paint) decalAttrs(m); else if (m.material === M.glass || [...MODEL.palette.values()].includes(m.material)) decalAttrs(m, 'other');
      if (zs && (m.material === M.paint || (ZONE_ANY.has(zs) && MODEL.palette && [...MODEL.palette.values()].includes(m.material)))) tagZone(m, zs); } });
    o.visible = false; mount.add(o); out.push(o);
  }
  return out;
}
function applyPack(s) {
  if (!PACK || !MODEL) return;
  for (const m of MODEL.swapMeshes) m.visible = true;
  for (const o of shownSwap) o.visible = false; shownSwap.length = 0;
  for (const slot of PACKSLOTS) {
    let w = s.pack[slot.id] ?? slot.factory, e = geoOf(w);
    if (e && !piecesReady(e)) { loadPieces(e); w = lastReady[slot.id]; e = geoOf(w); } // keep the old look until it is loaded
    if (!w || !e) continue;
    if (w === (s.pack[slot.id] ?? slot.factory)) lastReady[slot.id] = w;
    const key = slot.id + '|' + w; let objs = swapObjs.get(key);
    if (!objs) { objs = mountPieces(slot, e); swapObjs.set(key, objs); }
    for (const o of objs) { o.visible = true; shownSwap.push(o); }
    for (const n of e.hide || []) for (const m of MODEL.byName.get(n) || []) m.visible = false;
  }
  // Plates. The pack mounts most plate styles front and rear, but Leonida cars carry a front plate only where the car has
  // the "License Plate Front" component and the build holds its word (no front plate on the '95 Cheetah, as in the game).
  // An imported build without a plate style word has no plate. A frame end without a plate is hidden too.
  if (PACKSLOTS.some((x) => x.plate === 'style')) {
    const fc = PACK.cats.find((c) => /^license plate front$/i.test(c.label)), imp = IMPORTED && IMPORTED.car === MODEL.model ? new Set(IMPORTED.words) : null;
    const front = !!fc && (imp ? c2w(fc).some((w) => imp.has(w)) : !!fc.factory);
    const none = imp && !PACKSLOTS.some((x) => x.plate === 'style' && (s.pack[x.id] || x.options.some((o) => imp.has(o.w))));
    for (const o of shownSwap) if ((o.userData.plate && none) || (o.userData.plate && o.userData.mount === 'plate_f' && !front)) o.visible = false;
    for (const end of ['plate_f', 'plate_r']) {
      if (shownSwap.some((o) => o.visible && o.userData.plate === 'style' && o.userData.mount === end)) continue;
      for (const o of shownSwap) if (o.userData.plate === 'frame' && o.userData.mount === end) o.visible = false;
    }
  }
}
const c2w = (c) => c.opts.map(([w]) => w);
// ---------------------------------------------------------------- parts from other cars (experimental)
// FROM OTHER CARS (a toggle over any part slot with pieces): the same slot's options on every other car (/models/borrow.json:
// same group and label), after the car's own, grouped by car, with a CLASS filter; the search also matches the car's name.
// A pick mounts the other car's pieces on this car's bones of the same name (a piece whose bone this car lacks is left out:
// NO MOUNT HERE when none is left) and hides what every own swap of the slot hides, and the stock meshes of this car its
// own list names. Exported like any pick (the server takes other cars' words in the slot). The game may not fit or show
// them: each row says MAY NOT FIT and the legend says so while one is previewed or applied. TESTED tags apply as to any option.
const BORROW = { on: false, lists: new Map(), busy: new Set(), err: {}, v: 0 };
const canBorrow = (slot) => !!(slot && slot.kind === 'pack_part' && PACK && MODEL);
const borrowedOpt = (o) => !!(o && o.other);
function borrowCtx(slot) { // what every borrowed option of a slot shares: this car's bone names, what every own swap hides
  const bones = new Set(); for (const r of [MODEL.root, car]) r.traverse((o) => { if (o.name) bones.add(o.name); });
  const own = (slot.ownOptions || slot.options).map((o) => geoOf(o.w)).filter((e) => e && !e.borrowed && e.pieces && e.pieces.length);
  return { bones, common: own.length ? own.map((e) => new Set(e.hide || [])).reduce((a, b) => new Set([...a].filter((x) => b.has(x)))) : new Set() };
}
function borrowGeo(cx, g) { // another car's partGeometry entry as this car can show it
  const pieces = (g.pieces || []).filter((p) => p.asset && cx.bones.has(p.mount));
  return { pieces, hide: [...new Set([...cx.common, ...(g.hide || []).filter((n) => MODEL.byName.has(n))])], borrowed: true, all: (g.pieces || []).length };
}
async function loadBorrow(slot) { // -> the slot's options from other cars (read once per car page)
  if (BORROW.lists.has(slot.id)) return BORROW.lists.get(slot.id);
  if (BORROW.busy.has(slot.id)) { while (BORROW.busy.has(slot.id)) await new Promise((r) => setTimeout(r, 50)); return BORROW.lists.get(slot.id) || []; }
  BORROW.busy.add(slot.id); BORROW.v++;
  try {
    const r = await fetch(`models/borrow.json?car=${encodeURIComponent(MODEL.model)}&cat=${slot.id.slice(5)}`);
    if (!r.ok && r.status !== 404) BORROW.err[slot.id] = `OTHER CARS NOT READ (${r.status})`;
    const j = r.ok ? await r.json() : { cars: [] }, list = [], own = new Set((slot.ownOptions || slot.options).map((o) => o.w)), cx = borrowCtx(slot);
    for (const c of j.cars || []) for (const [w, label, g] of c.opts || []) {
      if (own.has(w) || (PACK.geo[w] && !PACK.geo[w].borrowed)) continue; // a word of this car's own
      PACK.geo[w] = borrowGeo(cx, g || {});
      list.push({ w, label: label ? packLabel(slot, label) : 'option', family: up(c.name), other: { model: c.model, name: c.name, cls: c.cls || '' } });
    }
    BORROW.lists.set(slot.id, list); return list;
  } catch (_) { BORROW.err[slot.id] = 'OTHER CARS NOT READ'; return []; } finally { BORROW.busy.delete(slot.id); BORROW.v++; }
}
function syncBorrow(slot) { // the list as the toggle says: the car's own options, then other cars' (all when on, else only a picked one)
  if (!canBorrow(slot)) return;
  const list = BORROW.lists.get(slot.id), cur = picks[slot.id] && picks[slot.id].w;
  if (BORROW.on && !list && !BORROW.busy.has(slot.id)) loadBorrow(slot).then(() => { if (ui.part && curSlot() === slot) refreshList(); });
  const want = `${BORROW.on}|${list ? list.length : -1}|${BORROW.on ? '' : cur}`; if (slot._bkey === want) return; slot._bkey = want;
  if (!slot.ownOptions) slot.ownOptions = slot.options;
  const extra = !list ? [] : BORROW.on ? list : list.filter((o) => o.w === cur);
  if (extra.length) for (const o of slot.ownOptions) o.family ||= 'THIS CAR';
  slot.options = extra.length ? [...slot.ownOptions, ...extra] : slot.ownOptions; slot.grouped = extra.length > 0;
  delete slot._facets; WORDIDX = null; ui.optKey = '';
  if (ui.part && curSlot() === slot && ui.cursor >= slot.options.length) ui.cursor = slot.options.length - 1;
}
async function borrowPick(slot, w) { // a saved or imported pick of another car's part: read the slot's list, then the option
  if (!canBorrow(slot)) return null;
  const list = await loadBorrow(slot), o = list.find((x) => x.w === w); if (!o) return null;
  slot._bkey = null; return o;
}
async function borrowRestore(pairs) { // [[slot id, word]] of a saved build or a pasted code -> how many are not restored
  let miss = 0;
  for (const [id, w] of pairs) {
    const sl = PACKSLOTS.find((x) => x.id === id), o = sl && await borrowPick(sl, w);
    if (o) setPick(slotPart.get(sl) || sl.part, sl, o); else miss++;
  }
  state = rebuild(); preview = null; dirty = true; ui.optKey = ''; renderUI(); return miss;
}
const borrowNote = (o) => `FROM ${up(o.other.name)} \u00b7 MAY NOT FIT / MAY NOT SHOW IN GAME`;
function prefetchPanel(slot, n = 8) { // a list just opened: its first rows, before the pointer reaches them
  if (!slot || !slot.pack) return;
  const files = [], texFiles = [];
  for (const o of slot.options.slice(0, n)) {
    const e = geoOf(o.w); if (e) files.push(...pieceFiles(e));
    if (slot.wsec === 'RIMS' && PACK.rims[o.w]) files.push(PACK.rims[o.w]);
    for (const t of o.tex || []) if (t.file) texFiles.push(t.file);
  }
  PK.prefetch(files.reverse()); PK.prefetch(texFiles.reverse(), 'tex'); // newest-first queue: the top row loads first
}
function prefetchAround(slot, i) { // the rows near the cursor, so the next hover is instant
  if (!slot.pack) return;
  const files = [], texFiles = [];
  for (let k = Math.max(0, i - 2); k <= Math.min(slot.options.length - 1, i + 4); k++) {
    const w = slot.options[k].w, e = geoOf(w); if (e) files.push(...pieceFiles(e));
    if (slot.wsec === 'RIMS' && PACK.rims[w]) files.push(PACK.rims[w]);
    for (const t of slot.options[k].tex || []) if (t.file) texFiles.push(t.file);
  }
  PK.prefetch(files); PK.prefetch(texFiles, 'tex');
}
// ---------------------------------------------------------------- rims: rim_<word>.glb on the hubs, one zone-aware material
// A rim export is a unit rim (diameter 1, width 0.5 along x). It is sized to the car's stock rim (diameter and width),
// turned so its face points out on each side, and put in the wheel's rim group (so rim size and offset still apply).
// Its paint zones (index.json rimZones -> wheel_*_parts.opts.json: a zone byte per vertex, region -> zone bytes) pick
// one of three rim paint channels per vertex: rim 1, 2 or 3 colour, finish and specular, as the game's wheel paint does.
const RIMU = { col: [0, 1, 2].map(() => new THREE.Color(0xb8bcc2)), rough: [0.28, 0.28, 0.28], metal: [0.85, 0.85, 0.85], spec: [0, 1, 2].map(() => new THREE.Color(0x464646)) };
function rimMaterial(zoneTex) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.85, roughness: 0.28 }); m.name = 'kw-rim';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { rimCol: { value: RIMU.col }, rimRough: { value: RIMU.rough }, rimMetal: { value: RIMU.metal }, rimSpec: { value: RIMU.spec }, rimZone: { value: zoneTex } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float kwzone; varying float vZone;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvZone = kwzone;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimCol[3]; uniform float rimRough[3]; uniform float rimMetal[3]; uniform vec3 rimSpec[3]; uniform sampler2D rimZone; varying float vZone;\nint rimCh(){ return int(texture2D(rimZone, vec2((floor(vZone + 0.5) + 0.5) / 256.0, 0.5)).r * 255.0 + 0.5); }')
      .replace('#include <color_fragment>', '#include <color_fragment>\nint kwc = rimCh(); diffuseColor.rgb = mix(rimCol[kwc], rimSpec[kwc], 0.25 * rimMetal[kwc]);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rimRough[kwc];')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = rimMetal[kwc];');
  };
  m.customProgramCacheKey = () => 'kw-rim'; return m;
}
const RIMS = new Map(); // word -> { tpl, mat, zoneTex, regions, face, key } once loaded
const rimLoading = new Set();
function loadRim(w) {
  if (RIMS.has(w) || rimLoading.has(w) || !PACK.rims[w]) return; rimLoading.add(w);
  const t = performance.now();
  PK.glb(PACK.rims[w]).then(async (tpl) => {
    const meshes = []; tpl.traverse((o) => { if (o.isMesh) meshes.push(o); });
    let regions = {}; const name = meshes.map((m) => m.userData.meshDef).find(Boolean);
    if (name) try { // zone bytes per vertex (base64), when the export has them for this rim
      const r = await fetch(`models/rimzones.json?mesh=${encodeURIComponent(name)}`);
      if (r.ok) { const z = await r.json(); regions = (z.regions && z.regions[0]) || {};
        for (const m of meshes) { const b64 = z.meshes && z.meshes[m.userData.meshDef]; if (!b64 || m.geometry.attributes.kwzone) continue;
          const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)), n = m.geometry.attributes.position.count;
          if (bytes.length === n) m.geometry.setAttribute('kwzone', new THREE.BufferAttribute(Float32Array.from(bytes), 1)); } }
    } catch (_) { /* no zones: one colour */ }
    tpl.updateMatrixWorld(true); const fx = hubFace(meshes, tpl.matrixWorld.clone().invert(), 'x'); // which way its spokes face (glTF x = the axle)
    const zoneTex = new THREE.DataTexture(new Uint8Array(256 * 4), 256, 1); zoneTex.magFilter = zoneTex.minFilter = THREE.NearestFilter; zoneTex.needsUpdate = true;
    RIMS.set(w, { tpl, mat: rimMaterial(zoneTex), zoneTex, regions, face: fx >= 0 ? 1 : -1, key: '' });
    rimLoading.delete(w); TIMES.lastRim = Math.round(performance.now() - t); dirty = true;
  }).catch(() => { rimLoading.delete(w); });
}
function rimZones(info, zones) { // region -> rim paint channel (1..3) from the rim detail picks; everything else rim 1
  const key = JSON.stringify(zones); if (info.key === key) return; info.key = key;
  const d = info.zoneTex.image.data; d.fill(0);
  for (const [r, ch] of Object.entries(zones)) { const c = Math.min(2, Math.max(0, (+ch || 1) - 1)); for (const i of info.regions[r] || []) if (i >= 0 && i < 256) d[i * 4] = c; }
  info.zoneTex.needsUpdate = true;
}
function mountRim(w, info) {
  const g = new THREE.Group(), o = info.tpl.clone(true);
  o.traverse((m) => { if (m.isMesh) { m.material = info.mat; m.castShadow = true; m.userData.part = w.id; } });
  o.rotation.y = info.face === w.sd ? -Math.PI / 2 : Math.PI / 2; // glTF x (the axle) -> car z, face out: the two sides differ by a 180 deg turn
  const D = w.rim0 > 0.05 ? w.rim0 * 2 : w.r0 * 1.4; g.scale.set(D, D, Math.max(0.05, w.rimW0) / 0.5); g.position.copy(w.rimC); g.add(o);
  (w.rimG || w.inner).add(g); return g;
}
const lastRim = { front: null, rear: null };
function applyRims(s) {
  if (!PACK || !wheels.length) return;
  for (let k = 0; k < 3; k++) {
    const c = s.wcol[String(k + 1)], f = s.wfin[String(k + 1)], sp = s.wspec[String(k + 1)];
    RIMU.col[k].set(c ? '#' + c : '#b8bcc2'); RIMU.rough[k] = f ? Math.min(1, Math.max(0.02, +f[0] || 0.08)) : 0.28; RIMU.metal[k] = f ? Math.min(1, Math.max(0, +f[1] || 0)) * 0.6 + 0.35 : 0.85;
    RIMU.spec[k].set(sp ? '#' + sp : '#464646');
  }
  for (const a of AXLES) {
    let word = s.rim[a];
    if (!word && MODEL.combined) { const fs = RIMSLOT[a] || RIMSLOT.both; if (fs && fs.factory && PACK.rims[fs.factory]) word = fs.factory; } // the stand-in disc's real rim
    if (word && !RIMS.has(word)) { loadRim(word); word = lastRim[a] && lastRim[a] !== 'stock' ? lastRim[a] : null; } else lastRim[a] = word || 'stock';
    for (const w of wheels) {
      if ((w.front ? 'front' : 'rear') !== a) continue;
      const info = word && RIMS.get(word);
      if (info && !w.rimClones.has(word)) w.rimClones.set(word, mountRim(w, info));
      for (const [k, g] of w.rimClones) g.visible = k === word;
      if (w.stockRim) w.stockRim.visible = !info;
      if (info) rimZones(info, s.wzone);
    }
  }
  for (const w of wheels) { // brake caliper colour, on whatever hangs on the caliper bone now (factory or picked caliper pieces)
    w.calipers.length = 0; if (w.calNode) w.calNode.traverse((o) => { if (o.isMesh && o.material && o.material.color) w.calipers.push(o); });
    for (const m of w.calipers) {
      if (!m.userData.cal) { m.userData.cal = m.material; m.material = m.material.clone(); }
      m.material.color.copy(s.caliper ? _c.set('#' + s.caliper) : m.userData.cal.color);
    }
  }
}
function wheelEffects(slot, ef, s) { // the pack's wheel paint effects onto the build state; false when none is drawn
  if (!ef) return false; let any = false;
  const wp = ef.wheelPaint, ws = ef.wheelSurface;
  if (wp && wp.colours) for (const [k, v] of Object.entries(wp.colours)) if (/^[123]$/.test(k) && v) { s.wcol[k] = v; any = true; }
  if (wp && wp.regions) for (const [r, ch] of Object.entries(wp.regions)) { s.wzone[r] = ch; any = true; }
  if (ws && ws.finishes) for (const [k, v] of Object.entries(ws.finishes)) if (/^[123]$/.test(k) && Array.isArray(v)) { s.wfin[k] = v; any = true; }
  if (ws && ws.specular) for (const [k, v] of Object.entries(ws.specular)) { const c = v && (v.high_spec || Object.values(v).find((x) => typeof x === 'string')); if (/^[123]$/.test(k) && c) { s.wspec[k] = c; any = true; } }
  if (ws && ws.colours && slot.wsec === 'BRAKES') for (const v of Object.values(ws.colours)) if (typeof v === 'string') { s.caliper = v; any = true; }
  return any;
}
// The export leaves most trim, cabin and engine-bay parts flat grey: the game colours them per vertex from a tint palette
// (vertex colour alpha) and textures the export does not carry. Here the alpha picks a band of a small palette instead,
// so seats, dash and carpet, and plastics, metals, rubber and bay sheet metal read as different surfaces.
const INT_MODEL = [0x26272a, 0x161719, 0x3b3833, 0x2c2c2e]; // interior swatch 1..4 (seats, dash, doors, trim) defaults
function swatchOf(o) { // which interior swatch a cabin mesh takes, from its bone: 0 seats, 1 dash and wheel, 2 doors, 3 the rest
  for (let n = o; n; n = n.parent) {
    const b = (n.name || '').replace(/^.*@/, '');
    if (/^seat/.test(b)) return 0; if (/^steering|^dash|^gear|^shifter|^handbrake/.test(b)) return 1; if (/^door/.test(b)) return 2;
  }
  return 3;
}
const EXT_MODEL = [[0x111214, 0.1, 0.6], [0x34363a, 0.65, 0.45], [null, 0.4, 0.4], [0x9a9ea5, 0.9, 0.32], [0x1a1b1d, 0, 0.8]]; // plastic, cast metal, body colour, aluminium, rubber
function makePal(name, edges, bands, shade = null) { // shade: the cabin's per-band brightness (its colour comes from the swatch)
  const pad = [...bands, ...Array(5 - bands.length).fill(bands[bands.length - 1])];
  return { name, edge: new THREE.Vector4(...edges), col: pad.map(([c]) => new THREE.Color(c ?? 0x808080)), met: pad.map((b) => b[1]), rough: pad.map((b) => b[2]), paint: pad.map(([c]) => c == null), shade };
}
function paletteMat(src, pal) {
  const m = src.clone(); m.name = src.name + ':' + pal.name;
  m.onBeforeCompile = (sh) => {
    const cab = !!pal.shade;
    Object.assign(sh.uniforms, { palEdge: { value: pal.edge }, palCol: { value: pal.col }, palMet: { value: pal.met }, palRough: { value: pal.rough }, palShade: { value: pal.shade || [1, 1, 1, 1, 1] } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 _color_24; varying float vPal;${cab ? ' attribute float kwsw; varying float vSw;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPal = _color_24.a;${cab ? ' vSw = kwsw;' : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 palEdge; uniform vec3 palCol[5]; uniform float palMet[5]; uniform float palRough[5]; uniform float palShade[5]; varying float vPal;${cab ? ' varying float vSw;' : ''}\nint palK(){ return vPal < palEdge.x ? 0 : vPal < palEdge.y ? 1 : vPal < palEdge.z ? 2 : vPal < palEdge.w ? 3 : 4; }`)
      .replace('#include <color_fragment>', cab ? '#include <color_fragment>\ndiffuseColor.rgb = palCol[int(vSw + 0.5)] * palShade[palK()];' : '#include <color_fragment>\ndiffuseColor.rgb = palCol[palK()];')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = palRough[palK()];')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = palMet[palK()];');
    injectDecals(sh, 'g'); injectZones(sh, 'floor(vPal * 255.0 + 0.5)', false);
  };
  m.customProgramCacheKey = () => 'kw-palette-dz-' + pal.name;
  return m;
}
function bakeSkins(root) { // the bones never move here: bake skinned meshes to static ones once (no per-frame skinning, pickable, mergeable)
  root.updateMatrixWorld(true);
  const list = []; root.traverse((o) => { if (o.isSkinnedMesh) list.push(o); });
  const v = V3(), t = V3(), w = V3();
  for (const sm of list) {
    sm.skeleton.update();
    const g = sm.geometry, pos = g.attributes.position, nor = g.attributes.normal, n = pos.count;
    const P = new Float32Array(n * 3), N = nor ? new Float32Array(n * 3) : null;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i); sm.applyBoneTransform(i, t.copy(v)); P[i * 3] = t.x; P[i * 3 + 1] = t.y; P[i * 3 + 2] = t.z;
      if (N) { sm.applyBoneTransform(i, w.fromBufferAttribute(nor, i).add(v)).sub(t).normalize(); N[i * 3] = w.x; N[i * 3 + 1] = w.y; N[i * 3 + 2] = w.z; }
    }
    const bg = new THREE.BufferGeometry();
    for (const [k, at] of Object.entries(g.attributes)) if (!/^(position|normal|skinIndex|skinWeight)$/.test(k)) bg.setAttribute(k, at);
    bg.setAttribute('position', new THREE.BufferAttribute(P, 3)); if (N) bg.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    if (g.index) bg.setIndex(g.index);
    const m = new THREE.Mesh(bg, sm.material); m.name = sm.name; m.position.copy(sm.position); m.quaternion.copy(sm.quaternion); m.scale.copy(sm.scale);
    sm.parent.add(m); sm.removeFromParent();
  }
}
function lensCards() { // a model's lit lenses: one soft additive card per lamp, in front of the lens, seen only while that light is on
  turntable.updateMatrixWorld(true);
  const inv = car.matrixWorld.clone().invert(), v = V3(), mm = new THREE.Matrix4();
  for (const [mat, list, out] of [[M.head, lightCards.head, 1], [M.tail, lightCards.tail, -1]]) {
    const boxes = new Map(); // one box per lamp: side (z) and a coarse height band
    bodyGroup.traverse((o) => {
      if (!o.isMesh || o.material !== mat) return;
      mm.multiplyMatrices(inv, o.matrixWorld); const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mm); const key = Math.sign(v.z);
        if (!boxes.has(key)) boxes.set(key, new THREE.Box3()); boxes.get(key).expandByPoint(v);
      }
    });
    for (const b of boxes.values()) {
      const c = b.getCenter(V3()), sz = b.getSize(V3());
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX_DOT, color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      sp.position.set(out > 0 ? b.max.x + 0.06 : b.min.x - 0.06, c.y, c.z); const r = Math.max(sz.y, sz.z) * 1.6; sp.scale.set(r, r * 0.7, 1);
      car.add(sp); list.push(sp);
    }
  }
}
function lensTint(root) { // the fog lamps' lens colour (its texture, averaged): white light through a yellow lens reads yellow
  let map = null; root.traverse((o) => { if (!map && o.isMesh && /^foglight.*glass/.test(boneOf(o) || '') && o.material.map) map = o.material.map; });
  const img = map && map.image; if (!img || !img.width) return;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 4; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 4, 4);
    const d = x.getImageData(0, 0, 4, 4).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const m = Math.max(r, g, b) || 1; M.fog.userData.tint.setRGB((r / m) ** 5, (g / m) ** 5, (b / m) ** 5); // the hue, saturated (a lit lens)
  } catch (_) { /* an image the canvas cannot read: white */ }
}
function finishCar() { // hover outlines, part spheres
  turntable.add(car);
  scene.add(turntable);
  if (MODEL) lensCards();
  for (const p of Object.values(parts)) for (const m of p.outline) { // inverted hull on smoothed normals, white
    const g = new THREE.BufferGeometry(); g.setAttribute('position', m.geometry.getAttribute('position')); if (m.geometry.index) g.setIndex(m.geometry.index);
    const hg = mergeVertices(g, 1e-4); hg.computeVertexNormals();
    const a = new THREE.Mesh(hg, HULL); a.visible = false; a.raycast = () => {};
    m.add(a); m.userData.hull = a;
  }
  turntable.updateMatrixWorld(true);
  const inv = car.matrixWorld.clone().invert();
  for (const p of Object.values(parts)) {
    const b = new THREE.Box3(); p.outline.forEach((m) => b.expandByObject(m));
    b.applyMatrix4(inv); p.sphere = b.getBoundingSphere(new THREE.Sphere());
  }
  if (MODEL && !parts.engine && parts.hood) { // engine inside the skinned chassis: a camera-only part under the bonnet
    const sp = parts.hood.sphere.clone(); sp.center.y -= 0.15;
    parts.engine = { id: 'engine', label: PD.engine.label, meshes: [], outline: [], sphere: sp };
  }
}

// ---------------------------------------------------------------- build state and option effects
const STOCK = { paint: 0xd9dade, wear: 0, tintR: 'None', tintF: 'None', indF: 0, indR: 0, indCF: null, indCR: null,
  // wheel fitment in the game's units (fitRecords): camber rad (+ = top in), spacing and rim offset m (out), width and radius m
  // added (or the size itself: *Abs), rim size as the rim-to-tyre ratio (null = factory) or a ratio delta or a scale; ride m per axle
  camber: { front: 0, rear: 0 }, spacing: { front: 0, rear: 0 }, spacing2: { front: 0, rear: 0 }, width: { front: 0, rear: 0 }, widthAbs: { front: null, rear: null },
  radius: { front: 0, rear: 0 }, radiusAbs: { front: null, rear: null }, rimRatio: { front: null, rear: null }, rimDelta: { front: 0, rear: 0 },
  rimScale: { front: 1, rear: 1 }, rimOffset: { front: 0, rear: 0 }, ride: { front: 0, rear: 0 }, rimColor: 0xb8bcc2, rimType: '', glass: 0, int: [null, null, null, null],
  pack: {}, // pack slot id -> picked word (the car's own categories)
  finish: {}, liv: [null, null], stk: {}, rim: { front: null, rear: null }, wcol: {}, wfin: {}, wspec: {}, wzone: {}, caliper: null }; // rims panel: rim word per axle, rim paint channels 1..3, zones, caliper
const clone = (s) => JSON.parse(JSON.stringify(s));
let state = clone(STOCK);
let before = clone(STOCK);
let preview = null;
let picks = {}; // slot id -> { part, slot, kind, label, w, slotRef, optRef }
let dirty = true;
const lightBase = { head: 0, tail: 0, kh: 1, kt: 1, ah: 1, at: 1 }; // tint-only emissive levels; applyLights adds the on/brake level
const viewState = () => preview || state;

const COLOURS = [['anthracite', 0x2b2d31], ['graphite', 0x3a3c40], ['gunmetal', 0x4a4d52], ['charcoal', 0x2e2f33], ['black', 0x0c0c0e],
  ['white', 0xeeeeee], ['silver', 0xb8bbc0], ['grey', 0x7a7d82], ['gray', 0x7a7d82], ['maroon', 0x5a0f16], ['wine', 0x5a0f1e],
  ['burgundy', 0x5e1020], ['red', 0xb3121c], ['orange', 0xe0601a], ['yellow', 0xe8c21a], ['gold', 0xc9a245], ['bronze', 0x8c5a2b],
  ['copper', 0xb06a3a], ['brown', 0x5a3a22], ['beige', 0xc8b48c], ['cream', 0xe8dcc0], ['champagne', 0xd8c8a0], ['olive', 0x5c6a2a],
  ['lime', 0x8ad11e], ['green', 0x1f7a3a], ['teal', 0x137a7a], ['turquoise', 0x20b0a8], ['cyan', 0x1fb8c8], ['navy', 0x14234d],
  ['blue', 0x1d4fb0], ['lavender', 0xa898d0], ['violet', 0x6a3aa8], ['purple', 0x5a2a8a], ['magenta', 0xc02a8a], ['pink', 0xe05a9a]];
const _c = new THREE.Color(), _w = new THREE.Color(0xffffff);
function colourOf(label) {
  const s = label.replace(/^[^:]*:\s*/, '').toLowerCase();
  const hit = COLOURS.find(([k]) => s.includes(k)); if (!hit) return null;
  _c.setHex(hit[1]);
  if (/dark|deep|midnight/.test(s)) _c.multiplyScalar(0.55);
  if (/light|pale|baby|pastel/.test(s)) _c.lerp(_w, 0.45);
  return _c.getHex();
}
function num(label) { const m = /([+\-]?\d+(?:\.\d+)?)/.exec(label.replaceAll('−', '-')); return m ? parseFloat(m[1]) : 0; }
// ---------------------------------------------------------------- wheel fitment: the game's own numbers
// FIT: game.json's fit records from the model export (scripts/kyoworks_serve.py /models/fit.json; option word as uint32 ->
// [[axle, property, value, relative]]). Without it, the per-step constants below: equal to game.json for all 110 statmod options
// in data/families/fitment.json (checked 2026-12-14).
// Units as upstream Save Garage's viewer reads them (viewer3d mmFitWheels): metres and radians; not verified in-game.
let FIT = null; const RIMFAC = { front: 0.7, rear: 0.7 }; // the car's factory rim-to-tyre ratio (fit.json rimFactory)
const SPACING_CM = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 3, 6: 3, 7: 4, 8: 4, 9: 5, 10: 5, 12: 6, '-1': 0, '-2': -1, '-3': -1, '-4': -2, '-5': -2, '-6': -3, '-8': -4 };
const RIM_RATIO = { '-14': 0.52, '-12': 0.56 }; // the two rim steps that are not 0.70 + 0.01 n
const FIT_KIND = /^(wheel_camber|wheel_spacing|wheel_width|wheel_size|rim_size|rim_offset)/;
function fitRecords(kind, opt) {
  const g = FIT && opt.w && FIT[String(parseInt(opt.w, 16) >>> 0)];
  if (g) return g; // spacing and spacing2 both move the wheel out (docs/kyoworks-plan.md, "Wheel spacing")
  const n = num(opt.label), axle = /_front$/.test(kind) ? 'front' : /_rear$/.test(kind) ? 'rear' : 'both';
  if (kind.startsWith('wheel_camber')) return [[axle, 'camber', 0.03 * n, 1]];
  if (kind.startsWith('wheel_spacing')) { const a = (SPACING_CM[n] ?? Math.trunc(n / 2)) / 100; return [[axle, 'spacing', a, 1], [axle, 'spacing2', n / 100 - a, 1]]; } // the label is the sum in cm
  if (kind.startsWith('wheel_width')) return [[axle, 'width', 0.03 * n, 1]];
  if (kind.startsWith('wheel_size')) return [[axle, 'radius', 0.0125 * n, 1]];
  if (kind.startsWith('rim_size')) return [[axle, 'rimRatio', RIM_RATIO[n] ?? 0.7 + 0.01 * n, 0]];
  if (kind === 'rim_offset') return [[axle, 'rimOffset', 0.02 * n, 0]];
  return [];
}
function applyFit(s, a, pr, v, rel) {
  if (pr === 'camber') s.camber[a] = v;
  else if (pr === 'spacing') s.spacing[a] = v;
  else if (pr === 'spacing2') s.spacing2[a] = v;
  else if (pr === 'width') { if (rel) s.width[a] = v; else s.widthAbs[a] = v; }
  else if (pr === 'radius') { if (rel) s.radius[a] = v; else s.radiusAbs[a] = v; }
  else if (pr === 'rimRatio') { if (rel) s.rimDelta[a] = v; else s.rimRatio[a] = v; }
  else if (pr === 'rimScale') s.rimScale[a] = v;
  else if (pr === 'rimOffset') s.rimOffset[a] = v;
}
const fitValue = (kind, opt, pr, axle) => { const r = fitRecords(kind, opt).find((x) => x[1] === pr && (x[0] === 'both' || x[0] === axle)); return r ? r[2] : 0; };
const rideOf = (label) => (/lower/i.test(label) ? -1 : 1) * Math.abs(num(label)); // = the option's fSuspensionRaise, metres (checked on the futo)
const RIDE_KIND = { susp: ['front', 'rear'], suspFront: ['front'], suspRear: ['rear'] };
const HAS3D = new WeakMap();
function has3d(slot, opt) { // the option changes the car in 3D (else its row gets NO 3D PREVIEW); asked once per option
  let v = HAS3D.get(opt); if (v === undefined) { try { v = slot.kind === 'pack_part' ? !!packEffect(slot, opt) : !!effect(slot, opt, clone(STOCK)); } catch (_) { v = false; } HAS3D.set(opt, v); } // part pieces: no state copy (long lists)
  return v;
}
const GENERIC_ZONE = { ext_splitter_f: 'splitter', ext_diffuser: 'diffuser' }; // the shared material slots that name a respray zone
function effect(slot, opt, s) { // apply one option to a state; false when the prototype has no 3D preview for it
  const k = slot.kind, L = opt.label;
  if (GENERIC_ZONE[k]) { const z = GENERIC_ZONE[k], f = parseFinish(L); if (!f) return false; s.finish[z] = f === 'stock' ? null : f; return !!(MODEL && (MODEL.zoneMeshes[z] || []).length); }
  if (slot.kind === 'pack_livery') {
    s.pack[slot.id] = opt.w;
    const ts = drawnTex(opt, slot.layer >= 0 ? 'livery' : 'print'), name = shortLabel(opt.label).toUpperCase(), es = ts.map((t) => ({ file: t.file, lay: t.lay, rep: t.rep || null, name }));
    if (slot.layer >= 0) s.liv[slot.layer] = es[0] || null; else { delete s.stk[slot.id]; if (es.length) s.stk[slot.id] = es; } // newest on top
    return es.length > 0 || (!opt.tex && /\b(none|no livery|remove|clear)\b/i.test(opt.label));
  }
  if (slot.kind === 'pack_finish') {
    s.pack[slot.id] = opt.w;
    const f = parseFinish(opt.label); if (!f) { delete s.finish[slot.zone]; return false; }
    s.finish[slot.zone] = f === 'stock' ? null : f;
    return !!(MODEL && MODEL.zoneMeshes && (MODEL.zoneMeshes[slot.zone] || []).length);
  }
  if (slot.kind === 'pack_wheel') {
    s.pack[slot.id] = opt.w;
    if (slot.wsec === 'RIMS') {
      if (!PACK.rims[opt.w]) return false;
      for (const a of slot.axle === 'both' ? ['front', 'rear'] : [slot.axle]) s.rim[a] = opt.w;
      if (slot.axle === 'front' && ui.sameRims && RIMSLOT.rear) s.rim.rear = opt.w; // same front and rear: the rear follows
      return true;
    }
    const e = geoOf(opt.w); return wheelEffects(slot, e && e.effects, s) || hasPieces(e);
  }
  if (k === 'pack_respray') { s.pack[slot.id] = opt.w; return resprayLook(slot, opt.w, matsOf(s)).some(([zs]) => zs.some(zoneHere)); }
  if (k === 'pack_info') { s.pack[slot.id] = opt.w; return false; }
  if (k === 'pack_fit') { // the option's own records (axle, property, value; rimRatio absolute, the rest relative to stock)
    s.pack[slot.id] = opt.w; const e = geoOf(opt.w), ws = (e && e.effects && e.effects.wheels) || [];
    for (const r of ws) if (typeof r.value === 'number') for (const a of r.axle === 'both' ? AXLES : [r.axle]) applyFit(s, a, r.property, r.value, r.property === 'rimRatio' ? 0 : 1);
    return ws.length > 0;
  }
  if (k === 'pack_textile') { s.pack[slot.id] = opt.w; return !!textileHex(opt.w, opt.label); }
  if (k === 'pack_indtint') {
    s.pack[slot.id] = opt.w; const t = /(\d+)% transmission/i.exec(L), hx = /#([0-9a-f]{6})/i.exec(L), e = slot.rear ? 'R' : 'F';
    if (t) { s['ind' + e] = 1 - t[1] / 100; s['indC' + e] = null; } else if (hx) { s['ind' + e] = 0; s['indC' + e] = hx[1]; }
    return !!(t || hx);
  }
  if (slot.pack) { s.pack[slot.id] = opt.w; return packEffect(slot, opt); }
  if (k === 'light_tint_rear') { s.tintR = opt.tint; return true; }
  if (k === 'light_tint_front') { s.tintF = opt.tint; return true; }
  if (k.startsWith('indicator_tint')) { s[k.endsWith('front') ? 'indF' : 'indR'] = num(L) / 100 || 0.7; return true; }
  if (FIT_KIND.test(k)) { for (const [ax, pr, v, rel] of fitRecords(k, opt)) for (const a of ax === 'both' ? ['front', 'rear'] : [ax]) applyFit(s, a, pr, v, rel); return true; }
  if (k === 'rim1_colour') { const c = colourOf(L); if (c == null) return false; s.rimColor = c; return true; }
  if (k === 'rim1_type') { s.rimType = L; return true; }
  if (k === 'paint1_colour') { const c = colourOf(L); if (c == null) return false; s.paint = c; return true; }
  if (RIDE_KIND[k]) { const v = rideOf(L); for (const a of RIDE_KIND[k]) s.ride[a] = v; return true; }
  if (k === 'window_tints') { s.glass = num(L) / 100; return true; }
  if (k === 'wear_bodywork') { s.wear = slot.options.indexOf(opt) / Math.max(1, slot.options.length - 1); return true; }
  const sw = /^int_swatch(\d)_colour$/.exec(k);
  if (sw) { const hx = textileHex(opt.w, ''), c = hx ? parseInt(hx, 16) : colourOf(L); if (c == null) return false; s.int[+sw[1] - 1] = c; return true; } // the pack's exact colour when it has the word
  return false;
}
function packEffect(slot, opt) { // true when the option changes the car in 3D
  if (borrowedOpt(opt)) { const e = geoOf(opt.w); return !!(e && e.pieces.length); } // another car's part: only if a piece mounts here
  return hasPieces(geoOf(opt.w)) || hasPieces(geoOf(slot.factory));
}
function rebuild(extra) { // state = stock + every pick (+ one previewed option)
  const s = clone(STOCK);
  for (const p of Object.values(picks)) if (p.slotRef && p.optRef) effect(p.slotRef, p.optRef, s);
  if (extra) effect(extra.slot, extra.opt, s);
  return s;
}

const TINT_RGB = { Red: 0xff0800, Orange: 0xff6a00, Yellow: 0xffd000, Green: 0x20ff40, Cyan: 0x20f0ff, Blue: 0x2a50ff, Purple: 0x9a30ff, Pink: 0xff40b0 };
const tintCache = new Map();
function tintLook(base, label) {
  const key = base + label; let t = tintCache.get(key); if (t) return t;
  const b = new THREE.Color(base); const m = /Black (\d+)/.exec(label);
  // a: the model lens layer's opacity (smoked lenses get darker and more opaque; colours stay see-through)
  if (m) { const n = +m[1] / 100; t = { emit: b, k: Math.max(0.04, 1 - n * 1.08), lens: new THREE.Color(0x0a0a0a).lerp(b.clone().multiplyScalar(0.35), 1 - n), a: 0.45 + n * 0.45 }; }
  else if (TINT_RGB[label]) { const c = new THREE.Color(TINT_RGB[label]); t = { emit: b.clone().lerp(c, 0.92), k: 0.95, lens: c.clone().multiplyScalar(0.55), a: 0.42 }; }
  else t = { emit: b, k: 1, lens: b.clone().multiplyScalar(0.35), a: 0.6 };
  tintCache.set(key, t); return t;
}
function applyState(s, instant = false) { // looks at once; the shape eases (stepShape) unless instant
  M.paint.color.setHex(s.paint); M.paint.roughness = 0.3 + s.wear * 0.45; M.paint.clearcoat = 1 - s.wear * 0.85;
  const tr = tintLook(0xff1205, s.tintR);
  const lit = 0.35; // the model's lens is a translucent layer: a little glow, the lens behind still shows
  M.tail.emissive.copy(tr.emit); lightBase.tail = 3.2 * tr.k * tr.k * lit; lightBase.kt = tr.k; lightBase.at = M.tail.opacity; M.tail.color.copy(tr.lens); M.tail.opacity = tr.a; lightBase.at = M.tail.opacity;
  for (const c of lightCards.tail) c.material.color.copy(tr.emit).multiplyScalar(0.85 * tr.k * tr.k);
  const tf = tintLook(0xfff4e8, s.tintF);
  M.head.emissive.copy(tf.emit); lightBase.head = 2.2 * tf.k * tf.k * lit; lightBase.kh = tf.k; M.head.color.copy(tf.lens).lerp(_w, 0.2); M.head.opacity = tf.a; lightBase.ah = M.head.opacity;
  for (const c of lightCards.head) c.material.color.copy(tf.emit).multiplyScalar(0.7 * tf.k * tf.k);
  M.fog.emissive.copy(M.head.emissive).multiply(M.fog.userData.tint); M.fog.color.copy(M.head.color).multiply(M.fog.userData.tint);
  M.indF.emissiveIntensity = 0.6 * (1 - s.indF * 0.9); M.indR.emissiveIntensity = 0.6 * (1 - s.indR * 0.9);
  if (MODEL) { M.indF.opacity = 0.55 + s.indF * 0.4; M.indR.opacity = 0.55 + s.indR * 0.4; }
  for (const [m, c] of [[M.indF, s.indCF], [M.indR, s.indCR]]) { m.userData.e0 ||= m.emissive.clone(); m.emissive.copy(m.userData.e0); if (c) m.emissive.lerp(new THREE.Color('#' + c), 0.8); }
  shapeTarget(s, instant); applyShape(shape.cur); applyLights(); applyPack(s);
  applyRims(s); applyFinishes(s); applyDecals(s); if (PACK) applyZones(s);
  if (MODEL) MODEL.rimMats.forEach((m, i) => { // the model's own rim material, tinted only when a rim colour or type is picked
    const [c, me, ro] = MODEL.rimBase[i], rt = s.rimType.toLowerCase();
    if (s.rimColor !== STOCK.rimColor) m.color.setHex(s.rimColor); else if (s.wcol['1']) m.color.set('#' + s.wcol['1']); else m.color.copy(c);
    m.metalness = /matte/.test(rt) ? 0.4 : me; m.roughness = /matte/.test(rt) ? 0.65 : /chrome/.test(rt) ? 0.05 : ro;
  });
  M.glass.color.setHex(0x0a0b0d).multiplyScalar(1 - s.glass * 0.8); M.glass.metalness = 0.3 - s.glass * 0.25;
  if (M.glass.transparent) { M.glass.metalness = 0; M.glass.opacity = 0.35 + s.glass * 0.55; }
  if (MODEL) { const ih = PACK ? intHex(s) : []; MODEL.palInt.col.forEach((c, i) => { if (s.int[i] != null) c.setHex(s.int[i]); else if (ih[i]) c.set('#' + ih[i]); else c.setHex(INT_MODEL[Math.min(i, 3)]); }); MODEL.palExt.col.forEach((c, i) => { if (MODEL.palExt.paint[i]) c.setHex(s.paint); }); }
}

// ---------------------------------------------------------------- camera shots (navigation), hood, swoop
// [camera, target, 'fixed'?] in car space. Without 'fixed' the distance is fitted so the part is ~136 px in radius.
const VIEWS = {
  overview: [[5.4, 2.0, 5.8], [0, 0.5, 0]], hood: [[4.6, 2.1, 2.6], [1.6, 0.8, 0]], bumper_f: [[4.9, 1.0, 2.4], [2.3, 0.3, 0]],
  engine: [[3.9, 2.5, 1.5], [1.6, 0.55, 0], 'fixed'], interior: [[1.0, 2.7, 2.3], [-0.3, 0.5, 0], 'fixed'],
  headlights: [[4.6, 1.1, -2.6], [2.2, 0.56, 0]], bumper_r: [[-4.9, 1.0, -2.4], [-2.3, 0.32, 0]], taillights: [[-4.6, 1.2, 2.6], [-2.28, 0.68, 0]],
  mirrors: [[2.4, 1.5, 3.4], [0.72, 0.95, 1.0]], spoiler: [[-4.4, 2.6, 3.0], [-1.98, 1.06, 0]], body: [[0.6, 1.4, 6.6], [0, 0.6, 0]],
  wheel_rf: [[4.4, 0.7, 2.6], [1.32, 0.34, 0.9]], wheel_lf: [[4.4, 0.7, -2.6], [1.32, 0.34, -0.9]],
  wheel_rr: [[-4.4, 0.7, 2.6], [-1.32, 0.34, 0.9]], wheel_lr: [[-4.4, 0.7, -2.6], [-1.32, 0.34, -0.9]],
  front: [[6.2, 1.15, 0], [0, 0.5, 0], 'fixed'], // straight on, low: the in-game comparison shot
};
let tween = null;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fitDist = (r, px = 136, lo = 3) => Math.min(9, Math.max(lo, r * (canvas.clientHeight / 2) / (Math.tan(camera.fov * DEG / 2) * px)));
const clampCam = (v) => { v.y = Math.max(0.15, v.y); return v; }; // above the floor (the stage has no walls)
function viewWorld(id) {
  if (id === 'rimclose') { // the rims panel: close to one wheel, from outside and a little ahead (front) or behind (rear)
    const w = wheels.find((q) => q.id === ui.rimWheel) || wheels[0]; car.updateMatrixWorld(true);
    const T = V3(w.pivot.position.x, w.r, w.pivot.position.z), P = T.clone().add(V3(w.front ? 0.9 : -0.9, 0.35, w.sd * 2.1).setLength(Math.max(1.3, w.r0 * 4.6)));
    return [clampCam(P.applyMatrix4(car.matrixWorld)), T.applyMatrix4(car.matrixWorld)];
  }
  const [p, t, fixed] = VIEWS[id]; const P = V3(...p), T = V3(...t);
  if (MODEL) { // the shot directions of VIEWS, aimed at this model's part
    if (id === 'interior' && MODEL.cockpit) { P.copy(MODEL.cockpit[0]); T.copy(MODEL.cockpit[1]); }
    else {
      const dir = P.clone().sub(T).normalize();
      if (id === 'overview') { T.set(MODEL.length * 0.07, MODEL.height * 0.66, 0); P.set(0.72, 0, 0.7).normalize().multiplyScalar(MODEL.length * 0.9).setY(1.55); } // three-quarter view, big, sitting low in the viewport
      else if (id.startsWith('wheel') && parts[id]) { // the whole front (or rear) of the car, the wheel nearest
        const c = parts[id].sphere.center; T.set(c.x * 0.85, MODEL.height * 0.34, c.z * 0.35);
        if (Math.sign(dir.z) !== Math.sign(c.z)) dir.z = -dir.z; P.copy(T).addScaledVector(dir, MODEL.width * 1.75); }
      else if (parts[id]) { T.copy(parts[id].sphere.center); if (!id.startsWith('wheel') && id !== 'engine') T.lerp(V3(0, T.y, 0), 0.22); if (Math.abs(T.z) > 0.3 && Math.sign(dir.z) !== Math.sign(T.z)) dir.z = -dir.z; const px = canvas.clientHeight * 0.27; // the part fills about half the viewport height
        P.copy(T).addScaledVector(dir, fitDist(parts[id].sphere.radius * (id === 'engine' ? 0.45 : 1), px, 1.2)); }
      else { T.set(0, MODEL.height * 0.4, 0); P.copy(T).addScaledVector(dir, V3(...p).distanceTo(V3(...t)) * MODEL.length / 6.4); }
    }
  } else if (parts[id] && !fixed) P.sub(T).setLength(fitDist(parts[id].sphere.radius)).add(T);
  if (id !== 'overview' && !id.startsWith('wheel')) { P.y += bodyGroup.position.y; T.y += bodyGroup.position.y; }
  car.updateMatrixWorld(true); return [clampCam(P.applyMatrix4(car.matrixWorld)), T.applyMatrix4(car.matrixWorld)];
}
function swoopTo(id, instant = false) {
  const [p, t] = viewWorld(id);
  controls.minDistance = id === 'interior' && MODEL ? 0.05 : 1.0; // the model's interior shot is from behind the front seats
  if (instant || reduceMotion) { camera.position.copy(p); controls.target.copy(t); controls.update(); tween = null; return; }
  tween = { p0: camera.position.clone(), p1: p, t0: controls.target.clone(), t1: t, k: 0, dur: 0.9, arc: id === 'interior' ? 0.15 : 0.5 };
  controls.enabled = false; sound.whoosh();
}
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
function stepTween(dt) {
  if (!tween) return;
  tween.k = Math.min(1, tween.k + dt / tween.dur); const e = ease(tween.k);
  camera.position.lerpVectors(tween.p0, tween.p1, e); camera.position.y += Math.sin(Math.PI * e) * tween.arc;
  controls.target.lerpVectors(tween.t0, tween.t1, e);
  if (tween.k >= 1) { tween = null; controls.enabled = true; }
}
let hoodAngle = 0; // 0 shut .. 1 open
const hinge = { obj: new THREE.Group(), q0: new THREE.Quaternion(), axis: V3(0, 0, 1), max: 1.05, sign: 1 }; // a model's bonnet bone replaces it
const _hq = new THREE.Quaternion();
function stepHood(dt) { // the hood opens for the hood and engine shots
  const want = ui.part === 'hood' || ui.part === 'engine' ? 1 : 0;
  stepHood.t = SHOT || reduceMotion ? want : want > (stepHood.t || 0) ? Math.min(want, stepHood.t + dt / 0.6) : Math.max(want, (stepHood.t || 0) - dt / 0.6);
  hoodAngle = ease(stepHood.t); // 600 ms, eased in and out
  hinge.obj.quaternion.copy(hinge.q0).multiply(_hq.setFromAxisAngle(hinge.axis, hoodAngle * hinge.max * hinge.sign));
  const inside = ui.part === 'interior', bay = hoodAngle > 0.01;
  if (inside !== stepHood.inside || bay !== stepHood.bay) { // hidden parts cost nothing: the bay needs the hood open
    stepHood.inside = inside; stepHood.bay = bay;
    for (const m of parts.engine ? parts.engine.meshes : []) m.visible = bay;
  }
}

// ---------------------------------------------------------------- sound (WebAudio, no files)
const sound = {
  on: true, ctx: null, master: null, noise: null,
  ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext(); this.master = this.ctx.createGain(); this.master.gain.value = 0.6; this.master.connect(this.ctx.destination);
      const n = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate); const d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = n;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  ok() { return this.on && this.ctx && this.ctx.state === 'running'; },
  blip(f0, f1, dur, type, gain, delay = 0) {
    if (!this.ok()) return; const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  },
  hover() { this.blip(1500, 1900, 0.045, 'sine', 0.03); },
  click() { this.blip(420, 210, 0.07, 'triangle', 0.07); },
  tick() { this.blip(2400, 2200, 0.018, 'square', 0.012); },
  chime() { this.blip(660, 660, 0.16, 'sine', 0.045); this.blip(990, 990, 0.2, 'sine', 0.035, 0.07); },
  whoosh() {
    if (!this.ok()) return; const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(260, t); bp.frequency.exponentialRampToValueAtTime(1800, t + 0.35); bp.frequency.exponentialRampToValueAtTime(380, t + 0.85);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    src.connect(bp).connect(g).connect(this.master); src.start(t); src.stop(t + 0.95);
  },
};


// ---------------------------------------------------------------- terminal UI: tabs + slot list, option list + search, viewport legend, build log
const ui = { rimWheel: 'wheel_lf', sameRims: true, mode: null, carAt: -1, carConfirm: null, flash: new Set(), logSeen: 0, hover: null, part: null, slot: 0, cursor: -1, hoverOpt: null, dragText: null, tab: 0, btab: 'log', q: '', rows: [], optKey: '' };
const el = { tabs: $('#tabs'), slots: $('#slots'), optSlot: $('#opt-slot'), counter: $('#counter'), search: $('#search'), opts: $('#opts'), colhead: $('#right .colhead'),
  crumb: $('#crumb'), info: $('#info'), hoverInfo: $('#hoverinfo'), btabs: $('#btabs'), tbody: $('#log tbody'), thead: $('#log thead'), keys: $('#keys'), car: $('#car') };
el.filters = $('#filters');
// remembered between runs (localStorage): filters, favourite and recent cars and rims
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode: this run only */ } } };
const FLT = Object.assign({ cars: { view: 'all', cls: '', make: '', sort: 'name' }, opt: {}, rimView: 'all', changed: false }, store.get('kwFilters', {}));
const FAV = Object.assign({ cars: [], rims: [] }, store.get('kwFav', {})), RECENT = Object.assign({ cars: [], rims: [] }, store.get('kwRecent', {}));
const saveFlt = () => store.set('kwFilters', FLT);
// UNITS: metric (cm, m) or imperial (in) for sizes, spacing, offsets and ride height; remembered (kwUnits). Camber stays degrees.
const UNITS = { imperial: store.get('kwUnits', 'metric') === 'imperial' };
const lenU = (cm, signed, d = 1) => (UNITS.imperial ? (signed ? fmtU(cm / 2.54, d + 1, ' IN') : (cm / 2.54).toFixed(d + 1) + ' IN') : (signed ? fmtU(cm, d, ' CM') : cm.toFixed(d) + ' CM'));
const PHOTO = { on: false, card: true, busy: false, mark: null }; // photo mode ("photo mode" below)
// options tried on an Xbox (data/kyoworks_tested.json + the user's copy): a TESTED tag and an XBOX filter
const TESTED = { map: {}, v: 0 };
const testedOf = (slot, o) => (o && (TESTED.map[slot.id + ':' + o.w] || TESTED.map[o.w])) || null;
api('api/tested').then((r) => { if (r.ok && r.j.tested) { TESTED.map = r.j.tested; TESTED.v++; for (const P of Object.values(PD)) for (const sl of P.slots) delete sl._facets; ui.optKey = ''; if (MODEL) renderOptions(); } });
const BUILDS = { list: null, v: 0, confirm: null, busy: false, err: '' }; // SAVED BUILDS (the CAR panel; "saved builds" below)
const rideU = (m) => (UNITS.imperial ? fmtU(m * 100 / 2.54, 1, ' IN') : fmtU(m, 2, ' M'));
{ const u = store.get('kwUI', {}); if (Number.isInteger(u.tab) && u.tab >= 0 && u.tab < TABS.length) ui.tab = u.tab; if (u.btab === 'log' || u.btab === 'build') ui.btab = u.btab; }
function toggleFav(kind, id) { const a = FAV[kind], i = a.indexOf(id); if (i >= 0) a.splice(i, 1); else a.unshift(id); store.set('kwFav', FAV); }
function pushRecent(kind, id) { RECENT[kind] = [id, ...RECENT[kind].filter((x) => x !== id)].slice(0, 10); store.set('kwRecent', RECENT); }
const cv = { left: 0, top: 0 }; // the canvas's page offset: pointer events are in page pixels, the 3D view in canvas pixels
const _p = V3(), _q = V3();
function toScreen(v) { _p.copy(v).project(camera); return [(_p.x * 0.5 + 0.5) * canvas.clientWidth, (-_p.y * 0.5 + 0.5) * canvas.clientHeight]; }
function partScreen(id) {
  const sp = parts[id].sphere; car.updateMatrixWorld();
  _q.copy(sp.center); if (!id.startsWith('wheel')) _q.y += bodyGroup.position.y; _q.applyMatrix4(car.matrixWorld);
  const [x, y] = toScreen(_q);
  const r = (sp.radius / (camera.position.distanceTo(_q) * Math.tan(camera.fov * DEG / 2))) * canvas.clientHeight / 2;
  return [x, y, r];
}
const shortLabel = (label) => label.replace(/^[^:]{2,40}:\s*/, '').replace(/\s*\((likely name|on no model)\)/i, '');
const up = (s) => String(s).toUpperCase();
const HEXWORD = /\b[0-9a-f]{8}\b/gi;
function optName(opt, i) { // the option as the player reads it: the hex word has its own column; notes only in dev mode
  let s = shortLabel(opt.label).replace(/colour/gi, 'color');
  if (dev) return up(s);
  s = s.replace(HEXWORD, '').replace(/\([^)]*\)/g, '').replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!s || /^(finish|option|color|paint|type|variant)$/i.test(s)) s = `${s || 'option'} ${i + 1}`;
  return up(s);
}
const pickName = (p) => (p.optRef && p.slotRef ? optName(p.optRef, p.slotRef.options.indexOf(p.optRef)) : up(p.label));
const slotNameCache = new Map();
function slotNames(id) { // display names of a part's slots (kw_labels.js, else the data label cleaned up); repeats get a number
  if (slotNameCache.has(id)) return slotNameCache.get(id);
  const seen = {}, names = PD[id].slots.map((sl) => {
    const lab = /^unnamed parts/i.test(sl.label) && grp(sl) ? grp(sl).split('.').pop() : sl.label; // "Unnamed parts 07be9004" -> its group: EMBLEMS
    const n = KW_LABELS.ids[sl.id] || KW_LABELS.slots[sl.kind] || up(lab.replace(/\([^)]*\)/g, '').replace(/_/g, ' ').replace(/colour/gi, 'color').trim());
    seen[n] = (seen[n] || 0) + 1; return seen[n] > 2 ? `${n} ALT ${seen[n] - 1}` : seen[n] > 1 ? `${n} ALT` : n; // unknown twins: ALT
  });
  slotNameCache.set(id, names); return names;
}
const slotPart = new Map(); for (const [k, P] of Object.entries(PD)) for (const sl of P.slots) if (!slotPart.has(sl)) slotPart.set(sl, k);
const slotName = (slot) => { const k = slotPart.get(slot); return k ? slotNames(k)[PD[k].slots.indexOf(slot)] : up(slot.label); };
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// picks and the build log: every apply and every revert, with the time
const buildLog = [];
const hms = () => new Date().toTimeString().slice(0, 8);
function setPick(pid, slot, opt) { // opt null: back to stock
  const prev = picks[slot.id];
  if (exported) setTimeout(() => { if (exported && exported.key !== buildKey()) exported.stale = true; });
  if (opt) { if (prev && prev.w === opt.w) return; picks[slot.id] = { pid, part: TITLES[pid] || up(pid), slot: slot.label, kind: slot.kind, label: shortLabel(opt.label), w: opt.w, slotRef: slot, optRef: opt, t: hms() }; }
  else { if (!prev) return; delete picks[slot.id]; }
  if (opt) { ui.flash.add(slot.id); if (!HIST.mute) tourStep(2); }
  if (opt && slot.wsec === 'RIMS') pushRecent('rims', opt.w);
  buildLog.push({ t: hms(), set: !!opt, part: TITLES[pid] || up(pid), slot: slotName(slot), opt: opt ? optName(opt, slot.options.indexOf(opt)) : 'STOCK', w: (opt || prev).w });
  histNote();
}

// left panel: tabs, then the tab's slots in sections (wheels: all four, front, rear)
// ORGANIZATION: where a slot is listed, by what it changes (docs/kyoworks-plan.md, "Organization"). The default is its part's
// tab and section; these move the pack's categories that the part lists would scatter (performance under the body, roof
// pieces among the doors, badge resprays away from the badges) and list the plate only under LIVERY / PLATE.
function orgOf(s, pid, tab) { // -> [tab, section], or null: not listed here
  const g = grp(s), k = s.kind || '';
  if (s.cut && !dev) return null; // cut content: not on any car in the game's lists (dev mode shows it)
  if (/^plate\./.test(g)) return tab === 'LIVERY' ? [tab, 'PLATE'] : null;
  if (/^performance\./.test(g) && !/exhaust/.test(g)) return ['ENGINE', 'PERFORMANCE'];
  if (g === 'body.engine') return ['ENGINE', 'RESPRAYS'];
  if (/^livery\.badges/.test(g) && !s.livOnly) return ['LIVERY', 'BADGES'];
  if (g === 'body.roof' || (g === 'lights.extra' && /roof/i.test(s.label))) return ['EXTERIOR', 'ROOF'];
  if (g === 'body.sides') return ['EXTERIOR', 'SIDES'];
  if (g === 'body.kits') return ['EXTERIOR', 'BODY'];
  if (pid === 'body' && (g === 'body.respray' || g === 'windows.wipers')) return ['EXTERIOR', 'RESPRAYS'];
  if (/^susp(Front|Rear)?$/.test(k)) return ['WHEELS', 'RIDE HEIGHT'];
  if (pid === 'spoiler' && /^body\.rear/.test(g) && /tow/i.test(s.label)) return ['EXTERIOR', 'REAR BUMPER'];
  if (pid === 'interior') {
    if (/^int_swatch|_textile$/.test(k) || g === 'interior.textile') return ['INTERIOR', 'COLORS'];
    if (g === 'interior.materials') return ['INTERIOR', 'MATERIALS'];
    if (g === 'interior.respray' || /^respray_int/.test(k)) return ['INTERIOR', 'RESPRAYS'];
    if (/^seat_|rollcage$/.test(k) || /^interior\.(seats|props)/.test(g)) return ['INTERIOR', 'SEATS AND PROPS'];
    return ['INTERIOR', 'TRIM'];
  }
  if (pid === 'engine' && !s.pack) return ['ENGINE', 'ENGINE PARTS'];
  return [tab, TITLES[pid] || up(pid)];
}
const ORG = new Map(); // slot -> [tab, section] as listed (chooseSlot keeps the list's tab)
function orgSections(name) { // every slot whose org tab is this one, in sections in first-seen order
  const secs = new Map(), seen = new Set();
  for (const [tab, ids] of TABS) for (const pid of ids) {
    if (!PD[pid] || tab === 'LIVERY' || (tab === 'WHEELS' && name !== 'WHEELS')) continue;
    for (const s of PD[pid].slots) {
      if (s.livOnly || s.wsec || seen.has(s.id)) continue;
      const o = orgOf(s, pid, tab); if (!o || o[0] !== name) continue;
      seen.add(s.id); ORG.set(s, o);
      if (!secs.has(o[1])) secs.set(o[1], [o[1], pid, []]);
      secs.get(o[1])[2].push(s);
    }
  }
  const order = SEC_ORDER[name] || [], at = (t) => { const i = order.indexOf(t); return i < 0 ? 99 : i; };
  return [...secs.values()].sort((a, b) => at(a[0]) - at(b[0]));
}
const SEC_ORDER = { EXTERIOR: ['BODY', 'HOOD', 'FRONT BUMPER', 'REAR BUMPER', 'SIDES', 'ROOF', 'HEADLIGHTS', 'TAILLIGHTS', 'MIRRORS', 'SPOILER', 'RESPRAYS'],
  INTERIOR: ['COLORS', 'MATERIALS', 'SEATS AND PROPS', 'TRIM', 'RESPRAYS'], ENGINE: ['ENGINE PARTS', 'PERFORMANCE', 'RESPRAYS'] };
function tabSections(t) {
  const [name, ids] = TABS[t];
  if (name === 'WHEELS' && PD.wheel_lf && PD.wheel_lr) {
    const lf = PD.wheel_lf.slots.filter((s) => !s.pack), lr = PD.wheel_lr.slots.filter((s) => !s.pack), ids = new Set(lr.map((s) => s.id)), both = lf.filter((s) => ids.has(s.id));
    const rimsPanel = WHEEL_SECS.map((t) => [t, 'wheel_lf', WHEELSLOTS.filter((s) => s.wsec === t && !(t === 'RIMS' && s.axle === 'rear' && ui.sameRims))]).filter((x) => x[2].length);
    const ride = PD.body ? PD.body.slots.filter((s) => /^susp(Front|Rear)?$/.test(s.kind || '')) : []; for (const s of ride) ORG.set(s, ['WHEELS', 'RIDE HEIGHT']);
    return [...rimsPanel, ['RIDE HEIGHT', 'body', ride], ['ALL WHEELS', 'wheel_lf', both], ['FRONT', 'wheel_lf', lf.filter((s) => !ids.has(s.id))], ['REAR', 'wheel_lr', lr.filter((s) => !both.some((b) => b.id === s.id))]];
  }
  if (name === 'LIVERY') {
    const extra = orgSections('LIVERY'), badges = extra.find(([t]) => t === 'BADGES');
    return LIV_SECS.map((t) => [t, 'body', [...LIVSLOTS.filter((s) => s.lsec === t), ...(t === 'BADGES' && badges ? badges[2] : [])]]);
  }
  return orgSections(name);
}
let SECTIONS = TABS.map((_, t) => tabSections(t));
function dropForeignSlots() { // rim lights belong to the 19 trucks their words name (Bison, Sandking...): not listed on other cars. Other
  for (const P of Object.values(PD)) P.slots = P.slots.filter((sl) => !/^shared_parts\/lights_rims/.test(sl.id) || // slots' vehicle lists name where a word
    sl.options.some((o) => !Array.isArray(o.models) || o.models.includes(MODEL.model))); // was seen, not the only cars it fits
}
function rebuildSections() { // after the car's own slots are added
  ORG.clear(); FINDIDX = null; SECTIONS = TABS.map((_, t) => tabSections(t)); slotNameCache.clear(); slotPart.clear();
  for (const [k, P] of Object.entries(PD)) for (const sl of P.slots) if (!slotPart.has(sl)) slotPart.set(sl, k);
}
function tabCount(t) { const seen = new Set(); let n = 0; for (const [, , ss] of SECTIONS[t]) for (const s of ss) if (!seen.has(s.id)) { seen.add(s.id); if (picks[s.id]) n++; } return n; }
function renderTabs() {
  el.tabs.replaceChildren(...TABS.map(([name], t) => {
    const b = h('button', t === ui.tab ? 'on' : '', name); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(t === ui.tab));
    const n = tabCount(t); if (n) b.append(h('span', 'num cnt', String(n)));
    b.onclick = () => { ui.tab = t; renderUI(); }; return b;
  }));
}
function renderSlots() {
  const cur = ui.part ? curSlot() : null, out = [];
  if (TABS[ui.tab][0] === 'LIVERY' && LIVSLOTS.length) { // the order the decals stack in: paint, livery 1, livery 2, stickers (newest on top)
      const sec = h('div', 'sec'); sec.append(h('span', '', 'LAYER ORDER'), h('span', 'num', '')); out.push(sec);
      const s = viewState(), stk = Object.values(s.stk).flat();
      for (const [nm, v] of [['PAINT', '#' + s.paint.toString(16).padStart(6, '0').toUpperCase()], ['LIVERY 1', s.liv[0] ? s.liv[0].name : '—'], ['LIVERY 2', s.liv[1] ? s.liv[1].name : '—'],
        ['STICKERS', stk.length ? `${stk.length}${stk.length > DEC_N - 2 ? ` (TOP ${DEC_N - 2} DRAWN)` : ''}` : '—']]) {
        const r = h('div', 'row slot layer'); r.append(h('span', 'mk'), h('span', 'nm', nm), h('span', 'val', v)); out.push(r);
      }
  }
  { // CHANGED ONLY: the tab's changed slots alone
    const n = tabCount(ui.tab), t = h('div', 'row slot toggle' + (FLT.changed ? ' chg' : '')); t.append(h('span', 'mk'), h('span', 'nm', 'CHANGED ONLY'), h('span', 'val', FLT.changed ? `ON · ${n}` : 'OFF'));
    t.title = 'Show only the slots this build changes'; t.onclick = () => { FLT.changed = !FLT.changed; saveFlt(); renderSlots(); }; out.push(t);
    if (FLT.changed && !n) out.push(h('div', 'empty', 'Nothing changed in this tab yet.'));
  }
  for (const [title, pid, all] of SECTIONS[ui.tab]) {
    const ss = FLT.changed ? all.filter((s) => picks[s.id]) : all;
    if (!ss.length) continue; // empty sections are not shown
    const sec = h('div', 'sec'); sec.append(h('span', '', title), h('span', 'num', String(ss.length))); out.push(sec);
    const names = slotNames(pid);
    if (title === 'RIMS' && !FLT.changed) { // front and rear: one rim for all four, or the rear from its own list (when the car has one)
      const t = h('div', 'row slot toggle' + (RIMSLOT.rear ? '' : ' off')); t.append(h('span', 'mk'), h('span', 'nm', 'SAME FRONT AND REAR'), h('span', 'val', RIMSLOT.rear ? (ui.sameRims ? 'ON' : 'OFF') : 'ONE RIM LIST'));
      t.title = RIMSLOT.rear ? 'Off: pick the rear rims from the rear list' : 'This car has one rim list: the same rims front and rear';
      if (RIMSLOT.rear) t.onclick = () => { ui.sameRims = !ui.sameRims; rebuildSections(); state = rebuild(); dirty = true; renderUI(); };
      out.push(t);
    }
    for (const s of ss) {
      const p = picks[s.id], r = h('div', 'row slot' + (cur && s.id === cur.id ? ' on' : '') + (p ? ' chg' : '') + (p && ui.flash.has(s.id) ? ' flash' : ''));
      const ix = PD[pid].slots.indexOf(s);
      r.append(h('span', 'mk'), h('span', 'nm', ix >= 0 ? names[ix] : slotName(s)));
      if (dev) r.append(h('span', 'dv', s.kind));
      r.append(h('span', 'val', p ? pickName(p) : 'STOCK'));
      if (p) { const x = h('span', 'rs', '×'); x.title = 'Back to stock (or right-click the slot)'; x.onclick = (e) => { e.stopPropagation(); resetSlot(pid, s); }; r.append(x); }
      else r.append(h('span', 'rs', ''));
      if (/^wheel_spacing/.test(s.kind || '')) r.title = 'Wheel spacing: the option\'s number is centimetres per side. The game stores it as two values, spacing and spacing2, which KyoWorks adds (docs: "Wheel spacing")';
      r.onclick = () => { sound.ensure(); chooseSlot(pid, s); };
      r.oncontextmenu = (e) => { e.preventDefault(); if (picks[s.id]) resetSlot(pid, s); };
      out.push(r);
    }
  }
  el.slots.replaceChildren(...out); ui.flash.clear();
  const on = el.slots.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function chooseSlot(pid, s) { // a slot from the list: stay on the focused part if it has the slot (one wheel), else go to its part
  if (!PD[pid].slots.includes(s)) pid = s.part || slotPart.get(s);
  const id = ui.part && PD[ui.part].slots.some((x) => x.id === s.id) ? ui.part : pid;
  if (id !== ui.part) focusPart(id, false, !!s.wsec);
  ui.slot = PD[id].slots.findIndex((x) => x.id === s.id); clearSearch(); cursorFromPick(); preview = null; ui.hoverOpt = null; dirty = true; sound.tick();
  if (s.lsec) ui.tab = TABS.findIndex(([n]) => n === 'LIVERY');
  else if (ORG.has(s)) ui.tab = Math.max(0, TABS.findIndex(([n]) => n === ORG.get(s)[0])); // the tab it is listed in
  if (s.wsec) { ui.rimWheel = s.axle === 'rear' ? 'wheel_lr' : ui.rimWheel === 'wheel_lr' && s.axle === 'both' ? 'wheel_lr' : 'wheel_lf'; swoopTo('rimclose'); } // the rims panel: wheel close-up
  renderUI();
}

// right panel: the slot's options (stock first), search, filters, current option highlighted
const WHEEL_BRANDS = ['AmRims', 'Bollokan', 'Davis', 'Edgeline', 'Endo', 'Floszen', 'Forgbilt', 'K.G', 'Lozspeed', 'Sakiyama', 'Sensei', 'SFW', 'SOB', 'TORQ', 'Rebel'];
let BRANDS = null;
function rimBrand(l) { BRANDS ||= new Set([...WHEEL_BRANDS, ...CARS.map((c) => c.make).filter(Boolean)]); const w = l.trim().split(/\s+/)[0]; return BRANDS.has(w) ? up(w) : 'NO BRAND'; }
const SPOKE_N = { three: 3, four: 4, five: 5, fives: 5, six: 6, sixes: 6, seven: 7, eight: 8, eights: 8, ten: 10 };
function rimSpokes(l) {
  const L = l.toLowerCase();
  if (/wire|laced|wing\b|wings\b/.test(L)) return 'WIRE / LACED';
  if (/turbofan/.test(L)) return 'TURBOFAN';
  if (/multi.?spoke/.test(L)) return 'MULTI-SPOKE';
  if (/mesh|webbed|fractal|snowflake/.test(L)) return 'MESH';
  const m = /\b(\d{1,2})[ -]?spoke/.exec(L) || /\b(three|four|fives?|six(?:es)?|seven|eights?|ten)\b/.exec(L);
  if (m) return `${SPOKE_N[m[1]] || +m[1]} SPOKE`;
  if (/dis[ck]s?\b|steelie|solid|deep dish|cap(ped)?\b/.test(L)) return 'DISC / STEEL';
  return 'OTHER';
}
const HUES = [['REDS', '#c8102e'], ['ORANGES', '#e87722'], ['BROWNS', '#7a4a26'], ['YELLOWS', '#f2c500'], ['GREENS', '#2e9e44'], ['CYANS', '#20a5b5'], ['BLUES', '#1f4fbf'],
  ['PURPLES', '#6b3fa0'], ['PINKS', '#e0559a'], ['WHITES', '#f2f2f2'], ['GREYS', '#8a8a8f'], ['BLACKS', '#141414']];
function optHex(o) {
  const m = /#([0-9a-f]{6})\b/i.exec(o.label); if (m) return parseInt(m[1], 16);
  const c = colourOf(o.label); if (c != null) return c;
  const f = parseFinish(o.label); return f && typeof f === 'object' && f.color ? parseInt(f.color, 16) : null;
}
function hueOf(hex) {
  if (hex == null) return null; _c.setHex(hex); const hsl = {}; _c.getHSL(hsl, THREE.SRGBColorSpace); const H = hsl.h * 360, S = hsl.s, L = hsl.l;
  if (L < 0.09 || (S < 0.14 && L < 0.2)) return 'BLACKS'; if (S < 0.14) return L > 0.82 ? 'WHITES' : 'GREYS';
  if (H < 14 || H >= 345) return L < 0.3 && S < 0.6 ? 'BROWNS' : 'REDS'; if (H < 40) return L < 0.38 ? 'BROWNS' : 'ORANGES'; if (H < 68) return L < 0.3 ? 'BROWNS' : 'YELLOWS';
  if (H < 165) return 'GREENS'; if (H < 195) return 'CYANS'; if (H < 255) return 'BLUES'; if (H < 290) return 'PURPLES'; return 'PINKS';
}
function finishType(l) {
  const L = l.toLowerCase();
  return /carbon/.test(L) ? 'CARBON' : /chrome/.test(L) ? 'CHROME' : /pearl/.test(L) ? 'PEARL' : /matte|\bflat\b/.test(L) ? 'MATTE' : /satin/.test(L) ? 'SATIN'
    : /metallic|\bmetal\b|alumin|steel|gold|anodi|brushed/.test(L) ? 'METAL' : /plastic/.test(L) ? 'PLASTIC' : /gloss|classic|shiny/.test(L) ? 'GLOSS' : null;
}
const isRims = (slot) => slot.wsec === 'RIMS';
function facetsOf(slot) { // the filters this slot's list gets: [{ id, label, of(o) -> value or null, sw? }]; cached on the slot
  if (slot._facets) return slot._facets;
  const os = slot.options, f = [];
  if (isRims(slot)) f.push({ id: 'rimFam', label: 'STYLE', of: (o) => o.family || rimFamily(o.label) }, { id: 'rimBrand', label: 'BRAND', of: (o) => rimBrand(o.label) }, { id: 'rimSpoke', label: 'SPOKES', of: (o) => rimSpokes(o.label) });
  else if (os.length >= 8) {
    const hex = os.map(optHex);
    if (hex.filter((x) => x != null).length >= os.length * 0.6) { slot._hue = new Map(os.map((o, i) => [o, hueOf(hex[i])])); slot._hex = new Map(os.map((o, i) => [o, hex[i]])); f.push({ id: 'hue', label: 'HUE', of: (o) => slot._hue.get(o), sw: Object.fromEntries(HUES) }); }
    const ft = os.map((o) => finishType(o.label)), kinds = new Set(ft.filter(Boolean));
    if (kinds.size >= 2 && ft.filter(Boolean).length >= os.length * 0.4) f.push({ id: 'finish', label: 'FINISH', of: (o) => finishType(o.label) || 'OTHER' });
  }
  if (os.some(borrowedOpt)) f.unshift({ id: 'cls', label: 'CLASS', of: (o) => (o.other ? up(o.other.cls || 'other') : 'THIS CAR') }); // parts from other cars
  if (os.some((o) => testedOf(slot, o))) f.push({ id: 'tested', label: 'XBOX', of: (o) => (testedOf(slot, o) ? 'TESTED' : 'UNTESTED') });
  if (os.length >= 12) { const n3 = os.filter((o) => has3d(slot, o)).length; if (n3 && n3 < os.length) f.push({ id: 'prev', label: 'PREVIEW', of: (o) => (has3d(slot, o) ? '3D PREVIEW' : 'NO 3D PREVIEW') }); }
  return (slot._facets = f);
}
const HUE_ORDER = new Map(HUES.map(([n], i) => [n, i]));
function optRows() {
  const slot = curSlot(), q = ui.q.trim().toLowerCase(), fs = facetsOf(slot);
  const act = fs.filter((x) => FLT.opt[x.id] && slot.options.some((o) => x.of(o) === FLT.opt[x.id])); // a value this list has
  const view = isRims(slot) ? FLT.rimView : 'all', fav = new Set(FAV.rims), rec = RECENT.rims;
  const out = q || act.length || view !== 'all' ? [] : [-1];
  const cur = picks[slot.id] && picks[slot.id].w;
  slot.options.forEach((o, i) => {
    if (o.hidden && !dev && o.w !== cur) return; // nothing says what it is (dev mode lists it)
    if (q && !`${optName(o, i)} ${o.w} ${o.internal || ''} ${o.label} ${o.other ? o.other.name : ''}`.toLowerCase().includes(q)) return;
    if (act.some((x) => x.of(o) !== FLT.opt[x.id])) return;
    if (view === 'fav' && !fav.has(o.w)) return;
    if (view === 'recent' && !rec.includes(o.w)) return;
    out.push(i);
  });
  if (view === 'recent') out.sort((a, b) => rec.indexOf(slot.options[a].w) - rec.indexOf(slot.options[b].w));
  else if (slot._hue) out.sort((a, b) => (a < 0 ? -1 : b < 0 ? 1 : (HUE_ORDER.get(slot._hue.get(slot.options[a])) ?? 99) - (HUE_ORDER.get(slot._hue.get(slot.options[b])) ?? 99) || a - b)); // grouped by hue
  return out;
}
function optFilters(slot) { // the filter bar over an option list (none for short lists without filters)
  const fs = facetsOf(slot), rows = [];
  if (canBorrow(slot)) { // FROM OTHER CARS (experimental): the same slot's options on other cars
    const r = h('div', 'fr'), b = h('button', 'seg' + (BORROW.on ? ' on' : ''), 'FROM OTHER CARS'), list = BORROW.lists.get(slot.id);
    b.dataset.borrow = '1'; b.title = 'Experimental: the same slot\u2019s parts from other cars, mounted on this car\u2019s matching bones. They may not fit / may not show in game';
    b.append(h('span', 'num', BORROW.busy.has(slot.id) ? '\u2026' : list ? String(list.length) : ''));
    b.onclick = () => { BORROW.on = !BORROW.on; slot._bkey = null; refreshList(); };
    r.append(b); rows.push(r); if (!BORROW.on) rows.bare = 1; // the toggle alone: no count row under it
    if (BORROW.on) rows.push(h('div', 'fr note', BORROW.err[slot.id] || (BORROW.busy.has(slot.id) || !list ? 'READING OTHER CARS\u2026' : list.length ? 'EXPERIMENTAL \u00b7 MAY NOT FIT / MAY NOT SHOW IN GAME' : 'NO OTHER CAR HAS PARTS FOR THIS SLOT')));
  }
  if (isRims(slot)) {
    const v = FLT.rimView, seg = (id, t, n) => { const b = h('button', 'seg' + (v === id ? ' on' : ''), t); b.append(h('span', 'num', String(n))); b.onclick = () => { FLT.rimView = id; saveFlt(); refreshList(); }; return b; };
    const r = h('div', 'fr'); r.append(seg('all', 'ALL', slot.options.length), seg('fav', 'FAVOURITES', slot.options.filter((o) => FAV.rims.includes(o.w)).length), seg('recent', 'RECENT', slot.options.filter((o) => RECENT.rims.includes(o.w)).length)); rows.push(r);
  }
  if (fs.length) {
    let r = null;
    for (const [k, x] of fs.entries()) { // counts: the list under the other filters; two dropdowns a row
      if (k % 2 === 0) { r = h('div', 'fr'); rows.push(r); }
      const others = fs.filter((y) => y !== x && FLT.opt[y.id] && slot.options.some((o) => y.of(o) === FLT.opt[y.id])), n = {};
      for (const o of slot.options) if (!others.some((y) => y.of(o) !== FLT.opt[y.id])) { const val = x.of(o); if (val) n[val] = (n[val] || 0) + 1; }
      const keys = Object.keys(n).sort((a, b) => (x.id === 'hue' ? (HUE_ORDER.get(a) ?? 99) - (HUE_ORDER.get(b) ?? 99) : x.id === 'rimFam' ? RIM_FAMILIES.findIndex(([f]) => f === a) - RIM_FAMILIES.findIndex(([f]) => f === b) : a.localeCompare(b, undefined, { numeric: true })));
      r.append(dropdown('f-' + x.id, x.label, n[FLT.opt[x.id]] ? FLT.opt[x.id] : '', keys.map((v) => [v, v, n[v], x.sw ? x.sw[v] : null]), (val) => { FLT.opt[x.id] = val; saveFlt(); refreshList(); }));
    }
  }
  if (rows.length > (rows.bare || 0) || slot.options.length > 30) {
    const total = slot.options.length, shown = ui.rows.filter((i) => i >= 0).length, r = h('div', 'fr'), st = h('span', 'stat'); st.append(h('b', '', String(shown)), ` OF ${total}`); r.append(st);
    if (shown < total) { const c = h('button', 'clr', 'CLEAR'); c.onclick = () => { for (const x of fs) FLT.opt[x.id] = ''; FLT.rimView = 'all'; clearSearch(); saveFlt(); refreshList(); }; r.append(c); }
    rows.push(r);
  }
  return rows;
}
// CAR: every car of the imported models in the right panel (search, arrows, Enter); switching starts a new build
const carKey = (c) => (c.name || c.model).replace(/^'\d\d\s+/, '').replace(new RegExp('^' + (c.make || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+'), '').toLowerCase();
function carView() { // the car list after the view (all, favourites, recent), class, make and search; counts per filter value
  const f = FLT.cars, q = ui.q.trim().toLowerCase();
  let pool = CARS.map((_, i) => i);
  if (f.view === 'fav') pool = pool.filter((i) => FAV.cars.includes(CARS[i].model));
  else if (f.view === 'recent') pool = RECENT.cars.map((m) => CARS.findIndex((c) => c.model === m)).filter((i) => i >= 0);
  const okQ = (i) => !q || `${CARS[i].name} ${CARS[i].model} ${CARS[i].make || ''} ${CARS[i].cls || ''}`.toLowerCase().includes(q);
  const okC = (i) => !f.cls || CARS[i].cls === f.cls, okM = (i) => !f.make || CARS[i].make === f.make;
  const count = (rows, key) => { const n = {}; for (const i of rows) { const v = CARS[i][key] || ''; if (v) n[v] = (n[v] || 0) + 1; } return n; };
  const rows = pool.filter((i) => okQ(i) && okC(i) && okM(i));
  const by = { name: (i) => carKey(CARS[i]), make: (i) => `${CARS[i].make || '~'} ${carKey(CARS[i])}`, class: (i) => `${CARS[i].cls || '~'} ${carKey(CARS[i])}` }[f.sort] || ((i) => carKey(CARS[i]));
  if (f.view !== 'recent') rows.sort((a, b) => by(a).localeCompare(by(b)));
  return { rows, clsN: count(pool.filter((i) => okQ(i) && okM(i)), 'cls'), makeN: count(pool.filter((i) => okQ(i) && okC(i)), 'make'),
    favN: CARS.filter((c) => FAV.cars.includes(c.model)).length, recentN: RECENT.cars.filter((m) => CARS.some((c) => c.model === m)).length };
}
const carRows = () => carView().rows;
function openCars(on = ui.mode !== 'cars') {
  if (on) tourStep(0);
  ui.mode = on ? 'cars' : null; ui.carConfirm = null; clearSearch(); ui.optKey = '';
  ui.carAt = on ? CARS.findIndex((c) => c.model === MODEL.model) : -1;
  $('#top [data-act=cars]').classList.toggle('on', on); renderUI(); if (on) el.search.focus();
}
async function switchCar(model) {
  if (model === MODEL.model) { openCars(false); return; }
  if (ui.carLoading) return;
  const n = Object.keys(picks).length;
  if (n && ui.carConfirm !== model) { ui.carConfirm = model; ui.optKey = ''; renderOptions(); markOptions(); return; } // Enter again (or click again) to switch
  // the list stays open (scroll and focus kept) while the car's files load; a car that fails keeps the list with the error on its row
  const top = el.opts.scrollTop; ui.carLoading = model; ui.carErr = null; ui.optKey = ''; renderOptions(); markOptions(); el.opts.scrollTop = top;
  try {
    const [g, d] = await Promise.all([fetch(`models/${model}.glb`), fetch(`models/car.json?car=${model}`)]);
    if (!g.ok) throw new Error(`MODEL FILE ${g.status}`);
    if (!d.ok && d.status !== 404) throw new Error(`PARTS LIST ${d.status}`);
    await Promise.all([g.arrayBuffer(), d.ok ? d.arrayBuffer() : null]); // in the browser cache for the new page
  } catch (e) {
    ui.carLoading = null; ui.carErr = { model, msg: up(String(e.message || e)).slice(0, 40) }; ui.optKey = ''; renderOptions(); markOptions(); el.opts.scrollTop = top; return;
  }
  note('LOADING ' + up(model)); await api('api/prefs', { car: model });
  const u = new URL(location.href); u.searchParams.set('car', model); location.replace(u);
}
function renderCars() {
  el.colhead.hidden = true; el.search.disabled = false; el.optSlot.textContent = 'CAR';
  const f = FLT.cars, key = `cars|${ui.q}|${ui.carConfirm}|${JSON.stringify(f)}|${FAV.cars.length}|${ui.carLoading}|${ui.carErr && ui.carErr.model}|${ddOpen}`; if (key === ui.optKey) return; ui.optKey = key;
  const v = carView(); ui.rows = v.rows; const out = [];
  // the filter bar: ALL / FAVOURITES / RECENT, CLASS, MAKE, SORT, "N OF M CARS", CLEAR
  const seg = (id, t, n) => { const b = h('button', 'seg' + (f.view === id ? ' on' : ''), t); b.append(h('span', 'num', String(n))); b.onclick = () => { f.view = id; saveFlt(); refreshList(); }; return b; };
  const r1 = h('div', 'fr'); r1.append(seg('all', 'ALL', CARS.length), seg('fav', 'FAVOURITES', v.favN), seg('recent', 'RECENT', v.recentN));
  const items = (n) => Object.keys(n).sort().map((k) => [k, up(k), n[k]]);
  const r2 = h('div', 'fr'); r2.append(dropdown('cls', 'CLASS', f.cls, items(v.clsN), (x) => { f.cls = x; saveFlt(); refreshList(); }),
    dropdown('make', 'MAKE', f.make, items(v.makeN), (x) => { f.make = x; saveFlt(); refreshList(); }),
    dropdown('sort', 'SORT', f.sort === 'name' ? '' : f.sort, [['make', 'MAKE'], ['class', 'CLASS']], (x) => { f.sort = x || 'name'; saveFlt(); refreshList(); }, 'NAME'));
  const r3 = h('div', 'fr'), st = h('span', 'stat'); st.append(h('b', '', String(v.rows.length)), ` OF ${CARS.length} CARS`); r3.append(st);
  if (f.cls || f.make || ui.q || f.view !== 'all') { const c = h('button', 'clr', 'CLEAR'); c.onclick = () => { f.cls = f.make = ''; f.view = 'all'; clearSearch(); saveFlt(); refreshList(); }; r3.append(c); }
  showFilters([r1, r2, r3]);
  if (ui.carConfirm) out.push(h('div', 'empty warn', `${Object.keys(picks).length} CHANGES: SWITCHING TO ${up(CARS.find((c) => c.model === ui.carConfirm).name)} STARTS A NEW BUILD. ENTER OR CLICK AGAIN TO SWITCH, ESC TO KEEP.`));
  let grpName = null;
  for (const i of ui.rows) {
    const c = CARS[i], g = f.view === 'recent' ? null : f.sort === 'make' ? c.make || 'OTHER' : f.sort === 'class' ? c.cls || 'OTHER' : null;
    if (g && g !== grpName) { grpName = g; const s = h('div', 'sec'); s.append(h('span', '', up(g)), h('span', 'num', String(ui.rows.filter((j) => (f.sort === 'make' ? CARS[j].make || 'OTHER' : CARS[j].cls || 'OTHER') === g).length))); out.push(s); }
    const err = ui.carErr && ui.carErr.model === c.model, r = h('div', 'row opt car' + (c.model === MODEL.model ? ' applied' : '') + (err ? ' err' : '')); r.dataset.c = i;
    const star = h('span', 'star' + (FAV.cars.includes(c.model) ? ' on' : ''), FAV.cars.includes(c.model) ? '\u2605' : '\u2606'); star.title = 'Favourite'; star.dataset.star = c.model;
    const nm = h('span', 'nm', up(c.name)); if (ui.carLoading === c.model) nm.append(h('span', 'note', 'LOADING\u2026')); if (err) nm.append(h('span', 'note', ui.carErr.msg));
    r.append(star, nm, h('span', 'cls', up(c.cls || '')), h('span', 'hx num', c.model)); out.push(r);
  }
  if (!ui.rows.length) out.push(h('div', 'empty', f.view === 'fav' ? 'No favourite cars yet: click the star on a row.' : f.view === 'recent' ? 'No recent cars yet.' : 'No car matches these filters.'));
  el.opts.replaceChildren(...out);
}
function refreshList() { ui.optKey = ''; if (ui.mode === 'cars' && !ui.rows.includes(ui.carAt)) ui.carAt = -1; renderOptions(); if (ui.mode === 'cars' && ui.carAt < 0) ui.carAt = ui.rows[0] ?? -1; markOptions(); }
// a dropdown in the KyoTerminal look: a 1px row, the menu under the filter bar, counts per value
let ddOpen = null;
function dropdown(id, label, value, items, pick, allText = 'ALL') { // items: [[value, text, count?, swatch?]]; '' = all
  const cur = items.find(([x]) => x === value), d = h('div', 'dd' + (value ? ' set' : '') + (ddOpen === id ? ' open' : ''));
  const b = h('button', 'ddb'); b.append(h('span', 'k', label), h('span', 'v', cur ? cur[1] : allText), h('span', 'ar', '\u25be'));
  b.setAttribute('aria-haspopup', 'listbox'); b.setAttribute('aria-expanded', String(ddOpen === id));
  b.onclick = (e) => { e.stopPropagation(); ddOpen = ddOpen === id ? null : id; refreshList(); if (ddOpen) setTimeout(() => { const m = el.filters.querySelector('.ddi.on') || el.filters.querySelector('.ddi'); if (m) m.focus(); }); };
  d.append(b);
  if (ddOpen === id) {
    const m = h('div', 'ddm'); m.setAttribute('role', 'listbox');
    for (const [x, t, n, sw] of [['', allText, null, null], ...items]) {
      const r = h('button', 'ddi' + (x === value ? ' on' : '') + (n === 0 ? ' zero' : '')); r.setAttribute('role', 'option');
      if (sw != null) { const s = h('span', 'sw'); s.style.background = sw; r.append(s); }
      r.append(h('span', 'nm', t), h('span', 'num', n == null ? '' : String(n)));
      r.onclick = (e) => { e.stopPropagation(); ddOpen = null; pick(x); };
      r.onkeydown = (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const s = e.key === 'ArrowDown' ? r.nextElementSibling : r.previousElementSibling; if (s) s.focus(); } };
      m.append(r);
    }
    d.append(m);
  }
  return d;
}
function showFilters(rows) { el.filters.hidden = !rows.length; el.filters.replaceChildren(...rows); }
addEventListener('click', (e) => { if (ddOpen && !e.target.closest('.dd')) { ddOpen = null; refreshList(); } });
function moveCar(step) {
  const rows = ui.rows, n = rows.length; if (!n) return;
  const at = rows.indexOf(ui.carAt); ui.carAt = rows[at < 0 ? (step > 0 ? 0 : n - 1) : (at + step + n) % n]; ui.carConfirm = null; ui.optKey = ''; renderOptions(); markOptions();
}
// IMPORT CODE: a pasted SGV2 code (server: vehicleshare.decode) -> that car, every word applied to its slot
const IMPORT_ERR = { too_big: 'That is far too long for a vehicle share code (they are a few hundred characters). Copy just the code, starting at SGV2-.', share_empty: 'Paste a code first.', share_not_code: 'That is not a vehicle share code: it starts with SGV2-.', share_checksum: 'The code is damaged or cut off (checksum failed). Copy it again in full.',
  share_outfit_code: 'That is an outfit code, not a vehicle code.', share_version: 'Unknown code version.', share_too_long: 'That text is too long for a share code.',
  share_base_changed: 'The code was written against a base build this version does not have.', share_unknown_model: 'The code names a car Save Garage does not know.',
  car_not_in_models: 'is not in your imported models.', share_bad_code: 'The code could not be read.' };
let IMPORTED = null; // { car, code, words, names, plate }: the last imported build (the dev word list)
// FIND (Ctrl+K, or / with no part selected): every slot and option of the car; Enter jumps there (the option previewed)
let FINDIDX = null;
function findIndex() {
  if (FINDIDX) return FINDIDX; FINDIDX = []; const seen = new Set();
  for (const [t, secs] of SECTIONS.entries()) for (const [title, pid, ss] of secs) for (const s of ss) {
    if (seen.has(s.id)) continue; seen.add(s.id); const where = `${TABS[t][0]} \u00b7 ${title}`, sn = slotName(s);
    FINDIDX.push({ pid, s, i: null, name: sn, where, text: `${sn} ${title}`.toLowerCase() });
    s.options.forEach((o, i) => FINDIDX.push({ pid, s, i, name: optName(o, i), where: `${where} \u00b7 ${sn}`, w: o.w, text: `${optName(o, i)} ${sn} ${o.w} ${o.label}`.toLowerCase() }));
  }
  return FINDIDX;
}
function openFind(on) {
  ui.mode = on ? 'find' : null; ui.findAt = 0; ui.find = []; clearSearch(); ui.optKey = '';
  for (const a of ['import', 'cars']) $('#top [data-act=' + a + ']').classList.remove('on');
  renderUI(); if (on) { el.search.disabled = false; el.search.placeholder = 'FIND A SLOT OR OPTION'; el.search.focus(); } else el.search.placeholder = 'SEARCH  /';
}
function renderFind() {
  el.colhead.hidden = true; el.search.disabled = false; el.optSlot.textContent = 'FIND';
  const key = 'find|' + ui.q; if (key === ui.optKey) return; ui.optKey = key;
  const q = ui.q.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
  ui.find = words.length ? findIndex().filter((x) => words.every((w) => x.text.includes(w))).sort((a, b) => (a.i == null ? 0 : 1) - (b.i == null ? 0 : 1)).slice(0, 200) : [];
  const out = [h('div', 'empty', words.length ? `${ui.find.length === 200 ? 'FIRST 200' : ui.find.length} MATCHES \u00b7 ENTER JUMPS THERE \u00b7 ESC CLOSES` : 'Type part of a slot or option name, or a hex word. Enter jumps there; the option shows on the car.')];
  ui.find.forEach((x, k) => {
    const r = h('div', 'row opt'); r.dataset.f = k; r.title = x.where;
    r.append(h('span', 'mk'), h('span', 'nm', x.name), h('span', 'where', x.where), h('span', 'hx num', x.w || 'SLOT')); out.push(r);
  });
  el.opts.replaceChildren(...out);
}
function jumpFind() {
  const x = ui.find[ui.findAt]; if (!x) return;
  openFind(false); el.search.blur(); chooseSlot(x.pid, x.s);
  if (x.i != null) { ui.cursor = x.i; previewCursor(); ui.optKey = ''; renderOptions(); markOptions(); renderLegend(); }
}
// COPY MANUALLY: when the clipboard refuses (the desktop window can), the text waits in the right panel, selected.
function openCopy(c) {
  ui.mode = c ? 'copy' : null; ui.copy = c; ui.optKey = ''; renderUI();
  if (c) setTimeout(() => { const t = el.opts.querySelector('textarea'); if (t) { t.focus(); t.select(); } });
}
function renderCopy() {
  el.colhead.hidden = true; el.search.disabled = true; el.optSlot.textContent = up(ui.copy.title); el.counter.textContent = '';
  const key = 'copy|' + ui.copy.text; if (key === ui.optKey) return; ui.optKey = key;
  const ta = h('textarea', 'codebox'); ta.value = ui.copy.text; ta.readOnly = true; ta.spellcheck = false; ta.setAttribute('aria-label', ui.copy.title);
  ta.onkeydown = (e) => { if (e.key === 'Escape') openCopy(null); };
  const sel = h('button', '', 'SELECT ALL'); sel.onclick = () => { ta.focus(); ta.select(); };
  const no = h('button', '', 'CLOSE'); no.onclick = () => openCopy(null);
  const b = h('div', 'ibtns', ''); b.append(sel, no);
  el.opts.replaceChildren(h('div', 'empty warn', 'COPY MANUALLY: the clipboard refused. The text is selected below: press Ctrl+C (Cmd+C on a Mac).'), ta, b);
}
async function copyOrShow(text, title) { // -> true when copied; else the COPY MANUALLY box
  if (await copyText(text)) return true;
  openCopy({ title, text }); return false;
}
function openImport(on = ui.mode !== 'import') {
  ui.mode = on ? 'import' : null; ui.importErr = ''; ui.optKey = ''; clearSearch();
  $('#top [data-act=import]').classList.toggle('on', on); $('#top [data-act=cars]').classList.remove('on'); renderUI();
  if (on) setTimeout(() => { const t = el.opts.querySelector('textarea'); if (t) t.focus(); });
}
function renderImport() {
  el.colhead.hidden = true; el.search.disabled = true; el.optSlot.textContent = 'IMPORT CODE'; el.counter.textContent = '';
  const key = 'import|' + ui.importErr + ui.importBusy; if (key === ui.optKey) return; ui.optKey = key;
  const old = el.opts.querySelector('textarea'), ta = h('textarea', 'codebox'); ta.value = old ? old.value : ''; ta.spellcheck = false; ta.placeholder = 'PASTE AN SGV2-… CODE'; ta.setAttribute('aria-label', 'Share code');
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); importCode(ta.value); } else if (e.key === 'Escape') openImport(false); };
  const go = h('button', '', ui.importBusy ? 'READING…' : 'IMPORT'); go.onclick = () => importCode(ta.value);
  const no = h('button', '', 'CANCEL'); no.onclick = () => openImport(false);
  const out = [h('div', 'empty', 'A Save Garage vehicle share code. KyoWorks switches to its car and applies every word as the build. No save is read or changed.'), ta, h('div', 'ibtns', '')];
  out[2].append(go, no);
  if (ui.importErr) out.push(h('div', 'empty warn', ui.importErr));
  el.opts.replaceChildren(...out);
}
async function importCode(text) {
  if (ui.importBusy) return;
  if (String(text).length > 20000) { ui.importErr = IMPORT_ERR.too_big; renderOptions(); return; } // not sent: the server takes 64 KB at most
  ui.importBusy = true; ui.importErr = ''; renderOptions();
  const r = await api('api/import', { code: text }); ui.importBusy = false;
  if (!r.ok) { const m = IMPORT_ERR[r.j.error]; ui.importErr = r.j.error === 'car_not_in_models' ? `${up(r.j.detail || 'That car')} ${m}` : m || `IMPORT REFUSED: ${up(r.j.error || r.status)}`; renderOptions(); return; }
  const got = { ...r.j, code: text.trim() };
  if (got.car !== MODEL.model) { // a new page for the car: the words wait in this tab's session storage
    sessionStorage.setItem('kwImport', JSON.stringify(got)); note('LOADING ' + up(got.car)); await api('api/prefs', { car: got.car });
    const u = new URL(location.href); u.searchParams.set('car', got.car); location.replace(u); return;
  }
  return applyImport(got);
}
let WORDIDX = null; // word -> [{ pid, slot, opt }]: every slot of the car that lists the word
function wordIndex() {
  if (WORDIDX) return WORDIDX; WORDIDX = new Map();
  for (const [pid, P] of Object.entries(PD)) for (const slot of P.slots) for (const opt of slot.options) {
    if (!/^[0-9a-f]{8}$/.test(opt.w)) continue; const l = WORDIDX.get(opt.w) || []; if (!l.some((x) => x.slot === slot)) { l.push({ pid, slot, opt }); WORDIDX.set(opt.w, l); }
  }
  return WORDIDX;
}
const wordHit = (w) => { const l = wordIndex().get(w) || []; return l.find((x) => x.slot.pack) || l[0] || null; }; // the car's own slot first
function applyImport(got) { // -> a promise: done once parts from other cars (got.borrow: word -> slot id) are read back too
  for (const p of Object.values(picks)) setPick(p.pid || slotPart.get(p.slotRef), p.slotRef, null);
  const pend = [];
  for (const w of got.words) {
    const hit = wordHit(w); if (!hit) { if (got.borrow && got.borrow[w]) pend.push([got.borrow[w], w]); continue; }
    if (hit.slot.pack && hit.slot.factory === w) { setPick(hit.pid, hit.slot, null); continue; } // the factory word: stock
    setPick(hit.pid, hit.slot, hit.opt);
  }
  IMPORTED = { car: MODEL.model, code: got.code, words: got.words, names: got.names || {}, plate: got.plate };
  { const rp = RIMSLOT.rear && picks[RIMSLOT.rear.id], fp = RIMSLOT.front && picks[RIMSLOT.front.id]; // a rear rim of its own: show the rear list
    if (rp && (!fp || fp.label !== rp.label) && ui.sameRims) { ui.sameRims = false; rebuildSections(); } }
  if (got.plate && !/^BOB  RU/.test(got.plate) && got.plate.trim()) try { localStorage.setItem(plateKey(), got.plate.trim().replace(/\s+/g, ' ')); } catch (_) { /* private mode */ }
  if (ui.mode === 'import') { ui.mode = null; $('#top [data-act=import]').classList.remove('on'); }
  state = rebuild(); preview = null; dirty = true; ui.optKey = '';
  const n = got.words.length, drawn = buildWords().filter((r) => r.st === 'drawn').length;
  note(`IMPORTED ${n} WORDS · ${drawn} DRAWN${pend.length ? ` · ${pend.length} FROM OTHER CARS` : ''}`); sound.tick(); renderUI();
  return pend.length ? borrowRestore(pend) : Promise.resolve(0);
}
// the build's words (the imported list while it is this car's, else the picks and the car's factory words), each with its slot and status
function buildWords() {
  const rows = [], seen = new Set();
  const status = (w) => {
    const hit = wordHit(w);
    if (!hit) { // no slot here: a "clean" wear state is what the view shows; a word Save Garage names, or one of the car's
      if (WEAR_CLEAN.has(w)) return { w, slot: null, st: 'drawn', gen: true }; // hidden (cut) categories, is known but not drawn
      return { w, slot: null, st: wordLabel(w) || hiddenWord(w) ? 'no3d' : 'unknown', gen: true };
    }
    const p = picks[hit.slot.id], cur = p ? p.w : hit.slot.pack ? hit.slot.factory : null;
    return { w, hit, slot: hit.slot, st: cur !== w ? 'replaced' : has3d(hit.slot, hit.opt) || WEAR_CLEAN.has(w) ? 'drawn' : 'no3d' };
  };
  if (IMPORTED && IMPORTED.car === MODEL.model) for (const w of IMPORTED.words) { rows.push(status(w)); seen.add(w); }
  for (const p of Object.values(picks)) if (!seen.has(p.w)) { rows.push(status(p.w)); seen.add(p.w); }
  if (!IMPORTED || IMPORTED.car !== MODEL.model) for (const slot of PACKSLOTS) if (slot.factory && !picks[slot.id] && !seen.has(slot.factory)) { rows.push(status(slot.factory)); seen.add(slot.factory); }
  askOtherNames(rows.filter((r) => r.st === 'unknown').map((r) => r.w));
  return rows;
}
// the generic "clean" wear states (data/families/wear.json): overall, bodywork, engine, tyres, wheels, interior, exhaust
const WEAR_CLEAN = new Set(['008b11db', '0baf33d1', 'f9c270bb', '94dd81f3', '94b4b4bc', '1296d630', '1dfb7dd6']);
const hiddenWord = (w) => !!(PACK && PACK.cats.some((c) => (c.group === 'hidden' || /^cargo/.test(c.group || '')) && c.opts.some(([x]) => x === w)));
const WORD_ST = { drawn: 'DRAWN', no3d: 'NO 3D PREVIEW', unknown: 'UNKNOWN SLOT', replaced: 'REPLACED' };
// STYLE PRESETS (the CAR panel): a starting point in one click, as ordinary picks (HIST batches them: one undo step)
const PRESETS = [['DRIFT', 'Drift parts (the tyres, rims and kit words named drift), a mild drop and a little camber'],
  ['STANCE', 'As low as it goes, with the widest wheel spacing and wheels'], ['CLEAN', 'Back to stock, with medium window tints']];
const slotOfKind = (re) => { for (const [pid, P] of Object.entries(PD)) { const s = P.slots.find((x) => re.test(x.kind || '')); if (s) return [s.part || pid, s]; } return [null, null]; };
const optScore = (slot, score) => { let best = null, bv = Infinity; const sane = slot.options.filter((o) => !/extreme/i.test(o.label)); for (const o of sane.length ? sane : slot.options) { const v = score(rebuild({ slot, opt: o })); if (v < bv) { bv = v; best = o; } } return best; }; // not the game's "(extreme)" steps
function applyPreset(name) {
  const set = (pid, sl, o) => { if (pid && sl && o) setPick(pid, sl, o); }, ride = (st) => st.ride.front + st.ride.rear;
  const [rp, rs] = slotOfKind(/^susp$/), [sp, ss] = slotOfKind(/^wheel_spacing$/), [wp, ws] = slotOfKind(/^wheel_width$/), [cp, cs] = slotOfKind(/^wheel_camber$/);
  for (const p of Object.values(picks)) setPick(p.pid || slotPart.get(p.slotRef), p.slotRef, null); // a starting point: from stock
  if (name === 'CLEAN') {
    const [tp, ts] = slotOfKind(/^window_tints?$/); if (ts) { const o = [...ts.options].sort((a, b) => num(a.label) - num(b.label)); set(tp, ts, o[o.length >> 1]); }
  } else if (name === 'STANCE') {
    if (rs) set(rp, rs, optScore(rs, ride));
    if (ss) set(sp, ss, optScore(ss, (st) => -(spacingOf(st, 'front') + spacingOf(st, 'rear'))));
    if (ws) set(wp, ws, optScore(ws, (st) => -(st.width.front + st.width.rear)));
  } else if (name === 'DRIFT') {
    for (const sl of new Set(Object.values(PD).flatMap((P) => P.slots))) {
      if (sl.livOnly || /respray|textile|finish|indtint|colou?r/i.test((sl.kind || '') + ' ' + sl.label)) continue;
      const o = sl.options.find((x) => /\bdrift(?!er)/i.test(x.label) && !/#[0-9a-f]{6}\b/i.test(x.label)); if (o) set(sl.part || slotPart.get(sl), sl, o);
    }
    if (rs) { const s0 = ride(STOCK), low = ride(rebuild({ slot: rs, opt: optScore(rs, ride) })), want = s0 + (low - s0) / 2; set(rp, rs, optScore(rs, (st) => Math.abs(ride(st) - want))); }
    if (cs) set(cp, cs, cs.options.reduce((a, o) => (Math.abs(num(o.label) + 2) < Math.abs(num(a.label) + 2) ? o : a)));
  }
  state = rebuild(); preview = null; dirty = true; sound.tick(); if (ui.part) cursorFromPick(); renderUI();
}
const OTHERNAMES = new Map(); // word -> the name another car's data gives it (a police variant's look on this car): /models/wordnames.json
const wordLabel = (w) => PACKLAB.get(w) || (IMPORTED && IMPORTED.names[w]) || OTHERNAMES.get(w) || '';
function askOtherNames(ws) { // the server builds the index once in the background: ask again until it is ready (~10 s on a full export)
  const need = ws.filter((w) => !OTHERNAMES.has(w)); if (!need.length) return;
  for (const w of need) OTHERNAMES.set(w, '');
  (async () => {
    for (let i = 0; i < 20; i++) {
      let j; try { j = await (await fetch('models/wordnames.json?w=' + need.slice(0, 500).join(','))).json(); } catch (_) { return; }
      if (j.ready) { let n = 0; for (const [w, t] of Object.entries(j.names || {})) { OTHERNAMES.set(w, t + ' (from other cars)'); n++; } if (n) { ui.optKey = ''; renderUI(); } return; }
      await new Promise((r) => setTimeout(r, 1500));
    }
  })();
}
function renderOptions() {
  if (ui.mode === 'cars') return renderCars();
  if (ui.mode === 'import') { showFilters([]); return renderImport(); }
  if (ui.mode === 'copy') { showFilters([]); return renderCopy(); }
  if (ui.mode === 'find') { showFilters([]); return renderFind(); }
  el.colhead.hidden = !ui.part;
  if (!ui.part) { // nothing selected: the car and its build
    showFilters([]);
    let spec; const rows = Object.values(picks), key = '-' + rows.map((p) => p.w).join(',') + dev + (exported ? exported.code + exported.stale + exported.copied : '') + '|' + ui.plateErr + '|' + BUILDS.v + JSON.stringify(spec = specRows()); if (ui.optKey === key) return; ui.optKey = key; ui.rows = [];
    el.optSlot.textContent = 'CAR'; el.counter.textContent = ''; el.search.disabled = true;
    const kv = (k, v, cls = '') => { const r = h('div', 'kv'); r.append(h('span', 'k', k), h('span', 'v ' + cls, v)); return r; };
    const sec = (t, n) => { const e = h('div', 'sec'); e.append(h('span', '', t), h('span', 'num', n)); return e; };
    const out = [kv('NAME', up(MODEL.title || MODEL.model)), kv('MODEL', MODEL.model, 'num'), plateRow()];
    if (ui.plateErr) out.push(h('div', 'empty warn', ui.plateErr));
    out.push(sec('BUILD', `${rows.length}`));
    for (const p of rows) {
      const r = h('div', 'row bld chg'); r.title = p.slotRef ? slotName(p.slotRef) : p.slot;
      r.append(h('span', 'mk'), h('span', 'pt', p.part), h('span', 'nm', pickName(p)), h('span', 'hx num', p.w));
      if (p.slotRef && p.pid) r.onclick = () => { sound.ensure(); chooseSlot(p.pid, p.slotRef); };
      out.push(r);
    }
    if (!rows.length) out.push(h('div', 'empty', 'Stock: no changes. Select a part on the car or a slot on the left.'));
    out.push(sec('WHEELS', 'FRONT / REAR')); // the build's tyres, rims and stance in real-world sizes (as drawn)
    for (const [k, f, r] of spec) { const x = kv(k, f === r ? f : `${f} / ${r}`, 'num'); x.title = k === 'TYRE' ? 'Width/aspect R rim, from the drawn tyre: the game\'s geometry, not the real car\'s' : k === 'OFFSET' ? 'The rim\'s own offset against stock' : ''; out.push(x); }
    { out.push(sec('STYLE PRESETS', '')); const b = h('div', 'ibtns'); for (const [n, t] of PRESETS) { const x = h('button', '', n); x.title = t + '. Ordinary picks: Ctrl+Z undoes it'; x.dataset.preset = n; x.onclick = () => { sound.ensure(); applyPreset(n); }; b.append(x); } out.push(b); }
    out.push(sec('SHARE CODE', exported ? `${exported.code.length}` : ''));
    if (exported) {
      const c = h('div', 'code num', exported.code); c.title = 'Save Garage SGV2 vehicle share code'; out.push(c);
      if (exported.copied === false) { const b = h('div', 'ibtns', ''), m = h('button', '', 'COPY MANUALLY'); m.onclick = () => openCopy({ title: 'Share code', text: exported.code }); b.append(m); out.push(b); }
      out.push(kv('FOR', up(exported.label)), kv('WORDS', `${exported.words}`, 'num'), kv('SAVE GARAGE IMPORT', exported.importCheck === 'ok' ? 'OK' : up(exported.importCheck.code), 'num'));
      if (exported.plate) out.push(kv('PLATE', exported.plate, 'num'));
      const how = exported.copied ? 'Copied.' : exported.copied === false ? 'Not copied (the clipboard refused): select the code above.' : 'Copying\u2026';
      out.push(h('div', 'empty', exported.stale ? 'The build changed since this code. Press X for a new one.' : `${how} Untested in the game: paste it into Save Garage\u2019s Add car / Import.`));
    } else out.push(h('div', 'empty', 'X or EXPORT CODE: the build as a Save Garage share code, copied to the clipboard.'));
    out.push(...savedBuildRows(sec));
    el.opts.replaceChildren(...out); return;
  }
  syncBorrow(curSlot());
  const key = `${ui.part}|${ui.slot}|${ui.q}|${dev}|${JSON.stringify(FLT.opt)}|${FLT.rimView}|${FAV.rims.length}|${ddOpen}|${TESTED.v}|${BORROW.on}|${BORROW.v}`; if (key === ui.optKey) return; ui.optKey = key;
  const slot = curSlot(); el.search.disabled = false; el.optSlot.textContent = slotNames(ui.part)[ui.slot];
  ui.rows = optRows(); showFilters(optFilters(slot));
  const hues = slot._hue && FLT.rimView !== 'recent' ? slot._hue : null, hueN = {}; if (hues) for (const i of ui.rows) if (i >= 0) { const g = hues.get(slot.options[i]) || 'OTHER'; hueN[g] = (hueN[g] || 0) + 1; }
  let hueAt = null; const rimStar = isRims(slot);
  const out = [];
  if (ui.part.startsWith('wheel')) out.push(h('div', 'readout num')); // rim size, width and offset in real units (markOptions fills it)
  const fams = {}; if (slot.grouped) for (const i of ui.rows) if (i >= 0) fams[slot.options[i].family] = (fams[slot.options[i].family] || 0) + 1;
  let fam = null;
  for (const i of ui.rows) {
    const o = i >= 0 ? slot.options[i] : null;
    if (slot.grouped && o && o.family !== fam && FLT.rimView !== 'recent') { fam = o.family; const sec = h('div', 'sec'); sec.append(h('span', '', fam), h('span', 'num', String(fams[fam]))); out.push(sec); }
    if (hues && o && (hues.get(o) || 'OTHER') !== hueAt) { hueAt = hues.get(o) || 'OTHER'; const sec = h('div', 'sec'); sec.append(h('span', '', hueAt), h('span', 'num', String(hueN[hueAt]))); out.push(sec); }
    const r = h('div', 'row opt'); r.dataset.i = i;
    const nm = h('span', 'nm fx'); nm.append(h('span', 'tx', o ? optName(o, i) : 'STOCK')); // the name shortens (…), its tags stay whole
    if (hues && o && slot._hex.get(o) != null) { const sw = h('span', 'sw'); sw.style.background = '#' + slot._hex.get(o).toString(16).padStart(6, '0'); nm.prepend(sw); }
    if (dev && o) nm.append(h('span', 'dv', `  ${o.internal || ''}${o.tested ? '  tested' : slot.cut ? '  cut' : slot.untested ? '  untested' : ''}`));
    const tz = testedOf(slot, o); if (tz) { const t = h('span', 'tag tested', 'TESTED'); t.title = `Tested on Xbox${tz.date ? ' ' + tz.date : ''}${tz.note ? ': ' + tz.note : ''}`; nm.append(t); }
    if (o && o.borrowed) { const t = h('span', 'tag', 'EXPERIMENTAL'); t.title = 'A part of another vehicle: it may not fit or show on this car in the game'; nm.append(t); }
    if (borrowedOpt(o)) { const t = h('span', 'tag warn', 'MAY NOT FIT'); t.title = `A part of the ${o.other.name} (experimental): it may not fit / may not show in game`; nm.append(t); }
    if (o && !has3d(slot, o)) { if (borrowedOpt(o)) { nm.append(h('span', 'tag', 'NO MOUNT HERE')); r.title = 'This car has none of the mount bones the part goes on: exported like any pick, nothing shows in the preview'; } else { nm.append(h('span', 'tag', 'NO 3D PREVIEW')); r.title = 'Picked and exported like any option; nothing on the 3D car shows it'; } }
    r.append(h('span', 'mk'), h('span', 'ix num', o ? String(i + 1).padStart(3, '0') : '000'), nm);
    if (rimStar && o) { const on = FAV.rims.includes(o.w), st = h('span', 'star' + (on ? ' on' : ''), on ? '\u2605' : '\u2606'); st.title = 'Favourite rim'; st.dataset.rstar = o.w; r.append(st); }
    r.append(h('span', 'hx num', o ? o.w : '—'));
    out.push(r);
  }
  el.opts.replaceChildren(...out);
  if (!ui.rows.length) el.opts.append(h('div', 'empty', FLT.rimView === 'fav' && rimStar ? 'No favourite rims yet: click the star on a row.' : FLT.rimView === 'recent' && rimStar ? 'No recent rims yet.' : 'No option matches these filters.'));
}
function markOptions() {
  if (ui.mode === 'import' || ui.mode === 'copy') return;
  if (ui.mode === 'find') { for (const r of el.opts.children) if (r.dataset.f != null) r.classList.toggle('cur', +r.dataset.f === ui.findAt); el.counter.textContent = ui.find.length ? `${ui.findAt + 1} / ${ui.find.length}` : ''; const c = el.opts.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'nearest' }); return; }
  if (ui.mode === 'cars') {
    for (const r of el.opts.children) if (r.dataset.c != null) r.classList.toggle('cur', +r.dataset.c === ui.carAt);
    el.counter.textContent = `${ui.rows.indexOf(ui.carAt) + 1} / ${ui.rows.length}`;
    const c = el.opts.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'nearest' }); return;
  }
  if (!ui.part) { renderOptions(); return; }
  const slot = curSlot(), p = picks[slot.id], ap = p ? slot.options.findIndex((o) => o.w === p.w) : -1;
  for (const r of el.opts.children) {
    if (r.dataset.i == null) continue; const i = +r.dataset.i;
    r.classList.toggle('cur', i === ui.cursor); r.classList.toggle('applied', i === ap); r.classList.toggle('chg', i === ap && i >= 0);
  }
  el.counter.textContent = `${ui.cursor + 1} / ${slot.options.length}`;
  const ro = el.opts.querySelector('.readout');
  if (ro) { const s = viewState(); ro.replaceChildren(...AXLES.map((a) => { const d = wheelReadout(s, a), r = h('div', 'kv');
    r.append(h('span', 'k', a.toUpperCase()), h('span', 'v', `RIM ${d.rimIn ? d.rimIn.toFixed(1) + ' IN' : '—'}  ·  WIDTH ${lenU(d.widthCm, false)}  ·  OFFSET ${lenU(d.offCm, true)}`));
    r.title = 'RIM: diameter. WIDTH: the tyre tread. OFFSET: how far the wheel sits out (+) or in (−) from stock, per side: wheel spacing (spacing + spacing2) and the rim\'s own offset'; return r; })); }
  const c = el.opts.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'nearest' });
}
el.opts.addEventListener('mouseover', (e) => { // hover = preview on the car
  const r = e.target.closest('.opt'); if (!r || !ui.part || drag || ui.mode) return;
  const i = +r.dataset.i; if (i !== ui.hoverOpt) { ui.hoverOpt = i; previewIndex(i); renderLegend(); }
});
el.opts.addEventListener('mouseleave', () => { if (ui.hoverOpt == null) return; ui.hoverOpt = null; if (ui.part) previewCursor(); renderLegend(); });
el.opts.addEventListener('click', (e) => {
  const st = e.target.closest('.star');
  if (st && st.dataset.star) { toggleFav('cars', st.dataset.star); refreshList(); return; }
  if (st && st.dataset.rstar) { toggleFav('rims', st.dataset.rstar); refreshList(); return; }
  const fr = e.target.closest('[data-f]'); if (fr && ui.mode === 'find') { ui.findAt = +fr.dataset.f; jumpFind(); return; }
  const r = e.target.closest('.opt'); if (r && ui.mode === 'cars') { ui.carAt = +r.dataset.c; markOptions(); switchCar(CARS[ui.carAt].model); return; }
  if (!r || !ui.part) return; sound.ensure(); ui.cursor = +r.dataset.i; applyCursor(); });
el.search.addEventListener('input', () => { ui.q = el.search.value; if (ui.mode === 'find') { ui.findAt = 0; renderOptions(); markOptions(); return; } if (ui.mode === 'cars') { ui.carConfirm = null; renderOptions(); if (!ui.rows.includes(ui.carAt)) ui.carAt = ui.rows[0] ?? -1; } else renderOptions(); markOptions(); });
function clearSearch() { ui.q = ''; el.search.value = ''; }

// viewport legend: where you are, what is previewed or dragged, what is under the pointer
function renderLegend() {
  el.crumb.replaceChildren(h('b', '', ui.part ? TITLES[ui.part] : 'OVERVIEW'));
  if (ui.part) el.crumb.append(h('span', 'sep', '/'), h('span', '', slotNames(ui.part)[ui.slot]));
  el.info.replaceChildren();
  if (ui.dragText) el.info.append(h('span', 'lbl', 'SET'), h('span', 'v num', ui.dragText[0] + (dev ? '   ' + ui.dragText[1] : '')));
  else if (ui.part && preview) {
    const i = ui.hoverOpt ?? ui.cursor, slot = curSlot();
    el.info.append(h('span', 'lbl', 'PREVIEW'), h('span', 'v', i >= 0 ? optName(slot.options[i], i) : 'STOCK'));
    if (i >= 0 && borrowedOpt(slot.options[i])) el.info.append(h('span', 'tag warn', borrowNote(slot.options[i])));
  } else if (ui.part && !ui.dragText) { const p = picks[curSlot().id]; if (p && borrowedOpt(p.optRef)) el.info.append(h('span', 'lbl', 'APPLIED'), h('span', 'tag warn', borrowNote(p.optRef))); }
  el.hoverInfo.replaceChildren();
  if (ui.hover && ui.hover !== ui.part) el.hoverInfo.append(h('span', 'lbl', 'HOVER'), h('span', '', `${TITLES[ui.hover]}  ·  ${PD[ui.hover].slots.length} SLOTS`));
}

// bottom strip: build log (newest first) or the current build
function renderWords() {
  const rows = buildWords();
  el.thead.innerHTML = '<tr><th>#</th><th></th><th>STATUS</th><th>SLOT</th><th>PACK LABEL</th><th>HEX</th></tr>';
  el.tbody.replaceChildren(...rows.map((r, i) => {
    const tr = h('tr', 'w-' + r.st), sl = r.slot ? `${TITLES[r.hit.pid] || up(r.hit.pid)} / ${slotName(r.slot)}` : '—';
    tr.append(h('td', 'num t', String(i + 1)), h('td', 'num mk', r.st === 'drawn' ? '+' : r.st === 'unknown' ? '?' : '·'), h('td', '', WORD_ST[r.st]), h('td', '', sl), h('td', 'o', wordLabel(r.w) || (r.hit ? shortLabel(r.hit.opt.label) : '')), h('td', 'num hx', r.w)); return tr;
  }));
  if (!rows.length) { const tr = h('tr'), td = h('td', 'empty', 'No words'); td.colSpan = 6; tr.append(td); el.tbody.append(tr); }
  return rows;
}
function renderLog() {
  const wb = el.btabs.querySelector('[data-t=words]'); wb.hidden = !dev; if (!dev && ui.btab === 'words') ui.btab = 'log';
  if (ui.btab === 'words') { for (const b of el.btabs.querySelectorAll('button')) b.classList.toggle('on', b.dataset.t === 'words'); wb.querySelector('.num').textContent = renderWords().length; return; }
  el.thead.innerHTML = '<tr><th>TIME</th><th></th><th>PART</th><th>SLOT</th><th>OPTION</th><th>HEX</th></tr>';
  const build = ui.btab === 'build', rows = Object.values(picks);
  for (const b of el.btabs.querySelectorAll('button')) b.classList.toggle('on', b.dataset.t === ui.btab);
  el.btabs.querySelector('[data-t=build] .num').textContent = rows.length;
  el.btabs.querySelector('[data-t=log] .num').textContent = buildLog.length;
  const data = build ? rows.map((p) => [p.t, '+', p.part, p.slotRef ? slotName(p.slotRef) : up(p.slot), pickName(p), p.w, 'up'])
    : buildLog.slice(-200).reverse().map((e) => [e.t, e.set ? '+' : '−', e.part, e.slot, e.opt, e.w, e.set ? 'up' : 'down']);
  const fresh = build ? 0 : Math.min(data.length, buildLog.length - ui.logSeen); if (!build) ui.logSeen = buildLog.length; // new rows slide in
  el.tbody.replaceChildren(...data.map(([t, m, part, slot, opt, w, c], i) => {
    const tr = h('tr', i < fresh ? 'new' : ''); if (i < fresh) tr.style.setProperty('--d', `${i * 40}ms`); tr.append(h('td', 'num t', t), h('td', 'num mk ' + c, m), h('td', '', part), h('td', '', slot), h('td', 'o ' + c, opt), h('td', 'num hx', w)); return tr;
  }));
  if (!data.length) { const tr = h('tr'), td = h('td', 'empty', build ? 'Stock: no changes' : 'No changes yet. Hover an option to preview it, click to apply.'); td.colSpan = 6; tr.append(td); el.tbody.append(tr); }
}
for (const b of el.btabs.querySelectorAll('button')) b.onclick = () => { ui.btab = b.dataset.t; renderLog(); };
function renderKeys() { // the rest still work: Q/E part, 1-4 tab, V set before, R reset, C copy, M sound, F fps, D dev
  const set = ui.part ? [['↑↓', 'OPTION'], ['←→', 'SLOT'], ['ENTER', 'APPLY'], ['/', 'SEARCH'], ['ESC', 'BACK']]
    : [['CLICK', 'PART'], ['Q/E', 'NEXT PART'], ['1-5', 'TAB'], ['B', 'BEFORE/AFTER'], ['?', 'HELP']];
  if (ui.part && (ui.part.startsWith('wheel') || ui.part === 'body')) set.splice(1, 1, ['DRAG', ui.part === 'body' ? 'RIDE HEIGHT' : 'CAMBER/SPACING']);
  if (ui.part && curSlot().wsec) set.splice(2, 0, ['W', ui.rimWheel === 'wheel_lr' ? 'FRONT WHEEL' : 'REAR WHEEL']);
  el.keys.replaceChildren(...set.flatMap(([k, t]) => [h('kbd', '', k), h('span', '', t)]));
}
for (const b of document.querySelectorAll('#top [data-act]')) b.onclick = () => {
  sound.ensure(); ({ stage: () => setStage(STAGE.mode === 'studio' ? 'dark' : 'studio'), import: () => openImport(), cars: () => { if (ui.mode === 'import') $('#top [data-act=import]').classList.remove('on'); openCars(); }, split: () => toggleSplit(), before: setBefore, reset: resetAll, undo: () => histGo(-1), redo: () => histGo(1), photo: () => photoMode(true), units: toggleUnits, help: () => openHelp(true), copy: copyBuild, export: exportCode, models: changeModels, quit: quitApp, browser: () => fetch('api/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ car: MODEL && MODEL.model }) }) })[b.dataset.act]();
};
function renderUI() { renderTabs(); renderSlots(); renderOptions(); markOptions(); renderLegend(); renderLog(); renderKeys(); renderTop(); }

function setHover(id) {
  if (PHOTO.on) id = null; // photo mode: no outline on the car
  if (id === ui.hover) return;
  setOutline(ui.hover, false);
  ui.hover = id;
  if (id) { setOutline(id, true); if (id !== ui.part) sound.hover(); }
  canvas.style.cursor = id ? 'pointer' : '';
  renderLegend();
}
function focusPart(id, instant = false, noSwoop = false) {
  tourStep(1); if (tour.at === 0) { tourStep(0); tourStep(1); } // a part before CAR: steps 1 and 2 at once
  if (ui.mode) { ui.mode = null; $('#top [data-act=cars]').classList.remove('on'); }
  ui.part = id; ui.slot = 0; ui.dragText = null; ui.hoverOpt = null; preview = null; dirty = true; ui.tab = Math.max(0, tabOf(id));
  clearSearch(); cursorFromPick();
  sound.click(); if (!noSwoop) swoopTo(id, instant); renderUI();
}
function unfocus() {
  if (!ui.part) return;
  ui.part = null; preview = null; dirty = true; ui.dragText = null; ui.hoverOpt = null; clearSearch();
  swoopTo('overview'); renderUI();
}
function cycleCategory(step) {
  const order = ORDER.filter((id) => parts[id]), i = ui.part ? order.indexOf(ui.part) : (step > 0 ? -1 : 0);
  focusPart(order[(i + step + order.length) % order.length]);
}
const curSlot = () => PD[ui.part].slots[ui.slot];
function cursorFromPick() {
  const slot = curSlot(), p = picks[slot.id];
  ui.cursor = p ? slot.options.findIndex((o) => o.w === p.w) : -1;
  prefetchPanel(slot); prefetchAround(slot, Math.max(0, ui.cursor));
}
function moveCursor(step) { // through the listed rows (the search filters them)
  const rows = ui.rows, n = rows.length; if (!n) return;
  const at = rows.indexOf(ui.cursor), k = at < 0 ? (step > 0 ? 0 : n - 1) : (at + step + n) % n;
  ui.cursor = rows[k]; ui.hoverOpt = null;
  sound.tick(); previewCursor(); markOptions(); renderLegend();
}
function moveSlot(step) {
  const n = PD[ui.part].slots.length; ui.slot = (ui.slot + step + n) % n; clearSearch(); cursorFromPick();
  preview = null; ui.hoverOpt = null; dirty = true; sound.tick(); renderUI();
}
function previewIndex(i) { // the car as it would look with option i (-1: stock) in this slot
  const slot = curSlot(), applied = picks[slot.id];
  if (i < 0) {
    if (!applied) preview = null;
    else { delete picks[slot.id]; preview = rebuild(); picks[slot.id] = applied; }
  } else { const opt = slot.options[i]; preview = applied && applied.w === opt.w ? null : rebuild({ slot, opt }); }
  prefetchAround(slot, Math.max(0, i)); dirty = true;
}
const previewCursor = () => previewIndex(ui.cursor);
function applyCursor() {
  const slot = curSlot();
  setPick(ui.part, slot, ui.cursor < 0 ? null : slot.options[ui.cursor]);
  if (slot.wsec === 'RIMS' && slot.axle === 'front' && ui.sameRims && RIMSLOT.rear) { // the rear list's rim of the same name
    const o = ui.cursor < 0 ? null : slot.options[ui.cursor], r = o && (RIMSLOT.rear.options.find((x) => x.w === o.w) || RIMSLOT.rear.options.find((x) => x.label === o.label));
    setPick('wheel_lr', RIMSLOT.rear, r || null);
  }
  state = rebuild(); preview = null; dirty = true; sound.chime(); startSweep(); renderUI();
}

// ---------------------------------------------------------------- drags: wheel camber/spacing, body ride height
function valuesFor(partId, kinds) { // the values a drag can snap to, in the game's units (camber rad, spacing m, ride m)
  const out = new Map([['0', { v: 0, opt: null, slot: null }]]), axle = /_(l|r)r$/.test(partId) ? 'rear' : 'front';
  for (const kind of kinds) {
    const slot = PD[partId].slots.find((s) => s.kind === kind); if (!slot) continue;
    const pr = kind.startsWith('wheel_camber') ? 'camber' : kind.startsWith('wheel_spacing') ? 'spacing' : null;
    for (const o of slot.options) {
      const v = pr ? fitValue(kind, o, pr, axle) : rideOf(o.label), key = v.toFixed(4); // the first option of a value wins (+1 before +2, +3)
      if (!out.has(key) || out.get(key).opt == null) out.set(key, { v, opt: o, slot });
    }
  }
  return [...out.values()].sort((a, b) => a.v - b.v);
}
const RIM_FLANGE = 0.0175; // m: a rim's flange stands this far above its bead seat
function wheelReadout(s, a) { // the drawn wheel in real units: rim diameter (in), tyre width (cm), rim offset (cm); game numbers, as fitRecords
  const d = axleDims(a), width = Math.max(0.02, (s.widthAbs[a] ?? d.w0) + s.width[a]);
  let rs = s.rimRatio[a] != null ? s.rimRatio[a] / (RIMFAC[a] || 0.7) : 1;
  if (d.rim0) rs = Math.min(Math.max(0.05, (rs + s.rimDelta[a] * d.r0 / d.rim0) * s.rimScale[a]), 0.98 * d.r0 / d.rim0);
  return { rimIn: d.rim0 ? (2 * d.rim0 * rs - 2 * RIM_FLANGE) / 0.0254 : null, widthCm: width * 100, offCm: s.rimOffset[a] * 100 }; // rimIn: the bead seat, as a rim size is named (the mesh is lip to lip)
}
function wheelSpec(s, a) { // the drawn wheel as a tyre shop writes it: 245/40 R18, 18 x 8.5J, offset vs stock, camber, drop
  const d = axleDims(a), r = wheelReadout(s, a), rad = Math.max(0.05, (s.radiusAbs[a] ?? d.r0) + s.radius[a]), wMm = Math.round(r.widthCm * 2) * 5;
  const w = wheels.find((q) => (q.front ? 'front' : 'rear') === a), rimIn = r.rimIn ? Math.round(r.rimIn) : null;
  const side = rimIn ? rad - rimIn * 0.0254 / 2 : null, asp = side ? Math.min(90, Math.max(20, Math.round(side * 1000 / wMm * 20) * 5)) : null;
  const rimW = w && w.rimW0 ? Math.max(4, Math.round(((w.rimW0 * r.widthCm / 100 / w.w0) / 0.0254 - 1) * 2) / 2) : null; // the mesh's lip to lip, less an inch: the J width
  return { tyre: rimIn ? `${wMm}/${asp} R${rimIn}` : `${wMm} MM`, rim: rimIn ? `${rimIn} × ${rimW != null ? rimW.toFixed(1) + 'J' : '—'}` : '—',
    off: Math.round(r.offCm * 10), camber: s.camber[a] * 180 / Math.PI, drop: -s.ride[a] * 100, spacing: spacingOf(s, a) * 100 };
}
const dropU = (cm) => (Math.abs(cm) < 0.05 ? 'STOCK' : (cm > 0 ? 'DROP ' : 'RAISE ') + lenU(Math.abs(cm), false));
const offU = (mm) => (mm ? (mm > 0 ? '+' : '−') + Math.abs(mm) + ' MM' : 'STOCK');
function specRows() { // the CAR panel's WHEELS rows: [label, front, rear] for the build as drawn
  const s = viewState(), f = wheelSpec(s, 'front'), r = wheelSpec(s, 'rear'), deg = (v) => fmtU(v, 1, '°');
  return [['TYRE', f.tyre, r.tyre], ['RIM', f.rim, r.rim], ['OFFSET', offU(f.off), offU(r.off)], ['CAMBER', deg(f.camber), deg(r.camber)],
    ['SPACING', lenU(f.spacing, true), lenU(r.spacing, true)], ['RIDE', dropU(f.drop), dropU(r.drop)],
    ...[[`${lenU(MODEL.length * 100, false, 0)} × ${lenU(MODEL.width * 100, false, 0)} × ${lenU(MODEL.height * 100, false, 0)}`]].map(([v]) => ['L × W × H', v, v])];
}
const fitText = (cam, sp) => `CAMBER ${fmtU(cam * 180 / Math.PI, 2, '°')}  SPACING ${lenU(sp * 100, true)}`;
const fmtU = (v, d, u) => (v > 0.00001 ? '+' : v < -0.00001 ? '−' : '') + Math.abs(v).toFixed(d) + u;
const nearest = (vals, x) => vals.reduce((a, b) => (Math.abs(b.v - x) < Math.abs(a.v - x) ? b : a));
let drag = null;
function startDrag(e) {
  const id = ui.part, isWheel = id.startsWith('wheel');
  const w = isWheel && wheels.find((q) => q.id === id), ax = w ? (w.front ? 'front' : 'rear') : null;
  const d = { id, x0: e.clientX, y0: e.clientY, moved: false, ax, w, camber: state.camber[ax], spacing: state.spacing[ax], ride: state.ride.front, key: '' };
  if (isWheel) {
    d.cv = valuesFor(id, ['wheel_camber', 'wheel_camber_' + ax]); d.sv = valuesFor(id, ['wheel_spacing', 'wheel_spacing_' + ax]);
    w.pivot.updateMatrixWorld(); const c = V3().setFromMatrixPosition(w.pivot.matrixWorld);
    const o = V3(0, 0, w.sd * 0.4).applyMatrix4(car.matrixWorld).sub(V3().applyMatrix4(car.matrixWorld)).add(c);
    const [ax0, ay0] = toScreen(c), [ax1, ay1] = toScreen(o); const l = Math.hypot(ax1 - ax0, ay1 - ay0) || 1;
    d.dir = [(ax1 - ax0) / l, (ay1 - ay0) / l];
  } else d.rv = valuesFor('body', ['susp']); // both axles
  drag = d; controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic events (selftest) */ }
}
function moveDrag(e) {
  const d = drag, dx = e.clientX - d.x0, dy = e.clientY - d.y0;
  if (!d.moved && Math.hypot(dx, dy) < 5) return; d.moved = true;
  let key;
  if (d.w) {
    // 36 px per camber step (0.03 rad), 44 px per visible spacing step (0.5 cm)
    const c = nearest(d.cv, d.camber - dy * 0.03 / 36), s = nearest(d.sv, d.spacing + (dx * d.dir[0] + dy * d.dir[1]) * 0.005 / 22);
    state.camber[d.ax] = c.v; state.spacing[d.ax] = s.v; d.c = c; d.s = s; key = c.v + '/' + s.v;
    ui.dragText = [fitText(c.v, s.v), [c.opt && c.opt.w, s.opt && s.opt.w].filter(Boolean).join('  ') || 'stock (no word)']; // [1]: dev mode only
  } else {
    const r = nearest(d.rv, d.ride - dy / 260); state.ride.front = state.ride.rear = r.v; d.r = r; key = String(r.v);
    ui.dragText = [`RIDE ${r.opt ? rideU(r.v) : 'STOCK'}`, r.opt ? `${r.opt.w}  handling susp` : 'stock (no word)'];
  }
  if (key !== d.key) { if (d.key) sound.tick(); d.key = key; dirty = true; renderUI(); }
}
function endDrag() {
  const d = drag; drag = null; controls.enabled = true;
  if (!d.moved) return false;
  const put = (e, kinds) => { // one pick per axis: the slot that has the value; the other slots of that axis back to stock
    for (const k of kinds) { const p = picks[`fitment/${k}`]; if (p && !(e && e.opt && e.slot === p.slotRef)) setPick(d.id, p.slotRef, null); }
    if (e && e.opt) setPick(d.id, e.slot, e.opt);
  };
  if (d.w) { put(d.c, ['wheel_camber', 'wheel_camber_' + d.ax]); put(d.s, ['wheel_spacing', 'wheel_spacing_' + d.ax]); }
  else { // both axles: the per-axle ride slots go back to stock
    for (const k of ['susp', 'suspFront', 'suspRear']) { const p = picks[`handling/${k}`]; if (p && !(d.r && d.r.opt && d.r.slot === p.slotRef)) setPick('body', p.slotRef, null); }
    if (d.r && d.r.opt) setPick('body', d.r.slot, d.r.opt);
  }
  state = rebuild(); dirty = true; sound.chime(); cursorFromPick(); renderUI();
  setTimeout(() => { if (!drag) { ui.dragText = null; renderLegend(); } }, 1200);
  return true;
}

// ---------------------------------------------------------------- pointer, keys
const raycaster = new THREE.Raycaster(); const ndc = new THREE.Vector2();
let pointerDirty = false, pointerIn = false, downAt = null;
canvas.addEventListener('pointermove', (e) => {
  ndc.set(((e.clientX - cv.left) / canvas.clientWidth) * 2 - 1, -((e.clientY - cv.top) / canvas.clientHeight) * 2 + 1); pointerDirty = true; pointerIn = true;
  if (drag) moveDrag(e);
});
canvas.addEventListener('pointerleave', () => { pointerIn = false; setHover(null); });
canvas.addEventListener('pointerdown', (e) => {
  sound.ensure(); downAt = [e.clientX, e.clientY];
  if (ui.part && ui.hover === ui.part && (ui.part.startsWith('wheel') || ui.part === 'body') && !tween) startDrag(e);
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && endDrag()) { downAt = null; return; }
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) { downAt = null; return; }
  downAt = null;
  if (ui.hover && ui.hover !== ui.part) focusPart(ui.hover);
  else if (!ui.hover && ui.part) unfocus();
});
function pick() {
  if (!pointerDirty || !pointerIn || tween || drag) return; pointerDirty = false;
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(pickables, false).find((h) => h.object.visible && h.object.parent.visible);
  setHover(hit ? hit.object.userData.part : null);
}
addEventListener('keydown', (e) => {
  if (ddOpen && e.key === 'Escape') { ddOpen = null; refreshList(); e.preventDefault(); return; }
  if (!$('#help').hidden) { if (e.key === 'Escape' || e.key === '?') { openHelp(false); e.preventDefault(); } return; }
  if (PHOTO.on) { // photo mode has the keys: Enter saves, S the spec card, Esc or P leaves
    if (e.key === 'Enter') { savePhoto(); e.preventDefault(); } else if (e.key === 's' || e.key === 'S') togglePhotoCard(); else if (e.key === 'v' || e.key === 'V') recordClip(); else if (e.key === 'n' || e.key === 'N') setNight(!STAGE.night);
    else if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') photoMode(false);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openFind(ui.mode !== 'find'); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { // text fields keep their own undo
    e.preventDefault(); histGo(e.key.toLowerCase() === 'y' || e.shiftKey ? 1 : -1); return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target !== el.search)) return; // text fields keep their keys
  const k = e.key, typing = e.target === el.search;
  if (typing && !['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(k)) return; // letters go to the search box
  if (e.target instanceof HTMLButtonElement && (k === 'Enter' || k === ' ')) return;
  sound.ensure();
  if (ui.mode === 'find') { // the global search has the keys while it is open
    if (k === 'ArrowUp' || k === 'ArrowDown') { const n = ui.find.length; if (n) ui.findAt = (ui.findAt + (k === 'ArrowUp' ? -1 : 1) + n) % n; markOptions(); e.preventDefault(); }
    else if (k === 'Enter') { jumpFind(); e.preventDefault(); }
    else if (k === 'Escape') { openFind(false); el.search.blur(); }
    return;
  }
  if (ui.mode === 'cars') { // the car list has the keys while it is open
    if (k === 'ArrowUp' || k === 'ArrowDown') { moveCar(k === 'ArrowUp' ? -1 : 1); e.preventDefault(); }
    else if (k === 'Enter') { if (ui.carAt >= 0) switchCar(CARS[ui.carAt].model); e.preventDefault(); }
    else if (k === 'Escape') { if (ui.carConfirm) { ui.carConfirm = null; ui.optKey = ''; renderOptions(); markOptions(); } else { openCars(false); el.search.blur(); } }
    return;
  }
  if (ui.part && (k === 'ArrowUp' || k === 'ArrowDown')) { moveCursor(k === 'ArrowUp' ? -1 : 1); e.preventDefault(); }
  else if (ui.part && (k === 'ArrowLeft' || k === 'ArrowRight')) { moveSlot(k === 'ArrowLeft' ? -1 : 1); e.preventDefault(); }
  else if (ui.part && k === 'Enter') { applyCursor(); e.preventDefault(); }
  else if (k === 'Escape' && ui.mode === 'import') openImport(false);
  else if (k === 'Escape' && ui.mode === 'copy') openCopy(null);
  else if (k === 'Escape') { if (typing || ui.q) { clearSearch(); el.search.blur(); renderOptions(); markOptions(); } else unfocus(); }
  else if (k === '?') { openHelp(true); e.preventDefault(); }
  else if (k === '/' && ui.part) { el.search.focus(); e.preventDefault(); }
  else if (k === '/') { openFind(true); e.preventDefault(); }
  else if (k >= '1' && k <= '5') { ui.tab = +k - 1; renderUI(); }
  else if (k === 'q' || k === 'Q') cycleCategory(-1);
  else if (k === 'e' || k === 'E') cycleCategory(1);
  else if (k === 'b' || k === 'B') toggleSplit();
  else if (k === 'v' || k === 'V') setBefore();
  else if (k === 'm' || k === 'M') toggleSound();
  else if (k === 'p' || k === 'P') photoMode(true);
  else if (k === 'n' || k === 'N') setNight(!STAGE.night);
  else if (k === 'f' || k === 'F') toggleFps();
  else if (k === 'r' || k === 'R') resetAll();
  else if (k === 'c' || k === 'C') copyBuild();
  else if (k === 'x' || k === 'X') exportCode();
  else if (k === 'i' || k === 'I') { openImport(); e.preventDefault(); }
  else if (k === 'd' || k === 'D') { dev = !dev; rebuildSections(); renderUI(); }
  else if ((k === 'w' || k === 'W') && ui.part && curSlot().wsec) { ui.rimWheel = ui.rimWheel === 'wheel_lr' ? 'wheel_lf' : 'wheel_lr'; swoopTo('rimclose'); renderKeys(); }
});
const split = { on: false, x: 0.5 };
function toggleSplit(force) {
  split.on = force ?? !split.on; $('#split').hidden = !split.on; $('#top [data-act=split]').classList.toggle('on', split.on); placeSplit(); dirty = true;
}
function placeSplit() { $('#split .bar').style.left = Math.round(split.x * canvas.clientWidth) + 'px'; }
function setBefore() { before = clone(state); dirty = true; sound.tick(); }
function toggleSound() { sound.on = !sound.on; }
let fpsOn = Q.has('fps') || BENCH;
function toggleFps() { fpsOn = !fpsOn; $('#fps').hidden = !fpsOn; }
function resetAll() { for (const p of Object.values(picks)) setPick(p.pid || slotPart.get(p.slotRef), p.slotRef, null); state = clone(STOCK); preview = null; dirty = true; if (ui.part) cursorFromPick(); renderUI(); }
function resetSlot(pid, s) { // one slot back to stock (with the front rims, the rear ones that follow them)
  setPick(pid, s, null);
  if (s.wsec === 'RIMS' && s.axle === 'front' && ui.sameRims && RIMSLOT.rear) setPick('wheel_lr', RIMSLOT.rear, null);
  state = rebuild(); preview = null; dirty = true; sound.tick(); if (ui.part) cursorFromPick(); renderUI();
}
// UNDO / REDO (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, the top bar): every change to the build's picks (apply, reset, a drag, an import)
// is one step; the setPick calls of one action are batched (a microtask) into one. Plate text and the car are not in it.
const HIST = { undo: [], redo: [], cur: [], mute: false, queued: false };
const snapPicks = () => Object.values(picks).map((p) => ({ pid: p.pid || slotPart.get(p.slotRef), slot: p.slotRef, opt: p.optRef }));
const snapKey = (sn) => sn.map((e) => e.slot.id + '=' + e.opt.w).sort().join(',');
function histNote() {
  if (HIST.mute || HIST.queued) return;
  HIST.queued = true;
  queueMicrotask(() => {
    HIST.queued = false; const now = snapPicks(); if (snapKey(now) === snapKey(HIST.cur)) return;
    HIST.undo.push(HIST.cur); if (HIST.undo.length > 200) HIST.undo.shift(); HIST.redo.length = 0; HIST.cur = now; renderTop();
  });
}
function histGo(dir) { // -1 undo, +1 redo -> false when there is nothing to go to
  const from = dir < 0 ? HIST.undo : HIST.redo, to = dir < 0 ? HIST.redo : HIST.undo;
  if (!from.length) return false;
  const sn = from.pop(); to.push(HIST.cur); HIST.cur = sn; HIST.mute = true;
  try {
    const want = new Set(sn.map((e) => e.slot.id));
    for (const p of Object.values(picks)) if (!want.has(p.slotRef.id)) setPick(p.pid || slotPart.get(p.slotRef), p.slotRef, null);
    for (const e of sn) setPick(e.pid, e.slot, e.opt);
  } finally { HIST.mute = false; }
  state = rebuild(); preview = null; dirty = true; sound.tick(); if (ui.part) cursorFromPick(); renderUI();
  return true;
}
let topKey = '';
function renderTop() { // the top bar's state, and the panel state remembered for next time (kwUI)
  const k = `${HIST.undo.length > 0}|${HIST.redo.length > 0}|${UNITS.imperial}`;
  if (k !== topKey) { topKey = k; $('#top [data-act=undo]').disabled = !HIST.undo.length; $('#top [data-act=redo]').disabled = !HIST.redo.length; $('#top [data-act=units]').textContent = UNITS.imperial ? 'IMPERIAL' : 'METRIC'; }
  const u = JSON.stringify({ tab: ui.tab, btab: ui.btab === 'words' ? 'log' : ui.btab }); if (u !== renderTop.last) { renderTop.last = u; store.set('kwUI', JSON.parse(u)); }
}
function toggleUnits() { UNITS.imperial = !UNITS.imperial; store.set('kwUnits', UNITS.imperial ? 'imperial' : 'metric'); ui.optKey = ''; dirty = true; renderUI(); }
// HELP (? key, the ? button): the shortcuts, and ABOUT: version, credits, licence, links, updates, diagnostics
const HELP_KEYS = [['NAVIGATE', [['CLICK', 'Choose a part on the car'], ['Q / E', 'Previous / next part'], ['1 – 5', 'Tabs: exterior, wheels, interior, engine, livery'],
  ['↑ ↓', 'Previous / next option (hover previews it too)'], ['← →', 'Previous / next slot of the part'], ['ENTER', 'Apply the option'], ['ESC', 'Back, close']]],
['FIND', [['CTRL+K  or  /', 'Search every slot and option of the car'], ['/', 'With a part chosen: search its options']]],
['BUILD', [['CTRL+Z', 'Undo'], ['CTRL+SHIFT+Z  CTRL+Y', 'Redo'], ['RIGHT-CLICK  ×', 'One slot back to stock'], ['R', 'Reset all slots to stock'],
  ['DRAG', 'A wheel: camber (up/down) and spacing (sideways). The body: ride height'], ['W', 'Rims: the front or the rear wheel']]],
['VIEW AND SHARE', [['P', 'Photo mode: frame the car, Enter saves a PNG with the spec card (S hides it), V a 5 s turntable clip (WebM)'], ['N', 'Day / night lighting (night: headlights on)'], ['B', 'Before / after wipe'], ['V', 'Take the current build as the before side'], ['X', 'Export the build as a share code'], ['I', 'Import a share code'],
  ['C', 'Copy the build with its hex words'], ['M', 'Sound on / off'], ['F', 'Frame time'], ['D', 'Dev mode (words and slot kinds)'], ['?', 'This screen']]]];
const CHANGES = [ // ABOUT > CHANGES: newest first, one line per release
  ['0.2.6', 'Parts from other cars (experimental): FROM OTHER CARS over a part slot lists the same slot\u2019s parts from every other car, grouped by car, with a CLASS filter and search; they mount on this car\u2019s matching bones and export like any pick, tagged MAY NOT FIT (they may not fit or show in game). TESTED tags apply to them too.'],
  ['0.2.5', 'Right-hand rims (and any other rim a model gives facing the car) are turned to face out, on stock, stand-in and swapped rims; the sweep and the self-test check every rim. KyoWorks now has its own repository.'],
  ['0.2.4', 'All 183 cars swept headlessly: stand-in wheels get their real rim and tyre, calipers take their colour, tyre walls and treads look like rubber. Real tyre and rim sizes (245/40 R18, 18 × 8J), offset, camber and ride in the CAR panel and photo card. Words other cars name show those names. A damaged car file opens another car; friendlier errors.'],
  ['0.2.3', 'Updates: on start (or ? > SETTINGS > CHECK FOR UPDATES) a newer release is offered; INSTALL downloads it, checks its SHA-256, installs it in place and restarts KyoWorks. Auto-check and prereleases can be turned off.'],
  ['0.2.2', 'Rims sorted into real style groups (FROM OTHER CARS for police, train and car-specific rims, tagged EXPERIMENTAL). Style presets: DRIFT, STANCE, CLEAN. Offers an SGV2 code on the clipboard. A first-run tour. A 5 s turntable clip (WebM) from photo mode.'],
  ['0.2.1', 'Liveries draw their atlas layer (Cheetah "Vice Vice Baby": twin hood stripes) and patterns tile; wrong ones show NO 3D PREVIEW. Bare badge plates hidden. Fewer UNKNOWN words. A new version replaces an older running copy. Lists warm their first rows. TESTED tags and an XBOX filter from an editable list.'],
  ['0.2.0', 'Installer (Setup.exe) and Mac dmgs, the KYO icon. Share code import, Cheetah matching, spacing2, plate text, filters and Ctrl+K search, studio background, undo/redo and slot reset, units, saved builds, photo mode with spec card, day/night, ? screen and diagnostics.'],
  ['0.1.1', 'Car picker, live part swaps, rims panel, per-part resprays, LIVERY tab with decal layers, NO 3D PREVIEW tags, its own window.'],
  ['0.1.0', 'First desktop build: the 3D studio for your own models, build codes, real-world fitment.']];
function openHelp(on, tab = 'keys') {
  $('#help').hidden = !on; if (!on) return;
  for (const b of $('#help').querySelectorAll('[data-h]')) b.onclick = () => (b.dataset.h === 'close' ? openHelp(false) : openHelp(true, b.dataset.h));
  for (const b of $('#help').querySelectorAll('[data-h=keys],[data-h=about]')) b.classList.toggle('on', b.dataset.h === tab);
  const body = $('#help .ibody'), out = [], row = (k, v, cls) => { const r = h('div', 'hk'); r.append(h('span', 'k', k), typeof v === 'string' ? h('span', 'v' + (cls ? ' ' + cls : ''), v) : v); return r; };
  const link = (to, text) => { const a = h('a', '', text); a.onclick = () => fetch('api/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) }); return a; };
  const sec = (t) => { const e = h('div', 'sec'); e.append(h('span', '', t)); return e; };
  if (tab === 'keys') for (const [t, rows] of HELP_KEYS) { out.push(sec(t)); for (const [k, v] of rows) out.push(row(k, v)); }
  else {
    const v = h('span', 'v'), mk = (...n) => { v.append(...n); return v; };
    out.push(sec('KYOWORKS'), row('VERSION', window.KW_VERSION || '—', 'mono'), row('WHAT', 'GTA VI car customization studio: live 3D preview, real-world fitment, build codes. Reads your own models in place; never reads or writes a save.'),
      row('SOURCE', mk(link('repo', 'github.com/kyoshinusr/KyoWorks'))), row('UPDATES', (() => { const s = h('span', 'v'); s.append('When AUTO-CHECK is on, KyoWorks asks GitHub for a newer version on start and offers it; it installs only when you say so. ', link('releases', 'The releases page'), ' lists them all.'); return s; })()));
    out.push(sec('CHANGES'), ...CHANGES.map(([ver, what]) => row(ver, what)));
    out.push(sec('CREDITS AND LICENCE'),
      row('BASED ON', (() => { const s = h('span', 'v'); s.append(link('savegarage', 'Save Garage'), ' by NotHGM: its engine, the vehicle share code format and the car data.'); return s; })()),
      row('LICENCE', (() => { const s = h('span', 'v'); s.append('KyoWorks is free software under the ', link('license', 'GNU GPL 3.0'), '. No warranty.'); return s; })()),
      row('THIRD PARTY', 'three.js (MIT). The Poly Haven "Garage" HDRI and ambientCG materials (CC0). Full list in CREDITS.md.'),
      row('NOT AFFILIATED', 'Not made by or affiliated with Rockstar Games or Take-Two. Car models are not included.'));
    const sb = h('div', 'ibtns'), sbtn = (t, f) => { const b = h('button', '', t); b.onclick = () => { f(); openHelp(true, 'about'); }; sb.append(b); return b; };
    sbtn('UNITS: ' + (UNITS.imperial ? 'IMPERIAL' : 'METRIC'), toggleUnits);
    { const b = h('button', '', 'PHOTOS FOLDER'); b.onclick = () => api('api/reveal', { what: 'photos' }); sb.append(b); }
    { const b = h('button', '', 'EDIT TESTED LIST'); b.title = 'Your list of options tried on an Xbox (kyoworks_tested.json): they get a TESTED tag'; b.onclick = () => api('api/reveal', { what: 'tested' }); sb.append(b); }
    sbtn('BACKGROUND: ' + (STAGE.mode === 'studio' ? 'STUDIO' : 'DARK'), () => setStage(STAGE.mode === 'studio' ? 'dark' : 'studio'));
    sbtn('LIGHTING: ' + (STAGE.night ? 'NIGHT' : 'DAY'), () => setNight(!STAGE.night));
    { const chk = h('button', '', 'CHECK FOR UPDATES'), auto = h('button', '', 'AUTO-CHECK: …'), pre = h('button', '', 'PRERELEASES: …');
      const show = (r) => { if (!r) return; auto.textContent = 'AUTO-CHECK: ' + (r.auto ? 'ON' : 'OFF'); pre.textContent = 'PRERELEASES: ' + (r.pre ? 'ON' : 'OFF'); auto.dataset.on = r.auto ? 1 : ''; pre.dataset.on = r.pre ? 1 : ''; };
      chk.onclick = async () => { chk.textContent = 'CHECKING…'; const r = await updCheck(true);
        chk.textContent = !r || r.error ? 'CAN\u2019T REACH GITHUB · CHECK AGAIN' : r.latest ? `v${r.latest.version} AVAILABLE` : `UP TO DATE (${r.current})`;
        if (r && r.error) api('api/link', { to: 'releases' }); show(r); };
      auto.onclick = async () => show((await api('api/update/settings', { auto: !auto.dataset.on })).j);
      pre.onclick = async () => show((await api('api/update/settings', { pre: !pre.dataset.on })).j);
      fetch('api/update/check?auto=1').then((x) => x.json()).then(show).catch(() => {});
      sb.append(chk, auto, pre); }
    { const b = h('button', '', 'CHANGE MODELS'); b.onclick = () => { openHelp(false); changeModels(); }; sb.append(b); }
    if (document.body.classList.contains('inwindow')) { const b = h('button', '', 'OPEN IN BROWSER'); b.onclick = () => { openHelp(false); $('#top [data-act=browser]').click(); }; sb.append(b); }
    out.push(sec('SETTINGS'), sb);
    out.push(sec('HELP'), row('LOG', 'Errors are written to kyoworks.log in the KyoWorks app data folder.'),
      row('REPORT', (() => { const s = h('span', 'v'); s.append(link('issues', 'Report a problem'), ': paste the diagnostic info with it.'); return s; })()));
    const b = h('div', 'ibtns'), cp = h('button', '', 'COPY DIAGNOSTIC INFO');
    cp.onclick = async () => { const r = await fetch('api/diag').then((x) => x.json()).catch((e) => ({ error: String(e) }));
      const text = JSON.stringify(Object.assign(r, { page: { car: MODEL && MODEL.model, ua: navigator.userAgent, webgl: renderer.capabilities.isWebGL2 ? 2 : 1, picks: Object.keys(picks).length } }), null, 1);
      if (await copyText(text)) { cp.textContent = 'COPIED'; setTimeout(() => { cp.textContent = 'COPY DIAGNOSTIC INFO'; }, 1500); } else { openHelp(false); openCopy({ title: 'Diagnostic info', text }); } };
    b.append(cp); out.push(b);
  }
  body.classList.toggle('about', tab === 'about'); body.replaceChildren(...out); body.scrollTop = 0;
}
// EXPORT CODE: the build as a Save Garage SGV2 vehicle share code (kyoworks_serve.py /api/export -> scripts/kyoworks_export.py,
// engine/vehicleshare.py), copied to the clipboard and shown under SHARE CODE in the CAR panel. Nothing is written to a save.
let exported = null; // { code, label, words, importCheck, key, stale }
let exportBusy = 0; // exports on their way (no update starts meanwhile)
const buildKey = () => Object.values(picks).map((p) => p.slotRef.id + '=' + p.w).sort().join(',') + '|' + plateText();
// PLATE: the text the export writes (Save Garage's rules, checked again by the server); empty = the game's own plate.
// The stock records hold no plate text: in game a car without one shows its registered plate.
const PLATE_ERR = { bad_plate: 'Plate: 1 to 3 characters each side of the emblem (AB CDE), up to 6 without a space, or one block of 7 or 8. Not BOB RU.',
  plate_characters: 'Plate: A to Z, 0 to 9 and the space between the halves only.', plate_too_long: 'Plate: at most 3 characters each side, or 8 in one block.' };
const plateKey = () => 'kwPlate:' + (MODEL ? MODEL.model : '');
const plateText = () => { try { return localStorage.getItem(plateKey()) || ''; } catch (_) { return ''; } };
function setPlate(t) {
  t = (t || '').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 8);
  try { if (t) localStorage.setItem(plateKey(), t); else localStorage.removeItem(plateKey()); } catch (_) { /* private mode */ }
  ui.plateErr = !t || /^[A-Z0-9 ]+$/.test(t) ? '' : PLATE_ERR.plate_characters;
  if (exported) exported.stale = exported.key !== buildKey(); ui.optKey = ''; renderOptions();
}
function plateRow() {
  const r = h('div', 'kv plate'), inp = h('input', 'v num'); inp.value = plateText(); inp.maxLength = 8; inp.spellcheck = false; inp.placeholder = 'GAME PICKS';
  inp.title = 'The plate the share code carries: up to 8 characters, A-Z and 0-9, halves either side of the emblem (AB CDE). Empty: the game\u2019s own plate.';
  inp.setAttribute('aria-label', 'Plate text');
  inp.oninput = () => { const p = inp.selectionStart; inp.value = inp.value.toUpperCase(); inp.setSelectionRange(p, p); };
  inp.onchange = () => setPlate(inp.value);
  inp.onkeydown = (e) => { if (e.key === 'Enter') { inp.blur(); } else if (e.key === 'Escape') { inp.value = plateText(); inp.blur(); } };
  r.append(h('span', 'k', 'PLATE'), inp); return r;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (_) { /* fall back */ }
  const ta = h('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (_) { ok = false; } ta.remove(); return ok;
}
// TOUR (first run only): four steps in a strip over the right panel, the control each one names outlined (nothing over
// the car). A step ends by doing it, or NEXT; SKIP or the last step ends the tour for good (kwTour, kept by the server).
const TOUR = [['PICK A CAR', 'CAR in the top bar lists the cars in your models. Pick one, or keep this one.', '#top [data-act=cars]'],
  ['CLICK A PART', 'Click a part on the car, or a slot on the left, to open its options.', '#left'],
  ['CHANGE IT', 'Hover an option to preview it on the car; click to apply it. Ctrl+Z undoes.', '#right'],
  ['EXPORT THE CODE', 'EXPORT CODE (or X) copies the build as a Save Garage share code. No save is touched.', '#top [data-act=export]']];
const tour = { at: -1 };
function tourShow() {
  for (const e of document.querySelectorAll('.tour-on')) e.classList.remove('tour-on');
  const t = TOUR[tour.at]; $('#tour').hidden = !t; if (!t) return;
  $('#tour .tn').textContent = `TOUR ${tour.at + 1}/${TOUR.length} \u00b7 ${t[0]}`; $('#tour .tt').textContent = t[1];
  $('#tour [data-tour=next]').textContent = tour.at === TOUR.length - 1 ? 'DONE' : 'NEXT';
  const e = document.querySelector(t[2]); if (e) e.classList.add('tour-on');
}
function tourStep(n) { // n: the step just done (-1: NEXT); past the last step the tour ends for good
  if (tour.at < 0 || (n >= 0 && n !== tour.at)) return;
  tour.at++; if (tour.at >= TOUR.length) { tour.at = -1; store.set('kwTour', 1); } tourShow();
}
function tourStart() { if (store.get('kwTour', 0) || SHOT || BENCH || Q.has('selftest') || Q.has('probe') || Q.has('timing')) return; tour.at = 0; tourShow(); }
for (const b of document.querySelectorAll('#tour [data-tour]')) b.onclick = () => { if (b.dataset.tour === 'skip') { tour.at = TOUR.length - 1; } tourStep(-1); };
// CLIPBOARD: when the app gains focus with an SGV2 code on the clipboard (the server reads it and sends nothing else), a
// strip over the right panel offers to import it. A code is offered once (one this build exported is never offered).
const CLIP = { seen: new Set(JSON.parse(sessionStorage.getItem('kwClipSeen') || '[]')), code: null, busy: false };
async function clipCheck() {
  if (CLIP.busy || !MODEL || SHOT || BENCH || Q.has('selftest') || Q.has('probe') || ui.mode === 'import') return;
  CLIP.busy = true; let code = null;
  try { code = (await fetch('api/clipboard').then((r) => r.json())).code; } catch (_) { /* an older server: no prompt */ } finally { CLIP.busy = false; }
  const own = (exported && exported.code === code) || (IMPORTED && IMPORTED.code === code);
  if (!code || own || CLIP.seen.has(code)) return;
  CLIP.code = code; $('#clip').hidden = false;
}
function clipDone(yes) {
  const code = CLIP.code; $('#clip').hidden = true; CLIP.code = null; if (!code) return;
  CLIP.seen.add(code); try { sessionStorage.setItem('kwClipSeen', JSON.stringify([...CLIP.seen].slice(-20))); } catch (_) { /* full */ }
  if (yes) importCode(code);
}
for (const b of document.querySelectorAll('#clip [data-clip]')) b.onclick = () => clipDone(b.dataset.clip === 'yes');
window.addEventListener('focus', () => setTimeout(clipCheck, 150));
// UPDATES (kyoworks_serve.py /api/update/*, scripts/kyoworks_update.py): on start (auto-check on) and from ? > SETTINGS,
// the newest release on GitHub; newer than this one -> a strip over the right panel: INSTALL / LATER / SKIP THIS VERSION.
// INSTALL waits until no export, photo or clip is being made; the server downloads and checks the installer, KyoWorks quits
// and the installer starts the new version. Anything failing opens the release page instead.
const UPD = { rel: null, poll: null, wait: null };
const updBusy = () => REC.on || PHOTO.busy || exportBusy > 0;
function updText(t, buttons) {
  $('#upd').hidden = false; $('#upd .ut').textContent = t;
  for (const b of document.querySelectorAll('#upd [data-upd]')) b.hidden = !buttons.includes(b.dataset.upd);
}
async function updCheck(manual) {
  if (!manual && (SHOT || BENCH || Q.has('selftest') || Q.has('probe') || Q.has('timing') || Q.has('noupdate'))) return null;
  let r; try { r = await fetch('api/update/check' + (manual ? '?force=1' : '?auto=1')).then((x) => x.json()); } catch (_) { return null; }
  if (r.latest && (manual || !r.skipped) && !UPD.poll) { UPD.rel = r.latest; updText(`UPDATE AVAILABLE v${r.latest.version}`, ['install', 'later', 'skip']); }
  return r;
}
async function updInstall() {
  const rel = UPD.rel; if (!rel) return;
  clearTimeout(UPD.wait);
  if (updBusy()) { updText('UPDATE WAITS FOR THE EXPORT TO FINISH', ['later']); UPD.wait = setTimeout(updInstall, 500); return; }
  let r = (await api('api/update/install', { version: rel.version, busy: updBusy() })).j;
  if (r.error === 'stale') { await updCheck(true); r = (await api('api/update/install', { version: rel.version, busy: updBusy() })).j; }
  if (r.error === 'busy') { updText('UPDATE WAITS FOR THE EXPORT TO FINISH', ['later']); UPD.wait = setTimeout(updInstall, 500); return; }
  if (!r.started && r.error) { updText('UPDATE FAILED · ' + up(r.error), ['later']); api('api/link', { to: 'releases' }); return; }
  updText(`DOWNLOADING v${rel.version}`, []);
  UPD.poll = setInterval(async () => {
    let st; try { st = await fetch('api/update/status').then((x) => x.json()); } catch (_) { return; } // the app is quitting
    const mb = (n) => (n / 1048576).toFixed(1);
    if (st.state === 'downloading') updText(`DOWNLOADING v${rel.version} · ${mb(st.got || 0)}${st.total ? ' / ' + mb(st.total) : ''} MB`, []);
    else if (st.state === 'verifying') updText('CHECKING THE DOWNLOAD (SHA-256)', []);
    else if (st.state === 'installing') updText(`INSTALLING v${rel.version} · KYOWORKS RESTARTS`, []);
    else if (st.state === 'error') { clearInterval(UPD.poll); UPD.poll = null; updText(st.error === 'not_installed' ? 'NOT AN INSTALLED COPY · RELEASE PAGE OPENED' : 'UPDATE FAILED · RELEASE PAGE OPENED', ['later']); }
  }, 400);
}
function updDone(what) {
  clearTimeout(UPD.wait); $('#upd').hidden = true;
  if (what === 'skip' && UPD.rel) api('api/update/skip', { version: UPD.rel.version });
}
for (const b of document.querySelectorAll('#upd [data-upd]')) b.onclick = () => (b.dataset.upd === 'install' ? updInstall() : updDone(b.dataset.upd));
function note(text, cls = '') { const n = $('#note'); n.textContent = text; n.className = 'num ' + cls; clearTimeout(note.t); note.t = setTimeout(() => { n.textContent = ''; }, 6000); }
async function exportCode() {
  tourStep(3);
  if (!MODEL) return null;
  const body = { car: MODEL.model, picks: Object.values(picks).filter((p) => p.slotRef).map((p) => [p.slotRef.id, p.w]), plate: plateText() || null };
  exportBusy++; const r = await api('api/export', body).finally(() => { exportBusy--; });
  if (!r.ok && PLATE_ERR[r.j.error]) { ui.plateErr = PLATE_ERR[r.j.error]; if (ui.mode === 'copy') ui.mode = null; if (ui.part) unfocus(); ui.optKey = ''; renderUI(); note('EXPORT REFUSED: PLATE'); return r.j; }
  if (!r.ok) { note(`EXPORT REFUSED: ${up(r.j.error || r.status)}${r.j.detail ? ' ' + r.j.detail : ''}`); return r.j; }
  ui.plateErr = '';
  exported = { ...r.j, key: buildKey(), stale: false, copied: null };
  if (ui.part) unfocus(); else { ui.optKey = ''; renderUI(); }
  const e = exported; e.copied = await copyOrShow(r.j.code, 'Share code');
  note(e.copied ? `SGV2 CODE COPIED · ${r.j.code.length} CHARS` : 'SGV2 CODE READY · COPY IT MANUALLY');
  ui.optKey = ''; if (!ui.part && ui.mode !== 'copy') renderOptions();
  return e;
}
async function changeModels() { showImport(await api('api/models').then((r) => r.j), { cancel: true }); }
function copyBuild() {
  const t = Object.values(picks).map((p) => `${p.part}\t${p.slotRef ? slotName(p.slotRef) : p.slot}\t${pickName(p)}\t${p.w}\t${p.kind}`).join('\n');
  copyOrShow(t || '(stock)', 'Build list').then((ok) => { if (ok) note('BUILD LIST COPIED'); });
}
{
  const bar = $('#split .bar'); let on = false;
  bar.addEventListener('pointerdown', (e) => { on = true; bar.setPointerCapture(e.pointerId); });
  bar.addEventListener('pointermove', (e) => { if (on) { split.x = Math.min(0.95, Math.max(0.05, (e.clientX - cv.left) / canvas.clientWidth)); placeSplit(); } });
  bar.addEventListener('pointerup', () => { on = false; });
}

// ---------------------------------------------------------------- frame meter, GPU timer, bench
const gl = renderer.getContext();
const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const qPool = [], qWait = [];
const meter = { dt: [], gpu: [], cpu: [] };
const push = (a, v, n = 240) => { a.push(v); if (a.length > n) a.shift(); };
function gpuBegin() { if (!tq) return null; const q = qPool.pop() || gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); return q; }
function gpuEnd(q) { if (q) { gl.endQuery(tq.TIME_ELAPSED_EXT); qWait.push(q); } }
function gpuPoll(sink) {
  while (qWait.length) {
    const q = qWait[0]; if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
    const bad = gl.getParameter(tq.GPU_DISJOINT_EXT); const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
    qWait.shift(); qPool.push(q); if (!bad) { push(meter.gpu, ns / 1e6); if (sink) sink.push(ns / 1e6); }
  }
}
const stat = (a) => { if (!a.length) return { avg: 0, p99: 0, max: 0 }; const s = [...a].sort((x, y) => x - y); return { avg: a.reduce((x, y) => x + y, 0) / a.length, p99: s[Math.min(s.length - 1, Math.floor(s.length * 0.99))], max: s[s.length - 1] }; };
let meterTick = 0, lastCalls = 0;
function drawMeter() {
  if (!fpsOn || bench && bench.done || (meterTick++ % 15)) return;
  const f = stat(meter.dt), g = stat(meter.gpu), c = stat(meter.cpu);
  $('#fps').textContent = `${(1000 / (f.avg || 1)).toFixed(0)} FPS  GPU ${tq ? g.avg.toFixed(2) + ' P99 ' + g.p99.toFixed(2) : 'N/A'}  CPU ${c.avg.toFixed(2)}  ${lastCalls} DRAWS`;
}
const bench = BENCH ? { t: 0, res: [{ dt: [], gpu: [], cpu: [] }, { dt: [], gpu: [], cpu: [] }] } : null;
function stepBench(dt) {
  if (!bench) return -1; bench.t += dt;
  const ph = bench.t < 1 ? -1 : bench.t < 7 ? 0 : bench.t < 13 ? 1 : 2;
  const a = bench.t * 0.9, rad = 3.7; // an eye-height orbit (the same path as the garage benches)
  camera.position.set(Math.cos(a) * rad, 1.6 + Math.sin(a * 0.7) * 0.3, Math.sin(a) * rad); controls.target.set(0, 0.55, 0); camera.lookAt(controls.target);
  if (ph === 1 && !split.on) toggleSplit(true);
  if (Q.has('motion')) { turntable.rotation.y += dt * 0.22; shadowDirty = true; if (sweep.t >= 1) sweep.t = 0; } // worst case: turntable (shadow every frame) + sweep
  if (ph >= 0 && ph < 2) bench.res[ph].dt.push(dt * 1000);
  if (ph === 2 && !bench.done) {
    bench.done = true; toggleSplit(false);
    const out = { size: `${renderer.domElement.width}x${renderer.domElement.height}`, gpuTimer: !!tq, draws: lastCalls, postFx: false };
    ['normal', 'split'].forEach((n, i) => { const r = bench.res[i]; out[n] = { frame: stat(r.dt), gpu: stat(r.gpu), cpu: stat(r.cpu), frames: r.dt.length }; });
    if (Q.has('series')) out.series = bench.res[0].gpu.map((v) => +v.toFixed(1));
    window.__bench = out; document.title = 'BENCH ' + JSON.stringify(out);
    const fx = (s) => `${s.avg.toFixed(2)} AVG / ${s.p99.toFixed(2)} P99`;
    $('#fps').textContent = `BENCH ${out.size}  NORMAL GPU ${fx(out.normal.gpu)}  SPLIT GPU ${fx(out.split.gpu)}`;
  }
  return ph;
}

// ---------------------------------------------------------------- motion: shape springs, preview lights, load, apply sweep, idle turntable
// Everything here is under 700 ms except the idle turntable, and still for prefers-reduced-motion, shots and the bench.
const STILL = reduceMotion || !!SHOT || BENCH;
const AXLES = ['front', 'rear'];
const SHAPE = ['ride.front', 'ride.rear', ...['camber', 'spacing', 'width', 'radius', 'rim', 'rimOff'].flatMap((k) => AXLES.map((a) => `${k}.${a}`))];
const axleDims = (a) => wheels.find((w) => (w.front ? 'front' : 'rear') === a) || { r0: 0.34, w0: 0.25, rim0: 0 };
const shape = { cur: null, vel: {}, want: {} };
// Wheel spacing per side, metres: spacing + spacing2. The game.json records split each option in two (+14 front on the
// '95 Cheetah = spacing 0.07 + spacing2 0.07; +19 rear = 0.10 + 0.09): the option's number is their sum in cm, and the
// sum matches the in-game front track (docs/kyoworks-plan.md). FITH (?fith=up|half) redraws the other readings for checks.
const FITH = Q.get('fith') || 'sum';
const spacingOf = (s, a) => (FITH === 'up' ? s.spacing[a] : FITH === 'half' ? (s.spacing[a] + s.spacing2[a]) / 2 : s.spacing[a] + s.spacing2[a]);
function shapeTarget(s, instant) { // the drawn shape: tyre width and radius in metres, the rim as a scale over the stock rim
  for (const a of AXLES) {
    const d = axleDims(a), W = shape.want;
    W['ride.' + a] = s.ride[a]; W['camber.' + a] = s.camber[a]; W['spacing.' + a] = spacingOf(s, a); W['rimOff.' + a] = s.rimOffset[a];
    W['width.' + a] = Math.max(0.02, (s.widthAbs[a] ?? d.w0) + s.width[a]);
    W['radius.' + a] = Math.max(0.05, (s.radiusAbs[a] ?? d.r0) + s.radius[a]);
    let rs = s.rimRatio[a] != null ? s.rimRatio[a] / (RIMFAC[a] || 0.7) : 1; // the rim-to-tyre ratio over the car's factory one
    if (d.rim0) rs = Math.min(Math.max(0.05, (rs + s.rimDelta[a] * d.r0 / d.rim0) * s.rimScale[a]), 0.98 * d.r0 / d.rim0); // inside the tyre
    W['rim.' + a] = rs;
  }
  if (instant || STILL || !shape.cur) { shape.cur = { ...shape.want }; for (const k of SHAPE) shape.vel[k] = 0; }
}
function stepShape(dt) { // springs toward the target; true if anything moved this frame
  if (!shape.cur || !dt) return false;
  let changed = false; const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
  for (const k of SHAPE) {
    let x = shape.cur[k], v = shape.vel[k]; const x1 = shape.want[k];
    if (x === x1 && v === 0) continue;
    const ride = k.startsWith('ride'), w = ride ? 21 : 17, z = ride ? 0.45 : 1; // ride: a small bounce (~15% overshoot), settled in ~350 ms; wheels: eased, no overshoot
    for (let i = 0; i < n; i++) { v += (w * w * (x1 - x) - 2 * z * w * v) * h; x += v * h; }
    if (Math.abs(x1 - x) < 2e-3 && Math.abs(v) < 2e-2) { x = x1; v = 0; }
    shape.cur[k] = x; shape.vel[k] = v; changed = true;
  }
  return changed;
}
const axleX = { front: 1.32, rear: -1.32, set: false }; // measured from the wheels on first use
function applyShape(c) { // 1:1 with the game's numbers (fitRecords)
  if (!axleX.set && wheels.length) {
    for (const a of AXLES) { const ws = wheels.filter((w) => (w.front ? 'front' : 'rear') === a); if (ws.length) axleX[a] = ws.reduce((t, w) => t + w.pivot.position.x, 0) / ws.length; }
    axleX.set = true;
  }
  for (const w of wheels) {
    const a = w.front ? 'front' : 'rear', rad = c['radius.' + a], sx = rad / w.r0, sz = c['width.' + a] / w.w0;
    w.pivot.position.z = w.sd * (w.baseZ + c['spacing.' + a]);       // spacing: out along the axle, metres
    w.pivot.rotation.x = -c['camber.' + a] * w.sd;                     // camber: radians, + = the top in (about the contact patch)
    w.inner.scale.set(sx, sx, sz); w.inner.position.y = rad;           // width and radius: metres; the tyre stays on the ground
    if (w.rimG) { const rs = c['rim.' + a]; w.rimG.scale.set(rs, rs, 1); w.rimG.position.z = w.out * c['rimOff.' + a] / sz; } // rim offset: m, rim only
  }
  // ride height per axle (fSuspensionRaise, m): the body moves against the wheels, and pitches when front and rear differ
  const rf = c['ride.front'], rr = c['ride.rear'], xf = axleX.front, xr = axleX.rear, t = (rf - rr) / (xf - xr);
  bodyGroup.rotation.z = Math.atan(t); bodyGroup.position.y = rf - xf * t;
}

// headlights on while a headlight slot is open, brake lights while a taillight slot is open (on top of the tint)
const lights = { head: 0, brake: 0, flick: 0 };
function applyLights() {
  const hd = Math.max(lights.head, lights.flick), br = lights.brake;
  // on: a strong glow, dimmed by a smoked tint (k), and the lens layer more opaque so the lit colour reads
  M.head.emissiveIntensity = lightBase.head + hd * 7 * lightBase.kh; M.tail.emissiveIntensity = lightBase.tail + br * 6 * lightBase.kt;
  M.head.opacity = lightBase.ah + (1 - lightBase.ah) * 0.7 * hd; M.fog.emissiveIntensity = Math.max(0.6, M.head.emissiveIntensity); M.fog.opacity = Math.max(0.85, M.head.opacity); M.tail.opacity = lightBase.at + (1 - lightBase.at) * 0.6 * br;
  for (const c of lightCards.head) c.material.opacity = 0.9 * hd; // the cards show only when on
  for (const c of lightCards.tail) c.material.opacity = 0.7 * br;
}
function stepLights(dt) {
  let changed = false;
  for (const [k, want] of [['head', ui.part === 'headlights' || STAGE.night ? 1 : 0], ['brake', ui.part === 'taillights' ? 1 : STAGE.night ? 0.45 : 0]]) {
    if (lights[k] === want) continue;
    lights[k] = STILL ? want : want > lights[k] ? Math.min(want, lights[k] + dt / 0.15) : Math.max(want, lights[k] - dt / 0.2); changed = true;
  }
  return changed;
}

// on load: the car fades in from black (exposure), then the headlights flick on once
const boot = { t: STILL ? 9 : 0 };
function stepBoot(dt) {
  if (boot.t > 1.4) return false;
  boot.t += dt; const f = Math.min(1, boot.t / 0.6); renderer.toneMappingExposure = f * f * (3 - 2 * f);
  const t = boot.t - 0.65;
  lights.flick = t < 0 ? 0 : t < 0.05 ? 1 : t < 0.11 ? 0.15 : t < 0.33 ? 1 : t < 0.63 ? 1 - ease((t - 0.33) / 0.3) : 0; // 630 ms
  if (boot.t > 1.4) { renderer.toneMappingExposure = 1; lights.flick = 0; }
  return true;
}

// on apply: one soft light sweeps along the car, rear to front, on the camera's side (600 ms)
const sweep = { t: 1, light: null }, _sw = V3();
function startSweep() { if (!STILL && sweep.light) sweep.t = 0; }
function stepSweep(dt) {
  if (!sweep.light) return;
  if (sweep.t >= 1) { sweep.light.intensity = 0; return; }
  if (SHOT !== 'sweep') sweep.t = Math.min(1, sweep.t + dt / 0.6); // the sweep shot holds it at the middle
  const L = MODEL.length, H = MODEL.height, e = ease(sweep.t);
  car.updateMatrixWorld(); _sw.copy(camera.position); car.worldToLocal(_sw); const side = Math.sign(_sw.z) || 1;
  sweep.light.position.set((e - 0.5) * L * 1.25, H + 0.2, side * 0.8); car.localToWorld(sweep.light.position);
  sweep.light.intensity = 14 * Math.sin(Math.PI * sweep.t);
}

// idle 5 s in the overview: a slow turntable; any input stops it
let lastInput = performance.now(), idleOff = STILL;
for (const t of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(t, () => { lastInput = performance.now(); }, { capture: true, passive: true });
function stepIdle(dt, now) {
  if (idleOff || ui.part || tween || drag || now - lastInput < 5000) return false;
  turntable.rotation.y += dt * 0.22; return true; // ~29 s a turn
}

// ---------------------------------------------------------------- main loop
let shadowDirty = true;
const shapeKey = (s) => JSON.stringify([s.ride, s.camber, s.spacing, s.width, s.widthAbs, s.radius, s.radiusAbs, s.rimRatio, s.rimDelta, s.rimScale, s.rimOffset]);
function resize() {
  if (REC.on) return; // recording a clip: the canvas stays 1920 x 1080
  const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  const r = canvas.getBoundingClientRect(); cv.left = r.left; cv.top = r.top; placeSplit();
}
let last = performance.now();
function render(dt = 0) {
  let calls = 0;
  if (split.on) { // two scissored passes into the canvas: before on the left, after on the right
    const W = canvas.clientWidth, H = canvas.clientHeight, x = Math.round(W * split.x);
    const moved = shapeKey(before) !== shapeKey(viewState()); // the two halves need their own shadow only when the car's shape differs
    renderer.setScissorTest(true);
    applyState(before, true); renderer.shadowMap.needsUpdate = moved || shadowDirty; renderer.setScissor(0, 0, x, H); renderer.render(scene, camera); calls += renderer.info.render.calls;
    applyState(viewState(), true); renderer.shadowMap.needsUpdate = moved || shadowDirty; shadowDirty = false; renderer.setScissor(x, 0, W - x, H); renderer.render(scene, camera); calls += renderer.info.render.calls;
    renderer.setScissorTest(false); dirty = true;
  } else {
    if (dirty) { applyState(viewState()); dirty = false; shadowDirty = true; }
    if (stepShape(dt)) { applyShape(shape.cur); shadowDirty = true; } // ride, camber, spacing ease to the new values
    if (shadowDirty) { renderer.shadowMap.needsUpdate = true; shadowDirty = false; }
    renderer.render(scene, camera); calls = renderer.info.render.calls;
  }
  lastCalls = calls;
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const ph = stepBench(dt);
  const h0 = hoodAngle;
  stepTween(dt); stepHood(dt);
  if (Math.abs(hoodAngle - h0) > 1e-4) shadowDirty = true;
  if (stepIdle(dt, now)) shadowDirty = true;
  if (stepLights(dt) | stepBoot(dt)) applyLights();
  stepSweep(dt); stepRec(now);
  if (!bench) { controls.update(); if (!tween) clampCam(camera.position); }
  pick();
  const c0 = performance.now(); const q = gpuBegin();
  render(dt);
  gpuEnd(q); const cpu = performance.now() - c0;
  const sink = bench && ph >= 0 && ph < 2 ? bench.res[ph].gpu : null;
  gpuPoll(sink); push(meter.cpu, cpu); if (sink) bench.res[ph].cpu.push(cpu);
  push(meter.dt, dt * 1000); drawMeter();
}

// ---------------------------------------------------------------- shots (fixed states for screenshots)
function setCursor(test) { ui.cursor = curSlot().options.findIndex(test); previewCursor(); renderUI(); }
function selectSlot(kind) { ui.slot = PD[ui.part].slots.findIndex((s) => s.kind === kind); cursorFromPick(); }
function commitPick(part, kind, test) {
  const slot = PD[part].slots.find((s) => s.kind === kind), opt = slot && slot.options.find(test);
  if (opt) setPick(part, slot, opt);
}
function seedBuild() { // a small build, with one revert, so the log has rows in the screenshots
  commitPick('body', 'paint1_colour', (o) => /\bblue\b/i.test(o.label) && !/baby|light|pale/i.test(o.label));
  commitPick('wheel_lf', 'rim1_colour', (o) => /gunmetal|graphite|anthracite/i.test(o.label));
  commitPick('headlights', 'light_tint_front', (o) => o.tint === 'Yellow');
  commitPick('taillights', 'light_tint_rear', (o) => o.tint === 'Black 70%');
  const hl = PD.headlights.slots.find((s) => s.kind === 'light_tint_front'); if (hl) setPick('headlights', hl, null);
  state = rebuild(); dirty = true;
}
function setupShot(name) {
  turntable.rotation.y = 0;
  if (name === 'overview') { seedBuild(); swoopTo('overview', true); renderUI(); }
  if (name === 'export') { seedBuild(); swoopTo('overview', true); renderUI(); exportCode(); }
  if (name === 'hover') { seedBuild(); swoopTo('overview', true); setHover('hood'); renderUI(); }
  if (name === 'picker') { seedBuild(); focusPart('taillights', true); selectSlot('light_tint_rear'); setCursor((o) => o.tint === 'Green'); }
  if (name === 'tint') { focusPart('taillights', true); selectSlot('light_tint_rear'); setCursor((o) => o.tint === 'Black 70%'); applyCursor(); }
  if (name === 'engine') { focusPart('engine', true); selectSlot('eng_cover'); setCursor((o) => /carbon/i.test(o.label)); }
  if (name === 'interior') { focusPart('interior', true); selectSlot('int_swatch1_colour'); setCursor((o) => /\bred\b/i.test(o.label) && !/light|baby/i.test(o.label)); }
  if (name === 'wheel' || name === 'wheels') {
    seedBuild(); focusPart('wheel_lf', true);
    const cv_ = valuesFor('wheel_lf', ['wheel_camber', 'wheel_camber_front']), sv = valuesFor('wheel_lf', ['wheel_spacing', 'wheel_spacing_front']);
    const c = cv_[0], s = sv[sv.length - 1];
    for (const e of [c, s]) setPick('wheel_lf', e.slot, e.opt);
    state = rebuild(); dirty = true; selectSlot(c.slot.kind); ui.dragText = [fitText(c.v, s.v), `${c.opt.w}  ${s.opt.w}`]; renderUI();
  }
  if (name === 'ride') {
    const r = valuesFor('body', ['susp'])[0];
    setPick('body', r.slot, r.opt);
    state = rebuild(); focusPart('body', true); selectSlot('susp'); renderUI();
  }
  if (name === 'livery') { // the LIVERY tab: the first livery pattern with a texture, then the car from the side
    const drawn = (o) => drawnTex(o).length > 0;
    const ls = LIVSLOTS.find((x) => x.kind === 'pack_livery' && x.options.some(drawn));
    if (ls) { const o = ls.options.filter(drawn)[Number(Q.get('n') || 0)]; setPick('body', ls, o); state = rebuild(); dirty = true; ui.tab = TABS.findIndex(([n]) => n === 'LIVERY'); renderUI(); }
  }
  if (name === 'rims' && (RIMSLOT.both || RIMSLOT.front)) { // the rims panel: close-up, a rim from the models, colours
    const rs = RIMSLOT.both || RIMSLOT.front, o = rs.options.filter((x) => PACK.rims[x.w])[Number(Q.get('rim') || 40)];
    setPick(rs.part, rs, o); state = rebuild(); dirty = true; focusPart(rs.part, true, true); ui.slot = PD[rs.part].slots.indexOf(rs); cursorFromPick();
    ui.rimWheel = 'wheel_lf'; swoopTo('rimclose', true); renderUI();
  }
  if (name === 'tour') { tour.at = Math.min(TOUR.length - 1, Number(Q.get('n') || 0)); tourShow(); }
  if (name === 'photo') { seedBuild(); swoopTo('overview', true); renderUI(); photoMode(true); } // README: photo mode with the spec card
  if (name === 'presets') { swoopTo('overview', true); applyPreset(Q.get('p') || 'STANCE'); }
  if (name === 'update') { swoopTo('overview', true); updCheck(true).then(() => { if (Q.get('help')) openHelp(true, 'about'); if (Q.get('n') === 'wait') updText('UPDATE WAITS FOR THE EXPORT TO FINISH', ['later']); }); } // the update strip
  if (name === 'sweep') { seedBuild(); swoopTo('overview', true); sweep.t = 0.5; renderUI(); }
  if (name === 'lights') { focusPart('headlights', true); }
  if (name === 'split') {
    swoopTo('overview', true);
    commitPick('body', 'paint1_colour', (o) => /\bblue\b/i.test(o.label) && !/baby|light|pale/i.test(o.label));
    commitPick('taillights', 'light_tint_rear', (o) => o.tint === 'Black 70%');
    state = rebuild(); state.camber.front = state.camber.rear = -0.06; state.ride = { front: -0.1, rear: -0.1 }; state.spacing.rear = 0.02;
    toggleSplit(true); renderUI();
  }
}

// ---------------------------------------------------------------- start
TIMES.module = Math.round(performance.now());
buildStage(); setStage(STAGE.mode);
const envP = buildEnvironment().catch((e) => { console.error('KyoWorks HDRI:', e); return null; });
try { await loadModel(); } catch (e) {
  console.error('KyoWorks model:', e);
  if (SWEEP) await sweepNext({ car: Q.get('car'), fatal: String(e && e.message || e).slice(0, 200), errs: SWEEP.errs });
  let bad = null; try { bad = (await modelFetch).entry.model; } catch (_) { /* no car list at all */ }
  const tried = (() => { try { return JSON.parse(sessionStorage.getItem('kwBadCars') || '[]'); } catch (_) { return []; } })();
  if (bad && !tried.includes(bad)) tried.push(bad);
  const next = bad && tried.length < 4 && CARS.find((c) => !tried.includes(c.model));
  if (next) { // one damaged car file: open another car (its row in the car list says which failed), not the import screen
    sessionStorage.setItem('kwBadCars', JSON.stringify(tried)); sessionStorage.setItem('kwCarErr', JSON.stringify({ car: bad, msg: String(e && e.message || e) }));
    await api('api/prefs', { car: next.model }); const u = new URL(location.href); u.searchParams.set('car', next.model); location.replace(u); await new Promise(() => {});
  }
  sessionStorage.removeItem('kwBadCars');
  showImport({ state: 'invalid', problems: [String(e && e.message || e)] }, { cancel: false });
  await new Promise(() => {}); // nothing more without a car: the import screen reloads the page
}
TIMES.built = Math.round(performance.now());
scene.environment = await envP; scene.environmentIntensity = 1.05; applyDayNight(); TIMES.env = Math.round(performance.now());
finishCar();
dropForeignSlots();
rebuildSections(); TIMES.finished = Math.round(performance.now());
{ // the game's fitment records (served from the model export); the per-step constants otherwise (?nofit=1 forces them)
  const j = await (await modelFetch).fitP;
  if (j) { FIT = j.fit || null; for (const a of AXLES) if (j.rimFactory && +j.rimFactory[a]) RIMFAC[a] = +j.rimFactory[a]; }
}
if (!SHOT) await renderer.compileAsync(scene, camera).catch(() => {}); TIMES.compiled = Math.round(performance.now()); // shaders compiled before the first frame (parallel where the GPU allows)
el.car.replaceChildren(h('b', '', up(MODEL.title || MODEL.model)), h('span', 'num', MODEL.model));
addEventListener('resize', resize);
new ResizeObserver(resize).observe(canvas);
resize();
swoopTo('overview', true);
renderUI();
{ const ce = (() => { try { return JSON.parse(sessionStorage.getItem('kwCarErr') || 'null'); } catch (_) { return null; } })(); // a car that failed: say so
  sessionStorage.removeItem('kwBadCars'); sessionStorage.removeItem('kwCarErr');
  if (ce && ce.car) { ui.carErr = { model: ce.car, msg: 'MODEL FILE DAMAGED' }; setTimeout(() => note(`${up(ce.car)} COULD NOT LOAD (ITS MODEL FILE IS DAMAGED): ${up(MODEL.model)} INSTEAD`), 600); } }
$('#fps').hidden = !fpsOn;
if (SHOT) setupShot(SHOT);
if (Q.get('code')) (async () => { // ?code=SGV2-…: import it (probe=1 reports the word list in the title; view= picks a shot)
  await (window.__importP = importCode(Q.get('code')));
  if (Q.get('view')) { swoopTo(Q.get('view'), true); dirty = true; }
  if (Q.has('probe')) { await new Promise((r) => setTimeout(r, 1500)); const rows = buildWords(); document.title = 'PROBE ' + JSON.stringify({ car: MODEL.model, n: rows.length, fog: M.fog.userData.tint.getHexString(), fogMeshes: (() => { let n = 0; car.traverse((o) => { if (o.isMesh && o.material === M.fog) n++; }); return n; })(),
    counts: rows.reduce((a, r) => ((a[r.st] = (a[r.st] || 0) + 1), a), {}), rows: rows.filter((r) => r.st !== 'drawn').map((r) => [r.w, r.st, r.slot ? slotName(r.slot).slice(0, 24) : wordLabel(r.w).slice(0, 40)]) }); }
})();
if (Q.get('open')) setTimeout(() => { // dev shots: ?open=cars|find|rims|paint (&q= search, &dd= an open dropdown)
  const o = Q.get('open'), q = Q.get('q') || '';
  if (o === 'cars') openCars(true); else if (o === 'find') openFind(true);
  else { const s = o === 'rims' ? RIMSLOT.front || RIMSLOT.both : PD.body.slots.find((x) => x.kind === 'paint1_colour'); if (s) chooseSlot(o === 'rims' ? 'wheel_lf' : 'body', s); }
  if (q) { el.search.value = q; el.search.dispatchEvent(new Event('input')); }
  if (Q.get('dd')) { ddOpen = Q.get('dd'); refreshList(); }
  if (Q.has('otime')) try { // dev: list refresh times (first and cached) for the open list
    const t = (f) => { const a = performance.now(); f(); return +(performance.now() - a).toFixed(1); };
    const first = t(() => { ui.optKey = ''; renderOptions(); markOptions(); }), again = t(() => { ui.optKey = ''; renderOptions(); markOptions(); });
    const fs = ui.mode ? [] : facetsOf(curSlot()), f1 = fs[0], v = f1 && f1.of(curSlot().options[5]);
    const filt = t(() => { if (ui.mode === 'cars') FLT.cars.cls = 'Sedans'; else if (f1) FLT.opt[f1.id] = v; refreshList(); });
    const typing = t(() => { el.search.value = 'r'; el.search.dispatchEvent(new Event('input')); });
    document.title = 'OTIME ' + JSON.stringify({ open: Q.get('open'), rows: ui.mode === 'find' ? ui.find.length : ui.rows.length, first, again, filt, typing });
  } catch (e) { document.title = 'OTIME ' + JSON.stringify({ error: String(e && e.stack || e).slice(0, 300) }); }
}, 3000);
if (Q.get('probe') === 'org') setTimeout(() => { // dev: every tab, section and slot as the left panel lists them (read with --dump-dom)
  const out = SECTIONS.map((secs, t) => [TABS[t][0], secs.map(([title, pid, ss]) => [title, pid, ss.map((sl) => [sl.id, slotName(sl), sl.kind, sl.pack ? (PACK.cats.find((c) => 'pack/' + c.id === sl.id) || {}).group || '' : 'kw', sl.options.length])])]);
  const pre = h('pre', '', JSON.stringify(out)); pre.id = 'probeout'; document.body.append(pre);
}, 4000);
if (Q.has('fitprobe')) (async () => { // the front track against the body at the front axle, in metres (no camera in it)
  try {
    if (window.__importP) await window.__importP;
    await new Promise((r) => setTimeout(r, 300)); shapeTarget(viewState(), true); applyShape(shape.cur); car.updateMatrixWorld(true);
    const inv = car.matrixWorld.clone().invert(), v = V3(), ax = axleX.front; let body = 0, tyre = 0, tyreTop = 0;
    bodyGroup.traverse((m) => { if (!m.isMesh || !m.visible || !(m.material === M.paint || m.userData.baseMat === M.paint)) return;
      const pos = m.geometry.attributes.position; for (let i = 0; i < pos.count; i += 2) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(inv); if (Math.abs(v.x - ax) < 0.35 && v.y > 0.25) body = Math.max(body, Math.abs(v.z)); } });
    for (const w of wheels) if (w.front) w.inner.traverse((o) => { if (!o.isMesh || !/^tyre/.test(o.material.name || '')) return; const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 3) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv); tyre = Math.max(tyre, Math.abs(v.z)); if (v.y > 0.45) tyreTop = Math.max(tyreTop, Math.abs(v.z)); } });
    const s = viewState();
    document.title = 'FIT ' + JSON.stringify({ fith: FITH, bodyHalf: +body.toFixed(3), tyreHalf: +tyre.toFixed(3), tyreTopHalf: +tyreTop.toFixed(3), ratio: +(tyre / body).toFixed(3), spacing: s.spacing, spacing2: s.spacing2, camber: s.camber, ride: s.ride, rimRatio: s.rimRatio });
  } catch (e) { document.title = 'FIT ' + JSON.stringify({ error: String(e && e.stack || e) }); }
})();
async function sweepNext(out) { // dev: the sweep's report for this car to the server, then the next car of the list
  try { await fetch('api/sweep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(out) }); } catch (_) { /* the driver times the car out */ }
  const i = CARS.findIndex((c) => c.model === out.car), nx = Q.has('one') ? null : CARS[i + 1];
  if (!nx) { document.title = 'SWEEP done'; return; }
  const u = new URL(location.href); u.searchParams.set('car', nx.model); location.replace(u);
  await new Promise(() => {});
}
function rimFaces() { // which way each wheel's shown rim faces: + = away from the car's centre (% of the rim's width, hubFace);
  car.updateMatrixWorld(true); // null on a bike's centre-line wheels; neg = meshes drawn mirrored (negative scale)
  const inv = car.matrixWorld.clone().invert();
  const shown = (o) => { for (let n = o; n && n !== car; n = n.parent) if (!n.visible) return false; return true; };
  return wheels.map((w) => {
    const ms = []; for (const r of [w.stockRim, ...w.rimClones.values()]) if (r) r.traverse((o) => { if (o.isMesh && shown(o)) ms.push(o); });
    if (!ms.length || w.baseZ < 0.15) return [w.id, null, 0];
    return [w.id, Math.round(hubFace(ms, inv, 'z') * 100 * w.sd), ms.filter((m) => m.matrixWorld.determinant() < 0).length];
  });
}
function sweepCar() { // dev: what can be wrong with this car as loaded (factory build): see scripts/kyoworks_sweep.py for the fields
  const out = { car: MODEL.model, ms: { glb: TIMES.glb, screen: TIMES.carOnScreen }, errs: SWEEP.errs };
  car.updateMatrixWorld(true);
  const inv = car.matrixWorld.clone().invert(), bb = new THREE.Box3(), tb = new THREE.Box3(), mm = (v) => Math.round(v * 1000);
  const isPaint = (m) => m.material === M.paint || m.userData.baseMat === M.paint;
  const boxOf = (m) => tb.setFromObject(m).applyMatrix4(inv);
  const body = new THREE.Box3(); bodyGroup.traverse((m) => { if (m.isMesh && m.visible && isPaint(m)) body.union(boxOf(m)); });
  for (const w of wheels) w.inner.traverse((o) => { if (o.isMesh && /^tyre/.test(o.material.name || '')) body.union(boxOf(o)); }); // + the tyres (a quad has little paint)
  const all = []; car.traverse((m) => { if (m.isMesh && m.geometry && m.geometry.attributes.position) { let v = true; for (let n = m; n; n = n.parent) if (!n.visible) { v = false; break; } if (v) all.push(m); } });
  out.meshes = all.length; out.tris = all.reduce((a, m) => a + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0) | 0;
  out.standin = MODEL.combined; out.wheels = wheels.length; out.hiddenStock = MODEL.swapMeshes.filter((m) => !m.visible).length; out.mounted = shownSwap.length;
  const big = body.clone().expandByVector(V3(0.25, 0.25, 0.25)), nm = (m) => (boneOf(m) || m.name || '?').slice(0, 40);
  out.float = []; out.under = []; out.white = []; out.nomat = []; out.notex = [];
  for (const m of all) {
    if (m.material && m.material.map === TEX_BLOB) continue; // the floor shadow
    const b = boxOf(m), c = b.getCenter(V3()), sz = b.getSize(V3()), mat = m.material;
    if (body.isEmpty() || sz.length() < 1e-4) continue;
    if (b.min.y < -0.04) out.under.push(nm(m));
    if (!mat) { out.nomat.push(nm(m)); continue; }
    if (mat.isMeshStandardMaterial && !mat.name && !mat.map && mat.color && mat.color.getHex() === 0xffffff) out.nomat.push(nm(m));
    if (mat.map && !mat.map.image) out.notex.push(nm(m));
    const flat = Math.min(sz.x, sz.y, sz.z) < 0.004 && Math.max(sz.x, sz.y, sz.z) > 0.02;
    const lum = mat.color ? (mat.color.r + mat.color.g + mat.color.b) / 3 : 0;
    if (flat && !mat.map && lum > 0.8 && !mat.transparent && mat !== M.paint && !/^light|glass/.test(mat.name || '') && !mat.emissiveMap && !(mat.isShaderMaterial)) out.white.push(nm(m));
  }
  { const bs = all.filter((m) => !(m.material && m.material.map === TEX_BLOB)).map((m) => [m, boxOf(m).clone()]).filter(([, b]) => !b.isEmpty()); // floating: a piece that
    for (const [m, b] of bs) { const e = b.clone().expandByScalar(0.05); if (!bs.some(([o, x]) => o !== m && e.intersectsBox(x)) && !big.containsBox(b)) out.float.push(nm(m)); } } // touches nothing else, out in the open
  out.hub = wheels.map((w) => { // the rim's centre against the tyre's, in the wheel plane (mm), and the tyre's lowest point
    const t = new THREE.Box3(), r = new THREE.Box3();
    w.inner.traverse((o) => { if (!o.isMesh || !o.visible) return; const b = boxOf(o); if (/^tyre/.test(o.material.name || '')) t.union(b); else if (/^rim/.test(o.material.name || '') || o.material === MODEL.rimMats[0]) r.union(b); });
    if (t.isEmpty()) return [w.id, 'no tyre'];
    const tc = t.getCenter(V3()), rc = r.isEmpty() ? null : r.getCenter(V3());
    return [w.id, rc ? mm(Math.hypot(tc.x - rc.x, tc.y - rc.y)) : 'no rim', mm(t.min.y), rc ? mm(Math.abs(tc.z - rc.z)) : null];
  });
  const rows = buildWords(); out.words = rows.length; out.unknown = rows.filter((r) => r.st === 'unknown').map((r) => r.w);
  try { const L = KW.livery(); out.liv = { slots: LIVSLOTS.reduce((a, x) => a + x.options.length, 0), drawn: L.drawn.length }; } catch (e) { out.liv = String(e).slice(0, 80); }
  out.slots = PACKSLOTS.length;
  { const lv = LIVSLOTS.filter((x) => /^LIVERY/.test(x.lsec || '')).flatMap((x) => x.options); // LIVERY 1 / 2 options: all, with art, drawable here, standing in
    out.livery = { n: lv.length, art: lv.filter((o) => (o.tex || []).some((t) => t.file)).length, drawn: lv.filter((o) => drawnTex(o, 'livery').length).length, stand: lv.filter((o) => (o.tex || []).some((t) => !t.file)).length,
      list: lv.filter((o) => drawnTex(o, 'livery').length).map((o) => o.w + ' ' + o.label.slice(0, 30)).slice(0, 40) }; }
  out.faces = rimFaces().map(([id, f, neg]) => [id, f, neg]); /* rim face out of the car (+) or in (-), mirrored meshes */
  out.rims = Object.fromEntries(Object.entries(RIMSLOT).filter(([, x]) => x).map(([k, x]) => [k, x.options.length])); out.cal = wheels.reduce((a, w) => a + w.calipers.length, 0);
  for (const k of ['float', 'under', 'white', 'nomat', 'notex']) out[k] = [...new Set(out[k])].slice(0, 12);
  return out;
}
async function sweepRimSwap() { // dev: a rim from the front (or only) rim list and one from a separate rear list, live: which way
  const out = []; // they face once drawn (rimFaces rows, prefixed with the list)
  for (const a of ['front', 'rear']) {
    const rs = a === 'front' ? RIMSLOT.front || RIMSLOT.both : RIMSLOT.rear; if (!rs || !PACK) continue;
    const opts = rs.options.filter((o) => PACK.rims[o.w] && o.w !== rs.factory); if (!opts.length) continue;
    const o = opts[Math.floor(opts.length / 3)], [pid] = findSlot(rs.id); if (!pid) continue;
    setPick(pid, rs, o); state = rebuild(); dirty = true;
    for (let t = 0; t < 60 && !RIMS.has(o.w); t++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    for (const f of rimFaces()) if ((wheels.find((w) => w.id === f[0]).front ? 'front' : 'rear') === a || rs === RIMSLOT.both) out.push([a + ':' + o.w + ':' + f[0], f[1], f[2]]);
  }
  return out;
}
async function sweepBorrow() { // dev: one part from another car (FROM OTHER CARS), live: offered, mounted on this car's bones, exported
  const cands = PACKSLOTS.filter(canBorrow); if (!cands.length) return null;
  const sl = [/spoiler/i, /front bumper/i, /rear bumper/i, /^hood$/i, /exhaust/i, /skirt/i].map((re) => cands.find((x) => re.test(x.label))).find(Boolean) || cands[0];
  const t0 = performance.now(), list = await loadBorrow(sl), out = { slot: sl.label, offered: list.length, cars: new Set(list.map((o) => o.other.model)).size, ms: Math.round(performance.now() - t0) };
  const ok = list.filter((o) => has3d(sl, o)); out.mountable = ok.length; if (!ok.length) return out;
  const o = ok[Math.floor(ok.length / 2)], pid = slotPart.get(sl) || sl.part, e = geoOf(o.w); out.w = o.w; out.from = o.other.model; out.pieces = e.pieces.length; out.all = e.all;
  car.updateMatrixWorld(true); const cb = new THREE.Box3().setFromObject(bodyGroup);
  setPick(pid, sl, o); state = rebuild(); dirty = true;
  for (let t = 0; t < 80 && !piecesReady(e); t++) await new Promise((r) => setTimeout(r, 100));
  state = rebuild(); dirty = true; await new Promise((r) => setTimeout(r, 300)); car.updateMatrixWorld(true);
  const objs = (swapObjs.get(sl.id + '|' + o.w) || []).filter((x) => x.visible); out.shown = objs.length;
  if (objs.length) { const pb = new THREE.Box3(); for (const x of objs) pb.union(new THREE.Box3().setFromObject(x)); out.farCm = pb.isEmpty() ? null : Math.round(cb.distanceToPoint(pb.getCenter(V3())) * 100); }
  out.legend = /MAY NOT FIT/.test(borrowNote(o)); out.tag = !!o.other;
  const r = await api('api/export', { car: MODEL.model, picks: [[sl.id, o.w]] }); out.export = r.ok ? 'ok' : String(r.j.error || r.status);
  setPick(pid, sl, null); state = rebuild(); dirty = true;
  return out;
}
if (SWEEP) (async () => {
  await new Promise((r) => { const t = () => (window.__ready ? r() : setTimeout(t, 100)); t(); });
  await new Promise((r) => setTimeout(r, Number(Q.get('wait')) || 1500)); // factory parts mount
  let out; try { out = sweepCar(); } catch (e) { out = { car: MODEL.model, fatal: 'sweep: ' + String(e && e.stack || e).slice(0, 300), errs: SWEEP.errs }; }
  if (!out.fatal) try { out.swapFaces = await sweepRimSwap(); } catch (e) { out.swapFaces = [['swap', String(e).slice(0, 80), 0]]; }
  if (!out.fatal) try { out.borrow = await sweepBorrow(); } catch (e) { out.borrow = 'error ' + String(e && e.message || e).slice(0, 120); }
  await sweepNext(out);
})();
{ const pend = sessionStorage.getItem('kwImport'); if (pend) { sessionStorage.removeItem('kwImport'); try { const got = JSON.parse(pend); if (got.car === MODEL.model) applyImport(got); } catch (_) { /* a stale entry */ } } }
let frames = 0;
renderer.setAnimationLoop((t) => { frame(t); if (frames === 0) TIMES.firstFrame = Math.round(performance.now()); if (++frames === 20) { TIMES.carOnScreen = Math.round(performance.now()); warmHoverShaders(); window.__ready = true; tourStart(); setTimeout(updCheck, 3000, false); if (!BENCH && !Q.has('selftest')) document.title = 'KyoWorks ready'; } });
const findSlot = (id) => { for (const [pid, P] of Object.entries(PD)) { const s = P.slots.find((x) => x.id === id); if (s) return [pid, s]; } return [null, null]; };
window.KW = { times: () => ({ ...TIMES }),
  slots: (re) => Object.values(PD).flatMap((P) => P.slots).filter((s, i, a) => a.indexOf(s) === i && (!re || new RegExp(re, 'i').test(s.label + ' ' + s.id))).map((s) => ({ id: s.id, label: s.label, kind: s.kind, n: s.options.length })),
  opts: (id) => { const [, s] = findSlot(id); return s ? s.options.map((o) => ({ w: o.w, label: o.label, family: o.family })) : null; }, geo: (w) => geoOf(w), rim: (w) => PACK && PACK.rims[w], cats: () => (PACK ? PACK.cats.map((c) => ({ id: c.id, label: c.label, group: c.group, n: c.opts.length, opts: c.opts.map(([w, l]) => w + ' ' + l) })) : []), packCat: (w) => PACK && PACK.cats.filter((c) => c.opts.some(([x]) => x === w)).map((c) => ({ id: c.id, label: c.label, group: c.group, n: c.opts.length })),
  open: (id) => { const [pid, s] = findSlot(id); if (!s) return false; focusPart(pid, true); ui.slot = PD[pid].slots.indexOf(s); ui.cursor = -1; ui.optKey = ''; renderUI(); return true; },
  pickSlot: (id, i) => { const [pid, s] = findSlot(id); if (!s) return false; setPick(pid, s, i < 0 ? null : s.options[i]); state = rebuild(); dirty = true; renderUI(); return true; },
  previewSlot: (id, i) => { const [, s] = findSlot(id); if (!s) return false; preview = i == null ? null : rebuild({ slot: s, opt: s.options[i] }); dirty = true; return true; },
  livery: () => ({ slots: LIVSLOTS.length, paintZones: [...PAINT_ZONES], drawn: LIVSLOTS.flatMap((x) => x.options.filter((o) => drawnTex(o, x.layer >= 0 ? 'livery' : 'print').length).map((o) => x.id + ':' + o.w)), shown: decShown.map((e) => e && e.file) }),
  finishes: () => (MODEL ? Object.fromEntries(Object.entries(MODEL.zoneMeshes).map(([z, ms]) => [z, [ms.length, ms.filter((m) => m.material.name === 'kw-finish').length]])) : {}),
  hiddenStock: () => (MODEL ? MODEL.swapMeshes.filter((m) => !m.visible).length : 0), pack: () => ({ slots: PACKSLOTS.length, mounted: swapObjs.size, shown: shownSwap.length, cache: PK.stats() }), cars: () => CARS.length, carList: () => CARS.map((c) => [c.model, c.name, c.make, c.cls]), state: () => state, picks: () => picks, log: () => buildLog, parts, focusPart, unfocus, toggleSplit, setHover, exportCode, exported: () => exported,
  fit: () => ({ source: FIT ? 'game.json' : 'constants', records: FIT ? Object.keys(FIT).length : 0, rimFactory: { ...RIMFAC },
    tyre: Object.fromEntries(AXLES.map((a) => { const d = axleDims(a); return [a, { r0: +d.r0.toFixed(3), w0: +d.w0.toFixed(3), rim0: +(d.rim0 || 0).toFixed(3) }]; })) }),
  words: () => buildWords().map((r) => [r.w, r.st, wordLabel(r.w)]), importWords: (words) => applyImport({ car: MODEL.model, words, names: {} }),
  rimFaces, faceFix: () => wheels.map((w) => [w.id, w.faceFix]),
  calipers: () => wheels.map((w) => [w.id, w.calipers.length, w.calipers.length ? w.calipers[0].material.color.getHexString() : null]),
  motion: () => ({ still: STILL, idleOff, exposure: renderer.toneMappingExposure, flick: lights.flick, head: lights.head, brake: lights.brake, sweep: sweep.t, spin: turntable.rotation.y, hood: hoodAngle }) };

// ?benchparts=1 (with ?bench=1): the heavy case, a part with pieces picked in every pack slot of the car
if (BENCH && Q.has('benchparts')) for (const s of PACKSLOTS) { const o = s.options.find((x) => hasPieces(geoOf(x.w)) || (s.wsec === 'RIMS' && PACK.rims[x.w]) || (s.kind === 'pack_finish' && /carbon/i.test(x.label)) || (s.kind === 'pack_livery' && drawnTex(x).length)); if (o) setPick(s.part, s, o); } // + a rim, carbon on every respray
if (BENCH && Q.has('benchparts')) { state = rebuild(); dirty = true; }

// ?timing=1: load times on this PC, reported in the title (TIMING {...}): start to car on screen, first and cached hover
// of a part with pieces (and rims, liveries once there), then a car switch (the page reloads with another car)
if (Q.has('timing')) (async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const out = JSON.parse(sessionStorage.getItem('kwTiming') || '{}');
  try {
    while (!window.__ready) await wait(20);
    if (out.switchFrom) { out.carSwitch = { from: out.switchFrom, to: MODEL.model, ms: Date.now() - out.switchAt, carOnScreenMs: TIMES.carOnScreen }; delete out.switchAt; sessionStorage.removeItem('kwTiming'); document.title = 'TIMING ' + JSON.stringify(out); return; }
    out.start = { ...TIMES, car: MODEL.model };
    const hover = async (slot, i, done) => { const t = performance.now(); preview = rebuild({ slot, opt: slot.options[i] }); dirty = true; let n = 0; while (!done() && n++ < 500) await frame2(); return Math.round(performance.now() - t); };
    const ps = PACKSLOTS.find((s) => s.options.filter((o) => (geoOf(o.w) || {}).pieces && geoOf(o.w).pieces.length).length >= 2);
    if (ps) {
      const idx = ps.options.map((o, i) => [o, i]).filter(([o]) => (geoOf(o.w) || {}).pieces && geoOf(o.w).pieces.length).map(([, i]) => i);
      const shownWith = (i) => () => swapObjs.has(ps.id + '|' + ps.options[i].w) && swapObjs.get(ps.id + '|' + ps.options[i].w).some((o) => o.visible);
      out.partHover = { slot: ps.label, firstMs: await hover(ps, idx[0], shownWith(idx[0])) };
      preview = null; dirty = true; await frame2(); out.partHover.cachedMs = await hover(ps, idx[0], shownWith(idx[0]));
    }
    { // the heaviest part swap (most piece files): cold, and after the panel opened (its prefetch) and a short pause
      let best = null; for (const sl of PACKSLOTS) sl.options.forEach((o, i) => { const e = geoOf(o.w), n = e ? pieceFiles(e).length : 0; if (n && (!best || n > best[2])) best = [sl, i, n]; });
      if (best) {
        const [hs, hi] = best, js = hs.options.map((o, i) => [o, i]).filter(([o, i]) => i !== hi && hasPieces(geoOf(o.w))).map(([, i]) => i);
        const on = (i) => () => swapObjs.has(hs.id + '|' + hs.options[i].w) && swapObjs.get(hs.id + '|' + hs.options[i].w).some((o) => o.visible);
        out.heavyHover = { slot: hs.label, files: best[2], coldMs: await hover(hs, hi, on(hi)) }; preview = null; dirty = true; await frame2();
        if (js.length) { const j = js[0]; prefetchPanel(hs); await wait(250); out.heavyHover.afterOpenMs = await hover(hs, j, on(j)); preview = null; dirty = true; await frame2(); }
      }
    }
    const rs = RIMSLOT.both || RIMSLOT.front;
    if (rs) {
      const idx = rs.options.map((o, i) => [o, i]).filter(([o]) => PACK.rims[o.w]).map(([, i]) => i).slice(5, 7);
      const rimOn = (i) => () => wheels.some((w) => w.rimClones.has(rs.options[i].w) && w.rimClones.get(rs.options[i].w).visible);
      out.rimHover = { firstMs: await hover(rs, idx[0], rimOn(idx[0])), secondFirstMs: await hover(rs, idx[1], rimOn(idx[1])) };
      out.rimHover.cachedMs = await hover(rs, idx[0], rimOn(idx[0])); out.rimHover.lastRimLoadMs = TIMES.lastRim;
    }
    const fs = PACKSLOTS.find((x) => x.kind === 'pack_finish' && (MODEL.zoneMeshes[x.zone] || []).length);
    if (fs) { const i = fs.options.findIndex((o) => /carbon/i.test(o.label)), j = fs.options.findIndex((o) => /chrome/i.test(o.label));
      const on = () => (MODEL.zoneMeshes[fs.zone] || []).some((m) => m.material.name === 'kw-finish');
      out.finishHover = { slot: fs.label, firstMs: await hover(fs, i, on), otherMs: j >= 0 ? await hover(fs, j, on) : null }; }
    const lv = LIVSLOTS.find((x) => x.kind === 'pack_livery' && x.options.some((o) => drawnTex(o).length));
    if (lv) { const idx = lv.options.map((o, i) => [o, i]).filter(([o]) => drawnTex(o).length).map(([, i]) => i);
      const on = (i) => () => decShown.some((e) => e && e.file === drawnTex(lv.options[i])[0].file);
      out.liveryHover = { slot: lv.label, firstMs: await hover(lv, idx[0], on(idx[0])) }; await hover(lv, idx[1] ?? idx[0], on(idx[1] ?? idx[0])); out.liveryHover.cachedMs = await hover(lv, idx[0], on(idx[0])); }
    out.livery = { slots: LIVSLOTS.length, with3d: LIVSLOTS.map((x) => x.options.filter((o) => drawnTex(o).length).length).reduce((a, b) => a + b, 0), paintZones: PAINT_ZONES.size };
    out.finishSlots = PACKSLOTS.filter((x) => x.kind === 'pack_finish').map((x) => `${x.zone}:${(MODEL.zoneMeshes[x.zone] || []).length}`);
    if (window.KWTIMING) Object.assign(out, await window.KWTIMING()); // later steps add their own
    preview = null; const other = CARS.find((c) => c.model !== MODEL.model && c.model === (Q.get('to') || 'elegy')) || CARS.find((c) => c.model !== MODEL.model);
    Object.assign(out, { switchFrom: MODEL.model, switchAt: Date.now() }); sessionStorage.setItem('kwTiming', JSON.stringify(out));
    const u = new URL(location.href); u.searchParams.set('car', other.model); location.replace(u);
  } catch (e) { document.title = 'TIMING ' + JSON.stringify({ error: String(e && e.stack || e), ...out }); }
})();

// ?demo=1: a ~16 s scripted tour of the motion for screen recordings (scripts/kyoworks_record.py); title DEMO DONE at the end
if (Q.has('demo')) (async () => { try {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const pickIdx = (test) => curSlot().options.findIndex(test);
  const applyAt = (i) => { ui.cursor = i; previewCursor(); markOptions(); applyCursor(); };
  await wait(1700);
  focusPart('headlights'); await wait(1300);
  moveCursor(1); await wait(450); moveCursor(1); await wait(450); moveCursor(1); await wait(500); applyCursor(); await wait(1000);
  focusPart('body'); await wait(1100); ui.slot = PD.body.slots.findIndex((x) => x.kind === 'susp'); cursorFromPick(); renderUI(); await wait(300);
  const rv = valuesFor('body', ['susp']);
  applyAt(curSlot().options.indexOf(rv[0].opt)); await wait(900); applyAt(curSlot().options.indexOf(rv[rv.length - 1].opt)); await wait(900);
  applyAt(-1); await wait(900);
  focusPart('wheel_lf'); await wait(1100); ui.slot = PD.wheel_lf.slots.findIndex((x) => x.kind === 'wheel_camber_front'); cursorFromPick(); renderUI(); await wait(300);
  applyAt(pickIdx((o) => num(o.label) === -3)); await wait(800);
  ui.slot = PD.wheel_lf.slots.findIndex((x) => x.kind === 'wheel_spacing_front'); cursorFromPick(); renderUI(); await wait(300);
  applyAt(curSlot().options.length - 1); await wait(900);
  focusPart('taillights'); await wait(1300); moveCursor(1); await wait(450); moveCursor(1); await wait(600);
  focusPart('hood'); await wait(1400);
  unfocus(); await wait(1400);
  lastInput = performance.now() - 5000; await wait(2600); // the idle turntable (normally after 5 s without input)
  document.title = 'DEMO DONE';
} catch (e) { document.title = 'DEMO ERROR ' + (e && e.stack || e); } })();

// ?selftest=1: drive the real pointer/key handlers and report to the title (scripts/kyoworks_selftest.py)
// ---------------------------------------------------------------- saved builds
// SAVE BUILD (CAR panel): the build with a name, its exact picks, the plate text, its share code (when the export takes it) and
// a 320 x 180 thumbnail of the view, kept in the app data (builds.json; GET / POST /api/builds). A click loads one (on another
// car: the page switches car first and the build waits in session storage); × twice forgets it.
function savedBuildRows(sec) {
  const out = [sec('SAVED BUILDS', BUILDS.list ? `${BUILDS.list.length}` : '')];
  const r = h('div', 'kv plate'), inp = h('input', 'v'); inp.maxLength = 40; inp.spellcheck = false; inp.placeholder = 'NAME (OPTIONAL)'; inp.id = 'build-name';
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); saveBuild(inp.value); } else if (e.key === 'Escape') inp.blur(); };
  const sv = h('button', 'sbtn', BUILDS.busy ? 'SAVING' : 'SAVE BUILD'); sv.onclick = () => saveBuild(inp.value); r.append(inp, sv); out.push(r);
  if (BUILDS.err) out.push(h('div', 'empty warn', BUILDS.err));
  if (!BUILDS.list) { loadBuilds(); return out; }
  if (!BUILDS.list.length) out.push(h('div', 'empty', 'No saved builds yet. Name the build (or not) and press SAVE BUILD.'));
  const mine = (b) => (b.car === MODEL.model ? 0 : 1);
  for (const b of [...BUILDS.list].sort((a, c) => mine(a) - mine(c))) {
    const row = h('div', 'row sb' + (b.car === MODEL.model ? '' : ' other')), im = h('img', 'th'); im.alt = ''; if (b.thumb) im.src = b.thumb;
    const tx = h('span', 'nm'); tx.append(h('span', 'n', up(b.name)), h('span', 'd num', `${up(b.carName || b.car)} · ${new Date(b.t * 1000).toISOString().slice(0, 10)} · ${b.picks.length}`));
    const x = h('span', 'rs', BUILDS.confirm === b.id ? 'DELETE?' : '×'); x.title = 'Forget this build (click twice)';
    x.onclick = (e) => { e.stopPropagation(); if (BUILDS.confirm === b.id) deleteBuild(b.id); else { BUILDS.confirm = b.id; BUILDS.v++; ui.optKey = ''; renderOptions(); } };
    row.title = b.car === MODEL.model ? 'Load this build' : `Load this build (switches to the ${b.carName || b.car})`;
    row.onclick = () => { sound.ensure(); loadBuild(b); };
    row.append(im, tx, x); out.push(row);
  }
  return out;
}
async function loadBuilds() { const r = await api('api/builds'); BUILDS.list = r.ok ? r.j.builds : []; BUILDS.v++; if (!ui.part && !ui.mode) { ui.optKey = ''; renderOptions(); } return BUILDS.list; }
function viewThumb(w = 320, ht = 180) { // the view as a small JPEG: the canvas is readable right after a render, in the same task
  render(); const c = document.createElement('canvas'); c.width = w; c.height = ht; const g = c.getContext('2d');
  const k = Math.max(w / canvas.width, ht / canvas.height), dw = canvas.width * k, dh = canvas.height * k;
  g.fillStyle = '#0a0a0b'; g.fillRect(0, 0, w, ht); g.drawImage(canvas, (w - dw) / 2, (ht - dh) / 2, dw, dh);
  return c.toDataURL('image/jpeg', 0.82);
}
async function saveBuild(name) {
  if (BUILDS.busy || !MODEL) return null; BUILDS.busy = true; BUILDS.err = ''; BUILDS.v++; ui.optKey = ''; renderOptions();
  const list = BUILDS.list || await loadBuilds(), n = list.filter((b) => b.car === MODEL.model).length + 1;
  const pk = Object.values(picks).filter((p) => p.slotRef).map((p) => [p.slotRef.id, p.w]), plate = plateText() || null;
  const ex = await api('api/export', { car: MODEL.model, picks: pk, plate });
  const body = { name: (name || '').trim() || `${up(MODEL.title || MODEL.model)} ${n}`, car: MODEL.model, picks: pk, plate, code: ex.ok ? ex.j.code : null, thumb: viewThumb() };
  const r = await api('api/builds', body); BUILDS.busy = false;
  if (!r.ok) BUILDS.err = r.j.error === 'too_many_builds' ? 'At most 100 saved builds: forget one first (× twice).' : `NOT SAVED: ${up(r.j.error || r.status)}`;
  else { note('BUILD SAVED · ' + up(body.name)); sound.chime(); const i = $('#build-name'); if (i) i.value = ''; }
  await loadBuilds(); return r.ok ? r.j.id : null;
}
async function deleteBuild(id) { BUILDS.confirm = null; await api('api/builds/delete', { id }); await loadBuilds(); }
function applyBuild(b) { // -> the picks that are not on this car (none for a build saved here)
  for (const p of Object.values(picks)) setPick(p.pid || slotPart.get(p.slotRef), p.slotRef, null);
  let miss = 0; const pend = [];
  for (const [id, w] of b.picks) { const [pid, s] = findSlot(id), o = s && s.options.find((x) => x.w === w); if (o) setPick(pid, s, o); else if (canBorrow(s)) pend.push([id, w]); else miss++; }
  setPlate(b.plate || ''); state = rebuild(); preview = null; dirty = true; if (ui.part) unfocus(); ui.optKey = ''; renderUI();
  note(`LOADED · ${up(b.name)}${miss ? ` · ${miss} PICKS NOT ON THIS CAR` : ''}`); sound.chime(); startSweep();
  applyBuild.pending = pend.length ? borrowRestore(pend).then((m) => { if (m) note(`LOADED · ${up(b.name)} · ${m + miss} PICKS NOT ON THIS CAR`); return m; }) : Promise.resolve(0); // parts from other cars
  return miss;
}
async function loadBuild(b) {
  if (b.car === MODEL.model) return applyBuild(b);
  sessionStorage.setItem('kwLoadBuild', JSON.stringify(b)); note('LOADING ' + up(b.carName || b.car)); await api('api/prefs', { car: b.car });
  const u = new URL(location.href); u.searchParams.set('car', b.car); location.replace(u); return 0;
}
{ const b = sessionStorage.getItem('kwLoadBuild'); if (b) { sessionStorage.removeItem('kwLoadBuild'); try { const x = JSON.parse(b); if (x.car === MODEL.model) applyBuild(x); } catch (_) { /* a bad entry: ignore */ } } }
// ---------------------------------------------------------------- photo mode
// P: the panels go and the view fills the window (orbit and zoom as usual, no hover outline). The spec card shows in the corner as
// it will in the photo; Enter renders the view at 1920 x 1080, draws the card on it and the server saves the PNG to
// Pictures/KyoWorks (POST /api/photo). S hides the card, Esc or P leaves.
function specLines() { // the photo's spec card: [label, value] in the panel's units
  const s = viewState(), pk = (kind) => Object.values(picks).find((p) => p.kind === kind), nm = (p) => (p ? pickName(p) : 'STOCK');
  const f = wheelReadout(s, 'front'), r = wheelReadout(s, 'rear'), both = (a, b, fmt) => (fmt(a) === fmt(b) ? fmt(a) : `${fmt(a)} / ${fmt(b)}`);
  const rim = Object.values(picks).find((p) => p.slotRef && p.slotRef.wsec === 'RIMS');
  return [['PAINT', nm(pk('paint1_colour'))], ['RIMS', rim ? pickName(rim) : 'STOCK'],
    ['TYRES', both(wheelSpec(s, 'front').tyre, wheelSpec(s, 'rear').tyre, (v) => v)], ['RIM SIZE', both(wheelSpec(s, 'front').rim, wheelSpec(s, 'rear').rim, (v) => v)],
    ['OFFSET', both(wheelSpec(s, 'front').off, wheelSpec(s, 'rear').off, offU)], ['CAMBER', both(s.camber.front, s.camber.rear, (v) => fmtU(v * 180 / Math.PI, 1, '°'))],
    ['SPACING', both(spacingOf(s, 'front'), spacingOf(s, 'rear'), (v) => lenU(v * 100, true))], ['RIDE', s.ride.front || s.ride.rear ? both(-s.ride.front * 100, -s.ride.rear * 100, dropU) : 'STOCK'],
    ['WINDOWS', nm(pk('window_tints'))], ['PLATE', plateText() || '—'], ['CHANGES', String(Object.keys(picks).length)]];
}
function renderPhotoCard() {
  const c = $('#photocard'); c.hidden = !PHOTO.card; if (!PHOTO.card) return;
  const rows = specLines().map(([k, v]) => { const r = h('div', 'pr'); r.append(h('span', 'k', k), h('span', 'v', v)); return r; });
  const hd = h('div', 'ph'); hd.append(h('span', 'n', up(MODEL.title || MODEL.model)), h('span', 'm num', MODEL.model));
  const ft = h('div', 'pf'); const im = h('img'); im.src = 'assets/kyo-mark.svg'; im.alt = ''; ft.append(im, h('span', '', 'KYOWORKS'), h('span', 'num', new Date().toISOString().slice(0, 10)));
  c.replaceChildren(hd, ...rows, ft);
}
function photoMode(on) {
  if (on === PHOTO.on) return; PHOTO.on = on;
  if (on) { if (ui.part) unfocus(); if (split.on) toggleSplit(false); setHover(null); openCopy(null); }
  document.body.classList.toggle('photo', on); $('#photobar').hidden = !on;
  if (on) { renderPhotoCard(); $('#photobar [data-p=card]').firstChild.textContent = PHOTO.card ? 'SPEC CARD ON' : 'SPEC CARD OFF'; } else $('#photocard').hidden = true;
  for (const b of $('#photobar').querySelectorAll('[data-p]')) b.onclick = () => ({ card: togglePhotoCard, night: () => setNight(!STAGE.night), save: savePhoto, clip: recordClip, exit: () => photoMode(false) })[b.dataset.p]();
  $('#photobar [data-p=night]').firstChild.textContent = STAGE.night ? 'NIGHT' : 'DAY';
  dirty = true; sound.tick();
}
function togglePhotoCard() { PHOTO.card = !PHOTO.card; $('#photobar [data-p=card]').firstChild.textContent = PHOTO.card ? 'SPEC CARD ON' : 'SPEC CARD OFF'; renderPhotoCard(); }
function drawSpecCard(g, W, H) { // the card on the photo, the same as #photocard: bottom left, near-black, 1 px lines, mono values
  const k = W / 1920, pad = 18 * k, rowH = 26 * k, w = 440 * k, lines = specLines(), hh = 56 * k, fh = 34 * k, ht = hh + lines.length * rowH + fh;
  const x = 40 * k, y = H - 40 * k - ht, sans = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif', mono = '"JetBrains Mono", "Cascadia Mono", "SF Mono", Consolas, monospace';
  g.fillStyle = 'rgba(10, 10, 11, 0.9)'; g.fillRect(x, y, w, ht); g.strokeStyle = '#2a2a2e'; g.lineWidth = Math.max(1, k); g.strokeRect(x + 0.5, y + 0.5, w - 1, ht - 1);
  g.textBaseline = 'middle'; g.fillStyle = '#e8e8e8'; g.font = `600 ${17 * k}px ${sans}`; g.fillText(up(MODEL.title || MODEL.model), x + pad, y + 22 * k, w - pad * 2);
  g.fillStyle = '#5e5e64'; g.font = `${12 * k}px ${mono}`; g.fillText(MODEL.model, x + pad, y + 42 * k);
  lines.forEach(([lab, v], i) => {
    const ry = y + hh + i * rowH; g.fillStyle = '#1f1f22'; g.fillRect(x, ry, w, Math.max(1, k));
    g.fillStyle = '#5e5e64'; g.font = `${11 * k}px ${sans}`; g.textAlign = 'left'; g.fillText(lab, x + pad, ry + rowH / 2);
    g.fillStyle = '#e8e8e8'; g.font = `${13 * k}px ${mono}`; g.textAlign = 'right'; g.fillText(v, x + w - pad, ry + rowH / 2, w - 130 * k); g.textAlign = 'left';
  });
  const fy = y + hh + lines.length * rowH; g.fillStyle = '#1f1f22'; g.fillRect(x, fy, w, Math.max(1, k));
  if (PHOTO.mark && PHOTO.mark.complete) g.drawImage(PHOTO.mark, x + pad, fy + (fh - 14 * k) / 2, 14 * k, 14 * k);
  g.fillStyle = '#e8e8e8'; g.font = `600 ${11 * k}px ${sans}`; g.fillText('K Y O W O R K S', x + pad + 24 * k, fy + fh / 2);
  g.fillStyle = '#5e5e64'; g.font = `${11 * k}px ${mono}`; g.textAlign = 'right'; g.fillText(new Date().toISOString().slice(0, 10), x + w - pad, fy + fh / 2); g.textAlign = 'left';
}
function photoPNG(W = 1920, H = 1080) { // the view at W x H (the screen's size and camera aspect come back after)
  const pr = renderer.getPixelRatio(); renderer.setPixelRatio(1); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
  try {
    dirty = true; render();
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(canvas, 0, 0, W, H);
    if (PHOTO.card) drawSpecCard(g, W, H);
    return c.toDataURL('image/png');
  } finally { renderer.setPixelRatio(pr); resize(); dirty = true; }
}
// TURNTABLE CLIP (photo mode, V): one turn of the car in 5 s as a 1080p WebM (MediaRecorder on the canvas), saved with the
// photos. The car turns by the clock, so a slow frame does not stretch the clip.
async function recordClip() {
  if (REC.on || PHOTO.busy || !MODEL) return;
  const msg = $('#photobar .msg'), b = $('#photobar [data-p=clip]');
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  if (!mime || !canvas.captureStream) { msg.textContent = 'NO VIDEO RECORDING IN THIS VIEW'; return; }
  const W = 1920, H = 1080, pr = renderer.getPixelRatio(), r0 = turntable.rotation.y;
  REC.on = true; b.firstChild.textContent = 'RECORDING'; msg.textContent = '';
  renderer.setPixelRatio(1); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); dirty = true;
  const stream = canvas.captureStream(60), rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12e6 }), parts = [];
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const stopped = new Promise((res) => { rec.onstop = res; });
  try {
    rec.start(); REC.r0 = r0; REC.t0 = performance.now();
    await new Promise((res) => { REC.end = res; }); // stepRec turns the car and ends it after 5 s
    rec.stop(); await stopped;
  } finally {
    for (const t of stream.getTracks()) t.stop();
    REC.on = false; REC.t0 = null; turntable.rotation.y = r0; renderer.setPixelRatio(pr); resize(); dirty = true; shadowDirty = true;
  }
  b.firstChild.textContent = 'SAVING';
  const data = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(''); fr.readAsDataURL(new Blob(parts, { type: 'video/webm' })); });
  const r = await api('api/clip', { car: MODEL.model, webm: data }); b.firstChild.textContent = 'CLIP 5 S';
  if (r.ok) { msg.textContent = 'SAVED · ' + r.j.path; sound.chime(); } else msg.textContent = 'NOT SAVED: ' + up(r.j.error || r.status);
  return r.ok ? r.j : null;
}
function stepRec(now) {
  if (!REC.on || REC.t0 == null) return;
  const k = Math.min(1, (now - REC.t0) / 5000); turntable.rotation.y = REC.r0 + k * Math.PI * 2; dirty = true; shadowDirty = true;
  if (k >= 1 && REC.end) { const e = REC.end; REC.end = null; REC.t0 = null; e(); }
}
async function savePhoto() {
  if (PHOTO.busy || !MODEL) return null; PHOTO.busy = true; const b = $('#photobar [data-p=save]'); b.textContent = 'SAVING';
  if (!PHOTO.mark) { PHOTO.mark = new Image(); PHOTO.mark.src = 'assets/kyo-mark.svg'; await PHOTO.mark.decode().catch(() => {}); }
  const r = await api('api/photo', { car: MODEL.model, png: photoPNG() }); PHOTO.busy = false; b.textContent = 'SAVE PNG';
  const msg = $('#photobar .msg');
  if (r.ok) { msg.textContent = 'SAVED · ' + r.j.path; sound.chime(); } else msg.textContent = 'NOT SAVED: ' + up(r.j.error || r.status);
  return r.ok ? r.j : null;
}
if (Q.get('photo')) (async () => { // dev: photo mode open (screenshots); photo=save also saves one (the server's photos folder)
  while (!window.__ready || (Q.get('code') && window.__importP === undefined)) await new Promise((r) => setTimeout(r, 100));
  if (window.__importP) await window.__importP; photoMode(true); if (Q.has('night')) { setNight(Q.get('night') === '1'); await new Promise((r) => setTimeout(r, 600)); }
  if (Q.get('photo') === 'save') { const r = await savePhoto(); document.title = 'PHOTO ' + JSON.stringify(r); }
  if (Q.get('photo') === 'clip') { const r = await recordClip(); document.title = 'PHOTO ' + JSON.stringify(r); } // dev: a turntable clip
})();
if (Q.get('help')) openHelp(true, Q.get('help') === 'about' ? 'about' : 'keys'); // dev: the ? screen open (screenshots)
if (Q.get('selftest') === '1') (async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { clientX: x + cv.left, clientY: y + cv.top, pointerId: 1, bubbles: true, isPrimary: true }));
  const key = (k, target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const at = (id) => { // a canvas point where a ray actually hits the part (its centre can be hidden behind the body)
    const [cx, cy, r] = partScreen(id);
    for (let k = 0; k <= 6; k++) for (let a = 0; a < (k ? 12 : 1); a++) {
      const x = cx + Math.cos(a * Math.PI / 6) * r * k / 8, y = cy + Math.sin(a * Math.PI / 6) * r * k / 8;
      raycaster.setFromCamera(new THREE.Vector2((x / canvas.clientWidth) * 2 - 1, -(y / canvas.clientHeight) * 2 + 1), camera);
      const hh = raycaster.intersectObjects(pickables, false).find((q) => q.object.visible && q.object.parent.visible); if (hh && hh.object.userData.part === id) return [x, y];
    }
    return [cx, cy];
  };
  const click = async (x, y) => { ev('pointermove', x, y); await wait(80); ev('pointerdown', x, y); ev('pointerup', x, y); };
  const mouse = (node, type) => node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  const out = {}; const ok = (k, v) => { out[k] = v; };
  try {
    await wait(800); idleOff = true;
    ok('layout', { canvas: [canvas.clientWidth, canvas.clientHeight], left: Math.round(cv.left), top: Math.round(cv.top) });
    let [x, y] = at('wheel_rf'); await click(x, y); ok('hoverPick', ui.hover); await wait(1300);
    ok('focusWheel', ui.part); ok('tab', TABS[ui.tab][0]); ok('optRows', el.opts.querySelectorAll('.opt').length); ok('crumb', el.crumb.textContent);
    [x, y] = at('wheel_rf'); ev('pointermove', x, y); await wait(80);
    ev('pointerdown', x, y); for (let i = 1; i <= 10; i++) { ev('pointermove', x + i * 6, y + i * 10); await wait(16); } ev('pointerup', x + 60, y + 100);
    ok('camberFront', state.camber.front); ok('spacingFront', state.spacing.front); ok('picksAfterWheel', Object.keys(picks)); ok('logAfterDrag', buildLog.length);
    key('Escape'); await wait(1300); ok('afterEsc', ui.part);
    [x, y] = at('hood'); await click(x, y); await wait(1300); ok('focusHood', ui.part); ok('hoodOpen', +hoodAngle.toFixed(2)); ok('model', MODEL.model);
    key('e'); await wait(1300); ok('categoryE', ui.part);
    key('ArrowDown'); ok('previewAfterDown', !!preview); ok('cursorRow', (el.opts.querySelector('.cur .nm') || {}).textContent); ok('counter', el.counter.textContent);
    key('Enter'); ok('picksAfterEnter', Object.keys(picks).length); ok('slotRowAfterEnter', (el.slots.querySelector('.row.on') || {}).textContent);
    key('ArrowRight'); ok('slotAfterRight', curSlot().kind);
    const rows = el.opts.querySelectorAll('.opt'); mouse(rows[2], 'mouseover'); ok('rowHoverPreview', !!preview); ok('legendInfo', el.info.textContent);
    mouse(rows[2], 'click'); ok('rowClickApplied', !!picks[curSlot().id] && picks[curSlot().id].w === curSlot().options[+rows[2].dataset.i].w); mouse(el.opts, 'mouseleave');
    for (let i = 0; i < 6; i++) key('e'); await wait(1300); ok('categoryInterior', ui.part); ok('interiorTab', TABS[ui.tab][0]); ok('interiorView', camera.position.distanceTo(controls.target) < 2.2);
    key('Escape'); await wait(1300);
    [x, y] = at('body'); await click(x, y); ok('hoverAtBodyClick', ui.hover); await wait(1300); ok('focusBody', ui.part);
    const paint = [...el.slots.querySelectorAll('.row')].find((r) => r.querySelector('.nm').textContent === 'PAINT'); mouse(paint, 'click'); ok('slotClick', curSlot().kind);
    el.search.value = 'blue'; el.search.dispatchEvent(new Event('input')); ok('searchRows', ui.rows.length); ok('searchFirst', (el.opts.querySelector('.opt .nm') || {}).textContent);
    key('ArrowDown', el.search); key('Enter', el.search); ok('searchApply', picks[curSlot().id] ? pickName(picks[curSlot().id]) : null);
    key('Escape', el.search); ok('searchCleared', ui.q === '' && ui.part === 'body');
    selectSlot('susp'); renderUI();
    [x, y] = at('body'); ev('pointermove', x, y); await wait(80);
    ev('pointerdown', x, y); for (let i = 1; i <= 10; i++) { ev('pointermove', x, y - i * 8); await wait(16); } ev('pointerup', x, y - 80);
    ok('ride', state.ride); ok('bodyYAtRelease', +bodyGroup.position.y.toFixed(3)); await wait(600); ok('bodyY', +bodyGroup.position.y.toFixed(3));
    key('b'); await wait(100); ok('split', split.on); key('b');
    mouse(el.tabs.children[2], 'click'); ok('tabClick', TABS[ui.tab][0]); key('1');
    key('r'); ok('afterReset', Object.keys(picks).length); ok('logRows', el.tbody.children.length); ok('logTop', el.tbody.firstChild.textContent);
    ok('logColors', [...new Set([...el.tbody.querySelectorAll('td.mk')].map((t) => t.className))]);
    ok('keys', el.keys.textContent);
    $('#top [data-act=cars]').click(); ok('carList', { open: ui.mode === 'cars', rows: el.opts.querySelectorAll('.car').length, cars: CARS.length, current: (el.opts.querySelector('.car.applied .hx') || {}).textContent });
    el.search.value = MODEL.model; el.search.dispatchEvent(new Event('input')); ok('carSearch', ui.rows.length >= 1 && CARS[ui.rows[0]].model.includes(MODEL.model));
    { // car filters: class + make + search combined, counts, CLEAR, favourites; each refresh under 50 ms
      const cls = CARS.find((c) => c.model === MODEL.model).cls, t0 = performance.now(); FLT.cars.cls = cls; refreshList(); const tCls = performance.now() - t0;
      const nCls = ui.rows.length, allCls = ui.rows.every((i) => CARS[i].cls === cls), txt = (el.filters.querySelector('.stat') || {}).textContent || '';
      FLT.cars.sort = 'make'; refreshList(); const heads = el.opts.querySelectorAll('.sec').length; FLT.cars.sort = 'name';
      const st = el.opts.querySelector('.star'), fm = st && st.dataset.star; if (st) st.click(); const favOn = FAV.cars.includes(fm); FLT.cars.view = 'fav'; refreshList(); const favRows = ui.rows.length;
      if (fm) toggleFav('cars', fm); const clr = el.filters.querySelector('.clr'); if (clr) clr.click();
      ok('carFilters', { cls, nCls, allCls, stat: txt, ms: +tCls.toFixed(1), groups: heads, favOn, favRows, cleared: ui.rows.length === CARS.length && FLT.cars.view === 'all' && !FLT.cars.cls });
      if (!(allCls && nCls > 0 && (nCls < CARS.length || CARS.length === 1) && /OF \d+ CARS/.test(txt) && favOn && favRows === 1 && ui.rows.length === CARS.length && tCls < 50)) out.error = 'car filters wrong';
    }
    key('Escape', el.search); ok('carListClosed', ui.mode === null);
    { // organization + find: performance listed under ENGINE, not the body; Ctrl+K finds and jumps
      const ext = SECTIONS[0].flatMap(([, , ss]) => ss), eng = SECTIONS[4].flatMap(([, , ss]) => ss), perf = (s) => /^performance\.(?!exhaust)/.test(grp(s));
      const t0 = performance.now(); openFind(true); el.search.value = 'paint'; el.search.dispatchEvent(new Event('input')); const tFind = performance.now() - t0, nFind = ui.find.length;
      const target = ui.find.find((x) => x.i != null); ui.findAt = ui.find.indexOf(target); jumpFind();
      ok('organize', { extPerf: ext.filter(perf).length, engPerf: eng.filter(perf).length, extPlate: ext.filter((s) => /^plate\./.test(grp(s))).length, find: nFind, findMs: +tFind.toFixed(1), jumped: !!target && curSlot() === target.s && ui.cursor === target.i });
      if (ext.some(perf) || ext.some((s) => /^plate\./.test(grp(s))) || !nFind || !(target && curSlot() === target.s)) out.error = 'organization / find wrong';
      unfocus();
    }
    focusPart('bumper_f', true); selectSlot('ext_bumper_f_detail'); renderUI(); const tagA = el.opts.querySelectorAll('.opt .tag').length, rowsA = el.opts.querySelectorAll('.opt').length - 1;
    focusPart('body', true); ui.slot = PD.body.slots.findIndex((q) => /paint/i.test(q.label) && q.options.length > 3); cursorFromPick(); renderUI();
    const tagP = el.opts.querySelectorAll('.opt .tag').length, rowsP = el.opts.querySelectorAll('.opt').length - 1;
    ok('no3dTag', { materialRows: rowsA, materialTagged: tagA, paintTagged: tagP, paintRows: rowsP, paintSlot: curSlot().label, text: (el.opts.querySelector('.opt .tag') || {}).textContent || null });
    if (!(tagA === rowsA && rowsA > 0 && tagP < rowsP / 4)) out.error = 'NO 3D PREVIEW tag wrong'; // material slots have no 3D; paint colours mostly do
    unfocus(); await wait(300);
    // fitment 1:1 (game numbers): camber −3 = 0.09 rad = 5.16° with the top OUT; ride Lower 0.30 = the body 0.30 m lower
    ok('fitSource', KW.fit());
    const settle = async (ms = 900) => { state = rebuild(); dirty = true; await wait(ms); car.updateMatrixWorld(true); };
    const camS = PD.wheel_rf.slots.find((q) => q.kind === 'wheel_camber_front'), cm3 = camS.options.find((o) => num(o.label) === -3);
    setPick('wheel_rf', camS, cm3); await settle();
    const wr = wheels.find((w) => w.id === 'wheel_rf'), up = V3(0, 1, 0).applyQuaternion(wr.pivot.quaternion), tilt = Math.atan2(up.z * wr.sd, up.y) * 180 / Math.PI;
    ok('camberMinus3', { deg: +Math.abs(tilt).toFixed(2), top: tilt > 0 ? 'out' : 'in', rad: +state.camber.front.toFixed(4) });
    const spS = PD.wheel_rf.slots.find((q) => q.kind === 'wheel_spacing'), sp3 = spS.options.find((o) => num(o.label) === 3), z0 = wr.pivot.position.z;
    setPick('wheel_rf', spS, sp3); await settle(); const spM = +((wr.pivot.position.z - z0) * wr.sd).toFixed(4);
    ok('spacingPlus3', { m: spM, spacing: state.spacing.front, spacing2: state.spacing2.front, mapping: FITH }); // +3 = 3 cm per side: spacing + spacing2
    if (FITH === 'sum' && Math.abs(spM - 0.03) > 0.002) out.error = 'spacing +3 should move the wheel 0.03 m (spacing + spacing2)';
    setPick('wheel_rf', camS, null); setPick('wheel_rf', spS, null); await settle();
    const y0 = bodyGroup.position.y, suS = PD.body.slots.find((q) => q.kind === 'susp'), l30 = suS.options.find((o) => /^lower 0\.3$/i.test(o.label));
    setPick('body', suS, l30); await settle();
    ok('rideLower030', { m: +(y0 - bodyGroup.position.y).toFixed(3), dir: bodyGroup.position.y < y0 ? 'lower' : 'higher', pitch: +bodyGroup.rotation.z.toFixed(4) });
    const sfS = PD.body.slots.find((q) => q.kind === 'suspFront'), f22 = sfS && sfS.options.find((o) => /^lower 0\.22$/i.test(o.label));
    if (f22) {
      setPick('body', suS, null); setPick('body', sfS, f22); await settle();
      const atX = (x) => +V3(x, 0, 0).applyMatrix4(bodyGroup.matrix).y.toFixed(3);
      ok('frontLower022', { frontAxle: atX(axleX.front), rearAxle: atX(axleX.rear), pitchDeg: +(bodyGroup.rotation.z * 180 / Math.PI).toFixed(2) });
    }
    key('r'); await wait(300);
    // motion: preview lights, apply sweep, hood tween, idle turntable
    ok('bootDone', renderer.toneMappingExposure === 1 && lights.flick === 0);
    focusPart('headlights', true); await wait(300); ok('headlightsOn', lights.head); key('ArrowDown'); key('Enter'); ok('sweepStarted', sweep.t < 1);
    await wait(300); ok('sweepLight', +sweep.light.intensity.toFixed(2)); await wait(500); ok('sweepDone', sweep.t === 1 && sweep.light.intensity === 0);
    ok('flashRow', !!el.slots.querySelector('.row.flash') || 'cleared'); ok('newLogRows', el.tbody.querySelectorAll('tr.new').length);
    focusPart('taillights', true); await wait(300); ok('brakeOn', lights.brake); ok('headOffAfterLeave', lights.head);
    key('Escape'); await wait(1300); ok('lightsOffInOverview', lights.head + lights.brake);
    idleOff = false; const r0 = turntable.rotation.y; lastInput = performance.now() - 6000; await wait(400); const r1 = turntable.rotation.y; ok('idleSpins', r1 > r0);
    key('Shift'); await wait(300); ok('inputStops', Math.abs(turntable.rotation.y - r1) < 0.02);
    // EXPORT CODE: the build as a Save Garage SGV2 share code (the server encodes; tests/test_kyoworks_export.py decodes it)
    const pS = PD.body.slots.find((q) => q.kind === 'paint1_colour'); setPick('body', pS, pS.options[3]);
    const ex = await exportCode(); await wait(200);
    ok('export', ex && ex.code ? { prefix: ex.code.slice(0, 5), chars: ex.code.length, words: ex.words, importCheck: ex.importCheck,
      panel: (el.opts.querySelector('.code') || {}).textContent === ex.code || (ui.mode === 'copy' && ui.copy.text === ex.code), note: $('#note').textContent } : ex);
    setPick('body', pS, null); await wait(50); ok('exportStale', KW.exported().stale);
    { // the stage: STUDIO by default (cyclorama shown, grid hidden), DARK the plain stage; the button says which
      const was = STAGE.mode; setStage('studio'); const st = { studio: !!STAGE.studio && STAGE.studio.visible && !STAGE.grid.visible, label: $('#top [data-act=stage]').textContent };
      $('#top [data-act=stage]').click(); st.dark = STAGE.mode === 'dark' && !STAGE.studio.visible && STAGE.grid.visible && $('#top [data-act=stage]').textContent === 'DARK'; setStage(was);
      ok('stage', st); if (!(st.studio && st.dark && st.label === 'STUDIO')) out.error = 'stage toggle wrong';
    }
    { // polish: undo/redo of a pick, one slot back to stock, units, the ? screen, the remembered panel state
      const pS2 = PD.body.slots.find((q) => q.kind === 'paint1_colour'), before0 = snapKey(snapPicks());
      setPick('body', pS2, pS2.options[2]); state = rebuild(); await wait(20); const applied = !!picks[pS2.id];
      const und = histGo(-1), afterUndo = !picks[pS2.id], red = histGo(1), afterRedo = picks[pS2.id] && picks[pS2.id].w === pS2.options[2].w;
      resetSlot('body', pS2); await wait(20); const reset1 = !picks[pS2.id], undoReset = histGo(-1) && !!picks[pS2.id]; resetSlot('body', pS2); await wait(20);
      const back = snapKey(snapPicks()) === before0;
      const u0 = UNITS.imperial; toggleUnits(); const imp = UNITS.imperial !== u0 && $('#top [data-act=units]').textContent === (UNITS.imperial ? 'IMPERIAL' : 'METRIC'), units = store.get('kwUnits'); toggleUnits();
      key('?'); await wait(50); const helpOpen = !$('#help').hidden && $('#help').querySelectorAll('.hk').length > 10;
      $('#help [data-h=about]').click(); const about = ($('#help .ibody').textContent || ''); key('Escape'); await wait(30);
      const st8 = { applied, undo: und && afterUndo, redo: red && afterRedo, reset1, undoReset, back, units: imp && /^(imperial|metric)$/.test(units), help: helpOpen,
        about: /Save Garage/.test(about) && /GPL/.test(about) && /CC0/.test(about) && about.includes(window.KW_VERSION || '?'), helpClosed: $('#help').hidden, kwUI: !!store.get('kwUI') };
      ok('polish', st8); if (!Object.values(st8).every(Boolean)) out.error = 'polish (undo / reset / units / help) wrong';
    }
    { // saved builds: save, load it back exactly after a reset, forget it
      openCopy(null); unfocus(); const pS3 = PD.body.slots.find((q) => q.kind === 'paint1_colour'); setPick('body', pS3, pS3.options[4]); state = rebuild();
      const id = await saveBuild('selftest build'), b = (BUILDS.list || []).find((x) => x.id === id);
      ui.optKey = ''; renderOptions(); const row = !!el.opts.querySelector('.row.sb img.th');
      resetAll(); const miss = b ? applyBuild(b) : -1, back = !!picks[pS3.id] && picks[pS3.id].w === pS3.options[4].w;
      await deleteBuild(id); const gone = !(BUILDS.list || []).some((x) => x.id === id); resetAll();
      const sb = { saved: !!b, name: b && b.name, thumbLen: b && (b.thumb || '').length, thumb: !!(b && /^data:image\/jpeg;base64,/.test(b.thumb || '')), code: !!(b && b.code), row, miss, back, gone };
      ok('builds', sb); if (!(sb.saved && sb.thumb && sb.code && row && miss === 0 && back && gone)) out.error = 'saved builds wrong';
    }
    { // photo mode: the panels go, the card shows, Enter saves a 1920 x 1080 PNG (the selftest's own photos folder), Esc leaves
      key('p'); await wait(150); const W0 = canvas.clientWidth;
      const ph = { on: PHOTO.on && document.body.classList.contains('photo'), wide: W0 > 900, card: $('#photocard').querySelectorAll('.pr').length };
      const saved = await savePhoto(); ph.saved = !!saved && /KyoWorks-[a-z0-9]+-\d{8}-\d{6}(-\d+)?\.png$/.test(saved.name || '');
      key('Escape'); await wait(150); ph.off = !PHOTO.on && !document.body.classList.contains('photo') && canvas.clientWidth < W0;
      ok('photo', ph); if (!(ph.on && ph.wide && ph.card >= 8 && ph.saved && ph.off)) out.error = 'photo mode wrong';
    }
    { // day / night: N flips the lights' settings (no light added or removed: the same program count), the headlights come on
      const progs = renderer.info.programs.length, was = STAGE.night; setNight(false); await wait(50); const dayEnv = scene.environmentIntensity;
      key('n'); await wait(400); const nt = { night: STAGE.night, env: scene.environmentIntensity < dayEnv, head: lights.head > 0.9, saved: store.get('kwNight') === true };
      key('n'); await wait(400); nt.day = !STAGE.night && scene.environmentIntensity === dayEnv && lights.head < 0.1; nt.noRecompile = renderer.info.programs.length === progs; setNight(was);
      ok('dayNight', nt); if (!Object.values(nt).every(Boolean)) out.error = 'day / night wrong';
    }
    { // rims: every rim's spokes face away from the car (the fixture's right-hand rims face the car, as the game's exports do, and are
      // turned 180 deg, never mirrored); spacing and rim offset push each rim out, camber tips each wheel's top in
      car.updateMatrixWorld(true); const inv = car.matrixWorld.clone().invert();
      const rimAt = (w) => { const b = new THREE.Box3(); w.stockRim.traverse((o) => { if (o.isMesh) b.expandByObject(o); }); return b.applyMatrix4(inv).getCenter(V3()); };
      const outBy = (c) => { applyShape(c); car.updateMatrixWorld(true); return wheels.map((w) => Math.abs(rimAt(w).z)); };
      const c0 = { ...shape.cur }, base = outBy(c0);
      const more = (k, d) => outBy({ ...c0, [k + '.front']: c0[k + '.front'] + d, [k + '.rear']: c0[k + '.rear'] + d }).map((z, i) => z - base[i]);
      const sp = more('spacing', 0.03), ro = more('rimOff', 0.02), cb = more('camber', 0.08), faces = rimFaces(); applyShape(c0);
      const rm = { faces: faces.map((f) => f[1]), turned: wheels.filter((w) => w.faceFix).map((w) => w.id), mirrored: faces.reduce((t, f) => t + f[2], 0),
        spacingOut: sp.every((d) => d > 0.02), offsetOut: ro.every((d) => d > 0.005), camberTopIn: cb.every((d) => d < -0.005) };
      ok('rims', rm);
      if (!(faces.length === 4 && faces.every((f) => f[1] > 0) && !rm.mirrored && rm.turned.join() === 'wheel_rf,wheel_rr' && rm.spacingOut && rm.offsetOut && rm.camberTopIn)) out.error = 'rim faces / fit directions wrong';
    }
    { // PARTS FROM OTHER CARS (experimental): the toggle lists the donor's spoilers after futo's own, grouped by car (the lip is a
      // word of futo's own: listed once), with a CLASS filter and the car's name in the search; the wing mounts on futo's chassis
      // bone, the odd piece's bone is not on futo (NO MOUNT HERE); MAY NOT FIT on the rows and in the legend; TESTED applies;
      // the pick is exported, read back from the code into its slot, kept when the toggle is off and restored from a saved build
      openCopy(null); unfocus(); await wait(50);
      const sl = PACKSLOTS.find((x) => x.kind === 'pack_part' && /spoiler/i.test(x.label)), pid = sl && (slotPart.get(sl) || sl.part);
      focusPart(pid, true); ui.slot = PD[pid].slots.indexOf(sl); ui.cursor = -1; ui.optKey = ''; renderUI(); await wait(50);
      const own = sl.options.length, tog = el.filters.querySelector('[data-borrow]'), bw = { own, toggle: !!tog };
      tog.click(); for (let t = 0; t < 150 && !BORROW.lists.has(sl.id); t++) await wait(100); refreshList(); await wait(50);
      const wi = sl.options.findIndex((o) => o.other && /wing/i.test(o.label)), oi = sl.options.findIndex((o) => o.other && /odd/i.test(o.label)), w = sl.options[wi].w;
      const tagsOf = (i) => [...((el.opts.querySelector(`.opt[data-i="${i}"]`) || {}).querySelectorAll ? el.opts.querySelector(`.opt[data-i="${i}"]`).querySelectorAll('.tag') : [])].map((t) => t.textContent);
      Object.assign(bw, { listed: sl.options.length, heads: [...el.opts.querySelectorAll('.sec span:first-child')].map((x) => x.textContent), wingTags: tagsOf(wi), oddTags: tagsOf(oi),
        cls: facetsOf(sl).some((f) => f.id === 'cls'), lipOnce: sl.options.filter((o) => /lip/i.test(o.label)).length, note: (el.filters.querySelector('.fr.note') || {}).textContent || '' });
      el.search.value = 'donor'; el.search.dispatchEvent(new Event('input')); bw.search = ui.rows.filter((i) => i >= 0).map((i) => (sl.options[i].other ? 1 : 0)).join(''); key('Escape', el.search);
      const row = () => el.opts.querySelector(`.opt[data-i="${wi}"]`);
      mouse(row(), 'mouseover'); for (let t = 0; t < 50 && !piecesReady(geoOf(w)); t++) await wait(100); previewIndex(wi); renderLegend(); bw.legend = el.info.textContent;
      mouse(row(), 'click'); mouse(el.opts, 'mouseleave'); state = rebuild(); dirty = true; await wait(300); car.updateMatrixWorld(true); renderLegend(); bw.applied = el.info.textContent;
      const objs = (swapObjs.get(sl.id + '|' + w) || []).filter((o) => o.visible), bone = MODEL.root.getObjectByName('chassis') || car.getObjectByName('chassis');
      bw.mounted = objs.length; bw.onBone = objs.length > 0 && objs.every((o) => o.parent === bone);
      { const cb = new THREE.Box3(); bodyGroup.traverse((m) => { if (m.isMesh && m.visible && !objs.some((o) => { for (let n = m; n; n = n.parent) if (n === o) return true; return false; })) cb.union(new THREE.Box3().setFromObject(m)); });
        const pb = new THREE.Box3(); for (const o of objs) pb.union(new THREE.Box3().setFromObject(o)); bw.farCm = pb.isEmpty() ? null : Math.round(cb.distanceToPoint(pb.getCenter(V3())) * 100); }
      TESTED.map[sl.id + ':' + w] = { date: '2026-12-15', note: 'selftest' }; TESTED.v++; delete sl._facets; refreshList(); bw.tested = tagsOf(wi).includes('TESTED');
      delete TESTED.map[sl.id + ':' + w]; TESTED.v++; delete sl._facets;
      tog.isConnected ? tog.click() : el.filters.querySelector('[data-borrow]').click(); refreshList(); bw.offListed = sl.options.length; bw.offKeepsPick = sl.options.some((o) => o.w === w);
      const ex = await exportCode(); await wait(100); const back = ex && ex.code ? await api('api/import', { code: ex.code }) : null;
      bw.exported = !!(back && back.ok && back.j.words.includes(w) && !back.j.words.includes(sl.factory)); bw.readBack = !!(back && back.ok && back.j.borrow[w] === sl.id);
      resetAll(); BORROW.lists.clear(); sl._bkey = null; if (back && back.ok) await applyImport({ ...back.j, code: ex.code }); bw.restored = !!picks[sl.id] && picks[sl.id].w === w;
      const id = await saveBuild('borrow build'), b = (BUILDS.list || []).find((x) => x.id === id); resetAll(); BORROW.lists.clear(); sl._bkey = null;
      const miss = b ? applyBuild(b) : -1; const later = await applyBuild.pending; bw.build = miss === 0 && later === 0 && !!picks[sl.id] && picks[sl.id].w === w;
      await deleteBuild(id); resetAll(); openCopy(null); unfocus(); BORROW.on = false;
      ok('borrow', bw);
      if (!(bw.toggle && own === 2 && bw.listed === 4 && bw.heads.includes('THIS CAR') && bw.heads.includes('SYNTHETIC DONOR CAR') && bw.wingTags.includes('MAY NOT FIT') && !bw.wingTags.includes('NO MOUNT HERE')
        && bw.oddTags.includes('NO MOUNT HERE') && bw.cls && bw.lipOnce === 1 && /MAY NOT FIT/.test(bw.note) && bw.search === '11' && /MAY NOT FIT \/ MAY NOT SHOW IN GAME/.test(bw.legend) && /SYNTHETIC DONOR CAR/.test(bw.legend)
        && /APPLIED/.test(bw.applied) && bw.mounted === 1 && bw.onBone && bw.farCm !== null && bw.farCm < 40 && bw.tested && bw.offListed === own + 1 && bw.offKeepsPick && bw.exported && bw.readBack && bw.restored && bw.build)) out.error = 'parts from other cars wrong';
    }
    // the plate (CAR panel): written by Save Garage's rules; a refused plate says so under the field; COPY MANUALLY box
    openCopy(null); unfocus(); ui.optKey = ''; renderOptions(); const pin = el.opts.querySelector('.kv.plate input');
    setPlate('nztest'); const ex2 = await exportCode(); await wait(100); openCopy(null);
    setPlate('BOB RU'); const ex3 = await exportCode(); await wait(100); const err = (el.opts.querySelector('.empty.warn') || {}).textContent || '';
    setPlate(''); openCopy({ title: 'Share code', text: 'SGV2-TEST' }); await wait(50);
    const box = el.opts.querySelector('textarea'); const boxOk = !!box && box.readOnly && box.value === 'SGV2-TEST' && ui.mode === 'copy'; openCopy(null);
    ok('plate', { field: !!pin, written: ex2 && ex2.plate, refused: ex3 && ex3.error, message: err.slice(0, 40), copyBox: boxOk, after: plateText() });
    if (!(pin && ex2 && ex2.plate === 'NZT  EST' && ex3 && ex3.error === 'bad_plate' && /plate/i.test(err) && boxOk)) out.error = 'plate / copy box wrong';
  } catch (e) { ok('error', String(e && e.stack || e)); }
  document.title = 'SELFTEST ' + JSON.stringify(out);
})();
