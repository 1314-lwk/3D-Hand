/* ============================================================
   火柴手数字分身
   - 21 个关节：自定义着色器 Points（带发光衰减）
   - 20 根骨骼：LineSegments 作为发光芯 + InstancedMesh 圆柱作为"可加粗"的实体线
     （WebGL 的 linewidth 在多数平台被忽略，所以用实例化圆柱来真实表达粗细变化）
   - 手掌光晕：Sprite
   ============================================================ */
import * as THREE from 'three'
import { makeGlowTexture, PR, damp, clamp } from './utils.js'

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
]

const TIP_INDEX = new Set([4, 8, 12, 16, 20])
const JOINT_COUNT = 21

const jointVertex = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uBrightness;
  attribute float aTip;
  attribute float aIndex;
  varying float vTip;
  varying float vBright;
  varying float vIndex;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (1.0 + aTip * 0.45) * uBrightness * uPixelRatio * (52.0 / max(-mv.z, 0.001));
    vTip = aTip;
    vBright = uBrightness;
    vIndex = aIndex;
  }
`

const jointFragment = /* glsl */ `
  uniform vec3 uCool;
  uniform vec3 uWarm;
  uniform vec3 uHot;
  varying float vTip;
  varying float vBright;
  varying float vIndex;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = smoothstep(0.5, 0.0, d);
    float alpha = pow(core, 1.9);

    vec3 base = mix(uCool, uWarm, vTip * 0.85);
    // 越"热"越偏白，模拟被烛光加热
    vec3 col = mix(base, uHot, clamp((vBright - 1.0) * 0.9, 0.0, 0.8));

    gl_FragColor = vec4(col * (0.85 + 0.6 * vBright), alpha * clamp(vBright, 0.0, 1.6));
  }
`

export function createHandRig(scene) {
  const group = new THREE.Group()
  group.name = 'hand-rig'

  const current = Array.from({ length: JOINT_COUNT }, () => new THREE.Vector3(0, 0, 0))
  const targets = Array.from({ length: JOINT_COUNT }, () => new THREE.Vector3(0, 0, 0))
  let hasTarget = false

  /* ---------------- 关节 ---------------- */
  const jointGeo = new THREE.BufferGeometry()
  const posArray = new Float32Array(JOINT_COUNT * 3)
  const tipArray = new Float32Array(JOINT_COUNT)
  const idxArray = new Float32Array(JOINT_COUNT)
  for (let i = 0; i < JOINT_COUNT; i++) {
    tipArray[i] = TIP_INDEX.has(i) ? 1 : 0
    idxArray[i] = i
  }
  jointGeo.setAttribute('position', new THREE.BufferAttribute(posArray, 3))
  jointGeo.setAttribute('aTip', new THREE.BufferAttribute(tipArray, 1))
  jointGeo.setAttribute('aIndex', new THREE.BufferAttribute(idxArray, 1))

  const jointMat = new THREE.ShaderMaterial({
    uniforms: {
      uPixelRatio: { value: PR },
      uSize: { value: 0.72 },
      uBrightness: { value: 1.0 },
      uCool: { value: new THREE.Color('#f5e6c8') },
      uWarm: { value: new THREE.Color('#e0b872') },
      uHot: { value: new THREE.Color('#ffffff') },
    },
    vertexShader: jointVertex,
    fragmentShader: jointFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const joints = new THREE.Points(jointGeo, jointMat)
  joints.frustumCulled = false
  group.add(joints)

  /* ---------------- 骨骼：发光芯线 ---------------- */
  const lineGeo = new THREE.BufferGeometry()
  const linePos = new Float32Array(HAND_CONNECTIONS.length * 2 * 3)
  const lineTip = new Float32Array(HAND_CONNECTIONS.length * 2)
  HAND_CONNECTIONS.forEach(([a, b], i) => {
    lineTip[i * 2] = TIP_INDEX.has(a) ? 1 : 0
    lineTip[i * 2 + 1] = TIP_INDEX.has(b) ? 1 : 0
  })
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3))
  lineGeo.setAttribute('aTip', new THREE.BufferAttribute(lineTip, 1))

  const lineMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.9 },
      uBrightness: { value: 1 },
      uCool: { value: new THREE.Color('#fff3c4') },
      uWarm: { value: new THREE.Color('#fcd9a0') },
    },
    vertexShader: /* glsl */ `
      attribute float aTip;
      varying float vTip;
      void main() {
        vTip = aTip;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uBrightness;
      uniform vec3 uCool;
      uniform vec3 uWarm;
      varying float vTip;
      void main() {
        vec3 col = mix(uCool, uWarm, vTip * 0.8);
        gl_FragColor = vec4(col * (1.0 + uBrightness * 0.5), uOpacity * clamp(uBrightness, 0.0, 1.5));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const lines = new THREE.LineSegments(lineGeo, lineMat)
  lines.frustumCulled = false
  group.add(lines)

  /* ---------------- 骨骼：实体圆柱（真正能"变粗"） ---------------- */
  const tubeGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true)
  const tubeMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const tubes = new THREE.InstancedMesh(tubeGeo, tubeMat, HAND_CONNECTIONS.length)
  tubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  tubes.frustumCulled = false
  group.add(tubes)

  const dummy = new THREE.Object3D()
  const up = new THREE.Vector3(0, 1, 0)
  const dir = new THREE.Vector3()
  const mid = new THREE.Vector3()
  const quat = new THREE.Quaternion()

  const cool = new THREE.Color('#f5e6c8')
  const warm = new THREE.Color('#e0b872')
  const tmpColor = new THREE.Color()
  for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
    tmpColor.copy(cool).lerp(warm, lineTip[i * 2 + 1] * 0.7)
    tubes.setColorAt(i, tmpColor)
  }
  if (tubes.instanceColor) tubes.instanceColor.needsUpdate = true

  /* ---------------- 手掌光晕 ---------------- */
  const glowTex = makeGlowTexture(128, [
    [0, 'rgba(255,255,255,0.9)'],
    [0.3, 'rgba(190,240,255,0.34)'],
    [0.7, 'rgba(120,200,255,0.06)'],
    [1, 'rgba(120,200,255,0)'],
  ])
  const palmGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#fff6d8',
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  palmGlow.scale.setScalar(1.9)
  group.add(palmGlow)

  scene.add(group)
  group.visible = false

  /* ---------------- 状态 ---------------- */
  let brightness = 0.85
  let targetBrightness = 0.85
  let tracked = false
  let enabled = false
  let lostFor = 0

  function setTargets(points) {
    if (!points || points.length < JOINT_COUNT) return
    for (let i = 0; i < JOINT_COUNT; i++) targets[i].copy(points[i])
    lostFor = 0
    if (!hasTarget) {
      for (let i = 0; i < JOINT_COUNT; i++) current[i].copy(points[i])
      hasTarget = true
    }
    tracked = true
    group.visible = enabled
  }

  /** proximity: 0~1，手掌离火焰越近越亮、骨骼越粗 */
  function setProximity(p) {
    targetBrightness = 0.85 + clamp(p) * 0.55
  }

  function clear() {
    tracked = false
    targetBrightness = 0.5
  }

  function update(dt) {
    // 没有检测到手时不要渲染留在原点的骨架（会变成一团白光）
    if (!tracked) lostFor += dt
    if (!hasTarget || lostFor > 0.9) {
      group.visible = false
      return
    }
    group.visible = enabled

    // 手部数据 15~20fps 更新，这里 60fps 做指数插值，动作才顺滑
    const k = 1 - Math.exp(-16 * dt)
    brightness = damp(brightness, tracked ? targetBrightness : 0.45, tracked ? 10 : 5, dt)

    for (let i = 0; i < JOINT_COUNT; i++) {
      current[i].lerp(targets[i], k)
      posArray[i * 3] = current[i].x
      posArray[i * 3 + 1] = current[i].y
      posArray[i * 3 + 2] = current[i].z
    }
    jointGeo.attributes.position.needsUpdate = true

    const thickness = 0.007 * (0.6 + brightness * 0.7)

    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [a, b] = HAND_CONNECTIONS[i]
      const pa = current[a]
      const pb = current[b]

      linePos[i * 6 + 0] = pa.x
      linePos[i * 6 + 1] = pa.y
      linePos[i * 6 + 2] = pa.z
      linePos[i * 6 + 3] = pb.x
      linePos[i * 6 + 4] = pb.y
      linePos[i * 6 + 5] = pb.z

      dir.subVectors(pb, pa)
      const len = dir.length()
      if (len > 1e-5) {
        quat.setFromUnitVectors(up, dir.divideScalar(len))
        mid.addVectors(pa, pb).multiplyScalar(0.5)
        dummy.position.copy(mid)
        dummy.quaternion.copy(quat)
        dummy.scale.set(thickness, len, thickness)
        dummy.updateMatrix()
        tubes.setMatrixAt(i, dummy.matrix)
      }
    }
    lineGeo.attributes.position.needsUpdate = true
    tubes.instanceMatrix.needsUpdate = true

    jointMat.uniforms.uBrightness.value = brightness
    lineMat.uniforms.uBrightness.value = brightness
    lineMat.uniforms.uOpacity.value = 0.32 + brightness * 0.3
    tubeMat.opacity = 0.09 + brightness * 0.18

    // 手掌中心 = 手腕(0) 与中指根(9) 的中点
    palmGlow.position.addVectors(current[0], current[9]).multiplyScalar(0.5)
    palmGlow.material.opacity = clamp((brightness - 0.55) * 0.45, 0, 0.5)
    palmGlow.scale.setScalar(1.05 + brightness * 0.35)
  }

  return {
    group,
    joints,
    setTargets,
    setProximity,
    clear,
    update,
    setVisible(v) {
      enabled = v
      group.visible = v && hasTarget
    },
    get tracked() {
      return tracked
    },
    get jointPositions() {
      return current
    },
    dispose() {
      scene.remove(group)
      jointGeo.dispose()
      jointMat.dispose()
      lineGeo.dispose()
      lineMat.dispose()
      tubeGeo.dispose()
      tubeMat.dispose()
      glowTex.dispose()
      palmGlow.material.dispose()
      tubes.dispose()
    },
  }
}
