/* ============================================================
   金色许愿光环：吹灭蜡烛的即时反馈
   三圈金环由内向外扩散 + 一圈上升的金色微尘
   ============================================================ */
import * as THREE from 'three'
import { PR, rand, clamp, easeOutCubic } from './utils.js'

export function createHalo(scene) {
  const group = new THREE.Group()
  group.position.set(0, -1.05, 0.55)
  group.visible = false
  scene.add(group)

  const ringMat = new THREE.MeshBasicMaterial({
    color: '#ffd966',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })

  const rings = []
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.TorusGeometry(1, 0.008 + i * 0.004, 6, 128)
    const mesh = new THREE.Mesh(geo, ringMat.clone())
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = i * 0.04
    group.add(mesh)
    rings.push({ mesh, delay: i * 0.18 })
  }

  // 金色微尘
  const COUNT = 520
  const pos = new Float32Array(COUNT * 3)
  const seeds = new Float32Array(COUNT)
  const scales = new Float32Array(COUNT)
  const colors = new Float32Array(COUNT * 3)
  const gold = new THREE.Color('#ffd966')
  const amber = new THREE.Color('#fff3c4')
  const tmp = new THREE.Color()

  for (let i = 0; i < COUNT; i++) {
    const a = Math.random() * Math.PI * 2
    const r = rand(1.1, 1.62)
    pos[i * 3] = Math.cos(a) * r
    pos[i * 3 + 1] = rand(-0.05, 0.1)
    pos[i * 3 + 2] = Math.sin(a) * r
    seeds[i] = Math.random()
    scales[i] = rand(0.5, 1.5)
    tmp.copy(gold).lerp(amber, Math.random())
    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
  }

  const dustGeo = new THREE.BufferGeometry()
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
  dustGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1))
  dustGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))

  const dustMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: PR },
      uOpacity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uOpacity;
      attribute float aSeed;
      attribute float aScale;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float rise = fract(aSeed + uTime * 0.22);
        vec3 p = position;
        p.y += rise * 1.5;
        p.xz *= 1.0 + rise * 0.18;
        p.x += sin(uTime * 0.9 + aSeed * 12.0) * 0.05;
        p.z += cos(uTime * 1.1 + aSeed * 9.0) * 0.05;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aScale * uPixelRatio * (1.0 - rise * 0.5) * (46.0 / max(-mv.z, 0.001));
        vColor = aColor;
        vAlpha = uOpacity * sin(rise * 3.1415) * (0.5 + 0.5 * sin(uTime * 3.0 + aSeed * 20.0));
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float a = pow(smoothstep(0.5, 0.0, d), 2.0);
        gl_FragColor = vec4(vColor, a * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const dust = new THREE.Points(dustGeo, dustMat)
  dust.frustumCulled = false
  group.add(dust)

  let time = 0
  let active = false

  return {
    group,
    trigger() {
      time = 0
      active = true
      group.visible = true
    },
    update(dt, t) {
      if (!active) return
      time += dt
      dustMat.uniforms.uTime.value = t

      // 金环：从中心扩散到 2.4 倍，循环两轮后稳定
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i]
        const local = clamp((time - r.delay) / 2.6)
        const wave = (time * 0.45 + i * 0.33) % 1
        const s = 1.05 + easeOutCubic(local) * 1.15 + wave * 0.25
        r.mesh.scale.setScalar(s)
        r.mesh.material.opacity = (1 - local) * 0.2 + 0.07 * (1 - wave)
        r.mesh.position.y = i * 0.04 + Math.sin(t * 0.8 + i) * 0.03
      }

      // 微尘：起势强，之后常驻
      dustMat.uniforms.uOpacity.value = clamp(time * 1.6, 0, 0.45)
      group.position.y = -1.05 + Math.sin(t * 0.5) * 0.015
    },
    reset() {
      active = false
      group.visible = false
      time = 0
    },
    dispose() {
      scene.remove(group)
      rings.forEach((r) => {
        r.mesh.geometry.dispose()
        r.mesh.material.dispose()
      })
      dustGeo.dispose()
      dustMat.dispose()
      ringMat.dispose()
    },
  }
}
