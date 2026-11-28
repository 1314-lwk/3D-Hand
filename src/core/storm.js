/* ============================================================
   弹窗风暴 + 碎裂
   1) DOM 层：几十个故障艺术风格祝福弹窗，极坐标布局避开中心（蛋糕永远露出来）
   2) 每个弹窗内容画在独立 canvas 上，再拼进一张 atlas
   3) 引爆时：DOM 全部炸掉，3D 侧用 InstancedMesh 把 atlas 切成碎片飞出
   ============================================================ */
import * as THREE from 'three'
import { rand, clamp, easeOutCubic } from './utils.js'

const CELL_W = 256
const CELL_H = 176
const ATLAS_COLS = 8
const ATLAS_ROWS = 5
const MAX_POPUPS = ATLAS_COLS * ATLAS_ROWS

const DEFAULT_MESSAGES = [
  '生日快乐！愿你所愿皆成真',
  '新的一岁，继续闪闪发光',
  '愿今年所有遗憾，都是明年惊喜的铺垫',
  '祝你永远有说走就走的勇气',
  '愿你被这个世界温柔以待',
  '生日快乐，别忘了在心里许个愿',
  '岁岁平安，年年有今日',
  '愿你眼里有光，心中有海',
  '祝你吃得香、睡得饱、笑得大声',
  '愿你不负光阴，也不负自己',
  '生日快乐！今天你最大',
  '愿你喜欢的都拥有，得不到的都释怀',
  '愿你的笑容比今天更灿烂',
  '祝你前程似锦，来日方长',
  '愿所有美好，都如期而至',
  '生日快乐，愿你一直被爱包围',
  '愿你永远年轻，永远热泪盈眶',
  '祝你梦想成真，未来可期',
  '愿你每天都有小小的确幸',
  '生日快乐！继续做喜欢的事',
  '愿你的生活比滤镜更好看',
  '祝你被好运追着跑',
  '愿你熬过的夜都变成星光',
  '生日快乐，一切都会好起来',
]

const PALETTE = [
  ['#f5e6c8', '#fff6d8'],
  ['#ffd966', '#ffeec2'],
  ['#e0b872', '#f6dfae'],
  ['#ffd966', '#fff3c4'],
  ['#d4af37', '#bbf7d0'],
]

const TITLES = ['HBD_MSG', 'WISH.LOG', 'SYS.BLESS', 'CANDLE.EXE', 'MOMENT', 'GREETING', 'MEMORY.DAT', 'PARTY.EXE']

/** 简单的中文按字数换行 */
function wrapText(ctx, text, maxWidth) {
  const lines = []
  let line = ''
  for (const ch of text) {
    const test = line + ch
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = ch
    } else {
      line = test
    }
  }
  if (line) lines.push(line)
  return lines
}

function drawPopup(canvas, message, index, colors) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width
  const h = canvas.height

  ctx.clearRect(0, 0, w, h)

  // 玻璃底
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, 'rgba(18,14,34,0.94)')
  g.addColorStop(1, 'rgba(10,8,20,0.92)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)

  // 内发光描边
  ctx.strokeStyle = colors[0]
  ctx.lineWidth = 2
  ctx.globalAlpha = 0.85
  ctx.strokeRect(1, 1, w - 2, h - 2)
  ctx.globalAlpha = 1

  // 顶栏
  ctx.fillStyle = 'rgba(255,255,255,0.06)'
  ctx.fillRect(0, 0, w, 26)
  const dots = ['#ff5f57', '#febc2e', '#28c840']
  dots.forEach((c, i) => {
    ctx.beginPath()
    ctx.fillStyle = c
    ctx.globalAlpha = 0.75
    ctx.arc(14 + i * 13, 13, 3.4, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  })
  ctx.font = '10px ui-monospace, Consolas, monospace'
  ctx.fillStyle = colors[1]
  ctx.globalAlpha = 0.85
  ctx.fillText(`${TITLES[index % TITLES.length]}#${String(index + 1).padStart(2, '0')}`, 58, 17)
  ctx.globalAlpha = 1

  // 正文
  ctx.font = '600 17px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillStyle = '#f2edff'
  const lines = wrapText(ctx, message, w - 34)
  const lineH = 24
  const startY = h / 2 - ((lines.length - 1) * lineH) / 2 + 4
  lines.slice(0, 4).forEach((ln, i) => {
    ctx.fillText(ln, 17, startY + i * lineH)
  })

  // 底部署名
  ctx.font = '9px ui-monospace, Consolas, monospace'
  ctx.fillStyle = 'rgba(238,233,255,0.32)'
  ctx.fillText('// from someone who loves you', 17, h - 13)

  // 故障条
  const bars = 1 + Math.floor(Math.random() * 3)
  for (let i = 0; i < bars; i++) {
    const y = rand(30, h - 24)
    const bh = rand(2, 7)
    ctx.globalAlpha = rand(0.25, 0.6)
    ctx.fillStyle = i % 2 ? colors[0] : colors[1]
    ctx.fillRect(rand(-6, 10), y, w - rand(0, 30), bh)
    ctx.globalAlpha = 1
  }

  // 扫描线
  ctx.globalAlpha = 0.1
  ctx.fillStyle = '#000'
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1)
  ctx.globalAlpha = 1
}

/* ------------------------------------------------------------------ */

const shardVertex = /* glsl */ `
  uniform float uProgress;
  attribute vec3 aOffset;
  attribute vec2 aSize;
  attribute float aRot;
  attribute vec3 aVel;
  attribute float aSeed;
  attribute vec4 aUv;
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    float e = uProgress;
    vec3 local = vec3(position.xy * aSize, 0.0);

    float spin = aRot + e * (1.2 + aSeed * 2.6);
    float c = cos(spin);
    float s = sin(spin);
    local.xy = mat2(c, -s, s, c) * local.xy;

    vec3 p = aOffset + local;
    p += aVel * e * 1.9;
    p.y -= 0.35 * e * e;
    p.z += sin(e * 5.0 + aSeed * 6.28) * 0.22;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    vUv = mix(aUv.xy, aUv.zw, uv);
    vAlpha = 1.0 - smoothstep(0.42, 0.95, e);
  }
`

const shardFragment = /* glsl */ `
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec4 tex = texture2D(uAtlas, vUv);
    if (tex.a < 0.02) discard;
    gl_FragColor = vec4(tex.rgb * 1.08, vAlpha);
  }
`

export function createStorm({ container, camera, scene }) {
  let entries = []
  let atlasTexture = null
  let shards = null
  let shardMat = null
  let progress = 0
  let active = false

  function clearDOM(immediate = true) {
    entries.forEach((e) => {
      if (immediate) {
        e.el.remove()
      } else {
        e.el.classList.add('is-blown')
        window.setTimeout(() => e.el.remove(), 320)
      }
    })
    entries = []
    container.innerHTML = ''
  }

  function build(count = 36, messages = []) {
    clearDOM(true)
    const w = window.innerWidth
    const h = window.innerHeight
    const cx = w / 2
    const cy = h * 0.53
    const minR = Math.min(w, h) * 0.34 // 蛋糕安全区
    const maxR = Math.hypot(w, h) * 0.46

    const pool = messages.length ? messages.slice() : []
    const total = Math.min(MAX_POPUPS, count)

    for (let i = 0; i < total; i++) {
      const msg = pool.length ? pool[i % pool.length] : DEFAULT_MESSAGES[i % DEFAULT_MESSAGES.length]
      const colors = PALETTE[i % PALETTE.length]
      const isCustom = i < pool.length

      const canvas = document.createElement('canvas')
      canvas.width = CELL_W
      canvas.height = CELL_H
      drawPopup(canvas, msg, i, colors)

      const el = document.createElement('div')
      el.className = 'popup'
      el.style.setProperty('--accent', colors[0])
      el.style.zIndex = String(10 + i)

      const angle = (i / total) * Math.PI * 2 + rand(-0.16, 0.16)
      const radius = minR + Math.pow(Math.random(), 0.7) * (maxR - minR)
      const x = cx + Math.cos(angle) * radius
      const y = cy + Math.sin(angle) * radius * 0.78
      const scale = rand(0.72, 1.06)
      const rot = rand(-11, 11)

      el.style.left = `${x}px`
      el.style.top = `${y}px`
      el.style.width = `${CELL_W * scale * 0.82}px`
      el.style.height = `${CELL_H * scale * 0.82}px`
      el.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`
      el.style.animationDelay = `${(i * 0.021 + Math.random() * 0.08).toFixed(3)}s`
      el.style.setProperty('--float-dur', `${(4 + Math.random() * 3).toFixed(2)}s`)
      el.style.setProperty('--float-delay', `${(-Math.random() * 4).toFixed(2)}s`)
      el.style.setProperty('--rot', `${rot}deg`)
      if (isCustom) el.classList.add('is-custom')

      canvas.style.width = '100%'
      canvas.style.height = '100%'
      el.appendChild(canvas)
      container.appendChild(el)

      entries.push({
        el,
        canvas,
        x,
        y,
        scale,
        rot,
        colors,
      })
    }

    // 拼 atlas
    const atlasCanvas = document.createElement('canvas')
    atlasCanvas.width = CELL_W * ATLAS_COLS
    atlasCanvas.height = CELL_H * ATLAS_ROWS
    const actx = atlasCanvas.getContext('2d')
    entries.forEach((e, i) => {
      const col = i % ATLAS_COLS
      const row = Math.floor(i / ATLAS_COLS)
      actx.drawImage(e.canvas, col * CELL_W, row * CELL_H)
      e.cell = { col, row }
    })

    atlasTexture?.dispose()
    atlasTexture = new THREE.CanvasTexture(atlasCanvas)
    atlasTexture.colorSpace = THREE.SRGBColorSpace
    atlasTexture.needsUpdate = true

    active = true
    progress = 0
  }

  /** 屏幕坐标 → z 平面上的世界坐标 */
  const tmpV = new THREE.Vector3()
  function screenToWorld(px, py, z = 0.4) {
    const ndcX = (px / window.innerWidth) * 2 - 1
    const ndcY = -(py / window.innerHeight) * 2 + 1
    tmpV.set(ndcX, ndcY, 0.5).unproject(camera)
    tmpV.sub(camera.position).normalize()
    const dist = (z - camera.position.z) / tmpV.z
    return camera.position.clone().add(tmpV.multiplyScalar(dist))
  }

  function worldPerPixel(cameraObj, z = 0.4) {
    const d = Math.abs(cameraObj.position.z - z)
    const worldH = 2 * Math.tan((cameraObj.fov * Math.PI) / 360) * d
    return worldH / window.innerHeight
  }

  function explode() {
    if (!active || !entries.length) return null
    const perX = 4
    const perY = 3
    const per = perX * perY
    const total = entries.length * per
    const wpp = worldPerPixel(camera)

    const offsets = new Float32Array(total * 3)
    const sizes = new Float32Array(total * 2)
    const rots = new Float32Array(total)
    const vels = new Float32Array(total * 3)
    const seeds = new Float32Array(total)
    const uvs = new Float32Array(total * 4)

    const center = new THREE.Vector3()
    let k = 0

    entries.forEach((e, i) => {
      const world = screenToWorld(e.x, e.y)
      center.add(world)
      const cw = (CELL_W * e.scale * 0.82) / perX
      const ch = (CELL_H * e.scale * 0.82) / perY
      const u0 = e.cell.col / ATLAS_COLS
      const v1 = 1 - e.cell.row / ATLAS_ROWS
      const u1 = (e.cell.col + 1) / ATLAS_COLS
      const v0 = 1 - (e.cell.row + 1) / ATLAS_ROWS

      for (let ry = 0; ry < perY; ry++) {
        for (let rx = 0; rx < perX; rx++) {
          // 碎片在弹窗内的局部偏移（考虑旋转）
          const ox = (rx - (perX - 1) / 2) * cw * wpp * 1.02
          const oy = ((perY - 1) / 2 - ry) * ch * wpp * 1.02
          const rad = (e.rot * Math.PI) / 180
          const rx2 = ox * Math.cos(rad) - oy * Math.sin(rad)
          const ry2 = ox * Math.sin(rad) + oy * Math.cos(rad)

          offsets[k * 3] = world.x + rx2
          offsets[k * 3 + 1] = world.y + ry2
          offsets[k * 3 + 2] = world.z + rand(-0.06, 0.06)

          sizes[k * 2] = cw * wpp * 0.94
          sizes[k * 2 + 1] = ch * wpp * 0.94
          rots[k] = rad

          const vx = world.x * 0.42 + rand(-0.6, 0.6)
          const vy = world.y * 0.32 + rand(-0.2, 0.9)
          const vz = rand(-0.8, 1.1)
          vels[k * 3] = vx
          vels[k * 3 + 1] = vy
          vels[k * 3 + 2] = vz

          seeds[k] = Math.random()
          uvs[k * 4] = u0
          uvs[k * 4 + 1] = v0
          uvs[k * 4 + 2] = u1
          uvs[k * 4 + 3] = v1
          k++
        }
      }
    })

    center.multiplyScalar(1 / entries.length)

    const base = new THREE.PlaneGeometry(1, 1)
    const geo = new THREE.InstancedBufferGeometry()
    geo.index = base.index
    geo.setAttribute('position', base.attributes.position)
    geo.setAttribute('uv', base.attributes.uv)
    geo.instanceCount = total
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3))
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 2))
    geo.setAttribute('aRot', new THREE.InstancedBufferAttribute(rots, 1))
    geo.setAttribute('aVel', new THREE.InstancedBufferAttribute(vels, 3))
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1))
    geo.setAttribute('aUv', new THREE.InstancedBufferAttribute(uvs, 4))

    shardMat = new THREE.ShaderMaterial({
      uniforms: {
        uProgress: { value: 0 },
        uAtlas: { value: atlasTexture },
      },
      vertexShader: shardVertex,
      fragmentShader: shardFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    const mesh = new THREE.Mesh(geo, shardMat)
    mesh.frustumCulled = false
    mesh.renderOrder = 5
    scene.add(mesh)

    shards = { mesh, geo, count: total, center }
    progress = 0
    clearDOM(false)
    active = false
    return shards
  }

  return {
    build,
    explode,
    /** 引爆后把剩余 DOM 清干净 */
    clear() {
      clearDOM(true)
      active = false
    },
    get active() {
      return active
    },
    get shardCount() {
      return shards?.count ?? 0
    },
    get center() {
      return shards?.center ?? null
    },
    update(dt) {
      if (!shards) return
      progress = Math.min(1, progress + dt / 1.5)
      shardMat.uniforms.uProgress.value = progress
      if (progress >= 1) {
        scene.remove(shards.mesh)
        shards.geo.dispose()
        shardMat.dispose()
        shards = null
        shardMat = null
      }
    },
    dispose() {
      clearDOM(true)
      atlasTexture?.dispose()
      if (shards) {
        scene.remove(shards.mesh)
        shards.geo.dispose()
        shardMat?.dispose()
        shards = null
      }
    },
  }
}
