/* ============================================================
   环境层：背景星尘 + 远景星云幕布
   静态粒子全部合并进单个 BufferGeometry / 单个 Points，
   整个背景只有 1 次 Draw Call。
   ============================================================ */
import * as THREE from 'three'
import { makeGlowTexture, rand, PR } from './utils.js'

const STAR_COUNT = 9000

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  attribute float aScale;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vec3 p = position;
    // 极缓慢的整体呼吸，让星尘有"活着"的感觉
    p.y += sin(uTime * 0.18 + aPhase * 6.283) * 0.22;
    p.x += cos(uTime * 0.13 + aPhase * 4.1) * 0.16;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aScale * uSize * uPixelRatio * (26.0 / max(-mv.z, 0.001));

    vTwinkle = 0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 1.4 + aPhase * 12.0));
    vColor = aColor;
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    float alpha = pow(core, 2.4) * vTwinkle;
    gl_FragColor = vec4(vColor * (0.7 + vTwinkle * 0.9), alpha);
  }
`

export function createEnvironment(scene) {
  const group = new THREE.Group()
  group.name = 'environment'

  /* ---------------- 星尘 ---------------- */
  const positions = new Float32Array(STAR_COUNT * 3)
  const colors = new Float32Array(STAR_COUNT * 3)
  const scales = new Float32Array(STAR_COUNT)
  const phases = new Float32Array(STAR_COUNT)

  const palette = ['#ffffff', '#f3d98b', '#fff6d8', '#f6dfae', '#fff3c4'].map((c) => new THREE.Color(c))
  const tmp = new THREE.Color()

  for (let i = 0; i < STAR_COUNT; i++) {
    // 球壳分布，半径 9 ~ 34，靠近中心更稀疏，避免糊住主体
    const r = 9 + Math.pow(Math.random(), 0.65) * 25
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(rand(-1, 1))
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta)
    positions[i * 3 + 1] = r * Math.cos(phi) * 0.72
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 4

    tmp.copy(palette[Math.floor(Math.random() * palette.length)])
    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b

    scales[i] = rand(0.35, 1.6) * (Math.random() > 0.94 ? 2.1 : 1)
    phases[i] = Math.random()
  }

  const starGeo = new THREE.BufferGeometry()
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  starGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1))
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))

  const starMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: PR },
      uSize: { value: 1.35 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const stars = new THREE.Points(starGeo, starMat)
  stars.frustumCulled = false
  group.add(stars)

  /* ---------------- 星云幕布 ---------------- */
  const glowTex = makeGlowTexture(256, [
    [0, 'rgba(255,255,255,0.95)'],
    [0.28, 'rgba(255,255,255,0.35)'],
    [0.62, 'rgba(255,255,255,0.06)'],
    [1, 'rgba(255,255,255,0)'],
  ])

  const clouds = []
  const cloudSpecs = []
  const _unusedClouds = [
    { color: '#6b4a10', pos: [-9, 3.2, -19], scale: 34, opacity: 0.16 },
    { color: '#4a3a18', pos: [10, -2.5, -22], scale: 30, opacity: 0.14 },
    { color: '#5a4415', pos: [1, 6, -27], scale: 38, opacity: 0.12 },
  ]

  for (const spec of cloudSpecs) {
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: new THREE.Color(spec.color),
      transparent: true,
      opacity: spec.opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat)
    mesh.position.set(...spec.pos)
    mesh.scale.setScalar(spec.scale)
    mesh.renderOrder = -10
    group.add(mesh)
    clouds.push(mesh)
  }

  scene.add(group)

  return {
    group,
    update(t) {
      starMat.uniforms.uTime.value = t
      for (let i = 0; i < clouds.length; i++) {
        const c = clouds[i]
        c.rotation.z = t * (0.012 + i * 0.006)
        c.material.opacity = cloudSpecs[i].opacity * (0.86 + 0.14 * Math.sin(t * 0.35 + i))
      }
    },
    dispose() {
      scene.remove(group)
      starGeo.dispose()
      starMat.dispose()
      glowTex.dispose()
      for (const c of clouds) {
        c.geometry.dispose()
        c.material.dispose()
      }
    },
  }
}
