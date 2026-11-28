/* ============================================================
   粒子生辰 · 主流程
   intro → play → candle → storm → burst → gather → finale
   每个阶段都有按钮兜底 + 自动推进，手势只是"更快"的那条路
   ============================================================ */
import * as THREE from 'three'
import { createStage } from './core/stage.js'
import { createEnvironment } from './core/environment.js'
import { createCake } from './core/cake.js'
import { createHandRig } from './core/handRig.js'
import { createMonitor } from './core/monitor.js'
import { createHandTracker, createPointerTracker } from './core/gestures.js'
import { createPhotoPool } from './core/photos.js'
import { createPortrait } from './core/portrait.js'
import { createStorm } from './core/storm.js'
import { createAccretion } from './core/accretion.js'
import { createHourglass } from './core/hourglass.js'
import { createHalo } from './core/halo.js'
import { spawnBurst } from './core/burst.js'
import { createHud } from './ui/hud.js'
import { clamp, damp, PR } from './core/utils.js'

/* ---------------- 舞台 ---------------- */
const stage = createStage(document.querySelector('#stage'))
const env = createEnvironment(stage.scene)
const cake = createCake(stage.scene)
const portrait = createPortrait(stage.scene)
const hourglass = createHourglass(stage.scene)
const halo = createHalo(stage.scene)
const accretion = createAccretion(stage.scene)
const hud = createHud()

const monitor = createMonitor({
  canvas: hud.el.monitorCanvas,
  logEl: hud.el.monitorLog,
  fpsEl: hud.el.monitorFps,
})

const photos = createPhotoPool({ onChange: onPhotosChange })
const storm = createStorm({
  container: hud.el.stormLayer,
  camera: stage.camera,
  scene: stage.scene,
})
const rigs = [createHandRig(stage.scene), createHandRig(stage.scene)]

/* ---------------- 状态 ---------------- */
let phase = 'boot'
let phaseTime = 0
let autoAt = Infinity
let mode = 'idle'
let tracker = null
let freeze = 0
let punch = 0
let candleReady = false
let charging = 0
let playDepth = 1
let baseZ = stage.camera.position.z
let lastHands = []
const bursts = []

stage.onResize(() => {
  baseZ = stage.camera.position.z
})

/* ---------------- 手势 → 世界坐标 ---------------- */
const HAND_Z = 2.35
const SPAN_X = 6.4
const SPAN_Y = 4.6
const Y_CENTER = 0.3
const palmIdx = [0, 5, 9, 13, 17]

const handWorld = [
  Array.from({ length: 21 }, () => new THREE.Vector3()),
  Array.from({ length: 21 }, () => new THREE.Vector3()),
]
const palmWorld = new THREE.Vector3()
const tipWorld = new THREE.Vector3()
const waveDir = new THREE.Vector3()
const scratch = new THREE.Vector3()

function mapToWorld(lm, out) {
  // 镜像：x = 1 - x
  out.set((1 - lm.x - 0.5) * SPAN_X, (0.5 - lm.y) * SPAN_Y + Y_CENTER, HAND_Z - (lm.z || 0) * 5.5)
  return out
}

function flameProximity(palm) {
  scratch.subVectors(palm, cake.flameWorld)
  scratch.z *= 0.35
  return clamp(1 - scratch.length() / 2.9)
}

function onHandFrame(list) {
  lastHands = list || []
  const n = Math.min(lastHands.length, 2)
  for (let h = 0; h < 2; h++) {
    const rig = rigs[h]
    if (h < n) {
      const lm = lastHands[h]
      for (let i = 0; i < 21; i++) mapToWorld(lm[i], handWorld[h][i])
      rig.setTargets(handWorld[h])
      if (h === 0) {
        palmWorld.set(0, 0, 0)
        for (const i of palmIdx) palmWorld.add(handWorld[0][i])
        palmWorld.multiplyScalar(1 / palmIdx.length)
        rig.setProximity(flameProximity(palmWorld))
      }
      rig.setVisible(true)
    } else {
      rig.clear()
    }
  }
  hud.setHandTracked(n > 0)
}

/* ---------------- 粒子爆发 ---------------- */
function burst(opts) {
  const b = spawnBurst(stage.scene, opts)
  bursts.push(b)
  return b
}

function updateBursts(dt) {
  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i]
    b.update(dt)
    if (!b.alive) {
      b.dispose()
      bursts.splice(i, 1)
    }
  }
}

/* ---------------- 照片 ---------------- */
function refreshThumbs() {
  hud.renderThumbs(photos.items, (id) => {
    photos.remove(id)
    refreshThumbs()
  })
}

function onPhotosChange({ total }) {
  refreshThumbs()
  hud.setPhotoCount(total)
  if (phase === 'intro') {
    hud.setAction(total > 0 ? '开始' : '先放入照片', { enabled: total > 0 })
  }
}

hud.el.fileInput.addEventListener('change', async (e) => {
  const fileList = e.target.files
  if (!fileList || !fileList.length) return
  const files = Array.from(fileList)
  hud.el.fileInput.value = ''
  const before = photos.total
  await photos.addFiles(files)
  const now = photos.total - before
  refreshThumbs()
  if (now <= 0) {
    hud.toast('这些文件没能读出来，换几张试试')
    return
  }
  hud.toast(now < 3 ? `已放入 ${now} 张 · 再多几张会更有意思` : `已放入 ${now} 张记忆`)
})

/* ---------------- 收尾：金框拍立得环 ---------------- */
const cardPos = new THREE.Vector3(0, 1.3, 1.18)
// 金属与内衬所有卡片共用，省显存
const goldFrameMat = new THREE.MeshStandardMaterial({ color: '#b8934a', metalness: 1, roughness: 0.52 })
const polaroidMat = new THREE.MeshBasicMaterial({ color: '#d9cdb2' })

let carousel = null

const sparkVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSeed;
  attribute float aSize;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    float s = sin(uTime * 1.3 + aSeed * 6.283);
    p.xy += normalize(vec2(p.x, p.y) + 0.0001) * (0.03 + 0.05 * s);
    p.z += s * 0.05;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPixelRatio * (44.0 / max(-mv.z, 0.001));
    vAlpha = 0.35 + 0.45 * (0.5 + 0.5 * sin(uTime * 2.0 + aSeed * 20.0));
  }
`

const sparkFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 2.0);
    gl_FragColor = vec4(uColor, a * vAlpha);
  }
`

/** 一张金框拍立得：金框 + 米白纸边 + 照片（照片靠上，底部留白） */
function makePolaroid(item, height) {
  const w = clamp(height * item.aspect, 0.42, height * 1.35)
  const g = new THREE.Group()

  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.13, height + 0.13, 0.055), goldFrameMat)
  g.add(frame)

  const inner = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.012, height + 0.012), polaroidMat)
  inner.position.z = 0.030
  g.add(inner)

  const photoMat = new THREE.MeshBasicMaterial({
    map: photos.getTexture(item),
    transparent: true,
    color: new THREE.Color().setScalar(0.96),
  })
  const photo = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.035, height - 0.16), photoMat)
  photo.position.set(0, 0.05, 0.033)
  g.add(photo)

  return { mesh: g, width: w, height, photoMat }
}

/** 边缘逸散粒子，只挂在被抽中的那张上 */
function makeSparks(w, h) {
  const COUNT = 240
  const pos = new Float32Array(COUNT * 3)
  const seeds = new Float32Array(COUNT)
  const sizes = new Float32Array(COUNT)
  for (let i = 0; i < COUNT; i++) {
    const edge = i % 4
    const k = Math.random()
    let x = 0
    let y = 0
    if (edge === 0) { x = (k - 0.5) * w; y = h / 2 } 
    else if (edge === 1) { x = (k - 0.5) * w; y = -h / 2 } 
    else if (edge === 2) { x = w / 2; y = (k - 0.5) * h } 
    else { x = -w / 2; y = (k - 0.5) * h }
    pos[i * 3] = x
    pos[i * 3 + 1] = y
    pos[i * 3 + 2] = 0.05
    seeds[i] = Math.random()
    sizes[i] = 0.45 + Math.random() * 1.1
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: PR },
      uColor: { value: new THREE.Color('#ffd966') },
    },
    vertexShader: sparkVertex,
    fragmentShader: sparkFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  return { points, mat, geo }
}

function disposeCarousel() {
  if (!carousel) return
  stage.scene.remove(carousel.group)
  for (const e of carousel.items) {
    e.mesh.parent?.remove(e.mesh)
    e.mesh.traverse((c) => {
      if (c === e.mesh) return
      c.geometry?.dispose()
    })
    e.photoMat?.dispose()
    if (e.sparks) {
      e.sparks.geo.dispose()
      e.sparks.mat.dispose()
    }
  }
  carousel = null
}

/** 所有照片挂成一圈金框，绕蛋糕缓慢公转 */
function buildCarousel() {
  disposeCarousel()
  const items = photos.items
  if (!items.length) return

  const group = new THREE.Group()
  group.position.set(0, 1.02, 0.55)
  const n = items.length
  const R = Math.max(2.0, Math.min(2.9, 1.25 + n * 0.26))

  carousel = { group, items: [], active: null }

  items.forEach((item, i) => {
    const card = makePolaroid(item, 0.78)
    const a = (i / n) * Math.PI * 2
    card.mesh.position.set(Math.cos(a) * R, i % 2 ? 0.3 : -0.16, Math.sin(a) * R)
    // 平面法线朝外，转到正面时才正对镜头
    card.mesh.rotation.y = Math.atan2(Math.cos(a), Math.sin(a))
    card.home = card.mesh.position.clone()
    card.phase = Math.random() * 6.28
    card.entryScale = 1
    group.add(card.mesh)
    carousel.items.push({ item, ...card })
  })

  stage.scene.add(group)
}

/** 把抽中的那张从环上摘下来，飞到正面放大 */
function promoteCard(item, delay = 0) {
  if (!carousel) return
  const entry = carousel.items.find((e) => e.item.id === item.id)
  if (!entry) return
  window.setTimeout(() => {
    if (!carousel || carousel.active) return
    stage.scene.attach(entry.mesh)
    entry.target = cardPos.clone()
    entry.targetScale = 1.55 / entry.height
    entry.sparks = makeSparks(entry.width * 1.02, entry.height * 1.02)
    entry.mesh.add(entry.sparks.points)
    carousel.active = entry
  }, delay)
}

function updateCarousel(dt, t) {
  if (!carousel) return
  carousel.group.rotation.y += dt * 0.16

  // 环上每张卡都朝相机（billboard around Y），这样转到哪一面都能看清照片，
  // 不会出现"只看到金框背面"的情况
  const gp = carousel.group.position
  const gr = carousel.group.rotation.y
  const cos = Math.cos(gr)
  const sin = Math.sin(gr)
  const cam = stage.camera.position

  for (const e of carousel.items) {
    if (e === carousel.active) continue
    const p = e.mesh.position
    p.y = e.home.y + Math.sin(t * 0.8 + e.phase) * 0.05
    // 局部 → 世界（group 只有 Y 旋转）
    const wx = gp.x + p.x * cos + p.z * sin
    const wz = gp.z - p.x * sin + p.z * cos
    e.mesh.rotation.y = Math.atan2(cam.x - wx, cam.z - wz) - gr
  }

  const a = carousel.active
  if (!a?.target) return
  a.mesh.position.lerp(a.target, 1 - Math.exp(-3.2 * dt))
  const s = damp(a.mesh.scale.x, a.targetScale, 3.4, dt)
  a.mesh.scale.setScalar(s)
  // 从环上的朝向转回正对镜头
  a.mesh.rotation.y = damp(a.mesh.rotation.y, 0, 4, dt)
  a.mesh.rotation.z = Math.sin(t * 0.5) * 0.012
  a.mesh.position.y = a.target.y + Math.sin(t * 0.9) * 0.05
  if (a.sparks) a.sparks.mat.uniforms.uTime.value = t
}

/* ---------------- 阶段 ---------------- */
function setPhase(name, { auto = Infinity } = {}) {
  phase = name
  phaseTime = 0
  autoAt = auto
  hud.setProgress(0)
}

function goIntro() {
  setPhase('intro')
  hud.showDock(true)
  hud.setGuide(1, '上传照片，开启惊喜', '挑 3 到 9 张喜欢的照片，全部在本地处理。')
  hud.setAction(photos.total > 0 ? '开始' : '先放入照片', { enabled: photos.total > 0 })
}

function goPlay() {
  const first = photos.first
  if (!first) {
    hud.toast('先放一张照片吧')
    return
  }
  setPhase('play', { auto: 34 })
  portrait.build(first.img)
  portrait.show()
  hud.setGuide(2, '挥手，让照片浮起来', '挥手 = 缩放脉冲，捏合 = 把方块吸进指尖，手掌前后 = 推近拉远。')
  hud.setAction('去许愿 →')
  hud.toast(mode === 'camera' ? '对着摄像头挥手试试' : '快速滑动鼠标试试', 3200)
}

function goCandle() {
  setPhase('candle')
  candleReady = false
  portrait.fadeOut(0.5)
  window.setTimeout(() => portrait.hide(), 600)
  hourglass.show()
  hud.showDock(false)
  hud.setGuide(3, '许个愿吧', '沙漏落完，就对着烛光挥手，把这一年吹亮。')
  hud.setAction('许愿中…', { enabled: false })
}

function forceExtinguish() {
  if (!cake.lit) return
  cake.blow(new THREE.Vector3(1, 0, 0), 3)
  cake.blow(new THREE.Vector3(-1, 0, 0), 3)
  cake.blow(new THREE.Vector3(1, 0, 0), 3)
  cake.consumeExtinguish()
  onCandleOut()
}

function onCandleOut() {
  if (phase !== 'candle') return
  phase = 'candle-out'
  hourglass.hide()
  halo.trigger()
  punch = 0.35
  hud.flash()

  burst({
    origin: cake.flameWorld,
    colorA: '#fff4d6',
    colorB: '#e0b872',
    count: 320,
    speed: 2.0,
    size: 1.2,
    life: 1.7,
    drift: { x: waveDir.x, z: 0.3 },
  })
  burst({
    origin: cake.flameWorld.clone().add(new THREE.Vector3(0, 0.2, 0)),
    colorA: '#ffd966',
    colorB: '#fff3c4',
    count: 260,
    speed: 1.3,
    size: 1.6,
    life: 2.4,
  })

  hud.setProgress(1)
  hud.setAction('', { visible: false })
  hud.toast('许愿成功 · 烛光散成了星尘')

  window.setTimeout(() => goStorm(), 1200)
}

function goStorm() {
  if (phase === 'storm') return
  const custom = hud.el.customMsg.value.trim()
  setPhase('storm', { auto: 15 })
  storm.build(36, custom ? [custom] : [])
  hud.setGuide(4, '双手向两侧拉开', '祝福把屏幕撑爆了。像撕开一张纸那样，把它撕开。')
  hud.setAction('撕开')
  hud.showDock(false)
  hud.setGesture('STORM')
}

function goExplode() {
  if (phase !== 'storm') return
  setPhase('burst', { auto: 1.9 })

  hud.flash()
  freeze = 0.12
  punch = 0.55

  storm.explode()
  accretion.start()

  for (let i = 0; i < 3; i++) {
    burst({
      origin: new THREE.Vector3((i - 1) * 2.4, 0.6 + Math.random(), 1.2),
      colorA: '#e0b872',
      colorB: '#ffd966',
      count: 120,
      speed: 2.4,
      size: 0.9,
      life: 1.1,
    })
  }

  hud.setGuide(5, '星尘正在坠落', '它们会被蛋糕的引力抓住，绕着它转起来。')
  hud.setAction('', { visible: false })
}

function goGather() {
  setPhase('gather', { auto: 16 })
  hud.setGuide(6, '握拳，抓一张记忆', '粒子流里藏着你的照片。握拳，或者点一下按钮。')
  hud.setAction('抓一张')
  hud.setGesture('GATHER')
}

function charge() {
  if (phase !== 'gather' || charging > 0) return
  charging = 0.001
  accretion.setSpinBoost(3.2)
  hud.setAction('蓄力中…', { enabled: false })
  hud.setGesture('CHARGE')
}

function capture() {
  const item = photos.random()
  if (!item) {
    hud.toast('还没有照片')
    return
  }
  charging = 0
  accretion.setSpinBoost(1)
  accretion.fadeOut(1.0)
  buildCarousel()
  promoteCard(item, 420)
  punch = 0.3
  hud.flash()
  hud.setGuide(6, '抓住了这一刻', '愿每一年的今天，都有光落在你身上 · 握拳再抽一张。')
  hud.setAction('再抽一张')
  goFinale()
}

function goFinale() {
  setPhase('finale')
  hud.showFinale(true)
  hud.setGesture('CAPTURED')
}

/* ---------------- 手势分发 ---------------- */
function handleWave(g) {
  if (phase === 'play') {
    portrait.pulse(0.18)
    return
  }
  if (phase === 'candle' && cake.lit) {
    waveDir.set(g.dir.x, 0, -0.32)
    if (waveDir.lengthSq() < 0.02) return
    waveDir.normalize()
    const strength = clamp(0.55 + g.speed * 0.2, 0.55, 1.3)
    cake.blow(waveDir, strength)
    burst({
      origin: cake.flameWorld,
      colorA: '#ffe2a8',
      colorB: '#e8b04b',
      count: 26,
      speed: 0.8,
      size: 0.6,
      life: 0.7,
      drift: { x: waveDir.x * 1.4, z: 0.2 },
    })
    if (cake.consumeExtinguish()) onCandleOut()
  }
}

function handlePush(g) {
  if (phase !== 'play') return
  playDepth = clamp(playDepth + g.amount * 0.25, 0.72, 1.45)
  portrait.setDepth(playDepth)
}

function handlePinch(g) {
  if (phase !== 'play') return
  portrait.setVortex(g.active ? 1 : 0)
  if (g.active && g.tip) {
    mapToWorld(g.tip, tipWorld)
    tipWorld.sub(portrait.group.position)
    portrait.setVortexCenter(tipWorld)
  }
}

function handleFist() {
  if (phase === 'gather') {
    charge()
    return
  }
  if (phase === 'candle') {
    hud.toast(cake.lit ? '要先吹灭蜡烛' : '蜡烛已经灭啦')
  }
}

function handleSpread() {
  if (phase === 'storm') goExplode()
}

function onGesture(g) {
  if (!g) return
  switch (g.type) {
    case 'wave':
      handleWave(g)
      break
    case 'push':
      handlePush(g)
      break
    case 'pinch':
      handlePinch(g)
      break
    case 'fist':
      handleFist(g)
      break
    case 'spread':
      handleSpread(g)
      break
    default:
      break
  }
}

/* ---------------- 行动按钮（兜底路径） ---------------- */
hud.onAction(() => {
  switch (phase) {
    case 'intro':
      goPlay()
      break
    case 'play':
      goCandle()
      break
    case 'candle':
      if (candleReady) forceExtinguish()
      break
    case 'storm':
      goExplode()
      break
    case 'gather':
      charge()
      break
    case 'finale':
      goGather()
      break
    default:
      break
  }
})

/* ---------------- 启动 ---------------- */
async function startWithCamera() {
  hud.setCameraButtonBusy(true)
  hud.el.btnSkip.disabled = true
  try {
    tracker = createHandTracker({
      onFrame: onHandFrame,
      onGesture,
      onStatus: ({ phase: p, gesture }) => {
        if (p === 'loading') hud.log('> LOADING MODEL…')
        if (p === 'ready') {
          hud.log('> SENSOR ONLINE')
          hud.setGesture('IDLE')
        }
        if (gesture) hud.setGesture(gesture)
      },
    })
    await tracker.start()
    mode = 'camera'
    hud.showMonitor()
    rigs.forEach((r) => r.setVisible(true))
  } catch (err) {
    console.warn('[摄像头不可用]', err)
    hud.toast('摄像头打不开，先用鼠标体验', 3200)
    startWithPointer()
    return
  }
  hud.hideBoot()
  goIntro()
}

function startWithPointer() {
  if (mode === 'pointer') return
  mode = 'pointer'
  tracker?.stop?.()
  tracker = createPointerTracker({
    onGesture,
    onStatus: ({ gesture, phase: p }) => {
      if (gesture) hud.setGesture(gesture)
      if (p === 'pointer') hud.log('> POINTER MODE · 快速滑动=挥手 长按=握拳')
    },
  })
  tracker.start()
  rigs.forEach((r) => r.setVisible(false))
  hud.showMonitor()
  hud.hideBoot()
  hud.setHandTracked(false)
  goIntro()
  hud.toast('鼠标模式：快速滑动=挥手，长按=握拳', 4000)
}

hud.el.btnCamera.addEventListener('click', startWithCamera)
hud.el.btnSkip.addEventListener('click', startWithPointer)

/* 键盘快捷键，方便演示与调试 */
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return
  const k = e.key.toLowerCase()
  if (k === 'w') handleWave({ type: 'wave', dir: { x: 1, y: 0 }, speed: 1.6 })
  if (k === 'f') handleFist()
  if (k === 'p') handlePinch({ type: 'pinch', active: true, tip: { x: 0.5, y: 0.5, z: 0 } })
  if (k === 'o') handlePinch({ type: 'pinch', active: false })
  if (k === 'e') handleSpread({ type: 'spread' })
  if (k === ' ') {
    e.preventDefault()
    hud.el.actionBtn?.click()
  }
})

/* ---------------- 渲染循环 ---------------- */
let hudTimer = 0

stage.start((dt, t, fps) => {
  const wdt = freeze > 0 ? 0 : dt
  freeze = Math.max(0, freeze - dt)

  env.update(t)
  cake.update(wdt, t)
  rigs.forEach((r) => r.update(dt))
  portrait.update(wdt, t)
  hourglass.update(wdt, t)
  halo.update(wdt, t)
  accretion.update(wdt, t)
  storm.update(dt)
  updateCarousel(dt, t)
  updateBursts(dt)

  /* ---- 阶段计时 ---- */
  phaseTime += dt
  if (phase === 'candle' && !candleReady && phaseTime > 3) {
    candleReady = true
    hourglass.hide()
    hud.setGuide(3, '对着烛光，挥一挥手', '把手掌在火焰附近快速划过，风会把它吹散。')
    hud.setAction('吹灭')
    autoAt = phaseTime + 14
  }
  if (phase === 'candle' && candleReady) {
    hud.setProgress(clamp(1 - (autoAt - phaseTime) / 14))
  }
  if (phase === 'candle' && !candleReady) {
    hud.setProgress(clamp(phaseTime / 3))
    hourglass.setProgress(clamp(phaseTime / 3))
  }

  if (charging > 0) {
    charging += dt
    if (charging >= 0.5) {
      charging = 0
      capture()
    }
  }

  if (autoAt !== Infinity && phaseTime > autoAt) {
    autoAt = Infinity
    if (phase === 'play') goCandle()
    else if (phase === 'candle') forceExtinguish()
    else if (phase === 'storm') goExplode()
    else if (phase === 'burst') goGather()
    else if (phase === 'gather') capture()
  }

  /* ---- 监控窗 ---- */
  const hasVideo = mode === 'camera' && hud.el.video.readyState >= 2
  monitor.draw(hasVideo ? hud.el.video : null, lastHands[0] || null, {
    gesture: tracker?.gesture ?? 'IDLE',
    fps: tracker?.fps ?? 0,
  })

  hudTimer += dt
  if (hudTimer > 0.5) {
    hudTimer = 0
    hud.setFps(fps)
  }

  /* ---- 相机：呼吸 + 冲击 ---- */
  punch = damp(punch, 0, 6, dt)
  const cam = stage.camera
  cam.position.z = baseZ - punch
  cam.position.x = Math.sin(t * 0.16) * 0.16
  cam.position.y = 0.75 + Math.sin(t * 0.21 + 1.3) * 0.09
  cam.lookAt(0, 0.05, 0)
})

window.addEventListener('pagehide', () => tracker?.stop?.())

// 开发期调试钩子（生产构建会被摇掉）
if (import.meta.env.DEV) {
  window.__hb = {
    stage,
    cake,
    portrait,
    storm,
    accretion,
    halo,
    photos,
    rigs,
    carousel: () => carousel,
    getPhase: () => phase,
    advance: () => hud.el.actionBtn?.click(),
  }
}

hud.renderThumbs([], () => {})
hud.setPhotoCount(0)
console.info('%c粒子生辰 v3 · 已就绪', 'color:#ffd966', 'W=挥手 F=握拳 P=捏合 E=拉开 空格=行动')
