// 3D intro: a low-poly office (Three.js) whose CRT monitor shows the live Windows 7 desktop.
// The real page (<body>) is projected onto the monitor glass with a CSS matrix3d homography, so it is
// the actual UI, not a picture of it. Clicking the monitor flies the camera in until the screen fills
// the viewport; then the transform is removed and the desktop works exactly as before. The tray
// "Stand up" button flies back out to the room.
// Off with ?nocrt, on phones (<= 700px wide) and without WebGL. ?crt forces the room on load.
const html = document.documentElement;
const body = document.body;
const M = 'assets/models/office/';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const session = (() => { try { return sessionStorage; } catch (e) { return null; } })();
const remember = v => { try { session?.setItem('crt-seated', v); } catch (e) { /* storage blocked */ } };
const enabled = () => !/[?&]nocrt\b/.test(location.search) && matchMedia('(min-width: 701px)').matches;

// Monitor glass in world space (monitor2_psx.glb screen face, node at 3.81, 2.17, -0.13).
const GLASS = { x: 3.814, y: 2.268, z: 0.25, w: 0.80, h: 0.68 };
const ROOM_POS = [2.2, 3.1, 4.6];
const ROOM_LOOK = [4.05, 2.1, -0.6];
const FOV = 50;
const DURATION = 1700;

let T = null;           // three.js module
let renderer, scene, camera, raycaster, hotMeshes = [], boardMesh = null;
let boardParts = [];
let board = 0, boardTarget = 0, boardFrom = 0, boardStart = 0; // 0 = room view, 1 = reading the whiteboard
let canvas, catcher;
let mode = 'seated';    // 'room' | 'zoom' | 'seated'
let t = 1;              // 0 = room view, 1 = seated (screen fills the viewport)
let raf = 0, building = null;
const pointer = { x: 0, y: 0 };
const screenRect = { w: 0.8, h: 0.45 };

/* ---------- DOM layers ---------- */
function makeLayers() {
  canvas = document.createElement('canvas');
  canvas.id = 'crt-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  catcher = document.createElement('div');
  catcher.id = 'crt-catch';
  catcher.innerHTML = `
    <div class="crt-fade"></div>
    <p class="crt-loading">Booting up the office…</p>
    <div class="crt-hint" role="group" aria-label="Office">
      <button type="button" class="crt-sit">Click the monitor to sit down</button>
      <span class="crt-sub">or press Enter · click the whiteboard to read the raw data</span>
    </div>
    <div class="crt-hint crt-hint-board" role="group" aria-label="Whiteboard">
      <button type="button" class="crt-back">Step back</button>
      <span class="crt-sub">or click anywhere, or press Esc</span>
    </div>`;
    // Canvas and click catcher sit beside <body> so the body transform never moves them.
  html.append(canvas, catcher);

  catcher.querySelector('.crt-sit').addEventListener('click', e => { e.stopPropagation(); sit(); });
  catcher.querySelector('.crt-back').addEventListener('click', e => { e.stopPropagation(); readBoard(false); });
  catcher.addEventListener('pointermove', e => {
    pointer.x = e.clientX / innerWidth * 2 - 1;
    pointer.y = e.clientY / innerHeight * 2 - 1;
    catcher.classList.toggle('is-hot', mode === 'room' && (boardTarget === 1 || !!hit(e)));
  });
  catcher.addEventListener('click', e => {
    if (mode !== 'room') return;
    if (boardTarget === 1) return readBoard(false);
    const h = hit(e);
    if (!h) return;
    if (isBoard(h.object)) readBoard(true); else sit();
  });
  addEventListener('keydown', e => {
    if (mode !== 'room') return;
    if (e.key === 'Escape' && boardTarget === 1) { e.preventDefault(); readBoard(false); return; }
    if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest?.('button')) {
      e.preventDefault();
      if (boardTarget === 1) readBoard(false); else sit();
    }
  });
  addEventListener('resize', () => { if (renderer) { resize(); if (mode !== 'seated') frame(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && mode === 'room') loop(); });
}

/* ---------- Scene ---------- */
async function build() {
  T = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  renderer = new T.WebGLRenderer({ canvas, antialias: true });
  scene = new T.Scene();
  scene.background = new T.Color(0x0a0b0f);
  scene.fog = new T.Fog(0x0a0b0f, 7, 19);
  camera = new T.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.05, 60);
  raycaster = new T.Raycaster();

  const loader = new GLTFLoader();
  const names = ['table', 'monitor2', 'keybard', 'mouse', 'pc', 'chair', 'dispenser', 'sofa', 'whiteboard',
    'window', 'wall_door', 'wall_window', 'floor', 'celling'];
  const loaded = Object.fromEntries(await Promise.all(names.map(async n => [n, (await loader.loadAsync(`${M}${n}_psx.glb`)).scene])));

  // Pull the surface textures out of the floor / ceiling / wall pieces and tile them over a full room.
  const mapOf = obj => { let m = null; obj.traverse(o => { if (!m && o.isMesh) m = o.material.map; }); return m; };
  const tiled = (src, rx, ry) => { const m = src.clone(); m.magFilter = T.LinearFilter; m.minFilter = T.LinearMipmapLinearFilter; m.generateMipmaps = true; m.wrapS = m.wrapT = T.RepeatWrapping; m.repeat.set(rx, ry); m.needsUpdate = true; return m; };
  const floorMap = mapOf(loaded.floor), ceilMap = mapOf(loaded.celling), wallMap = mapOf(loaded.wall_window);

  const X0 = -1.73, X1 = 10.1, Z0 = -6.82, Z1 = 7.2, H = 6.1;
  const plane = (w, h, map, rx, ry) => new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshLambertMaterial({ map: tiled(map, rx, ry) }));
  const room = new T.Group();
  const floor = plane(X1 - X0, Z1 - Z0, floorMap, (X1 - X0) / 6, (Z1 - Z0) / 6);
  floor.rotation.x = -Math.PI / 2; floor.position.set((X0 + X1) / 2, 0.02, (Z0 + Z1) / 2);
  const ceil = plane(X1 - X0, Z1 - Z0, ceilMap, (X1 - X0) / 6, (Z1 - Z0) / 6);
  ceil.rotation.x = Math.PI / 2; ceil.position.set((X0 + X1) / 2, H, (Z0 + Z1) / 2);
  const back = plane(X1 - X0, H, wallMap, (X1 - X0) / 6, 1);
  back.position.set((X0 + X1) / 2, H / 2, Z0);
  const front = plane(X1 - X0, H, wallMap, (X1 - X0) / 6, 1);
  front.rotation.y = Math.PI; front.position.set((X0 + X1) / 2, H / 2, Z1);
  // Side walls: the door and window wall pieces cover z -6.8..-0.8, plain wall the rest.
  const leftRest = plane(Z1 + 0.88, H, wallMap, (Z1 + 0.88) / 6, 1);
  leftRest.rotation.y = Math.PI / 2; leftRest.position.set(X0, H / 2, (Z1 - 0.88) / 2);
  const rightRest = plane(Z1 + 0.77, H, wallMap, (Z1 + 0.77) / 6, 1);
  rightRest.rotation.y = -Math.PI / 2; rightRest.position.set(X1, H / 2, (Z1 - 0.77) / 2);
  room.add(floor, ceil, back, front, leftRest, rightRest);

  // The rice field outside the window (the logon and desktop background), lit like daylight.
  const outside = new T.Mesh(new T.PlaneGeometry(9, 6), new T.MeshBasicMaterial({ color: 0xffffff, fog: false }));
  outside.rotation.y = -Math.PI / 2; outside.position.set(X1 + 1.2, 3.1, -3.77);
  // Draw the photo into a 16:9 canvas, cropped to cover it.
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = 1280; c.height = 720;
    const k = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
    const sw = c.width / k, sh = c.height / k;
    c.getContext('2d').drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * 0.62, sw, sh, 0, 0, c.width, c.height);
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    outside.material.map = tex; outside.material.needsUpdate = true;
    if (mode !== 'seated') frame();
  };
  img.src = 'assets/rice-field.jpg';
  room.add(outside);

  const props = names.filter(n => n !== 'floor' && n !== 'celling').map(n => loaded[n]);
  // The chair is pushed back and turned, as if someone just stood up from the desk.
  loaded.chair.children[0].position.set(5.35, 1.6, 2.55);
  loaded.chair.children[0].rotation.set(0, Math.PI * 0.82, 0);
  scene.add(room, ...props);

  scene.traverse(o => { if (o.isMesh) smooth(o); });
  boardMesh = whiteboard();
  scene.add(boardMesh);
  hotMeshes = [loaded.monitor2, loaded.pc, loaded.keybard, loaded.whiteboard, boardMesh];
  boardParts = [loaded.whiteboard, boardMesh];

  scene.add(new T.AmbientLight(0x9aa3b8, 1.1));
  const lamp = new T.PointLight(0xffe0b0, 30, 16, 1.6); lamp.position.set(4.2, 5.7, 1.2); scene.add(lamp);
  const sun = new T.DirectionalLight(0xfff0d0, 1.4); sun.position.set(16, 7, -3); sun.target.position.set(4, 0, -1); scene.add(sun, sun.target);
  const glow = new T.PointLight(0x9cc8ff, 4, 3.2, 1.4); glow.position.set(GLASS.x, GLASS.y, GLASS.z + 0.6); scene.add(glow);

  resize();
}

// Smooth textures (the models ship with nearest-neighbour samplers) and cheap Lambert shading.
function smooth(mesh) {
  const src = mesh.material;
  const map = src.map || null;
  if (map) {
    map.magFilter = T.LinearFilter; map.minFilter = T.LinearMipmapLinearFilter; map.generateMipmaps = true;
    map.anisotropy = renderer.capabilities.getMaxAnisotropy(); map.needsUpdate = true;
  }
  if (src.isMeshLambertMaterial) return;
  mesh.material = new T.MeshLambertMaterial({
    map, color: src.color, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest, side: src.side,
  });
}

/* ---------- Whiteboard: raw PSA quarterly production, drawn in marker ---------- */
// Writing surface of whiteboard_psx.glb (node 4.74, 3.32, -5.29, scale 1.48), inside the frame.
const BOARD = { x0: 2.02, x1: 6.10, y0: 1.97, y1: 4.67, z: -6.61 };
const INK = { black: '#1d2126', blue: '#1f4fbf', green: '#1d8a3c', red: '#c8283c', grey: '#6d7278' };
const HAND = '"Segoe Print", "Bradley Hand", "Comic Sans MS", "Chalkboard SE", cursive';

function whiteboard() {
  const c = document.createElement('canvas');
  c.width = 1536; c.height = Math.round(1536 * (BOARD.y1 - BOARD.y0) / (BOARD.x1 - BOARD.x0));
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mesh = new T.Mesh(new T.PlaneGeometry(BOARD.x1 - BOARD.x0, BOARD.y1 - BOARD.y0), new T.MeshLambertMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5 }));
  mesh.position.set((BOARD.x0 + BOARD.x1) / 2, (BOARD.y0 + BOARD.y1) / 2, BOARD.z);
  const ctx = c.getContext('2d');
  const redraw = rows => { drawBoard(ctx, c.width, c.height, rows); tex.needsUpdate = true; if (mode !== 'seated' && renderer) frame(); };
  redraw(null);
  fetch('api/overview/raw_quarters').then(r => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(d => redraw(d.rows)).catch(() => redraw([]));
  return mesh;
}

// Small deterministic wobble so the marker lines do not look machine-drawn.
function wobble(i) { const s = Math.sin(i * 12.9898) * 43758.5453; return (s - Math.floor(s) - 0.5) * 2; }

function drawBoard(ctx, W, H, rows) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#f3f4f1';
  ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = INK.black;
  ctx.font = `700 68px ${HAND}`;
  ctx.fillText('Raw PSA data', 70, 104);
  ctx.font = `400 34px ${HAND}`;
  ctx.fillStyle = INK.grey;

  if (!rows || !rows.length) {
    ctx.font = `400 40px ${HAND}`;
    ctx.fillText(rows ? 'Start the API to see the raw data.' : 'Loading the raw data…', 70, 190);
    return;
  }
  const series = { Palay: [], Corn: [] };
  rows.forEach(r => series[r.crop]?.push({ x: r.year + (r.quarter - 1) / 4, v: r.production_mt / 1e6, y: r.year, q: r.quarter }));
  const all = [...series.Palay, ...series.Corn];
  const xMin = Math.min(...all.map(p => p.x)), xMax = Math.max(...all.map(p => p.x));
  const last = series.Palay[series.Palay.length - 1];
  ctx.fillText(`National production per quarter, ${Math.floor(xMin)}–${last.y} Q${last.q}, million tonnes`, 72, 152);

  const L = 150, R = W - 70, Tp = 210, B = H - 130;
  const vMax = Math.ceil(Math.max(...all.map(p => p.v)));
  const X = x => L + (x - xMin) / (xMax - xMin) * (R - L);
  const Y = v => B - v / vMax * (B - Tp);

  // Axes and grid.
  ctx.font = `400 30px ${HAND}`;
  ctx.textAlign = 'right';
  for (let v = 0; v <= vMax; v += vMax > 6 ? 2 : 1) {
    ctx.strokeStyle = 'rgba(40,50,60,.14)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(L, Y(v)); ctx.lineTo(R, Y(v)); ctx.stroke();
    ctx.fillStyle = INK.grey; ctx.fillText(v ? `${v}M` : '0', L - 16, Y(v) + 10);
  }
  ctx.textAlign = 'center';
  for (let yr = Math.ceil(xMin / 5) * 5; yr <= xMax; yr += 5) {
    ctx.fillStyle = INK.grey; ctx.fillText(String(yr), X(yr), B + 44);
    ctx.strokeStyle = INK.black; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(X(yr), B); ctx.lineTo(X(yr), B + 12); ctx.stroke();
  }
  ctx.strokeStyle = INK.black; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(L + wobble(1) * 2, Tp - 10); ctx.lineTo(L, B); ctx.lineTo(R + 10, B + wobble(2) * 2); ctx.stroke();

  // One marker line per crop, every raw quarter.
  [['Palay', INK.blue], ['Corn', INK.green]].forEach(([crop, col], k) => {
    ctx.strokeStyle = col; ctx.lineWidth = 4.5;
    ctx.beginPath();
    series[crop].forEach((p, i) => {
      const px = X(p.x) + wobble(i + k * 400) * 0.8, py = Y(p.v) + wobble(i * 3 + k * 700) * 1.2;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    });
    ctx.stroke();
  });

  // Circle the record quarter.
  const peak = series.Palay.reduce((a, b) => (b.v > a.v ? b : a));
  ctx.strokeStyle = INK.red; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.ellipse(X(peak.x), Y(peak.v), 30, 22, -0.2, 0.2, Math.PI * 2.05); ctx.stroke();
  ctx.fillStyle = INK.red; ctx.font = `700 32px ${HAND}`; ctx.textAlign = 'right';
  ctx.fillText(`record: ${peak.v.toFixed(1)}M t, ${peak.y} Q${peak.q}`, X(peak.x) - 40, Y(peak.v) - 18);

  // Legend.
  ctx.textAlign = 'left'; ctx.font = `700 38px ${HAND}`;
  [['Palay', INK.blue], ['Corn', INK.green]].forEach(([crop, col], k) => {
    const lx = L + 30, ly = Tp + 36 + k * 52;
    ctx.strokeStyle = col; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(lx, ly - 12); ctx.lineTo(lx + 56, ly - 14); ctx.stroke();
    ctx.fillStyle = col; ctx.fillText(crop, lx + 72, ly);
  });

  ctx.fillStyle = INK.grey; ctx.font = `400 28px ${HAND}`;
  ctx.fillText(`${rows.length} quarterly rows, as published by PSA OpenSTAT. No smoothing.`, 72, H - 40);
}

function resize() {
  const a = innerWidth / innerHeight;
  if (a > GLASS.w / GLASS.h) { screenRect.w = GLASS.w; screenRect.h = GLASS.w / a; }
  else { screenRect.h = GLASS.h; screenRect.w = GLASS.h * a; }
  camera.aspect = a;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight, false);
}

/* ---------- Camera + projection ---------- */
const ease = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const lerp = (a, b, k) => a + (b - a) * k;

function boardPose() {
  const w = (BOARD.x1 - BOARD.x0) * 1.1, h = (BOARD.y1 - BOARD.y0) * 1.1;
  const tan = Math.tan(T.MathUtils.degToRad(FOV / 2));
  const d = Math.max((h / 2) / tan, (w / 2) / (tan * camera.aspect));
  const cx = (BOARD.x0 + BOARD.x1) / 2, cy = (BOARD.y0 + BOARD.y1) / 2;
  return { pos: [cx, cy, BOARD.z + d], look: [cx, cy, BOARD.z] };
}

function pose(time) {
  const k = ease(t);
  const kb = ease(board);
  const bp = boardPose();
  const roomPos = ROOM_POS.map((v, i) => lerp(v, bp.pos[i], kb));
  const roomLook = ROOM_LOOK.map((v, i) => lerp(v, bp.look[i], kb));
  const d = (screenRect.h / 2) / Math.tan(T.MathUtils.degToRad(FOV / 2));
  const seat = [GLASS.x, GLASS.y, GLASS.z + d];
  const sway = mode === 'room' && !reduceMotion() ? 1 - kb * 0.85 : 0;
  const px = sway * (pointer.x * 0.25 + Math.sin(time / 2300) * 0.05);
  const py = sway * (-pointer.y * 0.12 + Math.sin(time / 1700) * 0.03);
  const lift = Math.sin(k * Math.PI) * 0.25; // small arc over the desk
  camera.position.set(lerp(roomPos[0] + px, seat[0], k), lerp(roomPos[1] + py, seat[1], k) + lift, lerp(roomPos[2], seat[2], k));
  camera.lookAt(lerp(roomLook[0], GLASS.x, k), lerp(roomLook[1], GLASS.y, k), lerp(roomLook[2], GLASS.z, k));
  camera.updateMatrixWorld();
}

// CSS matrix3d that maps the viewport rectangle onto the projected monitor glass.
function projectBody() {
  const W = innerWidth, H = innerHeight, hw = screenRect.w / 2, hh = screenRect.h / 2;
  const pts = [[-hw, hh], [hw, hh], [hw, -hh], [-hw, -hh]].map(([x, y]) => {
    const v = new T.Vector3(GLASS.x + x, GLASS.y + y, GLASS.z).project(camera);
    return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H];
  });
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = pts;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dx3 * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
  const m = [a / W, d / W, 0, g / W, b / H, e / H, 0, h / H, 0, 0, 1, 0, c, f, 0, 1];
  body.style.transform = `matrix3d(${m.map(n => +n.toFixed(8)).join(',')})`;
  html.style.setProperty('--crt-t', t.toFixed(3));
}

function frame(time = performance.now()) {
  // Move toward or away from the whiteboard (pose() applies the easing).
  const k = reduceMotion() ? 1 : Math.min(1, Math.max(0, (time - boardStart) / 1200));
  board = boardFrom + (boardTarget - boardFrom) * k;
  pose(time);
  renderer.render(scene, camera);
  // The monitor leaves the frame while reading the board, so the page is hidden instead of projected.
  const away = board > 0.02;
  html.classList.toggle('crt-away', away);
  if (!away) projectBody();
}

function isBoard(obj) {
  for (let o = obj; o; o = o.parent) if (boardParts.includes(o)) return true;
  return false;
}

function readBoard(on) {
  if (mode !== 'room') return;
  boardFrom = board;
  boardStart = performance.now();
  boardTarget = on ? 1 : 0;
  html.classList.toggle('crt-reading', on);
  catcher.querySelector(on ? '.crt-back' : '.crt-sit').focus({ preventScroll: true });
}

function loop() {
  cancelAnimationFrame(raf);
  const step = time => {
    if (mode !== 'room' || document.hidden) return;
    frame(time);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function hit(e) {
  if (!raycaster) return null;
  raycaster.setFromCamera(new T.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  return raycaster.intersectObjects(hotMeshes, true)[0] || null;
}

/* ---------- Modes ---------- */
function setMode(m) {
  mode = m;
  html.classList.toggle('crt-room', m === 'room');
  html.classList.toggle('crt-zoom', m === 'zoom');
  body.inert = m !== 'seated';
  if (m === 'seated') { body.style.transform = ''; html.style.removeProperty('--crt-t'); }
}

function animateTo(target) {
  cancelAnimationFrame(raf);
  return new Promise(resolve => {
    const from = t, dur = reduceMotion() ? 0 : DURATION * Math.abs(target - from);
    const t0 = performance.now();
    const step = now => {
      const k = dur ? Math.min(1, (now - t0) / dur) : 1;
      t = from + (target - from) * k;
      frame(now);
      if (k < 1) raf = requestAnimationFrame(step); else resolve();
    };
    raf = requestAnimationFrame(step);
  });
}

async function sit() {
  if (mode !== 'room' || boardTarget === 1 || board > 0) return;
  setMode('zoom');
  await animateTo(1);
  setMode('seated');
  remember('1');
  document.dispatchEvent(new CustomEvent('crt:seated'));
  (document.querySelector('.logon:not([hidden]) .logon-tile') || document.querySelector('#start-orb'))?.focus({ preventScroll: true });
}

async function stand() {
  if (mode !== 'seated') return;
  if (!(await ensureScene())) return;
  t = 1;
  setMode('zoom');
  await animateTo(0);
  setMode('room');
  remember('');
  catcher.querySelector('.crt-sit').focus({ preventScroll: true });
  loop();
}

function ensureScene() {
  if (!building) {
    building = build().then(() => true).catch(err => {
      console.warn('CRT office unavailable:', err);
      html.classList.add('crt-off');
      html.classList.remove('crt-avail');
      return false;
    });
  }
  return building;
}

// Tray button to leave the desk and look at the office again.
function addEntryPoints() {
  document.addEventListener('crt:stand', stand);
  html.classList.add('crt-avail');
}

function addTrayButton() {
  const tray = document.querySelector('.taskbar .tray');
  if (!tray) { requestAnimationFrame(addTrayButton); return; }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'crt-stand';
  b.title = 'Stand up from the desk';
  b.setAttribute('aria-label', 'Stand up from the desk');
  b.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="2.5" width="16" height="12" rx="2" fill="#d8d2bf" stroke="#6b6655"/><rect x="4" y="4.5" width="12" height="8" fill="#1b2a3a"/><path d="M5 11 L8 8 L10 10 L14 6" fill="none" stroke="#7cd07a" stroke-width="1.3"/><rect x="7" y="15" width="6" height="2.5" fill="#bdb6a0"/></svg>';
  b.addEventListener('click', stand);
  tray.insertBefore(b, tray.querySelector('.tray-clock'));
}

async function init() {
  if (!enabled()) { html.classList.remove('crt-boot'); return; }
  makeLayers();
  addEntryPoints();
  addTrayButton();
  if (!html.classList.contains('crt-boot')) { setMode('seated'); return; }
  const ok = await Promise.race([ensureScene(), new Promise(r => setTimeout(() => r(false), 12000))]);
  html.classList.remove('crt-boot');
  if (!ok) { html.classList.add('crt-off'); html.classList.remove('crt-avail'); setMode('seated'); return; }
  t = 0;
  setMode('room');
  frame();
  html.classList.add('crt-ready');
  loop();
}

init();
