/* ============================================================
   远山 Lite · 3D 展厅
   - 读取开源仓库里的 robot.urdf 与 7 个 STL 网格，不依赖构建工具
   - 默认全部关节 0° 初始姿态
   - 滑杆、键盘、末端小球三种方式驱动同一套 URDF 关节
   - 末端小球拖动使用 CCD 逆运动学，让机械臂末端跟随小球
   ============================================================ */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DEG = Math.PI / 180;
const MODEL_BASE = new URL('./models/lite/', import.meta.url).href;

/* 关节的中文名（键是 URDF 里的 joint name） */
const JOINT_INFO = {
  joint1_yaw:   { code: 'J1', num: '1号', label: '底座回转' },
  joint2_arm:   { code: 'J2', num: '2号', label: '大臂俯仰' },
  joint3_fore:  { code: 'J3', num: '3号', label: '小臂俯仰' },
  joint4_roll:  { code: 'J4', num: '4号', label: '腕部回转' },
  joint5_wrist: { code: 'J5', num: '5号', label: '腕部俯仰' },
  joint6_roll:  { code: 'J6', num: '6号', label: '末端旋转' },
};

/* 键盘控制：每个关节一对按键。dir = +1 关节角增大，-1 减小
   AD 一号 / WS 二号 / IK 三号 / JL 四号 / FH 五号 / ZX 六号 */
const KEY_BINDINGS = [
  { joint: 'joint1_yaw',   keys: [{ code: 'KeyA', label: 'A', dir: -1 }, { code: 'KeyD', label: 'D', dir: 1 }] },
  { joint: 'joint2_arm',   keys: [{ code: 'KeyW', label: 'W', dir: 1 },  { code: 'KeyS', label: 'S', dir: -1 }] },
  { joint: 'joint3_fore',  keys: [{ code: 'KeyI', label: 'I', dir: 1 },  { code: 'KeyK', label: 'K', dir: -1 }] },
  { joint: 'joint4_roll',  keys: [{ code: 'KeyJ', label: 'J', dir: -1 }, { code: 'KeyL', label: 'L', dir: 1 }] },
  { joint: 'joint5_wrist', keys: [{ code: 'KeyF', label: 'F', dir: 1 },  { code: 'KeyH', label: 'H', dir: -1 }] },
  { joint: 'joint6_roll',  keys: [{ code: 'KeyZ', label: 'Z', dir: -1 }, { code: 'KeyX', label: 'X', dir: 1 }] },
];

const KEY_SPEED = 80 * DEG;   // 键盘控制角速度：80°/s
const IK_ITERATIONS = 6;      // 每帧 CCD 迭代次数
const IK_DAMPING = 0.65;      // CCD 单步阻尼

const $ = (id) => document.getElementById(id);
const stageEl = $('stage');
const els = {
  joints: $('joints'),
  loading: $('stageLoading'),
  loadingText: $('stageLoadingText'),
  fallback: $('stageFallback'),
  fallbackText: $('stageFallbackText'),
  eeX: $('eeX'), eeY: $('eeY'), eeZ: $('eeZ'),
  btnAutoRotate: $('btnAutoRotate'),
  btnResetView: $('btnResetView'),
  btnZero: $('btnZero'),
  btnKeyMode: $('btnKeyMode'),
  keyPanel: $('keyPanel'),
  stageBarNote: $('stageBarNote'),
};

let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let robot = null;
let joints = [];
let eeLink = null;
let eeTipLocal = new THREE.Vector3();
let unitToMm = 1;
let groundY = 0;
let boundsCenter = new THREE.Vector3();
let boundsRadius = 1;

let loaded = false;
let userMovedView = false;
let homeView = { pos: new THREE.Vector3(), target: new THREE.Vector3() };

/* 键盘控制状态 */
let keyboardMode = false;
const activeKeys = new Set();            // 当前按下的按键 code
const keyBindingByCode = new Map();      // code -> { jointIndex, dir }
const keyButtonsByCode = new Map();      // code -> 按键按钮元素

/* 末端小球拖动状态 */
let handleBall = null;
let handleRadius = 1;
const handleBasePoint = new THREE.Vector3(); // 关节 1 旋转中心（固定在基座上）
let armMaxReach = 1;
let dragging = false;
let activePointerId = null;
const dragPlane = new THREE.Plane();
const dragTarget = new THREE.Vector3();
const dragOffset = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const _camDir = new THREE.Vector3();
const _planeHit = new THREE.Vector3();
const _tipWorld = new THREE.Vector3();
const _handleWorld = new THREE.Vector3();

const _q = new THREE.Quaternion();

/* ---------------- 小工具 ---------------- */

function parseVec(str, fallback = [0, 0, 0]) {
  if (!str) return fallback.slice();
  const v = str.trim().split(/\s+/).map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? v : fallback.slice();
}

function directChildren(el, tag) {
  return Array.from(el.children).filter((c) => c.tagName === tag);
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/* URDF 的 rpy 是固定轴 XYZ（等价于 Rz·Ry·Rx） */
function rpyToQuat(rpy) {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rpy[0], rpy[1], rpy[2], 'ZYX'));
}

function showFallback(message) {
  if (els.loading) els.loading.classList.add('is-hidden');
  if (els.fallback) {
    els.fallback.hidden = false;
    if (message) els.fallbackText.textContent = message;
  }
}

/* ---------------- 读取 URDF + STL ---------------- */

async function loadLiteRobot(onProgress) {
  const urdfUrl = new URL('robot.urdf', MODEL_BASE);
  const res = await fetch(urdfUrl);
  if (!res.ok) throw new Error('URDF HTTP ' + res.status);
  const text = await res.text();

  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('URDF 解析失败');
  const robotEl = xml.documentElement;

  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x272c34,
    metalness: 0.42,
    roughness: 0.38,
    clearcoat: 0.55,
    clearcoatRoughness: 0.4,
    envMapIntensity: 1.25,
  });

  const linkEls = directChildren(robotEl, 'link');
  const jointEls = directChildren(robotEl, 'joint');

  /* 1. 每个 link 一个 Group，收集 visual 里的 STL */
  const linkGroups = new Map();
  const meshJobs = [];
  for (const linkEl of linkEls) {
    const name = linkEl.getAttribute('name');
    const group = new THREE.Group();
    group.name = name;
    linkGroups.set(name, group);

    for (const visual of directChildren(linkEl, 'visual')) {
      const geometryEl = directChildren(visual, 'geometry')[0];
      const meshEl = geometryEl ? directChildren(geometryEl, 'mesh')[0] : null;
      const filename = meshEl ? meshEl.getAttribute('filename') : null;
      if (!filename) continue;

      const originEl = directChildren(visual, 'origin')[0];
      meshJobs.push({
        group,
        filename,
        xyz: parseVec(originEl && originEl.getAttribute('xyz')),
        rpy: parseVec(originEl && originEl.getAttribute('rpy')),
        scale: parseVec(meshEl.getAttribute('scale'), [1, 1, 1]),
      });
    }
  }

  const stlLoader = new STLLoader();
  let done = 0;
  await Promise.all(meshJobs.map(async (job) => {
    const geometry = await stlLoader.loadAsync(new URL(job.filename, MODEL_BASE).href);
    geometry.computeVertexNormals();

    const mesh = new THREE.Mesh(geometry, bodyMaterial);
    mesh.name = job.filename;
    mesh.position.set(job.xyz[0], job.xyz[1], job.xyz[2]);
    mesh.quaternion.copy(rpyToQuat(job.rpy));
    mesh.scale.set(job.scale[0], job.scale[1], job.scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    job.group.add(mesh);

    done += 1;
    onProgress(done, meshJobs.length);
  }));

  /* 2. 按 URDF 的 parent → child 拼关节树，解析关节限位与转轴 */
  const jointList = [];
  const childLinks = new Set();

  for (const jointEl of jointEls) {
    const name = jointEl.getAttribute('name');
    const type = jointEl.getAttribute('type');
    const parentName = directChildren(jointEl, 'parent')[0]?.getAttribute('link');
    const childName = directChildren(jointEl, 'child')[0]?.getAttribute('link');
    const parent = linkGroups.get(parentName);
    const child = linkGroups.get(childName);
    if (!parent || !child) continue;

    const originEl = directChildren(jointEl, 'origin')[0];
    const xyz = parseVec(originEl && originEl.getAttribute('xyz'));
    const rpy = parseVec(originEl && originEl.getAttribute('rpy'));

    const holder = new THREE.Group();
    holder.name = `${name}_frame`;
    holder.position.set(xyz[0], xyz[1], xyz[2]);
    const baseQuat = rpyToQuat(rpy);
    holder.quaternion.copy(baseQuat);
    parent.add(holder);
    holder.add(child);
    childLinks.add(childName);

    const movable = type === 'revolute' || type === 'continuous';
    if (!movable) continue;

    let min = -Math.PI;
    let max = Math.PI;
    const limitEl = directChildren(jointEl, 'limit')[0];
    if (limitEl) {
      const lo = parseFloat(limitEl.getAttribute('lower'));
      const hi = parseFloat(limitEl.getAttribute('upper'));
      if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
        min = lo;
        max = hi;
      }
    }

    const axisEl = directChildren(jointEl, 'axis')[0];
    const axis = new THREE.Vector3(...parseVec(axisEl && axisEl.getAttribute('xyz'), [1, 0, 0])).normalize();
    const info = JOINT_INFO[name] || { code: 'J' + (jointList.length + 1), label: name };

    jointList.push({
      name, type, min, max, axis, holder, baseQuat,
      value: 0,
      code: info.code,
      label: info.label,
      input: null, output: null,
    });
  }

  /* 3. 没有被任何关节当作 child 的 link 就是根 */
  const robotRoot = new THREE.Group();
  robotRoot.name = 'YS-Lite';
  for (const [name, group] of linkGroups) {
    if (!childLinks.has(name)) robotRoot.add(group);
  }

  return { robot: robotRoot, linkGroups, joints: jointList };
}

/* ---------------- 运动学 ---------------- */

function setJointValue(joint, radians) {
  const value = clamp(radians, joint.min, joint.max);
  joint.value = value;
  _q.setFromAxisAngle(joint.axis, value);
  joint.holder.quaternion.copy(joint.baseQuat).multiply(_q);
}

function findEndLink(linkGroups) {
  let best = null;
  let bestDepth = -1;
  robot.traverse((o) => {
    if (o.isGroup && linkGroups.has(o.name)) {
      let depth = 0;
      let p = o;
      while (p && p !== robot) { depth += 1; p = p.parent; }
      if (depth > bestDepth) { bestDepth = depth; best = o; }
    }
  });
  return best;
}

/* 末端工具点 = 末端 link 在 +X 方向最外侧「端面」的中心（与上位机网页仿真同一套取法） */
function computeTipLocal(link) {
  link.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(link.matrixWorld).invert();
  const meshes = [];
  link.traverse((o) => {
    if (o.isMesh && o.geometry && o.geometry.attributes.position) {
      meshes.push({
        pos: o.geometry.attributes.position,
        toLocal: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld),
      });
    }
  });
  if (!meshes.length) return new THREE.Vector3();

  const v = new THREE.Vector3();
  let maxX = -Infinity;
  for (const m of meshes) {
    for (let i = 0; i < m.pos.count; i++) {
      v.fromBufferAttribute(m.pos, i).applyMatrix4(m.toLocal);
      if (v.x > maxX) maxX = v.x;
    }
  }
  if (!Number.isFinite(maxX)) return new THREE.Vector3();

  const eps = Math.max(0.05, Math.abs(maxX) * 0.005);
  const acc = new THREE.Vector3();
  let count = 0;
  for (const m of meshes) {
    for (let i = 0; i < m.pos.count; i++) {
      v.fromBufferAttribute(m.pos, i).applyMatrix4(m.toLocal);
      if (maxX - v.x <= eps) { acc.add(v); count += 1; }
    }
  }
  return count ? acc.divideScalar(count) : new THREE.Vector3(maxX, 0, 0);
}

function getTipWorld(out) {
  robot.updateMatrixWorld(true);
  out.copy(eeTipLocal);
  eeLink.localToWorld(out);
  return out;
}

function tipWorldMm() {
  getTipWorld(_tipWorld);
  return _tipWorld.multiplyScalar(unitToMm);
}

/* ---------------- 末端小球 + CCD 逆运动学 ---------------- */

const _ikTip = new THREE.Vector3();
const _ikPivot = new THREE.Vector3();
const _ikV1 = new THREE.Vector3();
const _ikV2 = new THREE.Vector3();
const _ikCross = new THREE.Vector3();
const _ikAxis = new THREE.Vector3();
const _ikParentQ = new THREE.Quaternion();

/* CCD：从末端关节往基座逐节旋转，让末端点逼近目标位置 */
function solveIK(target) {
  if (!robot || !eeLink || !joints.length) return false;
  const tol2 = Math.pow(Math.max(boundsRadius * 0.0012, 0.05), 2);
  let moved = false;

  for (let iter = 0; iter < IK_ITERATIONS; iter++) {
    getTipWorld(_ikTip);
    if (_ikTip.distanceToSquared(target) <= tol2) break;

    for (let i = joints.length - 1; i >= 0; i--) {
      const joint = joints[i];
      getTipWorld(_ikTip);
      joint.holder.getWorldPosition(_ikPivot);
      _ikV1.subVectors(_ikTip, _ikPivot);
      _ikV2.subVectors(target, _ikPivot);
      if (_ikV1.lengthSq() < 1e-8 || _ikV2.lengthSq() < 1e-8) continue;

      /* 关节转轴方向：父级世界旋转 × 关节基准旋转 × 本地轴 */
      joint.holder.parent.getWorldQuaternion(_ikParentQ);
      _ikAxis.copy(joint.axis)
        .applyQuaternion(joint.baseQuat)
        .applyQuaternion(_ikParentQ)
        .normalize();

      _ikCross.crossVectors(_ikV1, _ikV2);
      const angle = Math.atan2(_ikCross.dot(_ikAxis), _ikV1.dot(_ikV2));
      if (Math.abs(angle) < 1e-5) continue;

      const next = clamp(joint.value + angle * IK_DAMPING, joint.min, joint.max);
      if (Math.abs(next - joint.value) > 1e-6) {
        setJointValue(joint, next);
        moved = true;
      }
    }
  }

  if (moved) {
    syncAllJointUI();
    updateReadout();
  }
  return moved;
}

function setupHandle(radius) {
  handleRadius = Math.max(radius * 0.045, 1);
  const geo = new THREE.SphereGeometry(handleRadius, 32, 24);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1a74bf,
    emissive: 0x1a74bf,
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.15,
  });
  const ball = new THREE.Mesh(geo, mat);
  ball.name = 'eeHandle';
  ball.castShadow = true;

  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(handleRadius * 1.7, 24, 18),
    new THREE.MeshBasicMaterial({
      color: 0x4f9fdc,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    })
  );
  halo.name = 'eeHandleHalo';
  ball.add(halo);

  handleBall = ball;
  scene.add(handleBall);
  updateHandlePosition();
}

function updateHandlePosition() {
  if (!handleBall || !eeLink) return;
  getTipWorld(_tipWorld);
  handleBall.position.copy(_tipWorld);
}

function computeArmMetrics() {
  robot.updateMatrixWorld(true);
  const origins = joints.map((joint) => joint.holder.getWorldPosition(new THREE.Vector3()));
  if (origins.length) handleBasePoint.copy(origins[0]);

  let reach = 0;
  for (let i = 1; i < origins.length; i++) {
    reach += origins[i].distanceTo(origins[i - 1]);
  }
  getTipWorld(_tipWorld);
  if (origins.length) {
    reach += _tipWorld.distanceTo(origins[origins.length - 1]);
  }
  armMaxReach = Math.max(reach * 0.98, 1);
}

function clampDragTarget(target) {
  const minY = groundY + handleRadius * 0.6;
  if (target.y < minY) target.y = minY;

  const dx = target.x - handleBasePoint.x;
  const dy = target.y - handleBasePoint.y;
  const dz = target.z - handleBasePoint.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist > armMaxReach) {
    const k = armMaxReach / dist;
    target.set(
      handleBasePoint.x + dx * k,
      handleBasePoint.y + dy * k,
      handleBasePoint.z + dz * k
    );
  }
}

function updatePointerNdc(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  return rect;
}

/* 用屏幕空间距离判断是否点到小球，触屏也容易点中 */
function isOnHandle(event) {
  if (!handleBall || !renderer || !camera) return false;
  const rect = updatePointerNdc(event);
  handleBall.getWorldPosition(_handleWorld);
  _handleWorld.project(camera);
  if (_handleWorld.z < -1 || _handleWorld.z > 1) return false;
  const sx = (_handleWorld.x * 0.5 + 0.5) * rect.width;
  const sy = (-_handleWorld.y * 0.5 + 0.5) * rect.height;
  const px = event.clientX - rect.left;
  const py = event.clientY - rect.top;
  const baseHit = event.pointerType === 'touch'
    ? Math.max(40, Math.min(rect.width, rect.height) * 0.1)
    : Math.max(26, Math.min(rect.width, rect.height) * 0.06);
  return Math.hypot(px - sx, py - sy) <= baseHit;
}

function installPointerControls() {
  if (!stageEl || !renderer) return;
  const canvas = renderer.domElement;

  /* 捕获阶段先于 OrbitControls 判断是否点在末端小球上 */
  stageEl.addEventListener('pointerdown', (event) => {
    if (!loaded || dragging) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!isOnHandle(event)) return;
    startDrag(event);
  }, { capture: true });

  canvas.addEventListener('pointermove', (event) => {
    if (dragging) return;
    canvas.style.cursor = isOnHandle(event) ? 'move' : '';
  });

  canvas.addEventListener('pointerleave', () => {
    if (!dragging) canvas.style.cursor = '';
  });
}

function startDrag(event) {
  dragging = true;
  activePointerId = event.pointerId;
  clearActiveKeys();
  if (controls) controls.enabled = false;

  getTipWorld(_tipWorld);
  handleBall.getWorldPosition(_handleWorld);
  dragTarget.copy(_handleWorld);

  /* 拖动平面：垂直于相机视线、穿过当前小球位置 */
  camera.getWorldDirection(_camDir);
  dragPlane.setFromNormalAndCoplanarPoint(_camDir, _handleWorld);

  /* 记录按下点相对球心的偏移，避免一开始就跳动 */
  updatePointerNdc(event);
  raycaster.setFromCamera(pointerNdc, camera);
  if (raycaster.ray.intersectPlane(dragPlane, _planeHit)) {
    dragOffset.copy(_planeHit).sub(_handleWorld);
  } else {
    dragOffset.set(0, 0, 0);
  }

  renderer.domElement.style.cursor = 'grabbing';
  stageEl.classList.add('is-dragging');
  event.preventDefault();
  event.stopPropagation();

  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
}

function onDragMove(event) {
  if (!dragging || event.pointerId !== activePointerId) return;
  event.preventDefault();
  updatePointerNdc(event);
  raycaster.setFromCamera(pointerNdc, camera);
  if (raycaster.ray.intersectPlane(dragPlane, _planeHit)) {
    dragTarget.copy(_planeHit).sub(dragOffset);
    clampDragTarget(dragTarget);
  }
}

function endDrag(event) {
  if (!dragging) return;
  if (event && event.pointerId !== undefined && event.pointerId !== activePointerId) return;
  dragging = false;
  activePointerId = null;
  if (controls) controls.enabled = true;
  if (stageEl) stageEl.classList.remove('is-dragging');
  if (renderer) renderer.domElement.style.cursor = '';

  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', endDrag);
  window.removeEventListener('pointercancel', endDrag);
}

/* ---------------- 键盘控制 ---------------- */

function buildKeyPanel() {
  if (!els.keyPanel) return;
  els.keyPanel.textContent = '';
  keyBindingByCode.clear();
  keyButtonsByCode.clear();

  KEY_BINDINGS.forEach((binding) => {
    const jointIndex = joints.findIndex((j) => j.name === binding.joint);
    if (jointIndex < 0) return;
    const info = JOINT_INFO[binding.joint] || { num: `${jointIndex + 1}号`, label: binding.joint };

    const group = document.createElement('div');
    group.className = 'key-group';
    group.dataset.joint = binding.joint;

    const title = document.createElement('span');
    title.className = 'key-group-title';
    const num = document.createElement('b');
    num.textContent = info.num;
    const label = document.createElement('span');
    label.textContent = info.label;
    title.append(num, label);

    const pair = document.createElement('span');
    pair.className = 'key-pair';

    binding.keys.forEach((key) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'keycap';
      button.dataset.code = key.code;
      button.dataset.joint = binding.joint;
      button.dataset.dir = String(key.dir);
      button.textContent = key.label;
      button.setAttribute('aria-label', `${info.num} ${info.label} ${key.dir > 0 ? '正转' : '反转'}（${key.label}）`);

      button.addEventListener('pointerdown', (event) => {
        if (!keyboardMode) return;
        event.preventDefault();
        try { button.setPointerCapture(event.pointerId); } catch (err) { /* 忽略不支持的指针 */ }
        pressKey(key.code);
      });
      const release = () => releaseKey(key.code);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);

      pair.append(button);
      keyButtonsByCode.set(key.code, button);
      keyBindingByCode.set(key.code, { jointIndex, dir: key.dir });
    });

    group.append(title, pair);
    els.keyPanel.append(group);
  });
}

function pressKey(code) {
  const binding = keyBindingByCode.get(code);
  if (!binding || activeKeys.has(code)) return;
  activeKeys.add(code);
  const button = keyButtonsByCode.get(code);
  if (button) button.classList.add('is-active');
}

function releaseKey(code) {
  if (!activeKeys.has(code)) return;
  activeKeys.delete(code);
  const button = keyButtonsByCode.get(code);
  if (button) button.classList.remove('is-active');
}

function clearActiveKeys() {
  Array.from(activeKeys).forEach(releaseKey);
}

function setKeyboardMode(on) {
  keyboardMode = on;
  if (els.btnKeyMode) els.btnKeyMode.setAttribute('aria-pressed', String(on));
  if (els.keyPanel) els.keyPanel.hidden = !on;
  if (els.stageBarNote) {
    els.stageBarNote.textContent = on
      ? '键盘控制已开启 · 按住按键持续转动对应关节'
      : '默认 0° 初始姿态 · 拖动末端小球可让机械臂跟随';
  }
  if (!on) clearActiveKeys();
}

function resolveKeyCode(event) {
  if (event.code && keyBindingByCode.has(event.code)) return event.code;
  const k = (event.key || '').toLowerCase();
  if (k.length === 1) {
    const fromKey = 'Key' + k.toUpperCase();
    if (keyBindingByCode.has(fromKey)) return fromKey;
  }
  return event.code;
}

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (target.getAttribute('type') || 'text').toLowerCase();
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
  }
  return !!target.closest('dialog[open]');
}

function installKeyboardControls() {
  window.addEventListener('keydown', (event) => {
    if (!keyboardMode || !loaded) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;
    const code = resolveKeyCode(event);
    if (!keyBindingByCode.has(code)) return;
    event.preventDefault();
    if (!event.repeat) pressKey(code);
  });

  window.addEventListener('keyup', (event) => {
    releaseKey(resolveKeyCode(event));
  });

  window.addEventListener('blur', clearActiveKeys);
}

function stepKeyboard(dt) {
  if (!keyboardMode || activeKeys.size === 0 || dragging) return false;
  let changed = false;

  for (const code of activeKeys) {
    const binding = keyBindingByCode.get(code);
    if (!binding) continue;
    const joint = joints[binding.jointIndex];
    if (!joint) continue;

    const next = clamp(joint.value + binding.dir * KEY_SPEED * dt, joint.min, joint.max);
    if (Math.abs(next - joint.value) > 1e-6) {
      setJointValue(joint, next);
      changed = true;
    }
  }

  if (changed) {
    syncAllJointUI();
    updateReadout();
  }
  return changed;
}

/* ---------------- 界面 ---------------- */

function formatDegRange(v) {
  return `${Math.round(v)}°`;
}

function formatAngleText(deg) {
  const abs = Math.abs(deg);
  const body = abs < 0.05 ? '0.0' : abs.toFixed(1);
  return `${deg < -0.05 ? '−' : ''}${body}°`;
}

function buildJointUI(joint) {
  const id = `joint-${joint.code.toLowerCase()}`;
  const wrap = document.createElement('div');
  wrap.className = 'joint';
  wrap.dataset.joint = joint.name;

  const head = document.createElement('div');
  head.className = 'joint-head';

  const label = document.createElement('label');
  label.className = 'joint-name';
  label.htmlFor = id;
  label.title = `URDF 关节：${joint.name}`;
  const index = document.createElement('span');
  index.className = 'joint-index';
  index.textContent = joint.code;
  label.append(index, document.createTextNode(joint.label));

  const output = document.createElement('output');
  output.className = 'joint-value';
  output.htmlFor = id;
  output.textContent = formatAngleText(0);

  head.append(label, output);

  const input = document.createElement('input');
  input.className = 'joint-range';
  input.type = 'range';
  input.id = id;
  input.min = String(Math.round((joint.min / DEG) * 10) / 10);
  input.max = String(Math.round((joint.max / DEG) * 10) / 10);
  input.step = '0.5';
  input.value = '0';
  input.setAttribute('aria-label', `${joint.code} ${joint.label}`);
  input.setAttribute('aria-valuetext', '0 度');

  input.addEventListener('input', () => {
    setJointValue(joint, parseFloat(input.value) * DEG);
    syncJointUI(joint);
    updateReadout();
  });

  const scale = document.createElement('div');
  scale.className = 'joint-scale';
  const lo = document.createElement('span');
  lo.textContent = formatDegRange(joint.min / DEG);
  const hi = document.createElement('span');
  hi.textContent = formatDegRange(joint.max / DEG);
  scale.append(lo, hi);

  wrap.append(head, input, scale);
  els.joints.appendChild(wrap);

  joint.input = input;
  joint.output = output;
  syncJointUI(joint);
}

function syncJointUI(joint) {
  if (!joint.input) return;
  const deg = joint.value / DEG;
  joint.input.value = String(deg);
  joint.output.textContent = formatAngleText(deg);
  const span = joint.max - joint.min;
  const fill = span > 0 ? ((joint.value - joint.min) / span) * 100 : 0;
  joint.input.style.setProperty('--fill', `${fill.toFixed(2)}%`);
  joint.input.setAttribute('aria-valuetext', `${deg.toFixed(1).replace(/\.0$/, '')} 度`);
}

function formatCoord(v) {
  const n = Math.abs(v) < 0.05 ? 0 : v;
  return n.toFixed(1);
}

function updateReadout() {
  if (!eeLink) return;
  const p = tipWorldMm();
  els.eeX.textContent = formatCoord(p.x);
  els.eeY.textContent = formatCoord(p.y);
  els.eeZ.textContent = formatCoord(p.z);
}

function syncAllJointUI() {
  for (const joint of joints) syncJointUI(joint);
}

function zeroAllJoints() {
  if (dragging) endDrag();
  joints.forEach((joint) => setJointValue(joint, 0));
  syncAllJointUI();
  updateReadout();
  updateHandlePosition();
}

/* ---------------- 场景 ---------------- */

function createRenderer() {
  const r = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  r.setClearColor(0x000000, 0);
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.08;
  r.outputColorSpace = THREE.SRGBColorSpace;

  const canvas = r.domElement;
  canvas.className = 'stage-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '远山 Lite 六轴机械臂 3D 模型，可拖动旋转、滚轮缩放，拖动末端小球控制机械臂');
  stageEl.prepend(canvas);
  return r;
}

function setupEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const rt = pmrem.fromScene(room, 0.04);
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.9;
  pmrem.dispose();
  room.traverse((o) => {
    if (o.isMesh) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    }
  });
}

function setupLightsAndGround(center, radius) {
  const hemi = new THREE.HemisphereLight(0xffffff, 0xc9d8e8, 0.5);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(center.x + radius * 2.0, center.y + radius * 3.2, center.z + radius * 2.3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -radius * 1.9;
  key.shadow.camera.right = radius * 1.9;
  key.shadow.camera.top = radius * 1.9;
  key.shadow.camera.bottom = -radius * 1.9;
  key.shadow.camera.near = Math.max(radius * 0.2, 0.1);
  key.shadow.camera.far = radius * 9;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = radius * 0.012;
  key.shadow.radius = 5;
  key.target.position.copy(center);
  scene.add(key, key.target);

  const rim = new THREE.DirectionalLight(0xbcd9ff, 1.8);
  rim.position.set(center.x - radius * 2.4, center.y + radius * 1.7, center.z - radius * 2.2);
  rim.target.position.copy(center);
  scene.add(rim, rim.target);

  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(center.x - radius * 2.2, center.y + radius * 0.7, center.z + radius * 2.0);
  fill.target.position.copy(center);
  scene.add(fill, fill.target);

  /* 地面：只接收阴影，方便白底舞台 */
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 2.8, 72),
    new THREE.ShadowMaterial({ opacity: 0.19 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(center.x, groundY, center.z);
  ground.receiveShadow = true;
  scene.add(ground);

  /* 底座下方一团很淡的接触阴影，模型不会「飘」 */
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  grad.addColorStop(0, 'rgba(24, 50, 82, 0.34)');
  grad.addColorStop(0.45, 'rgba(24, 50, 82, 0.16)');
  grad.addColorStop(1, 'rgba(24, 50, 82, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const blobTex = new THREE.CanvasTexture(c);
  blobTex.colorSpace = THREE.SRGBColorSpace;
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2.1, radius * 2.1),
    new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.58 })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(center.x, groundY + 0.35, center.z);
  blob.renderOrder = 1;
  scene.add(blob);
}

function computeHomeView(center, radius) {
  const vFov = camera.fov * DEG;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(camera.aspect, 0.3));
  const dist = Math.max(radius / Math.sin(vFov / 2), radius / Math.sin(hFov / 2)) * 0.93;

  const azimuth = 28 * DEG;
  const elevation = 17 * DEG;
  const dir = new THREE.Vector3(
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation)
  );

  homeView.target.copy(center);
  homeView.pos.copy(center).addScaledVector(dir, dist);

  camera.near = Math.max(radius / 150, 0.1);
  camera.far = dist * 30 + radius * 10;
  camera.updateProjectionMatrix();

  controls.minDistance = radius * 0.55;
  controls.maxDistance = radius * 5;
}

function applyHomeView() {
  camera.position.copy(homeView.pos);
  controls.target.copy(homeView.target);
  controls.update();
}

function handleResize() {
  const w = stageEl.clientWidth;
  const h = stageEl.clientHeight;
  if (!w || !h) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (loaded) {
    computeHomeView(boundsCenter, boundsRadius);
    if (!userMovedView) {
      applyHomeView();
    } else {
      controls.update();
    }
  }
}

/* 默认 0° 姿态的包围盒；稍微放大半径，给拖动末端留出余量 */
function computeBounds() {
  robot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(robot);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  boundsCenter.copy(sphere.center);
  boundsRadius = Math.max(sphere.radius * 1.12, 1e-3);
}

/* ---------------- 启动 ---------------- */

async function boot() {
  try {
    renderer = createRenderer();
  } catch (err) {
    console.warn('[showroom] WebGL 不可用', err);
    showFallback('当前浏览器没能启用 WebGL，先看看远山 Lite 的产品图吧。');
    return;
  }

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 1, 20000);
  camera.position.set(280, 220, 420);

  setupEnvironment();

  els.loadingText.textContent = '正在读取 URDF…';
  const result = await loadLiteRobot((done, total) => {
    els.loadingText.textContent = `正在加载 Lite 模型… ${done} / ${total}`;
  });

  robot = result.robot;
  joints = result.joints;
  scene.add(robot);

  /* 默认全部关节 0° 初始姿态 */
  joints.forEach((joint) => setJointValue(joint, 0));

  /* 单位判断与上位机网页仿真一致：毫米建模不缩放，米建模 ×1000 显示 mm */
  robot.updateMatrixWorld(true);
  const zeroBox = new THREE.Box3().setFromObject(robot);
  const zeroSize = zeroBox.getSize(new THREE.Vector3());
  unitToMm = Math.max(zeroSize.x, zeroSize.y, zeroSize.z) < 10 ? 1000 : 1;
  groundY = zeroBox.min.y;

  eeLink = findEndLink(result.linkGroups);
  eeTipLocal.copy(computeTipLocal(eeLink));

  for (const joint of joints) buildJointUI(joint);
  syncAllJointUI();
  updateReadout();

  computeBounds();
  computeArmMetrics();
  setupLightsAndGround(boundsCenter, boundsRadius);
  setupHandle(boundsRadius);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.85;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.8;
  controls.screenSpacePanning = true;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  controls.autoRotateSpeed = 1.2;
  controls.addEventListener('start', () => { userMovedView = true; });

  loaded = true;
  handleResize();
  applyHomeView();

  /* 交互按钮 */
  buildKeyPanel();
  installKeyboardControls();
  installPointerControls();
  setKeyboardMode(false);

  els.btnZero.addEventListener('click', zeroAllJoints);

  els.btnResetView.addEventListener('click', () => {
    userMovedView = false;
    applyHomeView();
  });

  els.btnAutoRotate.addEventListener('click', () => {
    const next = els.btnAutoRotate.getAttribute('aria-pressed') !== 'true';
    els.btnAutoRotate.setAttribute('aria-pressed', String(next));
    controls.autoRotate = next;
  });

  els.btnKeyMode.addEventListener('click', () => {
    setKeyboardMode(!keyboardMode);
  });

  new ResizeObserver(handleResize).observe(stageEl);

  /* 渲染循环 */
  let last = performance.now();
  function tick(now) {
    requestAnimationFrame(tick);
    const t = now || performance.now();
    const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
    last = t;

    if (loaded) {
      if (dragging) {
        solveIK(dragTarget);
      } else {
        stepKeyboard(dt);
      }
      updateHandlePosition();
    }

    controls.update(dt);
    renderer.render(scene, camera);
  }

  updateHandlePosition();
  updateReadout();

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      els.loading.classList.add('is-hidden');
    });
  });
  requestAnimationFrame(tick);

  /* 调试/自测入口（不影响页面） */
  window.__liteShowroom = {
    get ready() { return loaded; },
    getState() {
      const p = tipWorldMm();
      const tip = getTipWorld(new THREE.Vector3());
      return {
        joints: joints.map((j) => ({ name: j.name, deg: j.value / DEG, min: j.min / DEG, max: j.max / DEG })),
        eeMm: [p.x, p.y, p.z],
        tipWorld: tip.toArray(),
        dragging,
        keyboardMode,
        activeKeys: Array.from(activeKeys),
        dragTarget: dragTarget.toArray(),
        armMaxReach,
        handleRadius,
        autoRotate: controls.autoRotate,
        camera: camera.position.toArray(),
        target: controls.target.toArray(),
      };
    },
    setJointDeg(index, deg) {
      setJointValue(joints[index], deg * DEG);
      syncJointUI(joints[index]);
      updateReadout();
      updateHandlePosition();
    },
    solveTo(x, y, z) {
      dragTarget.set(x, y, z);
      clampDragTarget(dragTarget);
      const moved = solveIK(dragTarget);
      updateHandlePosition();
      return {
        moved,
        tip: getTipWorld(new THREE.Vector3()).toArray(),
        target: dragTarget.toArray(),
      };
    },
    setKeyboardMode(on) { setKeyboardMode(!!on); },
    pressKey(code) { pressKey(code); },
    releaseKey(code) { releaseKey(code); },
    endDrag() { endDrag(); },
    resetView() { userMovedView = false; applyHomeView(); },
    handleScreen() {
      if (!handleBall || !camera || !renderer) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      handleBall.getWorldPosition(_handleWorld);
      _handleWorld.project(camera);
      return {
        x: rect.left + (_handleWorld.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-_handleWorld.y * 0.5 + 0.5) * rect.height,
        width: rect.width,
        height: rect.height,
        hit: handleRadius,
      };
    },
  };
}

boot().catch((err) => {
  console.error('[showroom] 初始化失败', err);
  showFallback('模型加载失败，请刷新重试。');
});
