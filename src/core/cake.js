/* ============================================================
   蛋糕 + 蜡烛 + 火焰粒子系统
   火焰完全由 GLSL 计算：粒子位置 = 起始位置 + 上升 + 湍流 + 风场累积位移。
   没有物理引擎，风场只是 uniform 向量，吹散效果天然轻盈。
   ============================================================ */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { makeRingTexture, makeGlowTexture, PR, rand, clamp, damp } from './utils.js'

const FLAME_COUNT = 900

const flameVertex = /* glsl */ `
  uniform float uTime;
  uniform vec3 uWind;
  uniform float uIntensity;
  uniform float uPixelRatio;
  uniform float uHeight;

  attribute float aPhase;
  attribute float aAngle;
  attribute float aRadius;
  attribute float aSpeed;
  attribute float aSize;
  attribute float aHue;

  varying float vAlpha;
  varying float vHue;

  void main() {
    float t = fract(aPhase + uTime * aSpeed);
    vec2 dir = vec2(cos(aAngle), sin(aAngle));
    float taper = sin(t * 3.14159265);

    vec3 p = position;
    p.x += dir.x * aRadius * taper;
    p.z += dir.y * aRadius * taper * 0.55;
    p.y += t * uHeight;

    // 湍流：越往上越飘
    p.x += sin(uTime * 3.6 + aPhase * 26.0) * 0.05 * t;
    p.z += cos(uTime * 2.8 + aPhase * 19.0) * 0.05 * t;

    // 风场位移随粒子年龄累积（≈ 0.5·a·t²），风越大火焰越"躺"
    float windMag = length(uWind.xz);
    p += uWind * (t * t) * 2.1;
    p.y -= windMag * t * t * 1.15;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float fade = smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.5, 1.0, t));
    gl_PointSize = aSize * uPixelRatio * (1.0 - 0.4 * t) * (86.0 / max(-mv.z, 0.001));

    vAlpha = fade * uIntensity;
    vHue = aHue * 0.28 + t * 0.72;
  }
`

const flameFragment = /* glsl */ `
  varying float vAlpha;
  varying float vHue;

  vec3 ramp(float h) {
    vec3 c1 = vec3(1.0, 0.99, 0.90);
    vec3 c2 = vec3(1.0, 0.74, 0.26);
    vec3 c3 = vec3(1.0, 0.36, 0.44);
    vec3 c4 = vec3(0.58, 0.26, 0.92);
    if (h < 0.34) return mix(c1, c2, h / 0.34);
    if (h < 0.68) return mix(c2, c3, (h - 0.34) / 0.34);
    return mix(c3, c4, clamp((h - 0.68) / 0.32, 0.0, 1.0));
  }

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 1.7);
    gl_FragColor = vec4(ramp(vHue), a * vAlpha * 0.34);
  }
`

export function createCake(scene) {
  const group = new THREE.Group()
  group.name = 'cake'
  group.position.set(0, -1.6, 0.55)
group.scale.setScalar(0.92)

  /* ------------------ 盘子 / 地面光斑 ------------------ */
  const ringTex = makeRingTexture(256, 0.24, 0.42)
  const plateGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(6.2, 6.2),
    new THREE.MeshBasicMaterial({
      map: ringTex,
      color: new THREE.Color('#d4af37'),
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  plateGlow.rotation.x = -Math.PI / 2
  plateGlow.position.y = -0.3
  group.add(plateGlow)

  /* ------------------ 蛋糕主体 ------------------ */
  const bodyMat = new THREE.MeshStandardMaterial({
    color: '#1b1410',
    roughness: 0.55,
    metalness: 0.35,
    emissive: new THREE.Color('#3a2a12'),
    emissiveIntensity: 0.9,
  })
  const creamMat = new THREE.MeshStandardMaterial({
    color: '#3b2a10',
    roughness: 0.28,
    metalness: 0.55,
    emissive: new THREE.Color('#4a3512'),
    emissiveIntensity: 0.85,
  })

  const lower = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.22, 0.5, 56), bodyMat)
  lower.position.y = 0
  group.add(lower)

  const cream1 = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.09, 56), creamMat)
  cream1.position.y = 0.29
  group.add(cream1)

  const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.7, 0.4, 44), bodyMat)
  upper.position.y = 0.53
  group.add(upper)

  const cream2 = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.08, 44), creamMat)
  cream2.position.y = 0.77
  group.add(cream2)

  // 糖珠：36 颗小球合并成 1 个几何体，只有 1 次 Draw Call
  const beadGeo = new THREE.SphereGeometry(0.055, 8, 6)
  const beadParts = []
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2
    const g = beadGeo.clone()
    g.translate(Math.cos(a) * 1.16, 0.32, Math.sin(a) * 1.16)
    beadParts.push(g)
  }
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.2
    const g = beadGeo.clone()
    g.translate(Math.cos(a) * 0.65, 0.8, Math.sin(a) * 0.65)
    beadParts.push(g)
  }
  beadGeo.dispose()
  const beads = new THREE.Mesh(
    mergeGeometries(beadParts),
    new THREE.MeshStandardMaterial({ color: '#ffd966', metalness: 1, roughness: 0.16, emissive: new THREE.Color('#6b4a00'), emissiveIntensity: 0.5 }),
  )
  for (const g of beadParts) g.dispose()
  group.add(beads)

  /* ------------------ 蜡烛 ------------------ */
  const candleH = 0.72
  const candle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.095, candleH, 20),
    new THREE.MeshStandardMaterial({
      color: '#f5ecff',
      roughness: 0.5,
      emissive: new THREE.Color('#d4af37'),
      emissiveIntensity: 0.22,
    }),
  )
  candle.position.y = 0.81 + candleH / 2
  group.add(candle)

  const wick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.11, 6),
    new THREE.MeshBasicMaterial({ color: '#1c0f2b' }),
  )
  wick.position.y = 0.81 + candleH + 0.03
  group.add(wick)

  /* ------------------ 火焰粒子 ------------------ */
  const positions = new Float32Array(FLAME_COUNT * 3)
  const phases = new Float32Array(FLAME_COUNT)
  const angles = new Float32Array(FLAME_COUNT)
  const radii = new Float32Array(FLAME_COUNT)
  const speeds = new Float32Array(FLAME_COUNT)
  const sizes = new Float32Array(FLAME_COUNT)
  const hues = new Float32Array(FLAME_COUNT)

  for (let i = 0; i < FLAME_COUNT; i++) {
    // 起点是烛芯附近的一个小圆盘
    positions[i * 3] = rand(-0.045, 0.045)
    positions[i * 3 + 1] = 0.81 + candleH + 0.07 + rand(-0.02, 0.03)
    positions[i * 3 + 2] = rand(-0.045, 0.045)
    phases[i] = Math.random()
    angles[i] = Math.random() * Math.PI * 2
    radii[i] = 0.02 + Math.pow(Math.random(), 1.8) * 0.125
    speeds[i] = rand(0.34, 0.62)
    sizes[i] = rand(0.35, 1.0)
    hues[i] = Math.random()
  }

  const flameGeo = new THREE.BufferGeometry()
  flameGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  flameGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
  flameGeo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
  flameGeo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1))
  flameGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
  flameGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  flameGeo.setAttribute('aHue', new THREE.BufferAttribute(hues, 1))

  const flameMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWind: { value: new THREE.Vector3() },
      uIntensity: { value: 1 },
      uPixelRatio: { value: PR },
      uHeight: { value: 0.56 },
    },
    vertexShader: flameVertex,
    fragmentShader: flameFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const flame = new THREE.Points(flameGeo, flameMat)
  flame.frustumCulled = false
  group.add(flame)

  // 火焰核心光晕
  const glowTex = makeGlowTexture(128, [
    [0, 'rgba(255,255,255,1)'],
    [0.22, 'rgba(255,236,180,0.62)'],
    [0.55, 'rgba(255,150,80,0.16)'],
    [1, 'rgba(255,120,80,0)'],
  ])
  const core = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#ffe2a8',
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.5,
    }),
  )
  core.position.set(0, 0.81 + candleH + 0.22, 0)
  core.scale.setScalar(0.62)
  group.add(core)

  // 熄灭后残留的一点余烬
  const ember = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#ff7a3c',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  ember.position.set(0, 0.81 + candleH + 0.09, 0)
  ember.scale.setScalar(0.3)
  group.add(ember)

  const flameLight = new THREE.PointLight('#ffb066', 3.2, 8, 2)
  flameLight.position.copy(core.position)
  group.add(flameLight)

  const ambientLight = new THREE.PointLight('#d4af37', 9, 14, 2)
  ambientLight.position.set(2.4, 3.2, 3.4)
  group.add(ambientLight)

  const rimLight = new THREE.PointLight('#f5e6c8', 4, 12, 2)
  rimLight.position.set(-3.2, -0.6, 2.6)
  group.add(rimLight)

  // 背后的一盏金色轮廓光：把黑色蛋糕从黑色背景里"切"出来
  const backLight = new THREE.PointLight('#ffd966', 9, 11, 2)
  backLight.position.set(0.6, 1.2, -2.2)
  group.add(backLight)

  scene.add(group)

  /* ------------------ 风场 / 状态 ------------------ */
  const wind = new THREE.Vector3()
  const windTarget = new THREE.Vector3()
  const state = {
    intensity: 1,
    energy: 0, // 0~1，攒满即吹灭
    ember: 0,
    extinguished: false,
    lit: true,
  }

  const flameWorld = new THREE.Vector3()
  group.updateMatrixWorld(true)
  core.getWorldPosition(flameWorld)

  return {
    group,
    flameWorld,

    /** 往火焰里注入一阵风：dir 为世界方向，strength 为力度 */
    blow(dir, strength = 1) {
      if (!state.lit) return
      windTarget.x += dir.x * strength * 0.9
      windTarget.z += dir.z * strength * 0.9
      windTarget.clampLength(0, 1.5)
      state.energy = clamp(state.energy + strength * 0.19, 0, 1)
    },

    /** 能量攒满时真正吹灭，返回是否刚刚吹灭 */
    consumeExtinguish() {
      if (!state.lit || state.energy < 1) return false
      state.lit = false
      state.ember = 1
      return true
    },

    reset() {
      state.lit = true
      state.energy = 0
      state.ember = 0
      state.intensity = 1
      wind.set(0, 0, 0)
      windTarget.set(0, 0, 0)
    },

    get energy() {
      return state.energy
    },
    get lit() {
      return state.lit
    },
    get intensity() {
      return state.intensity
    },

    update(dt, t) {
      flameMat.uniforms.uTime.value = t

      // 风：目标值快速逼近，随后自然衰减
      wind.lerp(windTarget, 1 - Math.exp(-6 * dt))
      windTarget.multiplyScalar(1 - Math.min(1, 2.1 * dt))
      wind.multiplyScalar(1 - Math.min(1, 2.6 * dt))
      flameMat.uniforms.uWind.value.copy(wind)

      // 能量缓慢回落，挥手要稍微连贯一点
      if (state.lit) state.energy = Math.max(0, state.energy - dt * 0.055)

      // 熄灭过渡
      const targetIntensity = state.lit ? 1 : 0
      state.intensity = damp(state.intensity, targetIntensity, 6, dt)
      flameMat.uniforms.uIntensity.value = state.intensity
      core.material.opacity = 0.3 * state.intensity
      flameLight.intensity = 3.2 * state.intensity

      // 余烬：熄灭瞬间最亮，随后慢慢暗下去
      if (!state.lit) state.ember = Math.max(0, state.ember - dt * 0.32)
      ember.material.opacity = state.ember * (0.55 + 0.45 * Math.sin(t * 11.0))
      ember.scale.setScalar(0.22 + state.ember * 0.28)

      // 呼吸 / 抖动
      const flick = 0.82 + 0.18 * Math.sin(t * 13.1) * Math.sin(t * 5.3 + 1.7)
      const windTilt = 1 + Math.abs(wind.x) * 0.5
      core.scale.setScalar((0.44 + 0.05 * Math.sin(t * 9.3)) * flick * (0.35 + 0.65 * state.intensity) * windTilt)
      group.position.y = -1.6 - Math.abs(wind.x) * 0.02

      plateGlow.material.opacity = 0.13 + 0.06 * flick + state.energy * 0.1
    },

    dispose() {
      scene.remove(group)
      for (const child of group.children) {
        child.geometry?.dispose()
        const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : []
        mats.forEach((m) => {
          Object.values(m).forEach((v) => v && v.isTexture && v.dispose())
          m.dispose()
        })
      }
      ringTex.dispose()
      glowTex.dispose()
    },
  }
}
