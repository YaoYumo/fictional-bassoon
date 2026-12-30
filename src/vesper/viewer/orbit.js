// A small orbit camera for the Vesper viewer: drag to turn, wheel or pinch to
// zoom, and a short glide whenever the target changes. It has no
// dependencies past three (node_modules, and with it three/addons, is not
// shipped with the repository).
//
// Down by the ground (under ~40 km, `this.near` from 0 to 1) it becomes a
// look-around camera: dragging turns the view (heading and how far up it
// looks), the right button or Shift+drag moves over the ground along the
// heading, and so do W/A/S/D or the arrow keys (Q/E turn). From high up
// everything is as before: the view looks at the planet's centre, north up.
import * as THREE from 'three';

const _up = new THREE.Vector3(), _north = new THREE.Vector3(), _east = new THREE.Vector3(), _f = new THREE.Vector3(), _cu = new THREE.Vector3(), _m = new THREE.Matrix4();
const TIP = 1.35;           // how far the view tips up from straight down by the ground (rad; pi/2 is the horizon)

export class Orbit {
  constructor(camera, dom, { target = new THREE.Vector3(), distance = 3, min = 1.2, max = 8, yaw = 0, pitch = 0.2 } = {}) {
    Object.assign(this, { camera, dom, target: target.clone(), distance, min, max, yaw, pitch });
    this.goal = { yaw, pitch, distance, target: target.clone(), look: 0, tilt: 0 };
    this.look = 0; this.tilt = 0;      // heading (rad east of north) and the extra tilt up from TIP
    this.near = 0;                     // 0 high up .. 1 at the ground
    this.enabled = true; this.moved = false;
    // with a surface (a function giving the radius of the ground under the
    // camera) zoom works on the height over it, down to minAlt, and the view
    // tips up toward the horizon on the way down
    this.surface = null; this.minAlt = 0;
    this.keys = new Set();
    const pointers = new Map();
    let last = null, pinch = 0, button = 0;
    dom.addEventListener('contextmenu', (e) => { if (this.enabled) e.preventDefault(); });
    dom.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      dom.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]);
      last = [e.clientX, e.clientY]; this.moved = false; button = e.button === 2 || e.shiftKey ? 2 : 0;
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
    });
    dom.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) this.zoom(pinch / d); pinch = d; return;
      }
      const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY];
      if (Math.abs(dx) + Math.abs(dy) > 2) this.moved = true;
      if (this.near > 0.5 && button === 0) {
        // look around: the scene follows the pointer
        this.goal.look -= dx * 0.0035;
        this.goal.tilt = THREE.MathUtils.clamp(this.goal.tilt + dy * 0.0035, 0.05 - TIP, 2.75 - TIP);
        return;
      }
      // turning slows as the camera nears the surface
      const alt = this.surface ? Math.max(this.goal.distance - this.surface(), this.minAlt) : this.goal.distance - this.min * 0.92;
      const k = 0.005 * Math.min(1, alt / 1.2 + 0.15 * Math.min(1, alt / 0.05));
      this.travel(dy * k, -dx * k);
    });
    const up = (e) => { pointers.delete(e.pointerId); pinch = 0; };
    dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up);
    dom.addEventListener('wheel', (e) => { if (!this.enabled) return; e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
    const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName ?? '');
    addEventListener('keydown', (e) => { if (!typing(e) && !e.ctrlKey && !e.metaKey) this.keys.add(e.code); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }
  // move over the planet: `forward` along the heading, `right` across it (radians of arc)
  travel(forward, right) {
    const c = Math.cos(this.look), s = Math.sin(this.look);
    const north = forward * c - right * s, east = forward * s + right * c;
    this.goal.pitch = THREE.MathUtils.clamp(this.goal.pitch + north, -1.45, 1.45);
    this.goal.yaw += east / Math.max(Math.cos(this.goal.pitch), 0.12);
  }
  zoom(f) {
    if (!this.surface) { this.goal.distance = THREE.MathUtils.clamp(this.goal.distance * f, this.min, this.max); return; }
    const s = this.surface(), alt = Math.max(this.goal.distance - s, this.minAlt);
    this.goal.distance = s + THREE.MathUtils.clamp(alt * f, this.minAlt, this.max - s);
  }
  // aim so that world direction `dir` faces the camera
  face(dir, distance = this.goal.distance) {
    const d = dir.clone().normalize();
    this.goal.yaw = Math.atan2(d.x, d.z); this.goal.pitch = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
    this.goal.distance = distance;
    // take the short way round
    while (this.goal.yaw - this.yaw > Math.PI) this.goal.yaw -= 2 * Math.PI;
    while (this.goal.yaw - this.yaw < -Math.PI) this.goal.yaw += 2 * Math.PI;
  }
  frame(target, distance, min, max) {
    this.goal.target.copy(target); this.goal.distance = distance; this.min = min; this.max = max;
  }
  update(dt) {
    const a = 1 - Math.exp(-dt * 9);
    // keys: walk (or fly) along the heading, at a pace that grows with the height
    if (this.enabled && this.keys.size) {
      const K = this.keys, has = (...c) => c.some((k) => K.has(k));
      const f = (has('KeyW', 'ArrowUp') ? 1 : 0) - (has('KeyS', 'ArrowDown') ? 1 : 0), r = (has('KeyD', 'ArrowRight') ? 1 : 0) - (has('KeyA', 'ArrowLeft') ? 1 : 0);
      const turn = (has('KeyE') ? 1 : 0) - (has('KeyQ') ? 1 : 0);
      const alt = this.surface ? Math.max(this.distance - this.surface(), this.minAlt) : this.distance - 1;
      const step = Math.max(alt, 4 * this.minAlt) * 0.6 * dt * (K.has('ShiftLeft') || K.has('ShiftRight') ? 4 : 1);
      if (f || r) this.travel(f * step, r * step);
      if (turn) this.goal.look += turn * 1.2 * dt;
    }
    // high up again, north comes back to the top of the screen
    if (this.near < 0.05) { this.goal.look = Math.atan2(Math.sin(this.goal.look), Math.cos(this.goal.look)) * (1 - a * 0.5); this.goal.tilt *= 1 - a * 0.5; }
    this.yaw += (this.goal.yaw - this.yaw) * a; this.pitch += (this.goal.pitch - this.pitch) * a;
    this.look += (this.goal.look - this.look) * a; this.tilt += (this.goal.tilt - this.tilt) * a;
    if (Math.abs(this.look) > 2 * Math.PI && Math.abs(this.goal.look) > 2 * Math.PI) { const w = 2 * Math.PI * Math.trunc(this.look / (2 * Math.PI)); this.look -= w; this.goal.look -= w; }
    // glide in log height when near the ground, so a long way down takes no longer than a short one
    if (this.surface) {
      const s = this.surface();
      this.goal.distance = Math.max(this.goal.distance, s + this.minAlt);
      const h0 = Math.max(this.distance - s, this.minAlt), h1 = Math.max(this.goal.distance - s, this.minAlt);
      this.distance = s + Math.exp(Math.log(h0) + (Math.log(h1) - Math.log(h0)) * a);
    } else this.distance += (this.goal.distance - this.distance) * a;
    this.target.lerp(this.goal.target, a);
    const c = Math.cos(this.pitch);
    _up.set(Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c);
    this.camera.position.copy(_up).multiplyScalar(this.distance).add(this.target);
    // from about 40 km down, tip the view up toward the horizon (to 77° by the ground)
    this.near = 0;
    if (this.surface) {
      const alt = Math.max(this.distance - this.surface(), 0);
      this.near = 1 - THREE.MathUtils.smoothstep(Math.log(alt), Math.log(0.0004), Math.log(0.04));
    }
    // the local frame: up, north (toward +y), east; the heading turns north about up
    _north.set(-Math.sin(this.pitch) * Math.sin(this.yaw), c, -Math.sin(this.pitch) * Math.cos(this.yaw));
    _east.crossVectors(_north, _up);
    const h = _f.copy(_north).multiplyScalar(Math.cos(this.look)).addScaledVector(_east, Math.sin(this.look));   // heading
    const right = _east.copy(h).cross(_up);                                                                      // heading x up
    const p = this.near * THREE.MathUtils.clamp(TIP + this.tilt, 0.05, 2.75);                                   // 0 = straight down
    const fwd = h.multiplyScalar(Math.sin(p)).addScaledVector(_up, -Math.cos(p));
    _cu.crossVectors(right, fwd);
    _m.makeBasis(right, _cu, fwd.negate());
    this.camera.quaternion.setFromRotationMatrix(_m);
  }
}
