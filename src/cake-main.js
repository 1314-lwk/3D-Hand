/* ============================================================
   粒子生日蛋糕 —— 基于「Grand Luxury Tree」单文件版移植
   树 → 蛋糕：三层圆柱糖体 + 金边 + 烛火；照片绕蛋糕螺旋环绕
   三种状态：CAKE（握拳聚形）/ SCATTER（张开炸开）/ FOCUS（捏合看一张）

   性能要点（v2，2026-11-25）：
   - 4400 个粒子从「每粒一个 Mesh」改为 InstancedMesh，draw call 4000+ → 5
   - 手势推理不再用 setInterval，改由渲染循环按 22Hz 泵出，和 RAF 同相位
   - ext / pinch / 手掌位置全部走 EMA 平滑，状态切换带迟滞 + 连续帧确认
   - selfieMode: true（前置摄像头左右不再反）
   ============================================================ */
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createPopups } from './popups.js'
import { createWish } from './wish.js'
import { createFinale } from './finale.js'
import { composeFinaleText } from './age-settings.js'

const BASE = import.meta.env.BASE_URL || './'
const MODEL_DIR = `${BASE}mediapipe/hands/`

/* ---------------- 配置 ---------------- */
const CONFIG = {
  colors: {
    bg: 0x000000,
    champagneGold: 0xffd966,
    cream: 0xe6d5b4,
    chocolate: 0x2a1408,
    berry: 0x8c1c2b,
  },
  cake: {
    height: 17.7,
    candleH: 4.6,
    // 三层不同口味：深巧克力 / 莓果 / 抹茶，配上同色系奶油
    layers: [
      { y0: -8.85, y1: -3.78, r: 10.6, body: 0x3a1c0b, cream: 0xf0dcb4, drip: 0x4a2410 },
      // 半径收缩放缓（10.6 → 8.3 → 6.1）：原来 8.0/5.4 收得太急，顶层显得又小又矮
      { y0: -3.78, y1: 0.71, r: 8.3, body: 0x5c1526, cream: 0xf7ccd6, drip: 0x7a1b33 },
      { y0: 0.71, y1: 4.6, r: 6.1, body: 0x123a2a, cream: 0xdff0cf, drip: 0x1b5240 },
    ],
  },
  candy: ['#ffd966', '#ff9ec4', '#8fe8d8', '#c9a7ff', '#fff3c4'],
  particles: { count: 620, dustCount: 800 }, // 合计 1420（原来 2700），砍近一半省 GPU
  camera: { z: 46 }, // 蛋糕放大后把相机后撤，保持满构图不溢框
}

const TOP_Y = CONFIG.cake.layers[CONFIG.cake.layers.length - 1].y1
const CANDLE_H = CONFIG.cake.candleH

const STATE = {
  mode: 'CAKE', // CAKE | SCATTER | FOCUS
  focusTarget: null,
  hand: { detected: false, x: 0, y: 0 },
  rotation: { x: 0, y: 0 },
}

let scene, camera, renderer, composer, mainGroup
const clock = new THREE.Clock()
const particleSystem = [] // 只剩照片（每张独立材质，必须单独 Mesh）
const fields = [] // 实例化粒子组
const photoGroup = new THREE.Group()
let video, debugInfo
let flame = null
let flameLight = null
let popups = null
let finale = null
let finaleOn = false
let punch = 0
let shake = 0 // 弹窗逐个炸开时叠加的震动量（0~2.4）
let px = 0
let py = 0
let pxTarget = 0
let pyTarget = 0
let cakeSolid = null
const flameSeed = Math.random() * 10

/* ---------------- 许愿 ---------------- */
const wish = createWish()
const WISH = { tilt: 15, seconds: 10, countdownDone: false }
let candleOut = false
let flameFade = 1
const camPos = new THREE.Vector3(0, 2.4, CONFIG.camera.z)
const camLook = new THREE.Vector3(0, 2.4, 0)

/* ============================================================
   实例粒子（InstancedMesh）
   ============================================================ */
const _m4 = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _sv = new THREE.Vector3()
const _sv2 = new THREE.Vector3()

function randomSphere(minR, maxR) {
  const r = minR + Math.random() * (maxR - minR)
  const theta = Math.random() * Math.PI * 2
  const phi = Math.acos(2 * Math.random() - 1)
  return new THREE.Vector3(
    r * Math.sin(phi) * Math.cos(theta),
    r * Math.sin(phi) * Math.sin(theta),
    r * Math.cos(phi),
  )
}

/** 单个实例粒子的状态，不持有 Object3D */
class SwarmItem {
  constructor(type, isDust, baseScale) {
    this.type = type
    this.isDust = isDust
    this.baseScale = baseScale
    this.curScale = baseScale
    this.cur = new THREE.Vector3(0, 0, 0) // 从中心长出来，保留开场"聚拢"动画
    this.posCake = new THREE.Vector3()
    this.posScatter = new THREE.Vector3()
    this.rot = new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6)
    this.phase = Math.random() * 100

    const m = 2.0
    this.spin = new THREE.Vector3(
      (Math.random() - 0.5) * m,
      (Math.random() - 0.5) * m,
      (Math.random() - 0.5) * m,
    )
    this.calculatePositions()
  }

  calculatePositions() {
    // 蛋糕：按层侧面积加权，撒在圆柱外壁 + 少量顶面
    const layers = CONFIG.cake.layers
    const areas = layers.map((l) => (l.y1 - l.y0) * l.r)
    const total = areas.reduce((a, b) => a + b, 0)
    let pick = Math.random() * total
    let layer = layers[0]
    for (let i = 0; i < layers.length; i++) {
      pick -= areas[i]
      if (pick <= 0) {
        layer = layers[i]
        break
      }
    }

    const onTop = Math.random() < 0.16
    let x, y, z
    if (onTop) {
      const r = layer.r * Math.sqrt(Math.random()) * 0.95
      const a = Math.random() * Math.PI * 2
      x = Math.cos(a) * r
      z = Math.sin(a) * r
      y = layer.y1 + 0.22 + Math.random() * 0.16
    } else {
      const a = Math.random() * Math.PI * 2
      const r = layer.r * (1.03 + Math.random() * 0.05) // 贴在实体表面外侧，当糖霜
      x = Math.cos(a) * r
      z = Math.sin(a) * r
      y = layer.y0 + Math.random() * (layer.y1 - layer.y0)
    }
    this.posCake.set(x, y, z)

    const rScatter = this.isDust ? 12 + Math.random() * 20 : 8 + Math.random() * 12
    this.posScatter.copy(randomSphere(rScatter, rScatter))
  }
}

/** 一组同几何同材质的实例粒子 */
class Swarm {
  constructor(geo, mat, items, name) {
    this.items = items
    this.name = name
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length))
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.name = name
    mainGroup.add(this.mesh)

    // 首帧之前先填一遍，避免所有实例叠在原点闪一下
    for (let i = 0; i < items.length; i++) this.write(i, 0)
    this.mesh.instanceMatrix.needsUpdate = true
  }

  write(i, t) {
    const p = this.items[i]
    let s = p.baseScale
    const mode = STATE.mode
    if (p.isDust) {
      s = mode === 'CAKE' ? 0 : p.baseScale * (0.8 + 0.4 * Math.sin(t * 4 + p.phase))
    } else if (mode === 'FOCUS') {
      s = p.baseScale * 0.42
    }
    p.curScale = s
    _q.setFromEuler(p.rot)
    _sv.set(s, s, s)
    _m4.compose(p.cur, _q, _sv)
    this.mesh.setMatrixAt(i, _m4)
  }

  /**
   * 张开手进入粒子态：按当前相机视野重新撒点，
   * 让糖粒 / 尘埃铺满整屏（而不是挤在半径 20 的球里，看过去还是个蛋糕疙瘸）。
   */
  rescatter() {
    const camZ = Math.max(20, camera.position.z)
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * camZ
    const halfW = halfH * (camera.aspect || 1.6)
    for (const p of this.items) {
      const m = p.isDust ? 1.1 : 0.92
      p.posScatter.set(
        (Math.random() * 2 - 1) * halfW * m,
        camera.position.y + (Math.random() * 2 - 1) * halfH * m,
        -14 + Math.random() * 28,
      )
    }
  }

  update(dt, t) {
    // 许愿 / 终章时也当作 CAKE：镜头看过去必须是成形的蛋糕，不是散开的粒子
    const mode = STATE.mode === 'WISH' || STATE.mode === 'FLOOD' ? 'CAKE' : STATE.mode
    const k = Math.min(1, 2.0 * dt)
    const kr = Math.min(1, 4.0 * dt)

    for (let i = 0; i < this.items.length; i++) {
      const p = this.items[i]
      let target
      if (mode === 'CAKE') {
        target = p.posCake
      } else if (mode === 'SCATTER') {
        // 散开后不能停住：每颗绕自己的落点慢慢晃，整屏看起来一直在流动
        target = _sv2.copy(p.posScatter)
        const w = p.isDust ? 2.8 : 1.9
        target.x += Math.sin(t * 0.42 + p.phase) * w
        target.y += Math.cos(t * 0.35 + p.phase * 1.6) * w
        target.z += Math.sin(t * 0.29 + p.phase * 1.2) * w
      } else {
        target = _sv2.copy(p.posCake).lerp(p.posScatter, 0.34)
      }
      if (mode === 'FOCUS') {
        // 拎出一张照片时蛋糕要让位：粒子朝外松开三分之一，退成背景星尘，
        // 否则镜头前那张卡片背后永远糊着一个"半透明蛋糕"。
        target = _sv2.copy(p.posCake).lerp(p.posScatter, 0.34)
      }

      p.cur.lerp(target, k)

      if (mode === 'SCATTER' && !p.isDust) {
        p.rot.x += p.spin.x * dt
        p.rot.y += p.spin.y * dt
        p.rot.z += p.spin.z * dt
      } else if (mode === 'CAKE') {
        if (p.isDust) {
          p.rot.x += 0.2 * dt
          p.rot.y += 0.3 * dt
        } else {
          p.rot.x += (0 - p.rot.x) * kr
          p.rot.z += (0 - p.rot.z) * kr
          p.rot.y += 0.5 * dt
        }
      }

      let s = p.baseScale
      if (p.isDust) {
        s = mode === 'CAKE' ? 0 : p.baseScale * (0.8 + 0.4 * Math.sin(t * 4 + p.phase))
      } else if (mode === 'FOCUS') {
        s = p.baseScale * 0.42
      }
      p.curScale += (s - p.curScale) * kr

      _q.setFromEuler(p.rot)
      _sv.setScalar(p.curScale)
      _m4.compose(p.cur, _q, _sv)
      this.mesh.setMatrixAt(i, _m4)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

/* ============================================================
   照片（数量少，保持独立 Mesh）
   ============================================================ */
class PhotoParticle {
  constructor(mesh) {
    this.mesh = mesh
    this.type = 'PHOTO'
    this.posCake = new THREE.Vector3()
    this.posScatter = new THREE.Vector3()
    this.baseScale = mesh.scale.x
    this.mats = mesh.userData.mats || []
    this.lifting = false
    this.lift = 0
    this.liftFrom = new THREE.Vector3()
    this.tiltSeed = 0
    this.spin = new THREE.Vector3(
      (Math.random() - 0.5) * 0.3,
      (Math.random() - 0.5) * 0.3,
      (Math.random() - 0.5) * 0.3,
    )
    this.calculatePositions()
  }

  calculatePositions() {
    this.posCake.set(0, 0, 0) // 由 updatePhotoLayout 填真实螺旋位
    this.posScatter.copy(randomSphere(8, 20))
  }

  update(dt, mode, focusTargetMesh) {
    if (mode === 'WISH' || mode === 'FLOOD') mode = 'CAKE'
    const isFocus = this.mesh === focusTargetMesh

    /* ---- 被拎出来的那张：从蛋糕表面"抽"到镜头前，带倾斜回正 ---- */
    if (mode === 'FOCUS' && isFocus) {
      if (!this.lifting) {
        this.lifting = true
        this.lift = 0
        this.liftFrom.copy(this.mesh.position) // 从它现在挂着的那个位置起手
        // 每张的倾斜方向和角度都不一样，否则每次拎出来都一个姿势
        this.tiltSeed = (Math.random() < 0.5 ? -1 : 1) * (0.16 + Math.random() * 0.16)
      }
      this.lift = Math.min(1, this.lift + dt / 0.82)
      // easeOutBack：末尾轻微过冲，像真被手带起来又落定
      const u = this.lift - 1
      const e = 1 + 2.4 * u * u * u + 1.4 * u * u
      const target = _focusDesired()
      this.mesh.position.lerpVectors(this.liftFrom, target, e)

      this.mesh.lookAt(camera.position)
      // 落定过程中还在空中转，越接近到位转得越少（settle² 收得更干净）
      const settle = (1 - this.lift) * (1 - this.lift)
      this.mesh.rotateZ(this.tiltSeed * settle)

      const s = this.baseScale * (1.2 + 0.1 * Math.sin(Math.PI * this.lift))
      this.mesh.scale.setScalar(s)
      // 上一次它可能是"被淡下去的背景照"，拎出来时必须立刻回满
      for (const m of this.mats) m.opacity += (1 - m.opacity) * Math.min(1, 8 * dt)
      return
    }
    this.lifting = false
    this.lift = 0

    let target = this.posCake
    if (mode === 'SCATTER') target = this.posScatter
    else if (mode === 'FOCUS') target = this.posScatter

    this.mesh.position.lerp(target, Math.min(1, 2.0 * dt))

    if (mode === 'SCATTER') {
      this.mesh.rotation.x += this.spin.x * dt
      this.mesh.rotation.y += this.spin.y * dt
      this.mesh.rotation.z += this.spin.z * dt
    } else if (mode === 'CAKE') {
      // 朝向相机：绕圈时哪一张都看得清，而不是只看到卡片背面
      this.mesh.lookAt(camera.position)
    }

    let s = this.baseScale
    if (mode === 'FOCUS') s = this.baseScale * 0.34
    this.mesh.scale.lerp(_sv.setScalar(s), Math.min(1, 4 * dt))

    // 拎出一张时，其余照片退到很淡，别在卡片边上堆成一坨
    const wantOpacity = mode === 'FOCUS' ? 0.3 : 1
    for (const m of this.mats) m.opacity += (wantOpacity - m.opacity) * Math.min(1, 5 * dt)
  }
}

const _focusLocal = new THREE.Vector3()
const _invGroup = new THREE.Matrix4()
function _focusDesired() {
  // 世界坐标 (0, 1.7, 30) 转回 mainGroup 局部坐标：再往前推一点，跟蛋糕拉开距离
  _invGroup.copy(mainGroup.matrixWorld).invert()
  // 固定"离相机 16"而不是固定世界 z=30：手机竖屏相机会后撤，写死 30 会让照片变得很小
  return _focusLocal.set(0, 1.7, camera.position.z - 16).applyMatrix4(_invGroup)
}


/* ============================================================
   画风切换：赛博朋克（默认）/ 暖金
   - CSS 层：紫色星云辉光 + 透视网格（mix 在画布上，不重绘 WebGL）
   - 3D 层：bloom 门槛 / 强度两档
   ============================================================ */
let themeFX = null
function currentTheme() {
  try {
    return localStorage.getItem('cake-theme') || 'cyber'
  } catch (e) {
    return 'cyber'
  }
}

function setupTheme() {
  const style = document.createElement('style')
  style.textContent = `
#theme-fx {
  position: fixed;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  opacity: 0;
  transition: opacity .7s ease;
}
body.theme-cyber #theme-fx {
  opacity: 1;
  background:
    radial-gradient(ellipse 64% 48% at 50% 52%, rgba(126, 74, 236, .24), transparent 72%),
    radial-gradient(ellipse 46% 34% at 50% 66%, rgba(255, 56, 176, .16), transparent 78%);
}
#theme-fx::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(0, 240, 255, .075) 1px, transparent 1px),
    linear-gradient(90deg, rgba(0, 240, 255, .075) 1px, transparent 1px);
  background-size: 48px 48px;
  -webkit-mask-image: radial-gradient(ellipse 74% 64% at 50% 56%, #000 0 50%, transparent 86%);
  mask-image: radial-gradient(ellipse 74% 64% at 50% 56%, #000 0 50%, transparent 86%);
}
#theme-btn {
  position: fixed;
  right: 14px;
  bottom: 96px;
  z-index: 30;
  padding: 8px 14px;
  border: 1px solid rgba(0, 240, 255, .45);
  background: rgba(4, 10, 14, .72);
  color: #9defff;
  font: 600 11px/1 "JetBrains Mono", Consolas, monospace;
  letter-spacing: .14em;
  cursor: pointer;
  clip-path: polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px);
  transition: color .2s ease, border-color .2s ease, box-shadow .2s ease;
}
#theme-btn:hover { color: #fff; border-color: #00f0ff; box-shadow: 0 0 18px -4px rgba(0, 240, 255, .8); }
`
  document.head.appendChild(style)

  themeFX = document.createElement('div')
  themeFX.id = 'theme-fx'
  document.body.appendChild(themeFX)

  const btn = document.createElement('button')
  btn.id = 'theme-btn'
  document.body.appendChild(btn)
  btn.addEventListener('click', () => {
    applyTheme(currentTheme() === 'cyber' ? 'warm' : 'cyber')
  })

  applyTheme(currentTheme())
}

function applyTheme(name) {
  document.body.classList.toggle('theme-cyber', name === 'cyber')
  if (bloomPass) {
    bloomPass.strength = name === 'cyber' ? 0.27 : 0.2
    bloomPass.threshold = name === 'cyber' ? 1.15 : 1.3
  }
  if (scene && scene.fog) scene.fog.density = name === 'cyber' ? 0.014 : 0.012
  try {
    localStorage.setItem('cake-theme', name)
  } catch (e) {
    /* 隐私模式忽略 */
  }
  const btn = document.getElementById('theme-btn')
  if (btn) btn.textContent = name === 'cyber' ? '画风 · 赛博' : '画风 · 暖金'
}

/* ============================================================
   触控兜底：手机上识别不到手势时，至少还能点着玩
   只在粗指针设备（触屏）上出现
   ============================================================ */
function setupTouchControls() {
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches
  const force = import.meta.env.DEV && location.search.includes('touch') // 桌面预览用
  if (!coarse && !force) return
  const box = document.createElement('div')
  box.id = 'touch-pad'
  box.style.cssText =
    'position:fixed;right:10px;bottom:140px;z-index:30;display:flex;flex-direction:column;gap:8px;align-items:flex-end'
  const items = [
    ['蛋糕', () => setMode('CAKE', true)],
    ['风暴', () => setMode('SCATTER', true)],
    ['照片', () => setMode('FOCUS', true)],
    ['许愿', () => enterWish()],
    ['吹灭', () => blowCandle()],
  ]
  for (const [label, fn] of items) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.style.cssText = [
      'min-width:66px',
      'padding:10px 12px',
      'border:1px solid rgba(0,240,255,.42)',
      'background:rgba(4,10,14,.74)',
      'color:#9defff',
      'font:600 11px/1 "JetBrains Mono",Consolas,monospace',
      'letter-spacing:.12em',
      'clip-path:polygon(6px 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%,0 6px)',
    ].join(';')
    b.addEventListener('click', () => fn())
    box.appendChild(b)
  }
  document.body.appendChild(box)
}

/* ---------------- 初始化 ---------------- */
function init() {
  initThree()
  setupEnvironment()
  setupLights()
  createCake()
  createPhotosLayer()
  setupPostProcessing()
  popups = createPopups({
    scene,
    camera,
    cakeLayers: CONFIG.cake.layers,
    // 每炸一张卡就震一下：连续炸开时叠加，上限 2.4，肉眼要能明显看到画面在抖
    onBurst: (k = 1) => {
      shake = Math.min(2.4, shake + 0.55 * k)
      // 背景网格也抖一下（DOM 层，跟 3D 完全独立，只改一次 class）
      if (!document.body.classList.contains('quake')) {
        document.body.classList.add('quake')
        setTimeout(() => document.body.classList.remove('quake'), 420)
      }
    },
  })
  finale = createFinale({ scene, camera })
  readWishConfig()
  setupEvents()
  initHandOverlay()
  setupTheme()
  setupTouchControls()
  initMediaPipe().catch((e) => {
    console.warn('[MediaPipe] 初始化失败', e)
    if (debugInfo) debugInfo.textContent = '手势初始化失败 · ' + (e && (e.message || e))
  })
  animate()

  /* 开发期专用：?demo=cake|storm|focus|finale 直接跳到某个阶段，方便截图/演示。
     用 import.meta.env.DEV 包住，生产构建里整段会被摇掉。 */
  if (import.meta.env.DEV) {
    const dm = new URLSearchParams(location.search).get('demo')
    if (dm) {
      // 截图用：没有摄像头时左下角是一块纯黑，先藏起来
      const cam = document.getElementById('webcam-wrapper')
      if (cam) cam.style.display = 'none'
      const fake = (hue) => {
        const c = document.createElement('canvas')
        c.width = 720
        c.height = 900
        const x = c.getContext('2d')
        const g = x.createLinearGradient(0, 0, 720, 900)
        g.addColorStop(0, `hsl(${hue} 62% 46%)`)
        g.addColorStop(1, `hsl(${hue + 42} 58% 26%)`)
        x.fillStyle = g
        x.fillRect(0, 0, 720, 900)
        x.fillStyle = 'rgba(255,255,255,.9)'
        x.font = 'bold 96px sans-serif'
        x.fillText('MEMORY', 150, 470)
        const t = new THREE.CanvasTexture(c)
        t.colorSpace = THREE.SRGBColorSpace
        return t
      }
      if (dm === 'storm') {
        setTimeout(() => {
          STATE.mode = 'FLOOD'
          document.body.classList.add('mode-flood')
          popups?.flood()
          popups?.flash?.()
        }, 1200)
      }
      if (dm === 'finale') setTimeout(() => triggerFinale(), 1500)
      if (dm === 'focus') {
        for (let i = 0; i < 6; i++) addPhoto(fake(i * 58))
        setTimeout(() => setMode('SCATTER', true), 1500)
        setTimeout(() => setMode('FOCUS', true), 2600)
      }
    }
  }

  const loader = document.getElementById('loader')
  if (loader) {
    loader.style.opacity = 0
    setTimeout(() => loader.remove(), 800)
  }
}

function initThree() {
  const container = document.getElementById('canvas-container')
  scene = new THREE.Scene()
  scene.background = new THREE.Color(CONFIG.colors.bg)
  scene.fog = new THREE.FogExp2(CONFIG.colors.bg, 0.012)

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 1000)
  camera.position.set(0, 2.4, CONFIG.camera.z)

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
  renderer.setSize(window.innerWidth, window.innerHeight)
  renderer.shadowMap.enabled = false
  renderer.toneMapping = THREE.ReinhardToneMapping
  renderer.toneMappingExposure = 1.15
  container.appendChild(renderer.domElement)

  mainGroup = new THREE.Group()
  scene.add(mainGroup)
}

function setupEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
}

function setupLights() {
  scene.add(new THREE.AmbientLight(0xffffff, 0.26))

  const innerLight = new THREE.PointLight(0xffaa33, 1.0, 26)
  innerLight.position.set(0, 3.5, 0)
  mainGroup.add(innerLight)

  const spotGold = new THREE.SpotLight(0xffcc66, 300)
  spotGold.position.set(28, 42, 42)
  spotGold.angle = 0.55
  spotGold.penumbra = 0.6
  scene.add(spotGold)

  const spotCool = new THREE.SpotLight(0x6688ff, 110)
  spotCool.position.set(-30, 18, -30)
  scene.add(spotCool)

  // 赛博补光：左侧青、右侧品红，给蛋糕勾霓虹轮廓
  const neonCyan = new THREE.PointLight(0x22e6ff, 260, 46, 2)
  neonCyan.position.set(-26, 10, 16)
  scene.add(neonCyan)

  const neonMag = new THREE.PointLight(0xff3ab4, 220, 46, 2)
  neonMag.position.set(26, -8, 14)
  scene.add(neonMag)

  const fill = new THREE.DirectionalLight(0xffeebb, 0.32)
  fill.position.set(0, 0, 50)
  scene.add(fill)
}

/* ---------------- 蛋糕本体 ---------------- */
function createCake() {
  const goldMat = new THREE.MeshStandardMaterial({
    color: CONFIG.colors.champagneGold,
    metalness: 1.0,
    roughness: 0.44,
    envMapIntensity: 0.6,
    emissive: 0x120c00,
    emissiveIntensity: 0.02,
  })

  // 结构件（盘 / 围边 / 糖珠）单独一份金材质：它们要跟实体一起淡出，
  // 不能和粒子共用一个 material，否则 SCATTER 时金色粒子会被一起吃掉
  const structMat = goldMat.clone()
  structMat.transparent = true // 没有这个开关，opacity 改了也不生效

  const chocoMat = new THREE.MeshStandardMaterial({
    color: 0x1c0f06,
    metalness: 0.08,
    roughness: 0.88,
    emissive: 0x0a0500,
    emissiveIntensity: 0.18,
  })

  const creamMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, // 白底 + 每实例配色
    metalness: 0.25,
    roughness: 0.55,
    emissive: 0x1e1404,
    emissiveIntensity: 0.22,
  })

  // 低模几何（实例化后顶点数直接乘 4000，段数必须省）
  const sphereGeo = new THREE.SphereGeometry(0.5, 8, 6) // 单粒只有几十像素，12x10 是纯浪费
  const boxGeo = new THREE.BoxGeometry(0.55, 0.55, 0.55)

  // 按「几何 + 材质」分组：4 组 = 4 次 draw call
  const groups = [
    { key: 'CHOCO', geo: boxGeo, mat: chocoMat, items: [] },
    { key: 'GOLD_BOX', geo: boxGeo, mat: goldMat, items: [] },
    { key: 'GOLD_SPHERE', geo: sphereGeo, mat: goldMat, items: [] },
    { key: 'CREAM', geo: sphereGeo, mat: creamMat, items: [] },
  ]

  for (let i = 0; i < CONFIG.particles.count; i++) {
    const roll = Math.random()
    const gi = roll < 0.62 ? 0 : roll < 0.74 ? 1 : roll < 0.86 ? 2 : 3
    const s = 0.36 + Math.random() * 0.42
    groups[gi].items.push(new SwarmItem(groups[gi].key, false, s))
  }
  for (const g of groups) fields.push(new Swarm(g.geo, g.mat, g.items, g.key))

  // 球体粒子按糖霜色轮换（金球 / 奶油球各一组）
  const tint = new THREE.Color()
  for (const idx of [2, 3]) {
    const sw = fields[idx]
    for (let i = 0; i < sw.items.length; i++) {
      tint.set(CONFIG.candy[i % CONFIG.candy.length])
      sw.mesh.setColorAt(i, tint)
    }
    if (sw.mesh.instanceColor) sw.mesh.instanceColor.needsUpdate = true
  }

  // 尘埃：合并成 1 组
  const dustGeo = new THREE.TetrahedronGeometry(0.08, 0)
  const dustMat = new THREE.MeshBasicMaterial({ color: 0xffeebb, transparent: true, opacity: 0.8 })
  const dustItems = []
  for (let i = 0; i < CONFIG.particles.dustCount; i++) {
    dustItems.push(new SwarmItem('DUST', true, 0.5 + Math.random()))
  }
  fields.push(new Swarm(dustGeo, dustMat, dustItems, 'DUST'))

  createCakeSolid(structMat)

  // 每层顶边的金色围边（让"蛋糕"一眼成立）
  CONFIG.cake.layers.forEach((l) => {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(l.r, 0.14, 8, 96), structMat)
    torus.rotation.x = -Math.PI / 2
    torus.position.y = l.y1
    mainGroup.add(torus)

    // 每层侧面靠下的一道极细金线：大块侧面本来是一片死色，加一条暗金腰线就有层次
    const band = new THREE.Mesh(new THREE.TorusGeometry(l.r + 0.02, 0.055, 6, 96), structMat)
    band.rotation.x = -Math.PI / 2
    band.position.y = l.y0 + 0.62
    mainGroup.add(band)
  })

  // 底盘
  const plateR = CONFIG.cake.layers[0].r * 1.12
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(plateR, plateR * 1.03, 0.42, 72), structMat)
  plate.position.y = CONFIG.cake.layers[0].y0 - 0.18
  mainGroup.add(plate)

  // 蜡烛（加粗加高：视觉锚点要立得住）
  const candleH = CANDLE_H
  const candleMat = new THREE.MeshStandardMaterial({
    color: 0xe6d6bb,
    roughness: 0.62,
    emissive: 0x140d00,
    emissiveIntensity: 0.05,
  })
  const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.56, candleH, 24), candleMat)
  candle.position.y = TOP_Y + candleH / 2
  mainGroup.add(candle)

  // 蜡头：顶部融化的蜡池（卷边）+ 一滴挂下来的蜡，摆脱"白塑料棒"
  const melt = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.085, 6, 28), candleMat)
  melt.rotation.x = -Math.PI / 2
  melt.position.y = TOP_Y + candleH - 0.03
  mainGroup.add(melt)

  const waxDrop = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), candleMat)
  waxDrop.scale.set(1, 2.0, 1)
  waxDrop.position.set(0.47, TOP_Y + candleH - 0.34, 0.17)
  mainGroup.add(waxDrop)

  // 烛底一圈金环，让大蜡烛不显突兀
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.07, 8, 40), structMat)
  collar.rotation.x = -Math.PI / 2
  collar.position.y = TOP_Y + 0.06
  mainGroup.add(collar)

  // 火焰：底圆上尖的泪滴剖面（球体拉长是个蛋）。
  // 颜色不能靠纯色 —— 火是从白心到金到橙红再消失，所以走渐变 + 叠加混合。
  const flameGeo = makeFlameGeometry()
  flame = new THREE.Mesh(flameGeo, makeFlameMaterial())
  flame.scale.set(1, 1.75, 1)
  flame.position.y = TOP_Y + candleH + 0.46
  flame.castShadow = false
  mainGroup.add(flame)

  if (cakeSolid) cakeSolid.mats.push(structMat)

  flameLight = new THREE.PointLight(0xffb060, 7, 18, 2)
  flameLight.position.copy(flame.position)
  mainGroup.add(flameLight)
}

/**
 * 淋面剖面：上宽下尖、末端收圆的「泪滴」。
 * 之前是把球体沿 y 拉长，一条 0.5 宽、不到 1 高的椭球挂在边上，
 * 一排看过去像疣。真淋面是贴着侧壁流下来、越往下越细，末端带一颗圆头。
 * 剖面 y 取 -1~1（拉伸时 scale.y = 长度/2），x 为半径（0~1）。
 */
function makeDripGeometry() {
  // 关键：末端"圆头"只占最后 18%，中段几乎是等宽的柱体。
  // 上一版从 0.49 一路收到 0，纵向又被拉长 → 看着像冰凌。
  const profile = [
    [0.00, -1.00],
    [0.26, -0.99],
    [0.38, -0.96],
    [0.46, -0.90],
    [0.50, -0.82],
    [0.52, -0.55],
    [0.54, -0.22],
    [0.60, 0.10],
    [0.68, 0.50],
    [0.70, 0.86],
    [0.70, 1.00],
    [0.00, 1.00],
  ]
  return new THREE.LatheGeometry(
    profile.map(([x, y]) => new THREE.Vector2(x, y)),
    12,
  )
}

/** 顶部裱花：一坨挤出来的奶油旋尖（下宽、带两段鼓包、上收尖），不再是两个球叠一起 */
function makeRosetteGeometry() {
  const profile = [
    [0.00, -1.00],
    [0.52, -0.96],
    [0.78, -0.84],
    [0.88, -0.60],
    [0.80, -0.36],
    [0.86, -0.10],
    [0.74, 0.18],
    [0.60, 0.46],
    [0.38, 0.76],
    [0.00, 0.94],
  ]
  return new THREE.LatheGeometry(
    profile.map(([x, y]) => new THREE.Vector2(x, y)),
    16,
  )
}

/** 火苗剖面：底部鼓圆、顶端收尖。半径 1、高 -1~1.12，缩放后与旧球体尺寸一致 */
function makeFlameGeometry() {
  const profile = [
    [0.00, -1.00],
    [0.30, -0.92],
    [0.56, -0.74],
    [0.78, -0.46],
    [0.92, -0.10],
    [0.98, 0.22],
    [0.86, 0.56],
    [0.58, 0.84],
    [0.26, 1.04],
    [0.00, 1.12],
  ]
  const geo = new THREE.LatheGeometry(
    profile.map(([x, y]) => new THREE.Vector2(x, y)),
    20,
  )
  geo.scale(0.5, 0.5, 0.5)
  return geo
}

/** 火苗材质：沿剖面高度做白→金→橙红渐变，叠加混合，末端自然消失 */
function makeFlameMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0.9 } },
    vertexShader: /* glsl */ `
      varying float vH;
      void main() {
        // 用局部 y 而不是 uv：Lathe 的 uv.y 方向和剖面点序绑在一起，容易反
        vH = clamp((position.y + 0.5) / 1.06, 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vH;
      void main() {
        float h = vH;
        vec3 c1 = vec3(1.00, 0.94, 0.78); // 烛芯处白热
        vec3 c2 = vec3(1.00, 0.66, 0.22); // 金
        vec3 c3 = vec3(0.95, 0.28, 0.10); // 橙红
        vec3 col = mix(c1, c2, smoothstep(0.0, 0.38, h));
        col = mix(col, c3, smoothstep(0.38, 0.86, h));
        // 顶部越尖越透，底部从烛芯处亮起
        float a = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.78, 1.0, h));
        gl_FragColor = vec4(col * 0.82, a * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
}

/** 实体蛋糕：三层不同口味 + 同色奶油边 + 淋面 + 彩色糖珠 + 顶部裱花 */function createCakeSolid(goldMat) {
  const g = new THREE.Group()
  const mats = []

  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const v = new THREE.Vector3()
  const sc = new THREE.Vector3()
  const col = new THREE.Color()
  const dripGeo = makeDripGeometry()

  CONFIG.cake.layers.forEach((l, i) => {
    const h = l.y1 - l.y0

    const bodyMat = new THREE.MeshStandardMaterial({
      color: l.body,
      roughness: 0.58,
      metalness: 0.22, // 奶油霜的微光
      transparent: true,
      opacity: 1,
    })
    const creamMatL = new THREE.MeshStandardMaterial({
      color: l.cream,
      roughness: 0.55,
      metalness: 0.04,
      transparent: true,
      opacity: 1,
    })
    const dripMatL = new THREE.MeshStandardMaterial({
      color: l.drip,
      roughness: 0.3,
      metalness: 0.35,
      transparent: true,
      opacity: 1,
    })
    mats.push(bodyMat, creamMatL, dripMatL)

    // 蛋糕体
    const body = new THREE.Mesh(new THREE.CylinderGeometry(l.r, l.r * 1.012, h, 72, 1), bodyMat)
    body.position.y = (l.y0 + l.y1) / 2
    g.add(body)

    // 顶部奶油层（压低一点：0.46 太厚会像叠了几层白盘子）
    const top = new THREE.Mesh(new THREE.CylinderGeometry(l.r + 0.12, l.r + 0.04, 0.34, 72), creamMatL)
    top.position.y = l.y1 - 0.16
    g.add(top)

    // 奶油边收圆：原来的直角台阶改成挤花圆边，轮廓一下软下来
    const rim = new THREE.Mesh(new THREE.TorusGeometry(l.r + 0.10, 0.10, 8, 72), creamMatL)
    rim.rotation.x = -Math.PI / 2
    rim.position.y = l.y1 - 0.06
    g.add(rim)

    // 淋面：泪滴贴着侧壁垂落。
    // 角度用纯随机而不是等分 —— 等分出来是一圈"牙齿"，真实淋面是有疏有密、偶尔两三滴并在一起。
    const N = 30
    const drip = new THREE.InstancedMesh(dripGeo, dripMatL, N)
    for (let k = 0; k < N; k++) {
      const a = Math.random() * Math.PI * 2
      const roll = Math.random()
      // 剖面最大半径 0.98、柱身 0.52，所以 w 要按柱身换算：真实直径 ≈ w * 1.04
      const len = roll > 0.88 ? 1.6 + Math.random() * 0.9 : 0.35 + Math.pow(roll, 1.6) * 1.75
      const w = 0.30 + Math.random() * 0.10
      // 起点也留一点抖动，否则 30 条从同一条水平线垂下来，像一圈流苏
      v.set(Math.cos(a) * (l.r + 0.04), l.y1 - 0.02 - len / 2 - Math.random() * 0.12, Math.sin(a) * (l.r + 0.04))
      m4.compose(v, q, sc.set(w, len / 2, w))
      drip.setMatrixAt(k, m4)
    }
    drip.instanceMatrix.needsUpdate = true
    g.add(drip)

    // 糖珠：金 / 粉 / 薄荷 / 淡紫 轮换
    const M = 46
    const bead = new THREE.InstancedMesh(new THREE.SphereGeometry(0.115, 8, 6), goldMat, M)
    for (let k = 0; k < M; k++) {
      const a = (k / M) * Math.PI * 2
      v.set(Math.cos(a) * (l.r + 0.16), l.y1 + 0.02, Math.sin(a) * (l.r + 0.16))
      m4.compose(v, q, sc.set(1, 1, 1))
      bead.setMatrixAt(k, m4)
      col.set(CONFIG.candy[(k + i) % CONFIG.candy.length])
      bead.setColorAt(k, col)
    }
    bead.instanceMatrix.needsUpdate = true
    if (bead.instanceColor) bead.instanceColor.needsUpdate = true
    g.add(bead)
  })

  /* 顶部裱花：注意主视角（相机 y=2.4）低于蛋糕顶面（y=4.6），
     顶面基本看不见，裱花一高就变成蜡烛旁边的一圈"牙齿"。
     所以压扁成 0.22 高的一圈小丘：正视是柔和的波浪轮廓，许愿俯视时才看出是挤花。 */
  const topLayer = CONFIG.cake.layers[CONFIG.cake.layers.length - 1]
  const rosetteMat = new THREE.MeshStandardMaterial({
    color: topLayer.cream,
    roughness: 0.62,
    metalness: 0.03,
    transparent: true,
    opacity: 1,
  })
  mats.push(rosetteMat)

  const ROS = 10
  const rosettes = new THREE.InstancedMesh(makeRosetteGeometry(), rosetteMat, ROS)
  for (let k = 0; k < ROS; k++) {
    const a = (k / ROS) * Math.PI * 2 + 0.14
    const rr = topLayer.r * 0.62
    v.set(Math.cos(a) * rr, topLayer.y1 + 0.10, Math.sin(a) * rr)
    m4.compose(v, q, sc.set(0.72, 0.22, 0.72))
    rosettes.setMatrixAt(k, m4)
  }
  rosettes.instanceMatrix.needsUpdate = true
  g.add(rosettes)

  mainGroup.add(g)
  cakeSolid = { group: g, mats }
}

function createPhotosLayer() {
  mainGroup.add(photoGroup)
}

/* ---------------- 照片（拍立得卡片） ---------------- */
function addPhoto(texture) {
  // 拍立得：米白厚卡纸 + 上方正方形画面 + 下方一条宽留白。
  // 原来是一圈金属细边 + 米白衬纸，更像相框；拍立得的识别点全在那条宽下边。
  const BASE = 1.36 // 画面最长边（1.05 → 1.2 → 1.36，逐轮放大）
  let width = BASE
  let height = BASE
  if (texture.image) {
    const aspect = texture.image.width / texture.image.height
    if (aspect > 1) height = BASE / aspect
    else width = BASE * aspect
  }

  if (texture) texture.anisotropy = 4 // 卡片常是斜着看的，各向异性过滤能让斜边不糊

  const PAD = 0.12 // 左右 / 上边距
  const BOTTOM = 0.46 // 下面那条宽留白
  const cardW = width + PAD * 2
  const cardH = height + PAD + BOTTOM

  const cardMat = new THREE.MeshStandardMaterial({
    color: 0xe4dbc9,
    roughness: 0.94,
    metalness: 0.0,
    emissive: 0x241d12,
    emissiveIntensity: 0.28, // 暗场里也得看得清是"白卡"，但不能亮到被 bloom 糊成一团光
    transparent: true,
  })
  const card = new THREE.Mesh(new THREE.BoxGeometry(cardW, cardH, 0.05), cardMat)

  const photoMat = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.DoubleSide,
    color: new THREE.Color().setScalar(0.94), // 1.0 会越过 bloom 阈值被糊一圈光，0.94 刚好亮而不晕
    transparent: true,
  })
  const photo = new THREE.Mesh(new THREE.PlaneGeometry(width, height), photoMat)
  // 画面靠上：下边距 = PAD + BOTTOM，上边距 = PAD
  photo.position.set(0, cardH / 2 - PAD - height / 2, 0.028)

  const group = new THREE.Group()
  group.add(card)
  group.add(photo)
  group.userData.mats = [cardMat, photoMat] // 拎出别的照片时要把它们淡下去

  const s = 2.72
  group.scale.set(s, s, s)
  photoGroup.add(group)
  particleSystem.push(new PhotoParticle(group))
  updatePhotoLayout()
}

/** 照片沿蛋糕表面螺旋排布（2.2 圈） */
function updatePhotoLayout() {
  const count = particleSystem.length
  if (!count) return

  const H = CONFIG.cake.height
  const bottomY = CONFIG.cake.layers[0].y0
  const stepY = H / count
  const loops = 2.2

  particleSystem.forEach((p, i) => {
    const y = bottomY + stepY * i + stepY / 2
    const t = (y - bottomY) / H
    const rMax = CONFIG.cake.layers[0].r * (1 - t * 0.5)
    const r = rMax * 0.82 + 4.6
    const angle = t * Math.PI * 2 * loops + Math.PI / 4
    p.posCake.set(Math.cos(angle) * r, y, Math.sin(angle) * r)
  })
}

function handleImageUpload(e) {
  const files = e.target.files
  if (!files || !files.length) return
  Array.from(files).forEach((f) => {
    if (!f.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      new THREE.TextureLoader().load(ev.target.result, (t) => {
        t.colorSpace = THREE.SRGBColorSpace
        addPhoto(t)
      })
    }
    reader.readAsDataURL(f)
  })
}

/* ============================================================
   手势：本地 MediaPipe Hands
   ============================================================ */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Hands) return resolve()
    const s = document.createElement('script')
    s.src = src
    s.crossOrigin = 'anonymous'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('load failed: ' + src))
    document.head.appendChild(s)
  })
}

let hands = null
let handBusy = false
let handAccum = 0
let handFrames = 0
let handWatchdog = 0
const HAND_INTERVAL = 1 / 18 // 18Hz：和渲染同相位；再高会让单帧推理挤掉渲染

/* ============================================================
   手部骨架投影：把 MediaPipe 的 21 个关键点直接画在屏幕上
   火柴人样式 —— 蓝色骨头、红色关节，掌心为原点放大 1.3 倍，支持双手
   ============================================================ */
let handCanvas = null
let handCtx = null
let handDpr = 1
const HAND_SCALE = 1.06 // 之前 1.3 放太大，跟真实手对不上

const HAND_BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
]
const HAND_JOINTS = [0, 1, 4, 5, 8, 9, 12, 13, 16, 17, 20]

function initHandOverlay() {
  handCanvas = document.createElement('canvas')
  handCanvas.id = 'hand-overlay'
  handCanvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;z-index:45;pointer-events:none'
  document.body.appendChild(handCanvas)
  handCtx = handCanvas.getContext('2d')
  resizeHandOverlay()
  window.addEventListener('resize', resizeHandOverlay)
}

function resizeHandOverlay() {
  if (!handCanvas) return
  handDpr = Math.min(window.devicePixelRatio || 1, 2)
  handCanvas.width = Math.floor(window.innerWidth * handDpr)
  handCanvas.height = Math.floor(window.innerHeight * handDpr)
}

function drawHands(list) {
  if (!handCtx) return
  const W = window.innerWidth
  const H = window.innerHeight
  handCtx.setTransform(handDpr, 0, 0, handDpr, 0, 0)
  handCtx.clearRect(0, 0, W, H)
  if (!list || !list.length) return

  for (const h of list) {
    // selfieMode: true —— 关键点已经是镜像坐标，直接 x*W 就跟屏幕上的手同向
    const ox = h[9].x * W
    const oy = h[9].y * H
    const P = (i) => [(h[i].x * W - ox) * HAND_SCALE + ox, (h[i].y * H - oy) * HAND_SCALE + oy]

    // 骨头：先铺一层暗蓝粗线做体积，再压一条亮青细线 —— 双层才有全息投影感
    const bones = new Path2D()
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const [a, b] of HAND_BONES) {
      const p = P(a)
      const q = P(b)
      bones.moveTo(p[0], p[1])
      bones.lineTo(q[0], q[1])
      minX = Math.min(minX, p[0], q[0])
      minY = Math.min(minY, p[1], q[1])
      maxX = Math.max(maxX, p[0], q[0])
      maxY = Math.max(maxY, p[1], q[1])
    }

    handCtx.lineCap = 'round'
    handCtx.lineJoin = 'round'
    handCtx.shadowColor = 'rgba(0,240,255,.95)'

    handCtx.shadowBlur = 20
    handCtx.lineWidth = 8
    handCtx.strokeStyle = 'rgba(6,52,96,.6)'
    handCtx.stroke(bones)

    handCtx.shadowBlur = 9
    handCtx.lineWidth = 2.6
    handCtx.strokeStyle = '#8ef2ff'
    handCtx.stroke(bones)

    // 关节：青色外环 + 红色实心点（红点小、环细，才有"数据节点"的感觉）
    for (const i of HAND_JOINTS) {
      const p = P(i)
      const r = i === 4 || i >= 8 ? 6.4 : 5
      handCtx.beginPath()
      handCtx.arc(p[0], p[1], r + 3.4, 0, Math.PI * 2)
      handCtx.lineWidth = 1.3
      handCtx.strokeStyle = 'rgba(0,240,255,.85)'
      handCtx.shadowBlur = 12
      handCtx.stroke()

      handCtx.beginPath()
      handCtx.arc(p[0], p[1], r * 0.6, 0, Math.PI * 2)
      handCtx.fillStyle = '#ff2d55'
      handCtx.shadowColor = 'rgba(255,45,85,.95)'
      handCtx.shadowBlur = 10
      handCtx.fill()
      handCtx.shadowColor = 'rgba(0,240,255,.95)'
    }

    // 掌心锁定框：四角 L 形，像在扫描/锁定目标
    const pad = 22
    const bx = minX - pad
    const by = minY - pad
    const bw = maxX - minX + pad * 2
    const bh = maxY - minY + pad * 2
    const L = Math.min(bw, bh) * 0.22
    handCtx.strokeStyle = 'rgba(0,240,255,.55)'
    handCtx.lineWidth = 1.6
    handCtx.shadowBlur = 10
    handCtx.beginPath()
    handCtx.moveTo(bx, by + L); handCtx.lineTo(bx, by); handCtx.lineTo(bx + L, by)
    handCtx.moveTo(bx + bw - L, by); handCtx.lineTo(bx + bw, by); handCtx.lineTo(bx + bw, by + L)
    handCtx.moveTo(bx + bw, by + bh - L); handCtx.lineTo(bx + bw, by + bh); handCtx.lineTo(bx + bw - L, by + bh)
    handCtx.moveTo(bx + L, by + bh); handCtx.lineTo(bx, by + bh); handCtx.lineTo(bx, by + bh - L)
    handCtx.stroke()
    handCtx.shadowBlur = 0
  }
}

async function initMediaPipe() {
  video = document.getElementById('webcam')
  debugInfo = document.getElementById('debug-info')
  if (debugInfo) debugInfo.textContent = '手势模块加载中…'

  try {
    await loadScript(`${MODEL_DIR}hands.js`)
  } catch (err) {
    console.warn('[MediaPipe] 本地脚本加载失败，尝试 CDN', err)
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js')
    } catch (e) {
      debugInfo.textContent = '手势模块不可用 · 可用键盘 1/2/3 切换状态'
      return
    }
  }

  if (debugInfo) debugInfo.textContent = '手势模型就绪 · 等待摄像头'
  hands = new window.Hands({
    locateFile: (f) => new URL(`${MODEL_DIR}${f}`, document.baseURI).href,
  })
  hands.setOptions({
    maxNumHands: 2, // 握手势 + 双手合十许愿
    modelComplexity: 0, // 0 比 1 快约一倍，网格精度对这三个手势够用
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.4, // 放宽跟踪，减少"突然丢手"
    selfieMode: true, // 前置摄像头左右不再反
  })
  hands.onResults((r) => {
    handFrames += 1
    const lms = (r.multiHandLandmarks || []).filter((h) => h && h.length >= 21)
    drawHands(lms)
    try {
      processGestures(lms)
    } catch (e) {
      // 单帧数据异常不能让整条推理链挂掉
      console.warn('[gesture] 处理异常', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e)
    }
  })

  await startCamera()
}

/**
 * 开摄像头。独立成函数是因为手机上第一次调用经常会被拒（授权还没给、或需要用户手势），
 * 失败时挂一个"点击开启"按钮，用户点一下再调一次就能过。
 */
async function startCamera() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('浏览器不支持摄像头 API')
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
    })
    video.muted = true
    video.setAttribute('playsinline', 'true')
    video.setAttribute('webkit-playsinline', 'true')
    video.srcObject = stream
    await video.play()
    const wrap = document.getElementById('webcam-wrapper')
    if (wrap) wrap.style.display = 'block'
    const retry = document.getElementById('cam-retry')
    if (retry) retry.remove()
    if (debugInfo) debugInfo.textContent = '等待手入画'

    // 看门狗：8 秒内一帧都没推理出来，就明确告诉用户，而不是停在"初始化中"
    clearTimeout(handWatchdog)
    handWatchdog = window.setTimeout(() => {
      if (handFrames > 0) return
      const hasPic = video && video.readyState >= 2
      if (debugInfo) {
        debugInfo.textContent = hasPic
          ? '有画面但推理无响应 · 换 Chrome / 检查网络'
          : '摄像头未出画 · 点屏幕中央按钮重试'
      }
      console.warn('[MediaPipe] 8 秒内没有推理结果', { readyState: video && video.readyState })
    }, 8000)
    return true
  } catch (e) {
    console.warn('[Camera] 不可用', e)
    const name = (e && e.name) || ''
    if (debugInfo) {
      debugInfo.textContent =
        name === 'NotAllowedError'
          ? '摄像头被拒绝 · 点中央按钮重试，或到浏览器设置里允许'
          : name === 'NotFoundError'
            ? '没找到摄像头'
            : '摄像头启动失败 · 点中央按钮重试'
    }
    showCameraRetry()
    return false
  }
}

/** 手机上一次授权没给到，就给个明确的入口让用户再试一次（点击=用户手势，iOS 必需） */
function showCameraRetry() {
  const wrap = document.getElementById('webcam-wrapper')
  if (wrap) wrap.style.display = 'block'
  if (document.getElementById('cam-retry')) return
  const btn = document.createElement('button')
  btn.id = 'cam-retry'
  btn.type = 'button'
  btn.textContent = '点击开启摄像头'
  btn.style.cssText = [
    'position:fixed',
    'left:50%',
    'top:50%',
    'transform:translate(-50%,-50%)',
    'z-index:70',
    'padding:16px 30px',
    'border:1px solid rgba(252,238,10,.7)',
    'background:rgba(6,10,14,.92)',
    'color:#fcee0a',
    'font:600 13px/1 "JetBrains Mono",Consolas,monospace',
    'letter-spacing:.18em',
    'cursor:pointer',
    'clip-path:polygon(9px 0,100% 0,100% calc(100% - 9px),calc(100% - 9px) 100%,0 100%,0 9px)',
  ].join(';')
  btn.addEventListener('click', async () => {
    btn.textContent = '正在开启…'
    const ok = await startCamera()
    if (ok) btn.remove()
    else btn.textContent = '仍失败 · 点击重试'
  })
  document.body.appendChild(btn)
}

/** 由渲染循环驱动：均匀节流，永远不和 RAF 抢排队 */
function pumpHands(dt) {
  if (!hands || !video || video.readyState < 2) return
  // 弹窗爆发后 1.2~1.9s 是主线程最忙的窗口（DOM 生成 + 大标题动画），
  // 这段时间暂停推理，把 CPU 让出去；手势本身也不需要在这 1 秒内响应
  if (burstScale < 1) {
    handAccum = 0
    return
  }
  handAccum += dt
  if (handBusy || handAccum < HAND_INTERVAL) return
  handAccum = 0
  handBusy = true
  hands
    .send({ image: video })
    .catch((e) => {
      // 不要静默吞掉：MediaPipe 的失败几乎都是资源/上下文问题，必须能看见
      console.warn('[MediaPipe] send 失败', e && (e.message || e))
      if (debugInfo) debugInfo.textContent = '手势推理失败 · ' + (e && (e.message || e))
      handBusy = false
    })
    .finally(() => {
      handBusy = false
    })
}

/** 三维距离：带 z 轴，手指朝镜头捏合时不会失真 */
/** 2D 距离：跨手比较必须用这个，z 是各自坐标系 */
function dist2(a, b) {
  if (!a || !b) return 0
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** 手掌中心（腕 + 四指根的平均），2D */
function palmCenter2(h) {
  let x = 0
  let y = 0
  for (const i of [0, 5, 9, 13, 17]) {
    x += h[i].x
    y += h[i].y
  }
  return { x: x / 5, y: y / 5 }
}

/**
 * 一只手的关键指标（全部无量纲，和远近/朝向无关）：
 * - open   伸直的手指数（ratio > 1.9）
 * - curl   蜷起的手指数（ratio < 1.5）
 * - fist   握拳置信度 = 蜷起数 / 4（0~1）
 * - index  食指的伸展比，捏合时必须 > 1.7（食指伸直），握拳时 < 1.5
 *
 * 握拳和捏合就靠「蜷了几根」分开：捏合时食指是伸出去的，最多只能蜷 3 根。
 */
/**
 * 手型指标：全部改用 2D（x/y）距离。
 *
 * 为什么不用 dist3：MediaPipe 的 z 是"相对深度"，掌心正对镜头时整只手在深度上
 * 被压平，z 噪声占比很大；`指尖→腕` 里混进 z 之后，掌心朝屏的手反而判成"蜷起"，
 * 而手背朝屏时 z 更平、比值虚高 → 就出现"只认手背张开、手心张开不认"。
 *
 * 判据换成「指尖是否比 PIP 关节更远离手腕」：与掌心朝向无关，正反手都成立。
 */
function handMetrics(h) {
  const w = h[0]
  // [指根 MCP, 指尖 TIP, 近端指间关节 PIP]
  const pairs = [
    [5, 8, 6],
    [9, 12, 10],
    [13, 16, 14],
    [17, 20, 18],
  ]
  let open = 0
  let curl = 0
  let index = 0
  for (let i = 0; i < 4; i++) {
    const [m, t, pip] = pairs[i]
    const rm = dist2(h[m], w)
    if (rm < 1e-5) continue
    const rTip = dist2(h[t], w) / rm
    const rPip = dist2(h[pip], w) / rm
    if (i === 0) index = rTip
    const straight = rTip / Math.max(rPip, 1e-5) // >1 = 指尖超过 PIP，手指伸直
    if (straight > 1.12) open += 1
    else if (straight < 0.96) curl += 1
  }
  return { open, curl, fist: curl / 4, index }
}

function dist3(a, b) {
  if (!a || !b) return 0 // 脏帧直接当 0，别让一帧异常打断整条推理链
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0))
}

/* ---- 平滑与迟滞参数（想调手感只改这里） ---- */
const SMOOTH = { EXT: 0.55, PINCH: 0.66, OPEN: 0.4, POS: 0.32 }
const TH = {
  // 捏合：拇指尖↔食指尖 / 掌宽（真实捏住约 0.1~0.3，0.5 已经很宽松）
  PINCH_IN: 0.50,
  PINCH_OUT: 0.72,
  INDEX_UP: 1.45, // 捏合时食指至少不能完全蜷进掌心，否则就是握拳
  // 张开 / 握拳用「伸直 / 蜷起的手指根数」
  OPEN_IN: 2.8, // 伸直 ≥ 3 根 → 炸开
  OPEN_OUT: 2.1, // 已炸开时，低于 3 根才退出
  FIST_IN: 0.68, // 握拳置信度 > 0.68（蜷起 ≥ 3 根）→ 聚形
  FIST_OUT: 0.45, // 已握拳时，只要还蜷着 2 根就保持
  DWELL: 2, // 连续多少帧才真正切状态
}

/** 照片抽签：洗牌袋，一轮内不重复，且不与上一张连号 */
let focusBag = []
let lastFocus = -1
let quietScatter = false // 从 FOCUS 松手回到粒子态时，不要触发弹窗风暴
function drawPhoto() {
  const n = particleSystem.length
  if (!n) return null
  focusBag = focusBag.filter((i) => i < n)
  if (!focusBag.length) {
    focusBag = Array.from({ length: n }, (_, i) => i)
    for (let i = focusBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = focusBag[i]
      focusBag[i] = focusBag[j]
      focusBag[j] = t
    }
    if (focusBag.length > 1 && focusBag[0] === lastFocus) {
      focusBag[0] = focusBag[1]
      focusBag[1] = lastFocus
    }
  }
  const idx = focusBag.shift()
  lastFocus = idx
  return particleSystem[idx].mesh
}

const GS = {
  ext: 2.0,
  pinch: 0.4,
  x: 0,
  y: 0,
  primed: false,
  gap: null,
  open: 0,
  fist: 0,
  index: 0,
  prayFrames: 0,
  partFrames: 0,
  cand: 'CAKE',
  count: 0,
}

const ema = (a, b, k) => a + (b - a) * k

function desiredMode(pinch, open, fist, index, cur) {
  // 1) 捏合：拇指食指指尖贴近。
  //    以前只认「食指伸直」（index > 1.6），但真实捏合时食指大多半弯（OK 手势），
  //    指尖到腕的距离会缩短，ratio 掉到 1.4 左右 → 永远判不成捏合。
  //    补一条 open >= 2：对捏时中指/无名/小指通常还伸着，而握拳是 0 根，两者能分开。
  const pinchIn = cur === 'FOCUS' ? TH.PINCH_OUT : TH.PINCH_IN
  if (pinch < pinchIn && (index > TH.INDEX_UP || open >= 2)) return 'FOCUS'

  // 2) 张开：伸直 ≥ 3 根
  if (open > (cur === 'SCATTER' ? TH.OPEN_OUT : TH.OPEN_IN)) return 'SCATTER'

  // 3) 握拳：蜷起 ≥ 3 根（保持时 ≥ 2 根即可，手抖不掉）
  if (fist > (cur === 'CAKE' ? TH.FIST_OUT : TH.FIST_IN)) return 'CAKE'

  // 4) 松手退出 FOCUS → 回到「粒子态」（SCATTER），不是实体蛋糕。
  //    以前回 CAKE，实体蛋糕立刻淡入，照片刚放下就被"铁桶"盖回来，节奏很断。
  if (cur === 'FOCUS' && pinch > TH.PINCH_OUT) return 'SCATTER'

  return cur // 中间地带保持不动
}



/* ---------------- 轻量提示 ---------------- */
let toastEl = null
let toastTimer = 0
function toast(msg, ms = 2400) {
  if (!toastEl) {
    toastEl = document.createElement('div')
    toastEl.id = 'cake-toast'
    document.body.appendChild(toastEl)
  }
  toastEl.textContent = msg
  // 重新触发入场动画
  toastEl.classList.remove('on')
  void toastEl.offsetWidth
  toastEl.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => toastEl.classList.remove('on'), ms)
}

/**
 * 终章粒子文字，默认「19岁，生日快乐」。
 * 优先用 finaleAge / finaleWord 组合（这样年龄留空就只显示祝福语），
 * 老数据只有 finaleText 时按「N岁，祝福语」拆一次。
 */
function readFinaleText() {
  try {
    const raw = localStorage.getItem('memories-data-v1')
    const g = raw ? JSON.parse(raw)?.global : null
    if (g) {
      const age = typeof g.finaleAge === 'string' ? g.finaleAge.replace(/\D/g, '') : ''
      const word = typeof g.finaleWord === 'string' ? g.finaleWord.trim() : ''
      if (age || word) return composeFinaleText(age, word || '生日快乐')
      const t = g.finaleText
      if (typeof t === 'string' && t.trim()) return t.trim()
    }
  } catch (e) {
    /* 配置坏了用默认值 */
  }
  return '19岁，生日快乐'
}

/** 从编辑器写入的配置里读俯视角与倒计时（存 localStorage） */
function readWishConfig() {
  try {
    const raw = localStorage.getItem('memories-data-v1')
    const g = raw ? JSON.parse(raw)?.global : null
    if (!g) return
    if (Number.isFinite(Number(g.wishTilt))) WISH.tilt = Math.max(0, Math.min(45, Number(g.wishTilt)))
    if (Number(g.wishSeconds) > 0) WISH.seconds = Math.max(3, Math.min(60, Number(g.wishSeconds)))
  } catch (e) {
    /* 配置坏了就用默认值 */
  }
}

/** 进入许愿：镜头抬高俯视蛋糕 → 3 秒准备 → 卡牌倒计时 */
function enterWish() {
  if (STATE.mode === 'WISH' || candleOut) return
  readWishConfig()
  WISH.countdownDone = false
  popups?.hideTitle()
  popups?.burst(false)
  punch = 0
  STATE.mode = 'WISH'
  GS.count = 0
  document.body.classList.add('mode-wish')
  // 先给 3 秒准备（双手合十），准备完再走原本的 10 秒卡牌倒计时。
  // 两段是独立的：准备阶段不消耗许愿时间，改倒计时秒数也不会影响这 3 秒。
  showPrepCountdown(3, () => {
    wish.start(WISH.seconds, () => {
      WISH.countdownDone = true
      toast('双手握拳，吹灭蜡烛', 4000)
    })
  })
}

/* ---- 3 秒准备倒计时（纯 DOM，不占 WebGL） ---- */
let prepEl = null
function showPrepCountdown(sec, onDone) {
  if (!prepEl) {
    prepEl = document.createElement('div')
    prepEl.id = 'wish-prep'
    prepEl.innerHTML = '<b></b><span>双手合十，准备许愿</span>'
    prepEl.style.cssText = [
      'position:fixed',
      'left:50%',
      'top:38%',
      'transform:translate(-50%,-50%)',
      'z-index:58',
      'display:flex',
      'flex-direction:column',
      'align-items:center',
      'gap:10px',
      'pointer-events:none',
      'font-family:"Songti SC","STSong","Microsoft YaHei",serif',
      'color:#eaf7ff',
      'opacity:0',
      'transition:opacity .25s ease',
    ].join(';')
    prepEl.querySelector('b').style.cssText =
      'font:700 92px/1 "Cinzel",serif;letter-spacing:.04em;text-shadow:0 0 28px rgba(34,230,255,.75),0 0 8px rgba(255,255,255,.6)'
    prepEl.querySelector('span').style.cssText =
      'font-size:13px;letter-spacing:.28em;color:rgba(214,240,255,.8)'
    document.body.appendChild(prepEl)
  }
  const num = prepEl.querySelector('b')
  let n = sec
  prepEl.style.opacity = '1'
  const paint = () => {
    num.textContent = String(n)
    num.animate(
      [{ transform: 'scale(1.28)', opacity: 0.35 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' },
    )
  }
  paint()
  const timer = window.setInterval(() => {
    n -= 1
    if (n <= 0) {
      window.clearInterval(timer)
      prepEl.style.opacity = '0'
      onDone && onDone()
      return
    }
    paint()
  }, 1000)
  // 中途被打断（比如提前吹灭）就把准备界面收掉
  prepEl._cancel = () => {
    window.clearInterval(timer)
    prepEl.style.opacity = '0'
  }
}

/** 吹灭蜡烛：火焰收束消失，回到常规视角 */
function blowCandle() {
  if (candleOut) return
  candleOut = true
  prepEl?._cancel?.() // 3 秒准备没走完就被吹灭，把倒计时收掉
  wish.stop()
  WISH.countdownDone = false
  document.body.classList.remove('mode-wish')
  // 吹灭这一下要有"炸开"的打击感：白闪 + 更强的镜头前推
  punch = 1.15
  popups?.flash?.()
  toast('愿望已送达 ✦', 3000)
  // 新形态：满屏故障弹窗 + 弹幕一波波涌上来，蛋糕留在最上层
  setMode('FLOOD', true)
  popups?.flood()
  popups?.setFade(true) // 顺手收掉上一轮残留的吸积盘碎屑
}

/** 终章：握拳 → 弹窗炸成粒子 → 组成高亮粒子字 + 烟花 */
function triggerFinale() {
  if (finaleOn) return
  finaleOn = true
  popups?.hideTitle()
  const burst = popups?.burst(false) ?? false
  if (burst) {
    punch = 0.9
    burstScale = 0.92
    applyRenderScale()
    clearTimeout(burstTimer)
    burstTimer = window.setTimeout(() => {
      burstScale = 1
      applyRenderScale()
    }, 1400)
  }
  // 定格：蛋糕压成低调剪影，粒子字才是唯一主角（辉光同时收一档，避免白带抢视线）
  // 终章别再压曝光：上一版 0.78 + 暗角把整个画面按掉了近一半亮度
  renderer.toneMappingExposure = 1.12
  if (bloomPass) bloomPass.strength = 0.34
  const n = finale?.play(readFinaleText()) ?? 0
  document.body.classList.add('mode-finale')
  console.info('[finale] 粒子字', n, '颗')
}

function setMode(next, force = false) {
  if (next === STATE.mode && !force) return
  /* 吹灭蜡烛后进入 FLOOD：只响应"握拳"（触发终章），其它手势一律忽略 */
  if (STATE.mode === 'FLOOD' && next !== 'FLOOD') {
    if (next === 'CAKE') triggerFinale()
    return
  }
  if (STATE.mode === 'WISH' && next !== 'WISH') {
    wish.stop()
    WISH.countdownDone = false
    document.body.classList.remove('mode-wish')
  }
  if (next === 'FOCUS') {
    if (!particleSystem.length) {
      // 别静默失败：收起标题并告诉用户缺什么
      popups?.hideTitle()
      toast('先上传几张照片，才能捏合抽一张')
      return
    }
    // 每次进入 FOCUS 都重新抽一张：之前是"这张还在列表里就沿用"，
    // 连续触发时永远停在上一张，看起来像坏了
    STATE.focusTarget = drawPhoto()
  } else {
    STATE.focusTarget = null
  }
  const prev = STATE.mode
  STATE.mode = next
  GS.count = 0
  if (next === 'SCATTER' && prev !== 'SCATTER') {
    // 本体糖粒 / 尘埃也按当前画面重新撒点，避免张开手后还留着一个"粒子蛋糕"
    for (const f of fields) f.rescatter()
  }
  document.body.classList.toggle('mode-focus', next === 'FOCUS')
  document.body.classList.toggle('mode-flood', next === 'FLOOD')

  /* ---- 弹窗联动 ---- */
  if (popups) {
    if (next === 'SCATTER' && prev !== 'SCATTER' && quietScatter) {
      // 看完照片松手：只让粒子散开，不铺弹窗、不推标题
      quietScatter = false
      popups.disperse()
    } else if (next === 'SCATTER' && prev !== 'SCATTER') {
      // 张开手：随机形态（弹窗 / 爱心 / 弹幕）铺满四周，中心留给蛋糕
      // 大标题不跟着一起上：等这一批铺完（onReady）再推字，否则两个重活撞同一帧
      burstScale = 0.85
      applyRenderScale()
      clearTimeout(burstTimer)
      burstTimer = window.setTimeout(() => {
        burstScale = 1
        applyRenderScale()
      }, 1900)
      popups.disperse() // 上一轮留下的粒子：全部满屏散开，别再挂成蛋糕轮廓
      punch = Math.max(punch, 0.85) // 张开手这一下也要有"炸开"的镜头冲击
      popups.open(currentTheme() === 'cyber' ? 46 : 36, [], null, () => {
        // 铺完先空 0.6s，再推「生日快乐」：两者不同时出现，帧率也稳
        setTimeout(() => {
          if (STATE.mode === 'SCATTER') popups.showTitle(2000)
        }, 620)
      })
    } else if (next === 'CAKE' && prev !== 'CAKE') {
      // 握拳：弹窗全部炸开 → 粒子被捕获绕蛋糕公转
      // 收缩成蛋糕是"收"，不出标题（标题只属于炸开）
      popups.hideTitle()
      if (popups.burst(false)) {
        punch = 1
        burstScale = 0.9
        applyRenderScale()
        clearTimeout(burstTimer)
        burstTimer = window.setTimeout(() => {
          burstScale = 1
          applyRenderScale()
        }, 1200)
      }
    } else if (next === 'FOCUS') {
      // 捏合放大照片：不要"生日快乐"炸屏，连上一步残留的也收掉
      popups.hideTitle()
      if (popups.burst(false)) {
        punch = 1
        burstScale = 0.9
        applyRenderScale()
        clearTimeout(burstTimer)
        burstTimer = window.setTimeout(() => {
          burstScale = 1
          applyRenderScale()
        }, 1200)
      }
      popups.setFade() // 看照片时让粒子退场
    }
  }
}

const applyMode = (next) => setMode(next)

function processGestures(lms) {
  // 兼容三种入参：[]（没检测到）、[21点]（单手）、[[21点],[21点]]（双手）。
  // 注意：单手骨架本身也是数组，不能一律当成"手数组"来 filter，否则单手会被判成"没有手"。
  const raw = Array.isArray(lms) ? lms : lms ? [lms] : []
  const isHandList = raw.length > 0 && Array.isArray(raw[0]) && raw[0].length >= 21
  const hands = isHandList ? raw : raw.length >= 21 && raw[0] && typeof raw[0].x === 'number' ? [raw] : []
  const list = hands.filter((h) => h && h.length >= 21)
  const lm = list[0] || null
  const second = list[1] || null

  /* ---- 双手张开面向屏幕 → 进入许愿（吹过蜡烛就不再触发） ---- */
  const canWish = lm && second && !candleOut
  if (canWish) {
    const mwA = handMetrics(lm)
    const mwB = handMetrics(second)
    // open = 伸直的手指数（与手远近/朝向无关）。掌心朝屏、五指摊开 → 4；
    // 手背朝屏时手指被自己挡住、指根到腕的投影变短，open 会明显掉下来。
    const bothOpen = mwA.open >= 3 && mwB.open >= 3
    if (STATE.mode !== 'WISH' && STATE.mode !== 'FLOOD' && !finaleOn) {
      GS.prayFrames = bothOpen ? GS.prayFrames + 1 : 0
      if (GS.prayFrames >= 6) {
        GS.prayFrames = 0
        enterWish()
      }
    } else if (WISH.countdownDone && STATE.mode === 'WISH') {
      // 倒计时结束后：双手握拳 → 吹灭蜡烛。
      // 原来用"双手分开"当终点，但现在起点本身就是双手张开，"分开"会跟起点混淆。
      const bothFist = mwA.fist > 0.6 && mwB.fist > 0.6
      GS.partFrames = bothFist ? GS.partFrames + 1 : 0
      if (GS.partFrames >= 3) {
        GS.partFrames = 0
        blowCandle()
      }
    }
  } else {
    GS.prayFrames = 0
    GS.partFrames = 0
  }

  // 许愿期间不响应单手的聚形/炸开/捏合，避免镜头动的时候状态乱跳
  if (STATE.mode === 'WISH') {
    STATE.hand.detected = !!lm
    if (debugInfo) {
      debugInfo.textContent = WISH.countdownDone
        ? '双手握拳即可吹蜡烛'
        : '许愿中 · 双手合十'
    }
    return
  }

  if (!lm) {
    STATE.hand.detected = false
    GS.primed = false // 丢手后重新入画要立刻跟上，不要用旧平滑值
    GS.count = 0
    if (debugInfo) debugInfo.textContent = window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? '未检测到手 · 手离镜头 40~60cm' : '未检测到手 · 键盘 1/2/3/4'
    return
  }

  STATE.hand.detected = true

  const handSize = dist2(lm[9], lm[0])
  if (handSize < 0.02) return

  let avgTip = 0
  for (const i of [8, 12, 16, 20]) avgTip += dist3(lm[i], lm[0])
  avgTip /= 4

  const extRaw = avgTip / handSize // 参考值：张开 ~2.3，握拳 ~1.2
  const pinchRaw = dist2(lm[4], lm[8]) / handSize // 捏住 ~0.2
  const mx = handMetrics(lm) // 伸直 / 蜷起 / 食指伸展比
  const xRaw = (lm[9].x - 0.5) * 2
  const yRaw = (lm[9].y - 0.5) * 2

  if (!GS.primed) {
    GS.ext = extRaw
    GS.pinch = pinchRaw
    GS.open = mx.open
    GS.fist = mx.fist
    GS.index = mx.index
    GS.x = xRaw
    GS.y = yRaw
    GS.primed = true
  } else {
    GS.ext = ema(GS.ext, extRaw, SMOOTH.EXT)
    GS.pinch = ema(GS.pinch, pinchRaw, SMOOTH.PINCH)
    GS.open = ema(GS.open, mx.open, SMOOTH.OPEN)
    GS.fist = ema(GS.fist, mx.fist, SMOOTH.OPEN)
    GS.index = ema(GS.index, mx.index, SMOOTH.OPEN)
    GS.x = ema(GS.x, xRaw, SMOOTH.POS)
    GS.y = ema(GS.y, yRaw, SMOOTH.POS)
  }

  STATE.hand.x = GS.x
  STATE.hand.y = GS.y

  // 迟滞 + 连续帧确认
  const want = desiredMode(GS.pinch, GS.open, GS.fist, GS.index, STATE.mode)
  if (want === STATE.mode) {
    GS.count = 0
  } else if (want === GS.cand) {
    GS.count += 1
  } else {
    GS.cand = want
    GS.count = 1
  }
  if (want !== STATE.mode && GS.count >= TH.DWELL) {
    // 从照片里松手回粒子态：这一次不要弹窗风暴
    if (want === 'SCATTER' && STATE.mode === 'FOCUS') quietScatter = true
    applyMode(want)
  }

  if (debugInfo) {
    debugInfo.textContent =
      `张 ${GS.open.toFixed(1)} · 捏 ${GS.pinch.toFixed(2)} · 拳 ${GS.fist.toFixed(2)} · ${STATE.mode}`
  }
}

/* ---------------- 事件 ---------------- */
function setupEvents() {
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    applyRenderScale()
  })

  document.getElementById('file-input').addEventListener('change', handleImageUpload)
  document.getElementById('folder-input').addEventListener('change', handleImageUpload)

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase()
    if (k === 'e') window.dispatchEvent(new CustomEvent('memories:open-editor'))
    if (k === 'h') {
      document.querySelector('.controls-wrapper')?.classList.toggle('ui-hidden')
      document.getElementById('webcam-wrapper')?.classList.toggle('ui-hidden')
    }
    if (k === '1') {
      GS.primed = false
      setMode('CAKE', true)
    }
    if (k === '2') {
      GS.primed = false
      setMode('SCATTER', true)
    }
    if (k === '3') {
      GS.primed = false
      setMode('FOCUS', true)
    }
    if (k === 't') applyTheme(currentTheme() === 'cyber' ? 'warm' : 'cyber')
    if (k === '4') enterWish() // 双手合十的键盘兜底
    if (k === '6') popups?.flood() // 直接进入满屏故障模式
    if (k === '5') {
      if (STATE.mode === 'WISH') {
        // blowCandle 内部已经切到 FLOOD，这里不能再 setMode('CAKE')，
        // 否则会立刻被当成"握拳"触发终章
        blowCandle()
      } else if (popups?.burst(false)) {
        punch = 1 // 直接引爆（不出大标题）
      }
    }
  })
}

function setupPostProcessing() {
  const renderScene = new RenderPass(scene, camera)
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth * 0.6, window.innerHeight * 0.6),
    1.5,
    0.4,
    0.85,
  )
  bloomPass = bloom
  bloom.threshold = 1.3 // 只让镜面高光炸开
  bloom.strength = 0.2
  bloom.radius = 0.0 // 只留最紧的一层光晕，杜绝整屏雾化

  composer = new EffectComposer(renderer)
  composer.addPass(renderScene)
  composer.addPass(bloom)
  // OutputPass 负责 tone mapping + sRGB。缺了它，出图是未映射的线性 HDR，整屏发白
  composer.addPass(new OutputPass())
  applyRenderScale()
}

/* ---- 自适应分辨率：帧率不够就降一档，绝不让渲染饿死手势推理 ---- */
let bloomPass = null
let renderScale = 1
let burstScale = 1
let burstTimer = 0
function applyRenderScale() {
  const base = Math.min(window.devicePixelRatio || 1, 1.5)
  const pr = Math.max(0.6, base * renderScale * burstScale)
  renderer.setPixelRatio(pr)
  renderer.setSize(window.innerWidth, window.innerHeight)
  if (composer) {
    composer.setPixelRatio(pr)
    composer.setSize(window.innerWidth, window.innerHeight)
    // composer.setSize 会把 bloom 的 targets 恢复成全屏，这里再压回 0.6 倍
    bloomPass?.setSize(window.innerWidth * 0.6, window.innerHeight * 0.6)
  }
}

/* ---------------- 主循环 ---------------- */
let firstFrameDone = false
let perfTimer = 0
let perfFrames = 0
let fps = 0
let upTimer = 0

function animate() {
  requestAnimationFrame(animate)
  const dt = Math.min(clock.getDelta(), 0.1)
  const t = clock.elapsedTime

  // 手势泵：放在渲染循环里，间隔天然均匀
  pumpHands(dt)

  if (STATE.mode === 'SCATTER' && STATE.hand.detected) {
    const targetRotY = STATE.hand.x * Math.PI * 0.9
    const targetRotX = STATE.hand.y * Math.PI * 0.25
    STATE.rotation.y += (targetRotY - STATE.rotation.y) * 4.0 * dt
    STATE.rotation.x += (targetRotX - STATE.rotation.x) * 4.0 * dt
  } else if (STATE.mode === 'WISH') {
    // 许愿时让蛋糕定住，镜头在动，画面才稳
    STATE.rotation.y += (Math.round(STATE.rotation.y / (Math.PI * 2)) * Math.PI * 2 - STATE.rotation.y) * 1.6 * dt
    STATE.rotation.x += (0 - STATE.rotation.x) * 2.0 * dt
  } else if (STATE.mode === 'CAKE') {
    STATE.rotation.y += 0.3 * dt
    STATE.rotation.x += (0 - STATE.rotation.x) * 2.0 * dt
  } else {
    STATE.rotation.y += 0.1 * dt
    STATE.rotation.x += (0 - STATE.rotation.x) * 2.0 * dt
  }

  mainGroup.rotation.y = STATE.rotation.y
  mainGroup.rotation.x = STATE.rotation.x

  if (candleOut && flameFade > 0) flameFade = Math.max(0, flameFade - dt * 2.2)
  if (flame) {
    const f = 0.85 + Math.sin(t * 17 + flameSeed) * 0.08 + Math.sin(t * 7.3) * 0.05
    const grow = 0.3 + 0.7 * flameFade
    flame.scale.set(
      (1 + Math.sin(t * 12) * 0.06) * grow,
      1.75 * f * grow,
      (1 + Math.cos(t * 11) * 0.06) * grow,
    )
    flame.position.y = TOP_Y + CANDLE_H + 0.58 + Math.sin(t * 9) * 0.03
    flame.material.uniforms.uOpacity.value = 0.9 * flameFade
    flame.visible = flameFade > 0.02
  }
  if (flameLight) flameLight.intensity = (5.5 + Math.sin(t * 15) * 1.1) * flameFade

  // 实例粒子：5 次 draw call 提交 4400 个
  mainGroup.updateMatrixWorld()
  for (const f of fields) f.update(dt, t)
  for (const p of particleSystem) p.update(dt, STATE.mode, STATE.focusTarget)

  // FOCUS 时镜头轻微推近，手势生效会更"实"
  const wantFov = STATE.mode === 'FOCUS' ? 35 : 42
  if (Math.abs(camera.fov - wantFov) > 0.05) {
    camera.fov += (wantFov - camera.fov) * Math.min(1, dt * 3.2)
    camera.updateProjectionMatrix()
  }

  /* ---- 许愿视角：相机抬高，按 tilt 俯视蛋糕 ---- */
  const wishRad = (WISH.tilt * Math.PI) / 180
  const inWish = STATE.mode === 'WISH'
  // 竖屏 / 窄屏：相机按视锥宽度后撤，否则三层蛋糕会被左右裁掉（16:9 下 fit=1，行为不变）
  const aspect = camera.aspect || 1.6
  const fit = Math.min(1.8, Math.max(1, Math.sqrt(1.15 / Math.max(aspect, 0.25))))
  const wishDist = 46 * fit // 后撤到 46：15° 俯视时三层完整入画，底部还能留出卡牌位
  const camTy = inWish ? 1.2 + Math.tan(wishRad) * wishDist : 2.4
  const camTz = (inWish ? 46 : CONFIG.camera.z) * fit
  const camLy = inWish ? 1.2 : 2.4
  const ck = Math.min(1, dt * 2.1)
  camPos.y += (camTy - camPos.y) * ck
  camPos.z += (camTz - camPos.z) * ck
  camLook.y += (camLy - camLook.y) * ck
  camera.position.copy(camPos)
  camera.lookAt(camLook)

  if (cakeSolid) {
    const target = STATE.mode === 'CAKE' || STATE.mode === 'WISH' || STATE.mode === 'FLOOD' ? 1 : 0
    const next = cakeSolid.mats[0].opacity + (target - cakeSolid.mats[0].opacity) * Math.min(1, dt * 5)
    for (const m of cakeSolid.mats) m.opacity = next
    cakeSolid.group.visible = next > 0.02
  }

  /* 张开手炸开后：手在屏幕里移动，整层弹窗跟着平移（视差），像被手"推开" */
  if (popups) {
    if (STATE.mode === 'SCATTER' && STATE.hand.detected) {
      pxTarget = -STATE.hand.x * 46
      pyTarget = -STATE.hand.y * 30
    } else {
      pxTarget = 0
      pyTarget = 0
    }
    const pk = Math.min(1, dt * 3.2)
    px += (pxTarget - px) * pk
    py += (pyTarget - py) * pk
    popups.setParallax(px, py)
  }

  if (popups) popups.update(dt, t)
  if (finale) finale.update(dt, t)

  // 引爆时的镜头微推
  if (punch > 0) {
    punch = Math.max(0, punch - dt * 2.4)
    camera.position.z = camPos.z - punch * 3.2
    // 炸开瞬间的镜头抖动：高频小幅，衰减跟 punch 同步（几乎不花钱）
    const sh = punch * punch * 0.5
    camera.position.x += Math.sin(t * 57.3) * sh
    camera.position.y += Math.cos(t * 63.7) * sh
  }

  // 弹窗逐个炸开的震动：幅度更大、频率更低（像闷响，不是电流声），并带一点翻滚
  if (shake > 0.001) {
    shake = Math.max(0, shake - dt * 1.55)
    const e = shake * shake // 前段最猛，尾巴收干净
    camera.position.x += Math.sin(t * 41.7) * e * 0.55
    camera.position.y += Math.cos(t * 36.3) * e * 0.42
    camera.position.z += Math.sin(t * 29.1) * e * 0.3
    camera.rotateZ(Math.sin(t * 47.9) * e * 0.012)
  }

  composer.render()

  if (!firstFrameDone) {
    firstFrameDone = true
    window.__cakeReady = true
    window.dispatchEvent(new CustomEvent('cake:ready'))
  }

  // 帧率统计 + 自适应分辨率
  perfTimer += dt
  perfFrames += 1
  if (perfTimer >= 1.25) {
    fps = perfFrames / perfTimer
    perfTimer = 0
    perfFrames = 0

    if (fps < 45 && renderScale > 0.55) {
      // 乘性降档：掉得越狠降得越多，一次到位比一点点挪更不容易持续卡
      renderScale = Math.max(0.55, renderScale * (fps < 30 ? 0.75 : 0.87))
      applyRenderScale()
      upTimer = 0
    } else if (fps > 57 && renderScale < 1) {
      // 长时间稳定才升回来，避免在临界点上反复横跳
      upTimer += 1.25
      if (upTimer > 8) {
        renderScale = Math.min(1, renderScale + 0.1)
        applyRenderScale()
        upTimer = 0
      }
    } else {
      upTimer = 0
    }
  }
}

/**
 * 由 boot.js 在回忆播完后调用。
 * 这里不再自启：本模块被 import 时只做定义，三个大依赖（three / composer / RoomEnvironment）
 * 才不会挡在回忆篇章前面。
 */
export function start() {
  init()
}

// 开发期调试钩子
if (import.meta.env.DEV) {
  window.__cake = {
    STATE,
    particleSystem,
    fields,
    processGestures,
    enterWish,
    blowCandle,
    WISH,
    dist3,
    // 注意：钩子在模块求值时就创建了，此时 camera 还没赋值，必须用 getter
    get camera() {
      return camera
    },
    get popups() {
      return popups
    },
    get finale() {
      return finale
    },
    triggerFinale,
    get renderer() {
      return renderer
    },
    get GS() {
      return GS
    },
    get TH() {
      return TH
    },
    get fps() {
      return fps
    },
    get composer() {
      return composer
    },
    get bloom() {
      return bloomPass
    },
    get scale() {
      return { renderScale, burstScale }
    },
    get calls() {
      return renderer.info.render.calls
    },
    get triangles() {
      return renderer.info.render.triangles
    },
    get mesh() {
      return mainGroup
    },
  }
}
