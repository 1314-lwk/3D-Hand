/* ============================================================
   许愿沙漏：800 粒沙子从上腔经瓶颈落进下腔
   uProgress 0→1 对应 3 秒许愿时间
   ============================================================ */
import * as THREE from 'three'
import { PR, rand } from './utils.js'

const COUNT = 800

export function createHourglass(scene) {
  const group = new THREE.Group()
  group.position.set(0, 1.35, 0.35)
  group.visible = false
  scene.add(group)

  const from = new Float32Array(COUNT * 3)
  const to = new Float32Array(COUNT * 3)
  const pos = new Float32Array(COUNT * 3)
  const delays = new Float32Array(COUNT)
  const sizes = new Float32Array(COUNT)
  const colors = new Float32Array(COUNT * 3)

  const gold = new THREE.Color('#ffd966')
  const pale = new THREE.Color('#fff8e0')
  const tmp = new THREE.Color()

  for (let i = 0; i < COUNT; i++) {
    const a = Math.random() * Math.PI * 2
    const rr = Math.sqrt(Math.random())
    const yUp = rand(0.06, 0.4)
    const rUp = 0.03 + (0.4 - yUp) * 0.62
    from[i * 3] = Math.cos(a) * rr * rUp
    from[i * 3 + 1] = yUp
    from[i * 3 + 2] = Math.sin(a) * rr * rUp

    const b = Math.random() * Math.PI * 2
    const rr2 = Math.sqrt(Math.random())
    const yDn = rand(-0.42, -0.05)
    const rDn = 0.04 + (yDn + 0.42) * 0.66
    to[i * 3] = Math.cos(b) * rr2 * rDn
    to[i * 3 + 1] = yDn
    to[i * 3 + 2] = Math.sin(b) * rr2 * rDn

    pos[i * 3] = from[i * 3]
    pos[i * 3 + 1] = from[i * 3 + 1]
    pos[i * 3 + 2] = from[i * 3 + 2]

    delays[i] = Math.random() * 0.75
    sizes[i] = rand(0.5, 1.4)
    tmp.copy(gold).lerp(pale, Math.random() * 0.7)
    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aFrom', new THREE.BufferAttribute(from, 3))
  geo.setAttribute('aTo', new THREE.BufferAttribute(to, 3))
  geo.setAttribute('aDelay', new THREE.BufferAttribute(delays, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: PR },
      uOpacity: { value: 0.6 },
    },
    vertexShader: /* glsl */ `
      uniform float uProgress;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uOpacity;
      attribute vec3 aFrom;
      attribute vec3 aTo;
      attribute float aDelay;
      attribute float aSize;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float t = clamp((uProgress - aDelay * 0.3) / 0.62, 0.0, 1.0);
        vec3 neck = vec3(0.0, 0.02, 0.0);
        vec3 p = t < 0.5 ? mix(aFrom, neck, t * 2.0) : mix(neck, aTo, (t - 0.5) * 2.0);
        p.x += sin(uTime * 2.4 + aDelay * 30.0) * 0.006 * (1.0 - abs(t - 0.5) * 2.0);

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uPixelRatio * (34.0 / max(-mv.z, 0.001));
        vColor = aColor;
        vAlpha = uOpacity * (0.35 + 0.65 * sin(aDelay * 20.0 + uTime * 3.0) * 0.5 + 0.3);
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
        gl_FragColor = vec4(vColor, a * clamp(vAlpha, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  group.add(points)

  // 玻璃壳：两个线框锥
  const shellMat = new THREE.MeshBasicMaterial({
    color: '#f5d98b',
    transparent: true,
    opacity: 0.1,
    wireframe: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const topShell = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.46, 14, 3, true), shellMat)
  topShell.position.y = 0.24
  topShell.rotation.x = Math.PI
  group.add(topShell)
  const bottomShell = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.46, 14, 3, true), shellMat)
  bottomShell.position.y = -0.24
  group.add(bottomShell)

  return {
    group,
    show() {
      group.visible = true
      mat.uniforms.uProgress.value = 0
      mat.uniforms.uOpacity.value = 0.6
    },
    hide() {
      group.visible = false
    },
    setProgress(p) {
      mat.uniforms.uProgress.value = Math.max(0, Math.min(1, p))
    },
    fadeOut() {
      group.visible = false
    },
    update(dt, t) {
      if (!group.visible) return
      mat.uniforms.uTime.value = t
      group.rotation.y = Math.sin(t * 0.6) * 0.12
    },
    dispose() {
      scene.remove(group)
      geo.dispose()
      mat.dispose()
      shellMat.dispose()
      topShell.geometry.dispose()
      bottomShell.geometry.dispose()
    },
  }
}
