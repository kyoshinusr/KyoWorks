// KyoWorks pack assets: the car's own option data (/models/car.json) and its part, rim, tyre and plate .glb files and
// livery/sticker images (/models/f/<file>), loaded lazily from the imported model export and kept in one LRU cache.
// Images decode off the main thread (createImageBitmap); a cap on bytes keeps memory bounded; prefetch() warms the
// rows around the cursor at low priority. Nothing is stored anywhere: the browser cache revalidates by ETag.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BUDGET = 300 * 1024 * 1024; // bytes of decoded assets (glb bytes, image pixels x 4)
const cache = new Map(); // url -> { p: Promise, bytes, v, used }
let total = 0;
const loader = new GLTFLoader();

function evict() {
  if (total <= BUDGET) return;
  const old = [...cache.entries()].filter(([, e]) => e.v && !e.pinned).sort((a, b) => a[1].used - b[1].used);
  for (const [url, e] of old) {
    if (total <= BUDGET * 0.85) break;
    cache.delete(url); total -= e.bytes;
    if (e.v && e.v.isTexture) e.v.dispose(); // glb templates: their clones may still be on the car; three frees on GC
  }
}
function get(url, make) {
  let e = cache.get(url);
  if (!e) {
    e = { p: null, bytes: 0, v: null, used: performance.now() };
    e.p = make().then(([v, bytes]) => { e.v = v; e.bytes = bytes; total += bytes; evict(); return v; }, (err) => { cache.delete(url); throw err; });
    cache.set(url, e);
  }
  e.used = performance.now();
  return e.p;
}
export const has = (file) => { const e = cache.get(fileUrl(file)); return !!(e && e.v); };
export const peek = (file) => { const e = cache.get(fileUrl(file)); if (e) e.used = performance.now(); return e ? e.v : null; };
export const fileUrl = (file) => `models/f/${file}`;

// a glb as a template scene: callers clone it (geometry and materials are shared between clones)
export function glb(file) {
  return get(fileUrl(file), async () => {
    const r = await fetch(fileUrl(file)); if (!r.ok) throw new Error(`${file}: ${r.status}`);
    const buf = await r.arrayBuffer(); const g = await loader.parseAsync(buf, '');
    g.scene.traverse((o) => { const a = g.parser.associations.get(o); if (a && a.meshes != null && o.isMesh) o.userData.meshDef = g.parser.json.meshes[a.meshes].name; }); // rim zone maps go by glTF mesh name
    return [g.scene, buf.byteLength];
  });
}
// an image as a texture, decoded off the main thread; sRGB, no mipmaps (decals are sampled close up)
export function texture(file) {
  return get(fileUrl(file), async () => {
    const r = await fetch(fileUrl(file)); if (!r.ok) throw new Error(`${file}: ${r.status}`);
    const bmp = await createImageBitmap(await r.blob(), { imageOrientation: 'none', premultiplyAlpha: 'none' }); // glTF UVs: top-left origin
    const t = new THREE.Texture(bmp); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true; // repeat: patterns tile (placed decals stop at their edges in the shader)
    return [t, bmp.width * bmp.height * 4];
  });
}
// low-priority warm-up, two at a time, newest request first (the rows around the cursor change as it moves)
const queue = []; let running = 0;
export function prefetch(files, kind = 'glb') {
  for (const f of files) if (f && !cache.has(fileUrl(f)) && !queue.some((q) => q[0] === f)) queue.unshift([f, kind]);
  queue.length = Math.min(queue.length, 24); pump();
}
function pump() {
  while (running < 2 && queue.length) {
    const [f, kind] = queue.shift(); running++;
    (kind === 'tex' ? texture(f) : glb(f)).catch(() => {}).finally(() => { running--; pump(); });
  }
}
export const stats = () => ({ entries: cache.size, mb: +(total / 1048576).toFixed(1), budgetMb: BUDGET / 1048576, queued: queue.length });

// the car's own option data: categories, part geometry, prints, rims (scripts/kyoworks_serve.py Models.car_data)
export async function carData(model) {
  const r = await fetch(`models/car.json?car=${encodeURIComponent(model)}`);
  return r.ok ? r.json() : null;
}
