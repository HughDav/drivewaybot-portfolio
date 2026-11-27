// Drivewaybot viewer: one canvas, the robot at any build stage, with drop-in and exploded animations.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

export const VIEWS = {
  hero: [-0.42, 0.40, 0.81],
  front: [1, 0.25, 0.25],
  rear: [-1, 0.35, 0.2],
  side: [0, 0.18, 1],
  top: [0.0001, 1, 0.0001],
};
const TARGET = new THREE.Vector3(-0.08, 0.15, 0);

export async function createViewer({ canvas, glb, meta, preserve = false, pixelRatio, shadows = true, shadowSize = 1024 }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: preserve });
  renderer.setPixelRatio(pixelRatio || Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 2, 0.01, 20);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 0.3; controls.maxDistance = 2.6;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.copy(TARGET);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c0c6, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.3);
  key.position.set(0.5, 1.3, 0.6); key.castShadow = shadows; key.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(key.shadow.camera, { left: -0.5, right: 0.5, top: 0.5, bottom: -0.5, near: 0.2, far: 3 });
  key.shadow.radius = 4;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xdfe9ff, 0.9); rim.position.set(-0.9, 0.6, -0.7); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.ShadowMaterial({ opacity: 0.22 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(glb, "");
  const root = gltf.scene; scene.add(root);

  // part id -> { node, meshes[], s:[first,last], group, base, off }
  const parts = new Map();
  root.traverse(o => { if (o.name && meta.parts[o.name] && !parts.has(o.name)) parts.set(o.name, { node: o, meshes: [] }); });
  root.traverse(o => {
    if (!o.isMesh) return;
    let p = o; while (p && !(p.name && parts.has(p.name))) p = p.parent;
    if (!p) return;
    o.castShadow = true; o.receiveShadow = true;
    o.material = o.material.clone();
    o.material.side = THREE.DoubleSide;
    o.userData.base = o.material.color.clone();
    parts.get(p.name).meshes.push(o);
  });
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), c = new THREE.Vector3();
  for (const [id, p] of parts) {
    const m = meta.parts[id];
    p.key = id; p.s = m.s; p.group = m.group; p.label = m.label;
    p.base = p.node.position.clone();
    box.setFromObject(p.node); box.getCenter(c);
    p.centre = c.clone(); p.size = box.getSize(new THREE.Vector3()).length();
    // exploded offset in world units, converted to the node's parent space below
    const off = new THREE.Vector3();
    if (p.group !== "Roomba 676") {
      off.set((c.x + 0.05) * 0.45, Math.max(0, c.y - 0.075) * 0.7 + 0.015, c.z * 0.45);
    }
    // world-space offset -> the node's parent space (gltfpack may put a scaled parent above it)
    const inv = new THREE.Matrix4().copy(p.node.parent.matrixWorld).invert();
    p.off = off.clone().applyMatrix4(inv).sub(new THREE.Vector3().applyMatrix4(inv));
    p.dropDir = new THREE.Vector3(0, 1, 0).applyMatrix4(inv).sub(new THREE.Vector3().applyMatrix4(inv));
    p.drop = 0; p.fade = 1;
  }

  const S = { stage: meta.stages.length, explode: 0, explodeTo: 0, hl: null, anims: [], spin: false, idle: 0 };
  const inStage = (p, s) => p.s[0] <= s && s <= p.s[1];

  function applyParts() {
    const hlSet = S.hl;
    for (const p of parts.values()) {
      const shown = p.fade > 0.001;
      p.node.visible = shown;
      if (!shown) continue;
      p.node.position.copy(p.base).addScaledVector(p.off, S.explode).addScaledVector(p.dropDir, p.drop);
      const op = p.fade;
      for (const m of p.meshes) {
        const mat = m.material;
        mat.color.copy(m.userData.base);
        if (mat.emissive) mat.emissive.setRGB(0, 0, 0);
        let o = op;
        if (hlSet) {
          if (hlSet.has(p.key)) {
            const t = performance.now() - S.hlAt, pulse = t < 5000 ? 0.75 + 0.25 * Math.sin(t / 260) : 1;
            mat.color.setRGB(1.0, 0.45, 0.05);
            if (mat.emissive) { mat.emissive.setRGB(1.0, 0.38, 0.0); mat.emissiveIntensity = 0.55 * pulse; }
          } else { mat.color.setRGB(0.82, 0.84, 0.86); o = Math.min(o, 0.07); }
        }
        mat.transparent = o < 0.999; mat.opacity = o; mat.depthWrite = o >= 0.999;
        m.castShadow = o >= 0.999;
      }
    }
  }
  function setStage(s, animate = true) {
    const prev = S.stage; S.stage = s; S.anims = [];
    const now = performance.now();
    const reduce = !animate || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const entering = [], leaving = [];
    for (const p of parts.values()) {
      const was = inStage(p, prev), is = inStage(p, s);
      if (reduce) { p.fade = is ? 1 : 0; p.drop = 0; continue; }
      if (is && !was) entering.push(p);
      else if (!is && was) leaving.push(p);
      else if (is) { p.fade = 1; p.drop = 0; } else p.fade = 0;
    }
    entering.sort((a, b) => a.centre.y - b.centre.y);
    entering.forEach((p, i) => { p.fade = 0; p.drop = 0.22; S.anims.push({ p, t0: now + 120 + i * 18, dur: 650, kind: "in" }); });
    leaving.forEach(p => S.anims.push({ p, t0: now, dur: 380, kind: "out" }));
    applyParts();
  }

  function setExplode(on) { S.explodeTo = on ? 1 : 0; }
  // Highlight: listed parts glow orange, everything else turns to a faint ghost, and the camera
  // swings round to frame the highlighted parts.
  function highlight(ids, frame = true) {
    S.hl = ids && ids.length ? new Set(ids) : null; S.hlAt = performance.now(); applyParts();
    if (!S.hl || !frame) return;
    const b = new THREE.Box3();
    for (const id of S.hl) { const p = parts.get(id); if (p && p.node.visible) b.expandByObject(p.node); }
    if (b.isEmpty()) return;
    const ctr = b.getCenter(new THREE.Vector3()), r = Math.max(0.05, b.getSize(new THREE.Vector3()).length() / 2);
    const dir = camera.position.clone().sub(controls.target).normalize();
    const dist = Math.min(1.3, Math.max(0.35, r / Math.sin((camera.fov * Math.PI / 180) / 2) * 1.1));
    tween = { from: camera.position.clone(), to: ctr.clone().addScaledVector(dir, dist), t0: performance.now(), tf: controls.target.clone(), tt: ctr };
  }
  // Which part is under a canvas pixel (for click-to-name)
  const ray = new THREE.Raycaster();
  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const v = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v, camera);
    const meshes = [];
    for (const p of parts.values()) if (p.node.visible) for (const m of p.meshes) if (!m.material.transparent || m.material.opacity > 0.5) meshes.push(m);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    let o = hit.object; while (o && !(o.name && parts.has(o.name))) o = o.parent;
    return o ? parts.get(o.name) : null;
  }

  let tween = null;
  function setView(name, animate = true) {
    const d = VIEWS[name] || VIEWS.hero;
    const w = canvas.clientWidth || 2, h = canvas.clientHeight || 1;
    const dist = w / h < 1.05 ? 1.4 : w / h < 1.5 ? 1.05 : 0.9;
    const to = new THREE.Vector3(...d).normalize().multiplyScalar(dist).add(TARGET);
    if (!animate) { camera.position.copy(to); controls.target.copy(TARGET); controls.update(); return; }
    tween = { from: camera.position.clone(), to, t0: performance.now(), tf: controls.target.clone(), tt: TARGET.clone() };
  }

  function resize() {
    const w = canvas.clientWidth || 2, h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.fov = w / h < 1.05 ? 40 : 28; camera.updateProjectionMatrix();
    S.dirty = true;
  }

  function tick(now) {
    let moving = false;
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / 650), e = 1 - Math.pow(1 - k, 3);
      camera.position.lerpVectors(tween.from, tween.to, e); controls.target.lerpVectors(tween.tf, tween.tt, e);
      if (k >= 1) tween = null; moving = true;
    }
    if (Math.abs(S.explode - S.explodeTo) > 0.001) {
      S.explode += (S.explodeTo - S.explode) * 0.12; moving = true;
    } else S.explode = S.explodeTo;
    if (S.anims.length) {
      S.anims = S.anims.filter(a => {
        const k = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
        const e = 1 - Math.pow(1 - k, 3);
        if (a.kind === "in") { a.p.fade = k <= 0 ? 0 : Math.min(1, e * 1.6); a.p.drop = 0.22 * (1 - e); }
        else { a.p.fade = 1 - e; a.p.drop = 0.08 * e; }
        return k < 1;
      });
      moving = true;
    }
    if (S.spin) { controls.autoRotate = true; controls.autoRotateSpeed = 0.6; } else controls.autoRotate = false;
    if (S.hl && performance.now() - S.hlAt < 5200) moving = true;   // pulse the highlight briefly
    if (moving || S.dirty) applyParts();
    const wasDirty = S.dirty; S.dirty = false;
    const changed = controls.update();
    renderer.render(scene, camera);
    // keep the loop alive only while something is moving (saves battery on phones)
    return moving || changed || S.spin || wasDirty;
  }

  resize();
  setView("hero", false);
  setStage(S.stage, false);
  return { renderer, scene, camera, controls, parts, state: S, setStage, setExplode, highlight, pick, setView, resize, tick,
           partsIn: s => [...parts.values()].filter(p => inStage(p, s)).map(p => p.key) };
}
