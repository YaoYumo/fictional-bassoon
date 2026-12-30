// A small orbit camera for the Vesper viewer: drag to turn, wheel or pinch to
// zoom, and a short glide whenever the target changes. It has no
// dependencies past three (node_modules, and with it three/addons, is not
// shipped with the repository).
import * as THREE from 'three';

export class Orbit {
  constructor(camera, dom, { target = new THREE.Vector3(), distance = 3, min = 1.2, max = 8, yaw = 0, pitch = 0.2 } = {}) {
    Object.assign(this, { camera, dom, target: target.clone(), distance, min, max, yaw, pitch });
    this.goal = { yaw, pitch, distance, target: target.clone() };
    this.enabled = true; this.moved = false;
    // with a surface (a function giving the radius of the ground under the
    // camera) zoom works on the height over it, down to minAlt, and the view
    // tips up toward the horizon on the way down
    this.surface = null; this.minAlt = 0;
    const pointers = new Map();
    let last = null, pinch = 0;
    dom.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      dom.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]);
      last = [e.clientX, e.clientY]; this.moved = false;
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
      // turning slows as the camera nears the surface
      const alt = this.surface ? Math.max(this.goal.distance - this.surface(), this.minAlt) : this.goal.distance - this.min * 0.92;
      const k = 0.005 * Math.min(1, alt / 1.2 + 0.15 * Math.min(1, alt / 0.05));
      this.goal.yaw -= dx * k; this.goal.pitch = THREE.MathUtils.clamp(this.goal.pitch + dy * k, -1.45, 1.45);
    });
    const up = (e) => { pointers.delete(e.pointerId); pinch = 0; };
    dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up);
    dom.addEventListener('wheel', (e) => { if (!this.enabled) return; e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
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
    this.yaw += (this.goal.yaw - this.yaw) * a; this.pitch += (this.goal.pitch - this.pitch) * a;
    // glide in log height when near the ground, so a long way down takes no longer than a short one
    if (this.surface) {
      const s = this.surface();
      this.goal.distance = Math.max(this.goal.distance, s + this.minAlt);
      const h0 = Math.max(this.distance - s, this.minAlt), h1 = Math.max(this.goal.distance - s, this.minAlt);
      this.distance = s + Math.exp(Math.log(h0) + (Math.log(h1) - Math.log(h0)) * a);
    } else this.distance += (this.goal.distance - this.distance) * a;
    this.target.lerp(this.goal.target, a);
    const c = Math.cos(this.pitch);
    this.camera.position.set(Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c).multiplyScalar(this.distance).add(this.target);
    this.camera.lookAt(this.target);
    if (this.surface) {
      // from about 40 km down, tip the view up toward the horizon (to 77° by the ground)
      const alt = Math.max(this.distance - this.surface(), 0);
      const t = 1 - THREE.MathUtils.smoothstep(Math.log(alt), Math.log(0.0004), Math.log(0.04));
      this.camera.rotateX(1.35 * t);
    }
  }
}
