// 潮痕 · Vesper on its own: the planet from orbit and its five plants, in
// WebGL2. No WebGPU and no game. The planet is drawn from maps baked out of
// the game's Planet (tools/vesper/bake-viewer.js); the plants are built live
// by their generators. Open /vesper.html on the dev server
// (npm run dev:preview).
import * as THREE from 'three';
import { Orbit } from './orbit.js';
import { PlanetView, TINTS } from './planet-view.js';
import { FloraView } from './flora-view.js';
import { EXTRAS } from './ground-assets.js';
import { VolumeClouds } from './volume-clouds.js';
import { TerrainTiles } from './terrain-tiles.js';
import { DischargeArcs } from './discharge-arcs.js';
import { hazeFor } from './atmosphere.js';
import { FLORA } from '../flora/index.js';
import { nameRivers } from '../rivers.js';
import { SurfaceScatter } from './surface-scatter.js';
import { EcoPatches } from './eco-patches.js';
import { AutoAir } from './weather.js';

const $ = (id) => document.getElementById(id);
const fmt = (n, d = 0) => n.toLocaleString('zh-CN', { maximumFractionDigits: d, minimumFractionDigits: d });

const ABOUT = {
  copperCoil: ['潮池上缘与雾林滴水的湿岩缝', '叶片随湿度舒展，干燥时收卷成螺旋。'],
  windHarp: ['迎风坡 25–1,050 m 的海雾带', '扭绳主干弯向下风，爪根伸向上风；半透明叶带梳下雾水。'],
  tidalVane: ['潮间带玄武岩台阶', '涨潮被水淹没时扇叶沿褶展开，退潮露出水面时合拢成纺锤。'],
  frostWeave: ['雪线下缘与融水沟', '匍匐茎沿融水沟分枝；有融水处叶面酒红，干坡灰白卷曲。'],
  saltWindow: ['盐壳裂隙', '只有顶端的琥珀色薄窗让光进去；渗水段饱满，旧水路干瘪。'],
};
const TOGGLES = { roots: '根系', dew: '露水 / 水膜', hairs: '银毛', model: '用原模型树干（对比）', walk: '绕圈行走（按步幅前进）', layout: '陈列全部 21 块（原模型排列）' };

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;

const planet = new PlanetView(renderer), flora = new FloraView(renderer);
const orbit = new Orbit(planet.camera, canvas, { distance: 3.2, min: 1.06, max: 9 });
const tiles = new TerrainTiles(planet, null);
const params = new URLSearchParams(location.search);
if (params.get('tilepx')) tiles.pixels = Number(params.get('tilepx'));   // the most screen pixels between two vertices
const plantOrbit = new Orbit(flora.camera, canvas, { distance: 1, yaw: 0.65, pitch: 0.28 });
plantOrbit.enabled = false;
let mode = 'planet';

let pixelCap = 2;   // (the 流畅度 preset below)
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, pixelCap)); renderer.setSize(w, h, false);
  for (const c of [planet.camera, flora.camera]) { c.aspect = w / h; c.updateProjectionMatrix(); }
}
addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- planet
try {
  await planet.load((f, what) => { $('meter').style.width = `${Math.round(f * 100)}%`; if (what) $('loading-text').textContent = `读取 ${what.split('/').pop()}…`; });
  $('loading-text').textContent = '读取地形场…';
  tiles.material = planet.tileMaterial;
  await tiles.load();
} catch (e) { window.vesperFail?.(e.stack || e.message || e); throw e; }
// 盐闪 in the air over the salt flat at night (?arcs=demo: one after another, for a look)
const arcs = new DischargeArcs(planet, tiles, { centre: planet.uniforms.saltCentre.value, radius: 0.2, demo: params.get('arcs') === 'demo', hold: params.get('arcs') === 'hold' });
if (params.get('arcs') === '0') arcs.enabled = false;
// the camera may come down to a few tens of metres over the ground under it
orbit.minAlt = 4 / planet.meta.radius;   // (down among the plants and stones: surface-scatter.js)
orbit.surface = () => planet.ground ?? 1;
$('loading-text').textContent = '生成云体噪声…';
await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const vol = new VolumeClouds(renderer, planet);
// the plants, stones and creatures on the ground close by (surface-scatter.js)
const scatter = new SurfaceScatter(planet, tiles, flora);
scatter.start().catch((e) => console.warn('surface assets unavailable', e.message));
if (params.get('assets') === '0') { scatter.enabled = false; $('opt-assets').checked = false; }
// the dense ecologies, always where they are (eco-patches.js)
const eco = new EcoPatches(planet, scatter, renderer);
const ecoReady = eco.load().catch((e) => { console.warn('dense ecologies unavailable', e.message); return []; });
$('opt-assets').addEventListener('input', (e) => { scatter.enabled = eco.enabled = e.target.checked; });
if (!scatter.enabled) eco.enabled = false;
window.vesper = { planet, vol, tiles, orbit, arcs, flora, plantOrbit, scatter, eco, THREE };   // for poking at from the console
$('loading-text').textContent = '编译着色器…';
const meta = planet.meta;
$('facts').textContent = [
  `半径 ${fmt(meta.radius / 1000)} km`, `重力 ${meta.gravity.toFixed(2)} g`, `一天 ${meta.rotationPeriodHours} h`,
  `轴倾角 ${fmt(THREE.MathUtils.radToDeg(meta.axialTilt))}°`, `水域 ${fmt((1 - meta.shares.land + meta.shares.underIce) * 100)}%`,
  `潮差 ${meta.tide.range} m（大潮 ${meta.tide.spring} m）`, `最高 ${fmt(meta.heightSeen[1])} m`,
].join(' · ');

const basin = meta.basin, rDeg = THREE.MathUtils.radToDeg(basin.radiusRad);
const LANDMARKS = [
  { name: '环海', note: `淹没的陨石坑，半径 ${basin.radiusKm} km`, lon: basin.lonDeg, lat: basin.latDeg },
  { name: '西缺口', note: '坑壁的缺口，西风带着海雾由此进来', lon: basin.lonDeg - rDeg / Math.cos(THREE.MathUtils.degToRad(basin.latDeg)), lat: basin.latDeg },
  { name: '白脊盐原', note: '东侧背风盆地的盐壳', lon: meta.saltBasin.lonDeg, lat: meta.saltBasin.latDeg },
  { name: '南岸红滩', note: '南岸的红色沙滩', lon: -10, lat: -30 },
  { name: '北极冰盖', note: '高纬的雪与冰架', lon: 0, lat: 84 },
].map((m) => ({ ...m, dir: PlanetView.dirOf(m.lon, m.lat) }));
for (const m of LANDMARKS) {
  const el = document.createElement('div'); el.className = 'label'; el.textContent = m.name; el.title = m.note;
  el.addEventListener('click', () => { orbit.face(planet.toWorld(m.dir), 1.9); showReadout(m.dir, m); });
  $('labels').appendChild(el); m.el = el;
}

// the great rivers: a name on the course (halfway from orbit, the nearest
// stretch from close by), and the source and the mouth once nearer
const kmFmt = (km) => `${fmt(km)} km`;
const RIVERS = nameRivers(planet.flow.rivers, meta.radius).map((r) => {
  const dirs = r.points.map(([lon, lat]) => PlanetView.dirOf(lon, lat));
  const river = { ...r, dirs, at: dirs[Math.floor(dirs.length / 2)] };
  river.text = `${r.note ? r.note + '。' : ''}长约 ${kmFmt(Math.round(r.lengthKm / 10) * 10)}，源头 ${lonLat(r.source[0], r.source[1])}，河口 ${lonLat(r.mouth[0], r.mouth[1])}`;
  const mk = (cls, text, title, dir) => {
    const el = document.createElement('div'); el.className = `label ${cls}`; el.textContent = text; el.title = title;
    el.addEventListener('click', () => { const d = dir(); orbit.face(planet.toWorld(d), Math.min(orbit.goal.distance, cls === 'river' ? 1.6 : 1.25)); showReadout(d, { name: r.zh, note: river.text }); });
    $('labels').appendChild(el); return el;
  };
  river.el = mk('river', r.zh, river.text, () => river.at);
  river.srcEl = mk('end', `${r.zh} 源头`, `${r.zh}的源头`, () => dirs[0]);
  river.mouthEl = mk('end', `${r.zh} 河口`, `${r.zh}的河口，宽约 ${fmt(Math.round(r.mouthHalfWidthM * 2))} m`, () => dirs[dirs.length - 1]);
  return river;
});

// the dense ecologies (eco-patches.js): a name on each from a few hundred km
// down; a click flies down to where it is best seen from
const ECO = [], ZH = { windHarp: '风梳木', copperCoil: '铜卷叶', tidalVane: '潮扇', frostWeave: '霜绒毯', saltWindow: '盐窗囊', shellback: '叠甲兽', rocks: '石块', reef: '礁石' };
let flyLook = null;
ecoReady.then((list) => {
  for (const p of list) {
    const what = Object.entries(p.count).map(([k, n]) => `${ZH[k] ?? k} ${fmt(n)}`).join('、');
    const note = `${p.note}。半径 ${p.radius} m，${what}；${lonLat(p.lon, p.lat)}`;
    const el = document.createElement('div'); el.className = 'label eco'; el.textContent = p.zh; el.title = note;
    el.addEventListener('click', () => {
      const v = p.view; orbit.face(planet.toWorld(PlanetView.dirOf(v.lon, v.lat)), 1 + v.alt / meta.radius);
      flyLook = { look: v.look, tilt: 0.3 }; showReadout(p.A, { name: `${p.zh}（密集生态）`, note });
    });
    $('labels').appendChild(el); ECO.push({ el, dir: p.A });
  }
});

// start facing the drowned crater, the sun from the upper left
planet.update(0);
orbit.face(planet.toWorld(LANDMARKS[0].dir), 4.3); orbit.yaw = orbit.goal.yaw; orbit.pitch = orbit.goal.pitch;
orbit.update(0);
// ?at=lat,lon[,alt][,look]: start at a spot instead (degrees; alt in metres over the sea,
// default 60; look the heading, rad east of north, default 0).
// The sun is set from the start view just below, so it is day there.
{
  const at = (params.get('at') || '').split(',').filter((v) => v !== '').map(Number);
  if (at.length >= 2 && at.every(Number.isFinite)) {
    const [lat, lon, alt = 60, look = 0] = at;
    orbit.face(planet.toWorld(PlanetView.dirOf(lon, lat)), 1 + alt / planet.meta.radius);
    orbit.yaw = orbit.goal.yaw; orbit.pitch = orbit.goal.pitch; orbit.distance = orbit.goal.distance;
    orbit.goal.look = orbit.look = look; orbit.goal.tilt = orbit.tilt = 0.3;
    orbit.update(0);
  }
}
const sunBase = new THREE.Vector3().copy(planet.camera.position).normalize();
{
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunBase).normalize();
  sunBase.addScaledVector(right, 0.95).add(new THREE.Vector3(0, 0.5, 0)).normalize();
}
function setSun(deg) {
  planet.sun.copy(sunBase).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(deg));
  $('v-sun').textContent = `${deg}°`;
}

const U = planet.uniforms, bind = (id, fn) => { const el = $(id); const go = () => fn(el); el.addEventListener('input', go); go(); };
bind('opt-clouds', (el) => { U.cloudShadow.value = el.checked ? 1 : 0; });
// 流畅度: one preset sets everything that costs frames. The screen's pixel
// ratio; the ground mesh (the most screen pixels between two vertices,
// terrain-tiles.js); how far out the near-ground detail goes (a share of the
// visibility, 10–160 km); the volume clouds (near the planet, or only the flat
// deck) and their resolution; the surface assets' triangle budget and reach
// (surface-scatter.js), and how far off the dense ecologies are drawn
// (eco-patches.js). ?tilepx= and ?range= still override their parts.
const PERF = {
  ultra:    { zh: '极致', pr: 2,    px: 3, range: 1.5,  vol: 'auto', volq: 'high',   budget: 4e6,   reach: 1.25, eco: 6000 },
  high:     { zh: '高',   pr: 2,    px: 3, range: 1.0,  vol: 'auto', volq: 'medium', budget: 2.5e6, reach: 1,    eco: 4000 },
  standard: { zh: '标准', pr: 1.5,  px: 4, range: 0.75, vol: 'auto', volq: 'medium', budget: 1.8e6, reach: 0.85, eco: 3000 },
  smooth:   { zh: '流畅', pr: 1.25, px: 5, range: 0.5,  vol: 'auto', volq: 'medium', budget: 1.2e6, reach: 0.7,  eco: 2000 },
  saver:    { zh: '最省', pr: 1,    px: 8, range: 0.35, vol: 'off',  volq: 'medium', budget: 0.6e6, reach: 0.55, eco: 1200 },
};
let perf = PERF.high;
// 自动 能见度 / 雾层: from the region and the weather where the camera is (weather.js), following it
const autoAir = new AutoAir(planet);
let airNow = null;
if (params.get('perf') && PERF[params.get('perf')]) $('opt-perf').value = params.get('perf');
bind('opt-perf', (el) => {
  perf = PERF[el.value] || PERF.high;
  pixelCap = perf.pr; resize();
  tiles.pixels = params.get('tilepx') ? Number(params.get('tilepx')) : perf.px;
  vol.setQuality(perf.volq);
  scatter.budget = perf.budget; scatter.reachK = perf.reach;
  eco.far = perf.eco; eco.budget = perf.budget * 0.5;
  $('perf-note').textContent = `每 ${tiles.pixels} 像素一个地面顶点，近地细节到能见度的 ${Math.round(perf.range * 100)}%，`
    + (!vol.supported ? '（这块显卡不支持体积云）' : perf.vol === 'off' ? '只用平面云，' : `拉近时渐变成体积云（${perf.volq === 'high' ? '3/4' : '半'}分辨率），`)
    + `地表资产至多 ${fmt(perf.budget / 1e6, 1)} M 三角形，密集生态 ${fmt(perf.eco / 1000, 1)} km 内可见。`;
  airAndRange();
});
// how much of the cloud is drawn as a volume: near the planet, or never
function volAmount() {
  const mode = perf.vol;
  if (!vol.supported || mode === 'off' || !$('opt-clouds').checked) return 0;
  if (mode === 'on') return 1;
  return 1 - THREE.MathUtils.smoothstep(planet.camera.position.length(), 2.2, 3.0);
}
bind('opt-air', (el) => { planet.air.visible = el.checked; });
bind('opt-labels', (el) => { for (const m of LANDMARKS) m.el.hidden = !el.checked; });
bind('opt-rivers', (el) => { U.riverMark.value = el.checked ? 1 : 0; for (const r of RIVERS) r.el.hidden = r.srcEl.hidden = r.mouthEl.hidden = !el.checked; });
if (params.get('flow') === '1') $('opt-flow').checked = true;
bind('opt-flow', (el) => { U.flowShow.value = el.checked ? 1 : 0; });
// how far one sees over the ground and the sea (atmosphere.js: the low haze,
// next to none close by, full from some way off), and the near-ground
// tiles with it: full detail out to the visibility ("auto"), and coarser the
// deeper in the haze (terrain-tiles.js), so a hazier day draws fewer triangles
if (params.get('vis')) { const sel = $('opt-vis'), v = params.get('vis'); if (![...sel.options].some((o) => o.value === v)) sel.add(new Option(`${v} km`, v)); sel.value = v; }
function airAndRange() {
  const va = $('opt-vis').value, fa = $('opt-fogh').value;
  const V = va === 'auto' ? (airNow?.V ?? 10000) : Number(va) * 1000, H = fa === 'auto' ? (airNow?.H ?? 300) : Number(fa);
  const fog = hazeFor(V, H), rv = params.get('range');
  U.hazeB.value = fog.b; U.hazeS.value.x = fog.s; U.hazeS.value.y = fog.r; U.hazeS.value.z = fog.H; tiles.fog = fog;
  const km = rv ? Number(rv) : Math.min(160, Math.max(10, V / 1000 * perf.range));
  tiles.range = km > 0 ? km * 1000 : Infinity;
  scatter.visibility = V; eco.visibility = V;
  const txt = (va === 'auto' || fa === 'auto' ? `此地 ${airNow?.info ?? '…'}：` : '') + `能见度约 ${fmt(V / 1000, V < 10000 ? 1 : 0)} km，雾层约 ${fmt(Math.round(H))} m；`
    + `雾从约 ${fmt(fog.s / 1000, 1)} km 处开始出现；近地细节到 ${fmt(km)} km，雾越深处地面网格越粗。`;
  if ($('range-note').textContent !== txt) $('range-note').textContent = txt;
}
if (params.get('fogh')) { const sel = $('opt-fogh'), v = params.get('fogh'); if (![...sel.options].some((o) => o.value === v)) sel.add(new Option(`${v} m`, v)); sel.value = v; }
bind('opt-vis', airAndRange);
bind('opt-fogh', airAndRange);
// 地形夸张 is off: the ground as it is (?exag= for a look)
planet.setExag(Number(params.get('exag') || 1));
bind('opt-cover', (el) => { U.cover.value = Number(el.value); $('v-cover').textContent = `${Math.round(el.value * 100)}%`; });
bind('opt-relief', (el) => { U.relief.value = Number(el.value); $('v-relief').textContent = el.value; });
bind('opt-sun', (el) => setSun(Number(el.value)));
const habMask = {}, mapped = [...meta.species, ...(meta.fauna || [])];
for (const s of mapped) {
  habMask[s.id] = true;
  const row = document.createElement('label'); row.className = 'row';
  row.innerHTML = `<input type="checkbox" checked data-id="${s.id}" /><i class="sw" style="background:${TINTS[s.id]}"></i><span class="nm">${s.zh}</span> <span class="note">${s.en}</span>`;
  $('hab-list').appendChild(row);
}
function applyHab() {
  const on = $('opt-hab').checked;
  for (const el of $('hab-list').querySelectorAll('input')) { habMask[el.dataset.id] = el.checked; el.disabled = !on; }
  U.habOn.value = on ? 1 : 0;
  U.habMaskA.value.set(+habMask.copperCoil, +habMask.windHarp, +habMask.tidalVane);
  U.habMaskB.value.set(+habMask.frostWeave, +habMask.saltWindow, +(habMask.shellback ?? 1));
}
$('opt-hab').addEventListener('input', applyHab); $('hab-list').addEventListener('input', applyHab); applyHab();

function lonLat(lon, lat) {
  return `${fmt(Math.abs(lat), 2)}°${lat >= 0 ? 'N' : 'S'}  ${fmt(Math.abs(lon), 2)}°${lon >= 0 ? 'E' : 'W'}`;
}
function showReadout(dir, landmark = null) {
  const s = planet.sample(dir), el = $('readout');
  s.height = tiles.heightAt(dir);
  U.pick.value.copy(dir); U.pickOn.value = 1;
  const ground = s.height >= 0 ? `海拔 <b>${fmt(Math.round(s.height))} m</b>` : `水深 <b>${fmt(Math.round(-s.height))} m</b>`;
  const top = Object.entries(s.habitat).filter(([id]) => FLORA[id]).sort((a, b) => b[1] - a[1])[0];
  el.innerHTML = `${landmark ? `<div><b>${landmark.name}</b> <span class="note">${landmark.note}</span></div>` : ''}
    <div class="coord">${lonLat(s.lon, s.lat)} · ${ground}</div>
    <h2 style="margin:8px 0 4px; font-size:12px; color:var(--dim)">这一格的植物与生物密度</h2>
    ${mapped.filter((sp) => s.habitat[sp.id] !== undefined).map((sp) => `<div class="bar"><span class="nm">${sp.zh}</span><div class="track"><div class="fill" style="width:${Math.round(s.habitat[sp.id] * 100)}%; background:${TINTS[sp.id]}"></div></div><span class="note">${fmt(s.habitat[sp.id] * 100)}%</span></div>`).join('')}
    ${top[1] > 0.04 ? `<button class="btn" id="see-plant" style="margin-top:8px">看看 ${FLORA[top[0]].zh} →</button>` : '<p class="note" style="margin:6px 0 0">这里没有五种植物里的任何一种。</p>'}`;
  el.style.display = 'block';
  $('see-plant')?.addEventListener('click', () => { setMode('flora'); selectSpecies(top[0]); });
}
canvas.addEventListener('click', (e) => {
  if (mode !== 'planet' || orbit.moved) return;
  const dir = planet.pickAt(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1));
  if (dir) showReadout(dir); else { U.pickOn.value = 0; $('readout').style.display = 'none'; }
});

// ---------------------------------------------------------------- creatures and ground assets
// the five plants (generators), the creatures and the ground assets (ground-assets.js), one panel
const CATALOG = { ...FLORA, ...EXTRAS };
const GROUPS = [['植物', Object.values(FLORA)], ['生物', Object.values(EXTRAS).filter((e) => e.kind === 'fauna')], ['地表', Object.values(EXTRAS).filter((e) => e.kind === 'ground')]];
const state = { id: 'copperCoil', opts: {} };
for (const [title, list] of GROUPS) {
  if (!list.length) continue;
  const h = document.createElement('div'); h.className = 'grp'; h.textContent = title; $('species').appendChild(h);
  for (const sp of list) {
    const b = document.createElement('button'); b.className = 'btn'; b.dataset.id = sp.id;
    b.innerHTML = `<i class="sw" style="background:${TINTS[sp.id] ?? sp.tint}; margin-right:5px"></i>${sp.zh}<small>${sp.en}</small>`;
    b.addEventListener('click', () => selectSpecies(sp.id));
    $('species').appendChild(b);
  }
}
function selectSpecies(id) {
  state.id = id; state.opts = { ...CATALOG[id].defaults };
  for (const b of $('species').querySelectorAll('.btn')) b.classList.toggle('on', b.dataset.id === id);
  const sp = CATALOG[id], [where, how] = ABOUT[id] ?? sp.about;
  const size = meta.species.find((s) => s.id === id)?.size ?? sp.size;
  $('to-planet').style.display = FLORA[id] ? '' : 'none';
  const cm = (m) => m >= 1 ? `${m} m` : `${Math.round(m * 100)} cm`;
  $('flora-desc').innerHTML = `<b>${sp.zh}</b> ${sp.en} · ${cm(size[0])}–${cm(size[1])}<br><span class="note">生境：${where}</span><br>${how}`;
  // seeds
  $('seeds').innerHTML = '';
  for (const seed of sp.seeds) {
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = seed; b.dataset.seed = seed;
    b.addEventListener('click', () => { state.opts.seed = seed; rebuild(); });
    $('seeds').appendChild(b);
  }
  const rnd = document.createElement('button'); rnd.className = 'btn'; rnd.textContent = '随机';
  rnd.addEventListener('click', () => { state.opts.seed = Math.floor(Math.random() * 100000); rebuild(); });
  $('seeds').appendChild(rnd);
  // sliders
  $('params').innerHTML = '';
  for (const p of sp.params) {
    const wrap = document.createElement('div'); wrap.className = 'slider';
    wrap.innerHTML = `<div class="top"><span>${p.zh}</span><b></b></div><input type="range" min="${p.min}" max="${p.max}" step="${p.step ?? 1}" value="${state.opts[p.key]}" />${p.note ? `<div class="note">${p.note}</div>` : ''}`;
    const input = wrap.querySelector('input'), out = wrap.querySelector('b');
    const show = () => { out.textContent = Number(input.value) === 0 && /0 = /.test(p.note || '') ? '随种子' : input.value; };
    input.addEventListener('input', () => { state.opts[p.key] = Number(input.value); show(); rebuild(true); });
    show(); $('params').appendChild(wrap);
  }
  // switches
  $('toggles').innerHTML = '';
  const add = (key, text, value, set) => {
    const row = document.createElement('label'); row.className = 'row';
    row.innerHTML = `<input type="checkbox" ${value ? 'checked' : ''} /> ${text}`;
    row.querySelector('input').addEventListener('input', (e) => { set(e.target.checked); rebuild(); });
    $('toggles').appendChild(row);
  };
  for (const [key, text] of Object.entries(TOGGLES)) if (key in sp.defaults) add(key, text, sp.defaults[key], (v) => { state.opts[key] = v; });
  if (!sp.noLod) add('lod', '轻量版本（游戏远处用的 LOD）', false, (v) => { state.opts.lod = v ? 1 : 0; });
  rebuild(false, true);
  if (mode === 'flora') location.replace(`#flora=${id}`);
}
let timer = 0, lastSize = 0;
function rebuild(debounce = false, reframe = false) {
  clearTimeout(timer);
  for (const b of $('seeds').children) b.classList.toggle('on', Number(b.dataset.seed) === state.opts.seed);
  timer = setTimeout(async () => {
    $('busy').style.display = 'block';
    try {
      const p = await flora.show(state.id, state.opts);
      if (!p) return;
      const { centre, size } = { centre: flora.centre, size: flora.size };
      if (reframe || Math.abs(size - lastSize) > 0.35 * lastSize) {
        const far = size * (p.view ?? 2.8);   // a flat spread of stones wants the camera closer than a plant's box
        plantOrbit.frame(centre, far, size * 0.35, size * 7);
        if (reframe) { plantOrbit.distance = far; plantOrbit.target.copy(centre); }
        lastSize = size;
      }
      const h = p.bounds[4], tall = h >= 1 ? `${h.toFixed(2)} m` : `${(h * 100).toFixed(1)} cm`;
      if (p.extra) { $('flora-stats').textContent = `种子 ${p.config.seed} · ${p.note} · 高 ${tall} · ${fmt(p.tri)} 个三角形 · 原模型（design/vesper/${p.species.kind === 'fauna' ? 'fauna' : 'ground'}/${state.id}/）`; return; }
      $('flora-stats').textContent = `种子 ${p.config.seed} · 高 ${tall} · ${fmt(p.tri)} 个三角形 · ${p.asset ? `${p.generated ? '程序化树干' : '原模型树干'} · ${p.leaves} 片叶` : p.parts ? `手工部件 + 程序生成 · ${p.M.length} 个网格` : `${p.M.length} 个网格`} · 生成 ${fmt(p.ms)} ms`;
    } catch (e) {
      $('flora-stats').textContent = '生成失败：' + e.message; console.error(e);
    } finally { $('busy').style.display = 'none'; }
  }, debounce ? 120 : 0);
}
$('glb').addEventListener('click', () => {
  const bytes = flora.glb();
  if (!bytes) { if (flora.plant?.extra) $('flora-stats').textContent = `原模型：design/vesper/${flora.plant.species.kind === 'fauna' ? 'fauna' : 'ground'}/${state.id}/`; else if (flora.plant?.asset || flora.plant?.parts) $('flora-stats').textContent = `手工资产版：原始和烘焙后的 GLB 在 design/vesper/flora/${state.id}/`; return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
  a.download = `vesper-${state.id}-${state.opts.seed}.glb`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('to-planet').addEventListener('click', () => {
  setMode('planet'); $('opt-hab').checked = true;
  for (const el of $('hab-list').querySelectorAll('input')) el.checked = el.dataset.id === state.id;
  applyHab(); orbit.goal.distance = Math.max(orbit.goal.distance, 2.6);
});

// ---------------------------------------------------------------- modes
function setMode(m) {
  mode = m;
  $('tab-planet').classList.toggle('on', m === 'planet'); $('tab-flora').classList.toggle('on', m === 'flora');
  $('planet-panel').style.display = m === 'planet' ? '' : 'none';
  $('readout').style.display = m === 'planet' && U.pickOn.value ? 'block' : 'none';
  $('labels').style.visibility = m === 'planet' ? '' : 'hidden';
  $('flora-panel').style.display = m === 'flora' ? 'block' : 'none';
  orbit.enabled = m === 'planet'; plantOrbit.enabled = m === 'flora';
  location.replace(m === 'flora' ? `#flora=${state.id}` : '#');
}
$('tab-planet').addEventListener('click', () => setMode('planet'));
$('tab-flora').addEventListener('click', () => setMode('flora'));
const hash = /^#flora=(\w+)/.exec(location.hash);
selectSpecies(hash && CATALOG[hash[1]] ? hash[1] : 'copperCoil');
setMode(hash ? 'flora' : 'planet');

// ---------------------------------------------------------------- loop
// the first frame compiles the planet's shaders: only then take the cover away
renderer.compile(planet.scene, planet.camera);
if (vol.supported) { vol.ensure(); for (const s of [vol.depthScene, vol.marchScene, vol.accumScene, vol.compScene]) renderer.compile(s, planet.camera); }
$('loading').style.display = 'none';
const camDir = new THREE.Vector3(), w = new THREE.Vector3(), size = new THREE.Vector2(), under = new THREE.Vector3();
// the ground straight under the camera (as drawn, exaggerated), in planet radii: the
// orbit keeps above it and the near plane follows it
let lastUnder = null;
function groundUnder() {
  under.copy(planet.uniforms.camPos.value);
  const d = under.length(); under.normalize();
  const alt = Math.max(d - (planet.ground ?? 1), 1e-6) * meta.radius;
  if (lastUnder && lastUnder.dir.distanceToSquared(under) < 1e-14 && Math.abs(lastUnder.alt / alt - 1) < 0.5) return;
  const h = Math.max(0, tiles.drawnHeight(under, Math.max(0.5, alt * 0.05), planet.uniforms.exag.value));
  planet.ground = 1 + h / meta.radius;
  lastUnder = { dir: under.clone(), alt };
}
// Labels sit on the ground as drawn (exaggerated), a little above it, and
// show only over the horizon: from low down the far side of a hill of the
// sphere hides them, as it hides the ground
const groundH = new WeakMap();
function heightOf(dir) {
  let h = groundH.get(dir);
  if (h === undefined) { h = Math.max(0, tiles.heightAt(dir, 400)); if (tiles.field) groundH.set(dir, h); }
  return h;
}
function place(el, dir, lift) {
  w.copy(dir).multiplyScalar(1 + heightOf(dir) * U.exag.value / meta.radius + lift); planet.spin.localToWorld(w);
  const cam = planet.camera.position, seen = w.dot(cam) > w.lengthSq();
  if (seen) w.project(planet.camera);
  const show = seen && w.z < 1 && Math.abs(w.x) < 1.2 && Math.abs(w.y) < 1.2;
  el.style.display = show ? '' : 'none';
  if (show) { el.style.left = `${(w.x + 1) / 2 * innerWidth}px`; el.style.top = `${(1 - w.y) / 2 * innerHeight - 10}px`; }
}
function placeLabels() {
  const alt = U.camPos.value.length() - (planet.ground ?? 1);
  // from orbit the labels stand ~12 km up, as before; low down a few metres
  const lift = THREE.MathUtils.clamp(alt * 0.01, 2 / meta.radius, 0.012);
  if ($('opt-labels').checked) for (const m of LANDMARKS) place(m.el, m.dir, lift);
  for (const m of ECO) { if ($('opt-labels').checked && alt < 0.12) place(m.el, m.dir, lift * 0.5); else m.el.style.display = 'none'; }
  if (!$('opt-rivers').checked) return;
  camDir.copy(U.camPos.value).normalize();
  const close = alt < 0.25, ends = alt < 1.2;
  for (const r of RIVERS) {
    if (close) {
      // the stretch nearest under the camera
      let best = -2, at = r.at;
      for (const d of r.dirs) { const c = d.dot(camDir); if (c > best) { best = c; at = d; } }
      r.at = at;
    } else r.at = r.dirs[Math.floor(r.dirs.length / 2)];
    place(r.el, r.at, lift);
    if (ends) { place(r.srcEl, r.dirs[0], lift * 0.5); place(r.mouthEl, r.dirs[r.dirs.length - 1], lift * 0.5); }
    else r.srcEl.style.display = r.mouthEl.style.display = 'none';
  }
}
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (mode === 'planet') {
    if (flyLook && orbit.near > 0.05) { orbit.goal.look = flyLook.look; orbit.goal.tilt = flyLook.tilt; flyLook = null; }
    orbit.update(dt);
    planet.update(dt, { spinRate: $('opt-spin').checked ? Math.PI * 2 / 90 : 0, cloudRate: 0.0005 });
    groundUnder();
    U.hazeS.value.w = ((planet.ground ?? 1) - 1) * meta.radius;   // the ground haze lies on the ground under the eye
    tiles.update(planet.camera, planet.uniforms.exag.value, renderer.getDrawingBufferSize(size).y);
    arcs.update(dt);
    scatter.update(dt, U.camPos.value, planet.ground ?? 1, U.exag.value);
    eco.update(dt, U.camPos.value, U.exag.value);
    // 自动 visibility: the region and the weather under the camera
    airNow = autoAir.update(dt, camDir.copy(U.camPos.value).normalize());
    airAndRange();
    renderer.shadowMap.enabled = false;
    // the flat deck hands over to the volume as the camera comes in
    const va = volAmount();
    planet.clouds.visible = $('opt-clouds').checked && va < 0.999;
    planet.cloudUniforms.opacity.value = 0.95 * (1 - va);
    planet.render();
    vol.render(planet.camera, va, tiles);
    placeLabels();
  } else {
    if (flora.follow) {
      // a lone walker: the camera keeps its offset and goes along (first frame: from the framed centre to it)
      const p = flora.follow(), d = p.clone().sub(flora.followLast ?? flora.centre);
      plantOrbit.target.add(d); plantOrbit.goal.target.add(d); flora.followLast = p.clone();
    }
    plantOrbit.update(dt);
    renderer.shadowMap.enabled = true;
    flora.render();
  }
});
