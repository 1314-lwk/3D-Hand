/* ============================================================
   粒子爆发 & 收尾粒子文字
   ============================================================ */
import * as THREE from 'three'
import { PR, rand, clamp, easeInOutCubic } from './utils.js'

const burstVertex = /* glsl */ `
  uniform float uProgress;
  uniform float uPixelRatio;
  uniform float uSpeed;
  uniform float uSize;
  uniform vec3 uDrift;

  attribute vec3 aDir;
  attribute float aSeed;
  attribute float aScale;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    float t = uProgress;
    float reach = (0.35 + aSeed * 0.95) * uSpeed;
    vec3 p = position + aDir * t * reach;
    p.y -= 0.62 * t * t * uSpeed;        // 简易重力
    p += uDrift * t * (0.6 + aSeed);      // 风带来的整体漂移

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    gl_PointSize = aScale * uSize * uPixelRatio * (1.0 - t * 0.55) * (90.0 / max(-mv.z, 0.001));
    vAlpha = pow(1.0 - t, 1.5) * (0.5 + 0.5 * sin(aSeed * 30.0 + uProgress * 12.0));
    vSeed = aSeed;
  }
`

const burstFragment = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 1.8);
    vec3 col = mix(uColorA, uColorB, vSeed);
    gl_FragColor = vec4(col, a * vAlpha);
  }
`

/**
 * 生成一次粒子爆发，返回可更新/可销毁的控制器
 */
export function spawnBurst(scene, { origin, colorA = '#ffe2a8', colorB = '#e0b872', count = 320, speed = 2.4, size = 1.1, life = 1.5, drift = null } = {}) {
  const geo = new THREE.BufferGeometry()
  const dirs = new Float32Array(count * 3)
  const seeds = new Float32Array(count)
  const scales = new Float32Array(count)
  const pos = new Float32Array(count * 3)

  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(rand(-1, 1))
    const r = 0.06 + Math.pow(Math.random(), 0.6) * 0.12
    dirs[i * 3] = Math.sin(phi) * Math.cos(theta)
    dirs[i * 3 + 1] = Math.cos(phi) * 0.9 + 0.25
    dirs[i * 3 + 2] = Math.sin(phi) * Math.sin(theta)
    const len = Math.hypot(dirs[i * 3], dirs[i * 3 + 1], dirs[i * 3 + 2]) || 1
    dirs[i * 3] /= len
    dirs[i * 3 + 1] /= len
    dirs[i * 3 + 2] /= len
    pos[i * 3] = rand(-r, r)
    pos[i * 3 + 1] = rand(-r, r)
    pos[i * 3 + 2] = rand(-r, r)
    seeds[i] = Math.random()
    scales[i] = rand(0.5, 1.7)
  }

  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3))
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
  geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1))

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uPixelRatio: { value: PR },
      uSpeed: { value: speed },
      uSize: { value: size },
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) },
      uDrift: { value: drift ? new THREE.Vector3(drift.x, 0, drift.z).multiplyScalar(0.6) : new THREE.Vector3() },
    },
    vertexShader: burstVertex,
    fragmentShader: burstFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.position.copy(origin)
  scene.add(points)

  let progress = 0
  let alive = true

  return {
    points,
    get alive() {
      return alive
    },
    update(dt) {
      if (!alive) return
      progress += dt / life
      if (progress >= 1) {
        progress = 1
        alive = false
      }
      mat.uniforms.uProgress.value = progress
    },
    dispose() {
      alive = false
      scene.remove(points)
      geo.dispose()
      mat.dispose()
    },
  }
}

/* ------------------------------------------------------------------ */

const textVertex = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uPixelRatio;

  attribute vec3 aFrom;
  attribute vec3 aTo;
  attribute float aDelay;
  attribute float aSeed;
  attribute float aScale;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    float local = clamp((uProgress - aDelay) / 0.55, 0.0, 1.0);
    float ease = local * local * (3.0 - 2.0 * local);
    vec3 p = mix(aFrom, aTo, ease);

    // 成型后轻微呼吸
    p.y += sin(uTime * 1.2 + aSeed * 12.0) * 0.035 * ease;
    p.z += sin(uTime * 0.8 + aSeed * 8.0) * 0.07 * ease;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aScale * uPixelRatio * (1.0 + 0.35 * sin(uTime * 2.0 + aSeed * 20.0)) * (70.0 / max(-mv.z, 0.001));

    vAlpha = ease * (0.55 + 0.45 * sin(uTime * 1.7 + aSeed * 24.0));
    vSeed = aSeed;
  }
`

const textFragment = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 2.0);
    gl_FragColor = vec4(mix(uColorA, uColorB, vSeed), a * vAlpha);
  }
`

/**
 * 从 canvas 文字采样出粒子点阵，粒子从随机方向飞入成型
 */
export function createTextBloom(scene, text = '生日快乐', { width = 5.6, y = 0.9, z = 1.1, maxPoints = 2600 } = {}) {
  const cvs = document.createElement('canvas')
  const ctx = cvs.getContext('2d')
  const fontSize = 150
  ctx.font = `bold ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`
  const metrics = ctx.measureText(text)
  const textW = Math.ceil(metrics.width) + 40
  const textH = fontSize * 1.6
  cvs.width = textW
  cvs.height = textH

  const c2 = cvs.getContext('2d')
  c2.clearRect(0, 0, textW, textH)
  c2.font = `bold ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`
  c2.textAlign = 'center'
  c2.textBaseline = 'middle'
  c2.fillStyle = '#fff'
  c2.fillText(text, textW / 2, textH / 2)

  const data = c2.getImageData(0, 0, textW, textH).data
  const raw = []
  const step = 3
  for (let py = 0; py < textH; py += step) {
    for (let px = 0; px < textW; px += step) {
      const alpha = data[(py * textW + px) * 4 + 3]
      if (alpha > 120) raw.push([px, py])
    }
  }

  // 均匀抽样到 maxPoints
  const stride = Math.max(1, Math.ceil(raw.length / maxPoints))
  const samples = raw.filter((_, i) => i % stride === 0)
  const count = samples.length
  const scale = width / textW

  const positions = new Float32Array(count * 3)
  const from = new Float32Array(count * 3)
  const to = new Float32Array(count * 3)
  const delays = new Float32Array(count)
  const seeds = new Float32Array(count)
  const scales = new Float32Array(count)

  for (let i = 0; i < count; i++) {
    const [px, py] = samples[i]
    const tx = (px - textW / 2) * scale
    const ty = -(py - textH / 2) * scale + y
    const tz = z
    to[i * 3] = tx
    to[i * 3 + 1] = ty
    to[i * 3 + 2] = tz

    const r = rand(5, 12)
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(rand(-1, 1))
    from[i * 3] = Math.sin(phi) * Math.cos(theta) * r
    from[i * 3 + 1] = Math.cos(phi) * r + y
    from[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r - 3

    positions[i * 3] = from[i * 3]
    positions[i * 3 + 1] = from[i * 3 + 1]
    positions[i * 3 + 2] = from[i * 3 + 2]

    delays[i] = Math.random() * 0.42
    seeds[i] = Math.random()
    scales[i] = rand(0.55, 1.25)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aFrom', new THREE.BufferAttribute(from, 3))
  geo.setAttribute('aTo', new THREE.BufferAttribute(to, 3))
  geo.setAttribute('aDelay', new THREE.BufferAttribute(delays, 1))
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
  geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1))

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: PR },
      uColorA: { value: new THREE.Color('#ffffff') },
      uColorB: { value: new THREE.Color('#fcd9a0') },
    },
    vertexShader: textVertex,
    fragmentShader: textFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.visible = false
  scene.add(points)

  let progress = 0

  return {
    points,
    get count() {
      return count
    },
    show() {
      points.visible = true
      progress = 0
    },
    update(dt, t) {
      if (!points.visible) return
      progress = Math.min(1, progress + dt / 1.1)
      mat.uniforms.uProgress.value = 1.6 * easeInOutCubic(clamp(progress))
      mat.uniforms.uTime.value = t
    },
    dispose() {
      scene.remove(points)
      geo.dispose()
      mat.dispose()
    },
  }
}
