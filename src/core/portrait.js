/* ============================================================
   照片马赛克浮雕
   把照片降采样成 64×N 的网格，每个格子 = 一个实例化小面片，
   亮度映射为 Z 轴高度 → 有浮雕体积感，又只有 1 次 Draw Call。
   挥手 → 整体缩放；捏合 → 向指尖漩涡坍缩；手掌前后 → 推近拉远。
   （不使用点云，避免"照片像素级粒子化"带来的性能与糊化问题）
   ============================================================ */
import * as THREE from 'three'
import { clamp, damp, rand, easeOutCubic } from './utils.js'

const COLS = 96
const WORLD_W = 3.15

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uForm;
  uniform float uScale;
  uniform float uVortex;
  uniform float uDim;
  uniform vec2 uCell;
  uniform vec3 uVortexCenter;

  attribute vec3 aOffset;
  attribute vec3 aScatter;
  attribute vec3 aColor;
  attribute float aRand;
  attribute float aDepth;

  varying vec2 vUv;
  varying vec3 vColor;
  varying float vDepth;
  varying float vAlpha;

  void main() {
    vec3 p = mix(aScatter, aOffset, uForm);

    // 呼吸起伏
    p.z += sin(uTime * 1.15 + aRand * 6.283) * 0.045 * (0.4 + uForm * 0.6);

    // 整体缩放（挥手 / 手掌前后）
    p.xy *= uScale;

    // 捏合：向指尖漩涡收束
    vec3 rel = p - uVortexCenter;
    float d = length(rel) + 0.0001;
    vec3 swirl = uVortexCenter + rel / d * d * 0.22;
    swirl.y += sin(uTime * 5.0 + aRand * 9.0) * 0.12;
    swirl.z += cos(uTime * 3.5 + aRand * 7.0) * 0.08;
    p = mix(p, swirl, uVortex);

    vec3 local = vec3(position.xy * uCell, 0.0);
    vec4 mv = modelViewMatrix * vec4(p + local, 1.0);
    gl_Position = projectionMatrix * mv;

    vUv = uv;
    vColor = aColor;
    vDepth = aDepth;
    vAlpha = uForm * (1.0 - uDim);
  }
`

const fragmentShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vDepth;
  varying float vAlpha;

  void main() {
    // 格子的细边框，避免糊成一片
    vec2 c = abs(vUv - 0.5);
    float edge = smoothstep(0.5, 0.465, max(c.x, c.y));
    if (edge <= 0.001) discard;

    vec3 col = vColor * (0.52 + vDepth * 0.58);
    col += vec3(0.02, 0.015, 0.04) * vDepth;
    gl_FragColor = vec4(col, vAlpha * edge);
  }
`

export function createPortrait(scene) {
  const group = new THREE.Group()
  group.name = 'portrait'
  group.position.set(0, 1.52, 0.6)
  scene.add(group)

  let geometry = null
  let mesh = null
  let material = null
  let scatterGeo = null

  const state = {
    form: 0,
    formTarget: 0,
    scale: 1,
    scaleTarget: 1,
    vortex: 0,
    vortexTarget: 0,
    dim: 0,
    pulse: 0,
    vortexCenter: new THREE.Vector3(0, 0, 0),
  }

  function disposeGeometry() {
    if (mesh) group.remove(mesh)
    geometry?.dispose()
    material?.dispose()
    scatterGeo?.dispose()
    geometry = null
    mesh = null
    material = null
  }

  function build(img) {
    disposeGeometry()

    const aspect = img.naturalWidth / Math.max(1, img.naturalHeight)
    const cols = COLS
    const rows = clamp(Math.round(COLS / aspect), 18, 56)
    const count = cols * rows

    // 降采样取色
    const cvs = document.createElement('canvas')
    cvs.width = cols
    cvs.height = rows
    const ctx = cvs.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0, cols, rows)
    const data = ctx.getImageData(0, 0, cols, rows).data

    const cellW = WORLD_W / cols
    const cellH = cellW
    const worldH = rows * cellH

    const offsets = new Float32Array(count * 3)
    const scatter = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const rands = new Float32Array(count)
    const depths = new Float32Array(count)

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col
        const px = data[i * 4]
        const py = data[i * 4 + 1]
        const pz = data[i * 4 + 2]
        const lum = (0.299 * px + 0.587 * py + 0.114 * pz) / 255

        offsets[i * 3] = ((col + 0.5) / cols - 0.5) * WORLD_W
        offsets[i * 3 + 1] = (0.5 - (row + 0.5) / rows) * worldH
        offsets[i * 3 + 2] = (lum - 0.45) * 0.42

        // 入场时从一个球壳飞入
        const theta = rand(0, Math.PI * 2)
        const phi = Math.acos(rand(-1, 1))
        const r = rand(2.2, 5.2)
        scatter[i * 3] = Math.sin(phi) * Math.cos(theta) * r
        scatter[i * 3 + 1] = Math.cos(phi) * r * 0.6
        scatter[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r * 0.5 - 1.5

        // sRGB → 线性，和 OutputPass 的色调映射对齐
        colors[i * 3] = Math.pow(px / 255, 2.2)
        colors[i * 3 + 1] = Math.pow(py / 255, 2.2)
        colors[i * 3 + 2] = Math.pow(pz / 255, 2.2)

        rands[i] = Math.random()
        depths[i] = lum
      }
    }

    const base = new THREE.PlaneGeometry(1, 1)
    geometry = new THREE.InstancedBufferGeometry()
    geometry.index = base.index
    geometry.setAttribute('position', base.attributes.position)
    geometry.setAttribute('uv', base.attributes.uv)
    geometry.instanceCount = count
    geometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3))
    geometry.setAttribute('aScatter', new THREE.InstancedBufferAttribute(scatter, 3))
    geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3))
    geometry.setAttribute('aRand', new THREE.InstancedBufferAttribute(rands, 1))
    geometry.setAttribute('aDepth', new THREE.InstancedBufferAttribute(depths, 1))

    material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uForm: { value: 0 },
        uScale: { value: 1 },
        uVortex: { value: 0 },
        uDim: { value: 0 },
        uCell: { value: new THREE.Vector2(cellW, cellH) },
        uVortexCenter: { value: new THREE.Vector3() },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    group.add(mesh)

    state.form = 0
    state.formTarget = 1
    state.dim = 0
    state.scale = 0.8
    state.scaleTarget = 1
    state.vortex = 0
    state.vortexTarget = 0
  }

  return {
    group,
    build,
    get ready() {
      return !!mesh
    },
    /** 挥手：给一个缩放脉冲 */
    pulse(amount = 0.18) {
      state.pulse = Math.min(0.45, state.pulse + amount)
    },
    /** 手掌前后：推近 / 拉远 */
    setDepth(v) {
      state.scaleTarget = clamp(v, 0.72, 1.45)
    },
    /** 捏合：漩涡强度 0~1 */
    setVortex(v) {
      state.vortexTarget = clamp(v)
    },
    /** 指尖位置（世界坐标），漩涡中心 */
    setVortexCenter(vec) {
      state.vortexCenter.copy(vec)
    },
    fadeOut(duration = 0.6) {
      state.formTarget = 0
      state.dim = 0
      window.setTimeout(() => (state.dim = 0), duration * 1000)
    },
    hide() {
      state.form = 0
      state.formTarget = 0
      group.visible = false
    },
    show() {
      group.visible = true
      state.formTarget = 1
    },
    update(dt, t) {
      if (!mesh) return
      state.form = damp(state.form, state.formTarget, 3.2, dt)
      state.pulse = damp(state.pulse, 0, 4.5, dt)
      state.scale = damp(state.scale, state.scaleTarget + state.pulse, 5, dt)
      state.vortex = damp(state.vortex, state.vortexTarget, 4, dt)

      const u = material.uniforms
      u.uTime.value = t
      u.uForm.value = easeOutCubic(clamp(state.form))
      u.uScale.value = state.scale
      u.uVortex.value = state.vortex
      u.uDim.value = state.dim
      u.uVortexCenter.value.copy(state.vortexCenter)

      // 轻微的整幅摆动
      group.rotation.y = Math.sin(t * 0.42) * 0.07
      group.rotation.x = Math.sin(t * 0.31 + 1.2) * 0.035
    },
    setVisible(v) {
      group.visible = v
    },
    dispose() {
      scene.remove(group)
      disposeGeometry()
    },
  }
}
