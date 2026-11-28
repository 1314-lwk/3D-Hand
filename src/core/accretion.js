/* ============================================================
   粒子吸积盘
   弹窗碎裂后，粒子被蛋糕"引力"捕获，沿开普勒式速度（越靠内越快）
   在倾斜的盘面上高速公转。全部位置在 shader 里算，CPU 只推进一个 uniform。
   ============================================================ */
import * as THREE from 'three'
import { PR, rand, clamp, easeOutCubic } from './utils.js'

const COUNT = 6000

export function createAccretion(scene) {
  const group = new THREE.Group()
  group.position.set(0, -0.42, 0.55)
  group.visible = false
  scene.add(group)

  const radius = new Float32Array(COUNT)
  const angle = new Float32Array(COUNT)
  const speed = new Float32Array(COUNT)
  const yOff = new Float32Array(COUNT)
  const size = new Float32Array(COUNT)
  const seed = new Float32Array(COUNT)
  const color = new Float32Array(COUNT * 3)
  const spawn = new Float32Array(COUNT * 3)
  const pos = new Float32Array(COUNT * 3)

  const palette = ['#ffd966', '#e0b872', '#ffd966', '#f5e6c8', '#fff3c4'].map((c) => new THREE.Color(c))
  const tmp = new THREE.Color()

  for (let i = 0; i < COUNT; i++) {
    // 内圈密、外圈疏
    const t = Math.pow(Math.random(), 0.7)
    radius[i] = 1.3 + t * 2.4
    angle[i] = Math.random() * Math.PI * 2
    // 开普勒：角速度 ∝ r^-1.5 的简化版
    speed[i] = (1.35 / Math.pow(radius[i], 1.35)) * (0.85 + Math.random() * 0.3)
    yOff[i] = rand(-0.09, 0.09) * (0.4 + t)
    size[i] = rand(0.5, 2.0) * (0.7 + (1 - t) * 0.7)
    seed[i] = Math.random()
    tmp.copy(palette[Math.floor(Math.random() * palette.length)]).lerp(palette[0], Math.random() * 0.45)
    color[i * 3] = tmp.r
    color[i * 3 + 1] = tmp.g
    color[i * 3 + 2] = tmp.b

    // 从上方一团散乱的星尘飞入
    const th = Math.random() * Math.PI * 2
    const ph = Math.acos(rand(-1, 1))
    const r = rand(1.6, 4.6)
    spawn[i * 3] = Math.sin(ph) * Math.cos(th) * r
    spawn[i * 3 + 1] = Math.cos(ph) * r * 0.55 + 1.4
    spawn[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r * 0.6

    pos[i * 3] = spawn[i * 3]
    pos[i * 3 + 1] = spawn[i * 3 + 1]
    pos[i * 3 + 2] = spawn[i * 3 + 2]
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aRadius', new THREE.BufferAttribute(radius, 1))
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angle, 1))
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1))
  geo.setAttribute('aY', new THREE.BufferAttribute(yOff, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
  geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3))
  geo.setAttribute('aSpawn', new THREE.BufferAttribute(spawn, 3))

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCapture: { value: 0 },
      uIntensity: { value: 1 },
      uPixelRatio: { value: PR },
      uSpinBoost: { value: 1 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uCapture;
      uniform float uPixelRatio;
      uniform float uSpinBoost;
      attribute float aRadius;
      attribute float aAngle;
      attribute float aSpeed;
      attribute float aY;
      attribute float aSize;
      attribute float aSeed;
      attribute vec3 aColor;
      attribute vec3 aSpawn;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float r = aRadius;
        float ang = aAngle + uTime * aSpeed * uSpinBoost;
        vec3 orbit;
        orbit.x = cos(ang) * r;
        orbit.z = sin(ang) * r;
        orbit.y = aY + sin(uTime * 1.7 + aSeed * 6.283) * 0.045;

        // 盘面倾斜
        float tilt = 0.3;
        float ct = cos(tilt);
        float st = sin(tilt);
        orbit = vec3(orbit.x, orbit.y * ct - orbit.z * st, orbit.y * st + orbit.z * ct);

        vec3 p = mix(aSpawn, orbit, uCapture);

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;

        gl_PointSize = aSize * uPixelRatio * (1.0 + aSpeed * 0.6) * (56.0 / max(-mv.z, 0.001));
        vColor = aColor;
        // 越靠内越亮，接近"吸积盘内缘炙热"的观感
        float inner = smoothstep(2.6, 1.1, r);
        vAlpha = (0.28 + inner * 0.72) * (0.55 + 0.45 * sin(uTime * 2.4 + aSeed * 25.0));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float a = pow(smoothstep(0.5, 0.0, d), 1.9);
        gl_FragColor = vec4(vColor * 1.15, a * vAlpha * uIntensity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  group.add(points)

  let capture = 0
  let target = 0
  let intensity = 1
  let visible = false

  return {
    group,
    start() {
      visible = true
      group.visible = true
      capture = 0
      target = 1
      intensity = 1
    },
    setSpinBoost(v) {
      mat.uniforms.uSpinBoost.value = v
    },
    fadeOut(duration = 1.2) {
      target = 0
      window.setTimeout(() => {
        visible = false
        group.visible = false
      }, duration * 1000)
    },
    reset() {
      visible = false
      group.visible = false
      capture = 0
      target = 0
    },
    update(dt, t) {
      if (!visible) return
      mat.uniforms.uTime.value = t
      capture = Math.min(1, capture + dt / 1.6)
      mat.uniforms.uCapture.value = easeOutCubic(clamp(capture))
      mat.uniforms.uIntensity.value = intensity
      // 盘整体的呼吸
      group.rotation.y = Math.sin(t * 0.12) * 0.08
    },
    dispose() {
      scene.remove(group)
      geo.dispose()
      mat.dispose()
    },
  }
}
