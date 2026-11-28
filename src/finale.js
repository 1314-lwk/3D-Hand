/* ============================================================
   终章：弹窗炸裂 → 高亮粒子字 + 烟花
   - 文字用 canvas 采样成粒子（单次 draw call，不做像素级照片粒子化）
   - 每颗粒子从随机空域飞向字形，"到达"后轻微呼吸
   - 烟花是纯 GPU 弹道（shader 里算），CPU 零开销
   ============================================================ */

import * as THREE from 'three'

const DPR = Math.min(window.devicePixelRatio || 1, 2)

/* ---------------- 着色器 ---------------- */

const TEXT_VERT = /* glsl */ `
  attribute vec3 aFrom;
  attribute vec3 aColor;
  attribute float aSeed;
  uniform float uProgress;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // 每颗粒子错开出发，整体像被一阵风吸成字形
    float delay = aSeed * 0.34;
    float t = clamp((uProgress - delay) / max(0.001, 1.0 - 0.34), 0.0, 1.0);
    t = t * t * (3.0 - 2.0 * t);

    vec3 p = mix(aFrom, position, t);
    // 飞行途中带一点弧线，不要走直线
    float arc = sin(t * 3.1415) * (0.6 + aSeed * 1.4);
    p.x += arc * (aSeed - 0.5) * 2.0;
    p.y += arc * (0.5 - aSeed) * 1.2;

    // 到位后轻微呼吸，字不会"死"
    p.z += sin(uTime * 1.7 + aSeed * 40.0) * 0.16 * t;
    p.y += sin(uTime * 1.1 + aSeed * 26.0) * 0.05 * t;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (0.55 + aSeed * 1.1) * uPixelRatio * (150.0 / max(-mv.z, 0.001)) * (0.35 + 0.65 * t);
    vColor = aColor * 1.6 + vec3(0.12); // 补一点亮度，但不至于全白
    vAlpha = (0.08 + 0.5 * t) * (0.7 + 0.3 * sin(uTime * 2.6 + aSeed * 50.0));
  }
`

const TEXT_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 1.6);
    gl_FragColor = vec4(vColor, a * vAlpha);
  }
`

const FIRE_VERT = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec3 aDir;
  attribute float aSpeed;
  attribute float aDelay;
  attribute float aSeed;
  attribute vec3 aColor;
  attribute float aTrail;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying float vSeed;
  varying vec3 vColor;

  void main() {
    float period = 4.8;
    float lt = mod(uTime - aDelay, period);
    float life = 1.55; // 一波炸开→迅速熄灭，中间留黑，才有一发一发的节奏
    float k = clamp(lt / life, 0.0, 1.0);

    // 弹道：初速 + 重力，末段减速（空气阻力）
    float travel = aSpeed * lt * (1.0 - 0.42 * k);
    vec3 p = aOrigin + aDir * travel;
    p.y -= 4.2 * lt * lt;
    p.x += sin(lt * 3.0 + aSeed * 20.0) * 0.3;
    // 拖尾：沿着飞行反方向再退一段，越拖越弱 —— 一点拖出"一条线"，才有速度感
    p -= aDir * aTrail * (2.6 + aSeed * 1.8);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (1.7 + aSeed * 2.3) * uPixelRatio * (130.0 / max(-mv.z, 0.001));
    vAlpha = pow(1.0 - k, 1.15) * smoothstep(0.0, 0.04, lt) * mix(1.0, 0.42, aTrail);
    vSeed = aSeed;
    vColor = aColor * 2.7 + vec3(0.16); // 提亮：叠加混合下才顶得住 bloom 门槛
  }
`

const FLASH_VERT = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec3 aColor;
  attribute float aDelay;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    float period = 5.2;
    float lt = mod(uTime - aDelay, period);
    float k = clamp(lt / 0.3, 0.0, 1.0);
    vec4 mv = viewMatrix * vec4(aOrigin, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (9.0 + 30.0 * k) * uPixelRatio * (130.0 / max(-mv.z, 0.001));
    vAlpha = pow(1.0 - k, 1.6) * 1.0;
    vColor = aColor;
  }
`

const FLASH_FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 3.4);
    gl_FragColor = vec4(vColor, a * vAlpha);
  }
`

const FIRE_FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    // 核心更硬、外圈更柔：粒子越小越要靠"硬核"才像火星，否则是一团雾
    float a = pow(smoothstep(0.5, 0.0, d), 2.6);
    gl_FragColor = vec4(vColor, a * vAlpha);
  }
`

/* ---------------- 文字采样 ---------------- */

/** 把一段文字画到离屏 canvas，按网格采样成粒子坐标 */
function sampleText(text, maxWidthPx) {
  const lines = String(text || '生日快乐')
    .split(/[，,、\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!lines.length) lines.push('生日快乐')

  const pad = 30
  const fs = 150
  const cv = document.createElement('canvas')
  const c = cv.getContext('2d')
  c.font = `700 ${fs}px "Songti SC", "Noto Sans SC", "Microsoft YaHei", serif`

  const widths = lines.map((l) => c.measureText(l).width)
  const textW = Math.max(...widths)
  const lineH = fs * 1.16
  const cw = Math.min(maxWidthPx, Math.ceil(textW + pad * 2))
  const ch = Math.ceil(lineH * lines.length + pad * 2)

  cv.width = cw
  cv.height = ch
  c.font = `700 ${fs}px "Songti SC", "Noto Sans SC", "Microsoft YaHei", serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = '#fff'
  lines.forEach((l, i) => {
    c.fillText(l, cw / 2, pad + lineH * (i + 0.5))
  })

  const data = c.getImageData(0, 0, cw, ch).data
  const step = 2 // 必须是整数：小数步长会让 y*cw+x 变成非整数下标，采样直接失效
  const pts = []
  for (let y = 0; y < ch; y += step) {
    for (let x = 0; x < cw; x += step) {
      if (data[(y * cw + x) * 4 + 3] > 140) {
        pts.push({ x: (x - cw / 2) / cw, y: (ch / 2 - y) / cw }) // 归一化，稍后乘世界宽度
      }
    }
  }
  return { pts, aspect: cw / ch, width: cw }
}

/* ---------------- 主体 ---------------- */

export function createFinale({ scene, camera }) {
  const group = new THREE.Group()
  group.visible = false
  scene.add(group)

  let textPoints = null
  let textUniforms = null
  let firePoints = null
  let flashPoints = null
  let fireUniforms = null
  let playing = false
  let progress = 0
  let time = 0

  /* --- 烟花：一次性建好，靠 uTime 循环 --- */
  function buildFireworks() {
    const shells = 16
    const per = 180
    const total = shells * per * 2 // 每个火星多一个拖尾点
    const origin = new Float32Array(total * 3)
    const dir = new Float32Array(total * 3)
    const speed = new Float32Array(total)
    const delay = new Float32Array(total)
    const seed = new Float32Array(total)
    const trail = new Float32Array(total)
    const color = new Float32Array(total * 3)
    const shellPos = []
    const shellCol = []
    const shellDelay = []
    const SHELL_COLORS = ['#ffd966', '#22e6ff', '#ff3ab4', '#b48bff', '#7dffd4', '#ff8a5c']

    for (let s = 0; s < shells; s++) {
      // 放在蛋糕与粒子字之间（z 2~-6）：够大够亮，又不会糊成一片光斑
      // z 13~18：蛋糕最前约 z=11、粒子字在 z=20，这里正好夹在中间，不会被蛋糕挡住
      const ox = (Math.random() - 0.5) * 36
      const oy = 8 + Math.random() * 8
      const oz = 13 + Math.random() * 5
      const base = s * per * 2
      // 一个壳只用一种颜色，才像真烟花（混色会变成彩色浮尘）
      const hex = SHELL_COLORS[s % SHELL_COLORS.length]
      const cr = parseInt(hex.slice(1, 3), 16) / 255
      const cg = parseInt(hex.slice(3, 5), 16) / 255
      const cb = parseInt(hex.slice(5, 7), 16) / 255
      shellPos.push([ox, oy, oz])
      shellCol.push([cr, cg, cb])
      shellDelay.push(s * 0.34)
      for (let i = 0; i < per; i++) {
        // 同一个方向生成两颗：本体 + 拖尾
        const u = Math.random() * 2 - 1
        const th = Math.random() * Math.PI * 2
        const r = Math.sqrt(1 - u * u)
        const sp = 8.5 + Math.random() * 9.5
        const sd = Math.random()
        for (let t = 0; t < 2; t++) {
          const idx = base + t * per + i
          origin[idx * 3] = ox
          origin[idx * 3 + 1] = oy
          origin[idx * 3 + 2] = oz
          dir[idx * 3] = r * Math.cos(th)
          dir[idx * 3 + 1] = u
          dir[idx * 3 + 2] = r * Math.sin(th) * 0.6
          speed[idx] = sp
          delay[idx] = s * 0.52 + Math.random() * 0.06
          seed[idx] = sd
          trail[idx] = t
          color[idx * 3] = cr
          color[idx * 3 + 1] = cg
          color[idx * 3 + 2] = cb
        }
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3)) // 未用，占位
    geo.setAttribute('aOrigin', new THREE.BufferAttribute(origin, 3))
    geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3))
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1))
    geo.setAttribute('aDelay', new THREE.BufferAttribute(delay, 1))
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    geo.setAttribute('aTrail', new THREE.BufferAttribute(trail, 1))
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 15), 110)

    fireUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: DPR },
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: fireUniforms,
      vertexShader: FIRE_VERT,
      fragmentShader: FIRE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    firePoints = new THREE.Points(geo, mat)
    firePoints.frustumCulled = false
    firePoints.visible = false
    group.add(firePoints)

    // 每个壳中心的一次闪光，让"炸开"这一下看得见
    const fp = new Float32Array(shellPos.length * 3)
    const fc = new Float32Array(shellPos.length * 3)
    const fd = new Float32Array(shellPos.length)
    shellPos.forEach((q, i) => {
      fp[i * 3] = q[0]
      fp[i * 3 + 1] = q[1]
      fp[i * 3 + 2] = q[2]
      fc[i * 3] = shellCol[i][0] * 1.8
      fc[i * 3 + 1] = shellCol[i][1] * 1.8
      fc[i * 3 + 2] = shellCol[i][2] * 1.8
      fd[i] = shellDelay[i]
    })
    const fgeo = new THREE.BufferGeometry()
    fgeo.setAttribute('position', new THREE.BufferAttribute(fp, 3))
    fgeo.setAttribute('aOrigin', new THREE.BufferAttribute(fp, 3))
    fgeo.setAttribute('aColor', new THREE.BufferAttribute(fc, 3))
    fgeo.setAttribute('aDelay', new THREE.BufferAttribute(fd, 1))
    fgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 10, 15), 120)
    const fmat = new THREE.ShaderMaterial({
      uniforms: fireUniforms,
      vertexShader: FLASH_VERT,
      fragmentShader: FLASH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    flashPoints = new THREE.Points(fgeo, fmat)
    flashPoints.frustumCulled = false
    flashPoints.visible = false
    group.add(flashPoints)
  }

  /* --- 粒子字 --- */
  function buildText(text) {
    if (textPoints) {
      group.remove(textPoints)
      textPoints.geometry.dispose()
      textPoints.material.dispose()
      textPoints = null
    }

    const { pts } = sampleText(text, 1400)
    if (!pts.length) return 0

    // 世界尺寸：放到蛋糕前面（z=20，蛋糕最前约 10.6），按可见宽度自适应
    const Z = 20
    const dist = Math.max(8, camera.position.z - Z)
    const viewH = 2 * Math.tan((camera.fov * Math.PI) / 360) * dist
    const viewW = viewH * camera.aspect
    const worldW = Math.min(viewW * 0.56, 30)

    const n = pts.length
    const target = new Float32Array(n * 3)
    const from = new Float32Array(n * 3)
    const color = new Float32Array(n * 3)
    const seed = new Float32Array(n)

    const cA = new THREE.Color('#22e6ff')
    const cB = new THREE.Color('#ff3ab4')
    const cC = new THREE.Color('#ffd966')
    const tmp = new THREE.Color()

    for (let i = 0; i < n; i++) {
      const p = pts[i]
      const x = p.x * worldW
      const y = p.y * worldW + 6.2 // 抬到蛋糕顶沿之上，避免白色奶油圈横穿第二行
      target[i * 3] = x
      target[i * 3 + 1] = y
      target[i * 3 + 2] = Z + (Math.random() - 0.5) * 0.6

      // 起点：球壳上随机，偏镜头一侧，像从弹窗位置被吸过来
      const r = 16 + Math.random() * 16
      const u = Math.random() * 2 - 1
      const th = Math.random() * Math.PI * 2
      const rr = Math.sqrt(1 - u * u)
      from[i * 3] = rr * Math.cos(th) * r
      from[i * 3 + 1] = u * r * 0.7 + 4
      from[i * 3 + 2] = rr * Math.sin(th) * r * 0.7 + 8

      // 颜色：横向渐变（青 → 品红 → 金），再加一点随机亮度
      const k = (p.x + 0.5) % 1
      if (k < 0.5) tmp.copy(cA).lerp(cB, k * 2)
      else tmp.copy(cB).lerp(cC, (k - 0.5) * 2)
      const boost = 0.6 + Math.random() * 0.3
      color[i * 3] = tmp.r * boost
      color[i * 3 + 1] = tmp.g * boost
      color[i * 3 + 2] = tmp.b * boost

      seed[i] = Math.random()
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(target, 3))
    geo.setAttribute('aFrom', new THREE.BufferAttribute(from, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3))
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 20), 60)

    textUniforms = {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: DPR },
      uSize: { value: 1.05 },
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: textUniforms,
      vertexShader: TEXT_VERT,
      fragmentShader: TEXT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    textPoints = new THREE.Points(geo, mat)
    textPoints.frustumCulled = false
    group.add(textPoints)
    return n
  }

  buildFireworks()

  return {
    /** 播放：粒子字 + 烟花 */
    play(text) {
      const n = buildText(text)
      if (!n) return 0
      group.visible = true
      playing = true
      progress = 0
      time = 0
      if (firePoints) firePoints.visible = true
      if (flashPoints) flashPoints.visible = true
      return n
    },
    update(dt, t) {
      if (!playing) return
      time = t
      progress = Math.min(1, progress + dt / 1.9)
      if (textUniforms) {
        textUniforms.uProgress.value = progress
        textUniforms.uTime.value = t
      }
      if (fireUniforms) fireUniforms.uTime.value = t
    },
    stop() {
      playing = false
      group.visible = false
    },
    get playing() {
      return playing
    },
    get count() {
      return textPoints ? textPoints.geometry.attributes.position.count : 0
    },
  }
}
