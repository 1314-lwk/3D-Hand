/* ============================================================
   舞台：渲染器 / 场景 / 相机 / 后期（Bloom）
   性能红线：
   - DPR 上限 1.5
   - 关闭实时阴影
   - 后期只用一层 Bloom，半分辨率
   ============================================================ */
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { PR } from './utils.js'

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(PR)
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  renderer.shadowMap.enabled = false // 禁止实时阴影，用自发光 + Bloom 伪实现光影
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#000000')
  scene.fog = new THREE.FogExp2('#000000', 0.022)

  // 环境贴图：没有它，金属金永远是塑料色
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.05)
  scene.environment = envRT.texture
  scene.environmentIntensity = 0.45
  pmrem.dispose()

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 120)
  camera.position.set(0, 0.75, 7.6)
  camera.lookAt(0, 0.05, 0)

  // 竖屏时把相机后撤，保证蛋糕 / 卡片完整入画
  function applyFraming() {
    const fit = Math.max(1, Math.sqrt(1.15 / camera.aspect))
    camera.position.z = 7.6 * fit
  }
  applyFraming()

  const composer = new EffectComposer(renderer)
  composer.setPixelRatio(PR)
  composer.setSize(window.innerWidth, window.innerHeight)
  composer.addPass(new RenderPass(scene, camera))

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth * 0.5, window.innerHeight * 0.5),
    0.85, // strength
    0.4, // radius
    0.9, // threshold：只有最亮的金饰 / 火苗才炸开
  )
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  const resizeHandlers = []
  let raf = 0

  function resize() {
    const w = window.innerWidth
    const h = window.innerHeight
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    // 竖屏后撤
    const fit = Math.max(1, Math.sqrt(1.15 / camera.aspect))
    camera.position.z = 7.6 * fit
    renderer.setPixelRatio(PR)
    renderer.setSize(w, h, false)
    composer.setPixelRatio(PR)
    composer.setSize(w, h)
    for (const fn of resizeHandlers) fn(w, h)
  }

  // resize 节流，避免拖拽窗口时反复重建 framebuffer
  let resizeTimer = 0
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(resize, 120)
  })
  window.addEventListener('orientationchange', () => setTimeout(resize, 200))

  // 自己维护计时，避免依赖已废弃的 THREE.Clock
  let lastTime = performance.now() / 1000
  let elapsed = 0
  let fpsAccum = 0
  let fpsFrames = 0
  let fps = 60

  function start(loop) {
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const now = performance.now() / 1000
      const dt = Math.min(now - lastTime, 0.1) // 防止切后台回来时 dt 爆炸（低帧率设备也不至于慢放）
      lastTime = now
      elapsed += dt
      const t = elapsed

      fpsAccum += dt
      fpsFrames += 1
      if (fpsAccum >= 0.5) {
        fps = Math.round(fpsFrames / fpsAccum)
        fpsAccum = 0
        fpsFrames = 0
      }

      loop(dt, t, fps)
      composer.render()
    }
    tick()
  }

  function dispose() {
    cancelAnimationFrame(raf)
    composer.dispose?.()
    renderer.dispose()
  }

  return {
    renderer,
    scene,
    camera,
    composer,
    bloom,
    onResize: (fn) => resizeHandlers.push(fn),
    start,
    dispose,
    get fps() {
      return fps
    },
  }
}
