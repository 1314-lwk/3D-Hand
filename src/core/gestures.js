/* ============================================================
   MediaPipe Hands（双手）
   推理节流 18fps 与渲染解耦；渲染侧对骨骼做指数插值。
   输出手势：
   - wave   挥手（掌心速度）
   - push   手掌前后（手掌尺度变化率）→ 浮雕推近/拉远
   - pinch  拇指+食指捏合（持续态）→ 漩涡吸附
   - fist   握拳（保持 220ms）→ 抓取
   - spread 双手向两侧拉开 → 引爆
   ============================================================ */

const BASE = import.meta.env.BASE_URL || './'
const MODEL_DIR = `${BASE}mediapipe/hands/`

const WAVE_SPEED = 0.68 // 归一化屏幕宽/秒（越低越灵敏）
const FIST_RATIO = 1.68 // 低于该值判定握拳（越大越容易）
const FIST_HOLD = 0.1
const PINCH_CLOSE = 0.88 // 指尖距离 / 手掌尺度（越大越容易触发）
const PINCH_OPEN = 1.25
const PUSH_RATE = 0.38 // 手掌尺度每秒增长比例
const SPREAD_GAP = 0.24
const SPREAD_RATE = 0.7

const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

function averagePoints(points, indices) {
  let x = 0
  let y = 0
  let z = 0
  for (const i of indices) {
    x += points[i].x
    y += points[i].y
    z += points[i].z || 0
  }
  const n = indices.length
  return { x: x / n, y: y / n, z: z / n }
}

/** 单手特征：掌心（已镜像）、手掌尺度、捏合比、握拳比 */
export function analyzeHand(landmarks) {
  if (!landmarks || landmarks.length < 21) return null
  const palm = averagePoints(landmarks, [0, 5, 9, 13, 17])
  const scale = Math.max(dist2(landmarks[0], landmarks[9]), 1e-4)
  const pinch = dist2(landmarks[4], landmarks[8]) / scale
  const tips = [4, 8, 12, 16, 20]
  const meanTip = tips.reduce((s, i) => s + dist2(landmarks[i], landmarks[0]), 0) / tips.length
  return {
    palm: { x: 1 - palm.x, y: palm.y, z: palm.z },
    rawPalm: palm,
    scale,
    pinchRatio: pinch,
    fistRatio: meanTip / scale,
    tip: landmarks[8],
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-mp="${src}"]`)
    if (existing) {
      if (window.Hands) return resolve()
      existing.addEventListener('load', () => resolve())
      return
    }
    const s = document.createElement('script')
    s.src = src
    s.crossOrigin = 'anonymous'
    s.async = true
    s.dataset.mp = src
    s.onload = () => resolve()
    s.onerror = () => reject(new Error(`无法加载 ${src}`))
    document.head.appendChild(s)
  })
}

export function createHandTracker({ onFrame, onGesture, onStatus }) {
  const video = document.querySelector('#input-video')
  let hands = null
  let stream = null
  let timer = 0
  let busy = false
  let running = false

  let inferFps = 0
  let inferFrames = 0
  let inferAccum = 0
  let gestureLabel = 'IDLE'
  let lastSpreadAt = 0
  let lastHandCount = 0
  let latest = []

  // 每只手的历史状态（最多 2 只）
  const track = [null, null]

  function setGesture(label) {
    if (label === gestureLabel) return
    gestureLabel = label
    onStatus?.({ gesture: gestureLabel })
  }

  async function initModel() {
    if (window.Hands) return
    const tries = [`${MODEL_DIR}hands.js`, 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js']
    for (const src of tries) {
      try {
        await loadScript(src)
        if (window.Hands) return
      } catch (err) {
        console.warn('[MediaPipe] 脚本加载失败：', src, err)
      }
    }
    throw new Error('MediaPipe Hands 脚本加载失败')
  }

  function locateFile(file) {
    try {
      return new URL(`${MODEL_DIR}${file}`, document.baseURI).href
    } catch {
      return `${MODEL_DIR}${file}`
    }
  }

  async function startCamera() {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, // 不使用麦克风
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 24, max: 30 },
      },
    })
    video.srcObject = stream
    video.playsInline = true
    video.muted = true
    await video.play()
    return video
  }

  function handleResults(results) {
    const all = results.multiHandLandmarks || []
    const list = all.slice(0, 2)
    latest = list
    const now = performance.now()

    inferFrames += 1
    const dtGlobal = 1 / 18
    inferAccum += dtGlobal
    if (inferAccum > 0.8) {
      inferFps = Math.round(inferFrames / inferAccum)
      inferFrames = 0
      inferAccum = 0
    }

    // 双手手掌间距（用于"拉开"）
    const palms = list.map((lm) => analyzeHand(lm)).filter(Boolean)
    if (palms.length === 2) {
      const gap = Math.hypot(palms[0].palm.x - palms[1].palm.x, palms[0].palm.y - palms[1].palm.y)
      const prev = lastHandCount === 2 ? track[0]?.gap : null
      const rate = prev != null ? (gap - prev) / Math.max(0.05, (now - (track[0]?.gapAt || now)) / 1000) : 0
      if (gap > SPREAD_GAP && rate > SPREAD_RATE && now - lastSpreadAt > 900) {
        onGesture?.({ type: 'spread', gap, rate })
        lastSpreadAt = now
        setGesture('SPREAD')
      }
      track[0] = { ...(track[0] || {}), gap, gapAt: now }
      lastHandCount = 2
    } else {
      lastHandCount = list.length
    }

    list.forEach((lm, i) => {
      const feat = palms[i]
      if (!feat) return
      const st = track[i] || { lastPalm: null, lastAt: 0, fistHold: 0, pinching: false, scalePrev: feat.scale, scaleAt: now, pinched: false }
      const dt = st.lastAt ? Math.min((now - st.lastAt) / 1000, 0.35) : 0
      st.lastAt = now

      // 挥手
      if (st.lastPalm && dt > 0) {
        const vx = (feat.palm.x - st.lastPalm.x) / dt
        const vy = (feat.palm.y - st.lastPalm.y) / dt
        const speed = Math.hypot(vx, vy)
        if (speed > WAVE_SPEED && now - (st.lastWaveAt || 0) > 90) {
          const len = speed || 1
          onGesture?.({ type: 'wave', hand: i, dir: { x: vx / len, y: -vy / len }, speed })
          st.lastWaveAt = now
          setGesture('WAVE')
        }

        // 手掌前后（尺度变化率）
        const rate = (feat.scale - st.scalePrev) / Math.max(feat.scalePrev, 1e-4) / dt
        if (Math.abs(rate) > PUSH_RATE && now - (st.lastPushAt || 0) > 140) {
          onGesture?.({ type: 'push', hand: i, amount: Math.max(-1, Math.min(1, rate / 2.2)) })
          st.lastPushAt = now
          setGesture(rate > 0 ? 'PUSH' : 'PULL')
        }
      }
      st.scalePrev = feat.scale
      st.lastPalm = { ...feat.palm }

      // 捏合（持续态）
      const pinching = st.pinching ? feat.pinchRatio < PINCH_OPEN : feat.pinchRatio < PINCH_CLOSE
      if (pinching !== st.pinching) {
        st.pinching = pinching
        onGesture?.({ type: 'pinch', hand: i, active: pinching, tip: feat.tip })
        setGesture(pinching ? 'PINCH' : 'OPEN')
      }

      // 握拳
      if (feat.fistRatio < FIST_RATIO) {
        st.fistHold += dt
        if (st.fistHold > FIST_HOLD && now - (st.lastFistAt || 0) > 620) {
          onGesture?.({ type: 'fist', hand: i })
          st.lastFistAt = now
          st.fistHold = 0
          setGesture('FIST')
        }
      } else {
        st.fistHold = 0
      }

      track[i] = st
    })

    // 清掉消失的那只手
    for (let i = list.length; i < 2; i++) {
      if (track[i]?.pinching) onGesture?.({ type: 'pinch', hand: i, active: false })
      track[i] = null
    }

    if (!list.length) {
      setGesture('LOST')
    } else if (gestureLabel === 'LOST') {
      setGesture('TRACKING')
    }

    onFrame?.(list, inferFps)
  }

  async function start() {
    if (running) return
    onStatus?.({ phase: 'loading' })
    await initModel()

    if (!hands) {
      hands = new window.Hands({ locateFile })
      hands.setOptions({
        maxNumHands: 2, // 双手：用于"拉开引爆"
        modelComplexity: 1,
        minDetectionConfidence: 0.6,
        minTrackingConfidence: 0.55,
        selfieMode: false,
      })
      hands.onResults(handleResults)
    }

    await startCamera()
    onStatus?.({ phase: 'ready', gesture: gestureLabel })

    running = true
    const INTERVAL = 1000 / 16
    timer = window.setInterval(() => {
      if (!running || busy || !video || video.readyState < 2) return
      busy = true
      hands
        .send({ image: video })
        .catch((err) => console.warn('[MediaPipe] send 失败', err))
        .finally(() => {
          busy = false
        })
    }, INTERVAL)
  }

  function stop() {
    running = false
    clearInterval(timer)
    timer = 0
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    if (video) video.srcObject = null
    onFrame?.([], 0)
  }

  return {
    start,
    stop,
    getHands: () => latest,
    get gesture() {
      return gestureLabel
    },
    get fps() {
      return inferFps
    },
    get running() {
      return running
    },
  }
}

/** 无摄像头兜底：鼠标快速滑动 = 挥手，长按 = 握拳 */
export function createPointerTracker({ onGesture, onStatus }) {
  let last = null
  let lastAt = 0
  let holdTimer = 0
  let cooldown = 0

  function move(e) {
    const now = performance.now()
    const dt = lastAt ? Math.max((now - lastAt) / 1000, 0.008) : 0.016
    if (last) {
      const vx = (e.clientX - last.x) / dt
      const vy = (e.clientY - last.y) / dt
      const speed = Math.hypot(vx, vy)
      if (speed > 620 && cooldown <= 0) {
        const len = speed || 1
        onGesture?.({ type: 'wave', dir: { x: vx / len, y: -vy / len }, speed: speed / 900 })
        onStatus?.({ gesture: 'WAVE' })
        cooldown = 0.18
      }
    }
    last = { x: e.clientX, y: e.clientY }
    lastAt = now
  }

  function tick() {
    if (cooldown > 0) cooldown = Math.max(0, cooldown - 1 / 60)
    requestAnimationFrame(tick)
  }

  function down(e) {
    if (e.target.closest?.('button, label, input, .popup, .dock')) return
    clearTimeout(holdTimer)
    holdTimer = window.setTimeout(() => {
      onGesture?.({ type: 'fist', hand: 0 })
      onStatus?.({ gesture: 'FIST' })
      setTimeout(() => onStatus?.({ gesture: 'IDLE' }), 600)
    }, 190)
  }

  function up() {
    clearTimeout(holdTimer)
  }

  return {
    start() {
      window.addEventListener('pointermove', move, { passive: true })
      window.addEventListener('pointerdown', down)
      window.addEventListener('pointerup', up)
      onStatus?.({ phase: 'pointer', gesture: 'IDLE' })
      requestAnimationFrame(tick)
    },
    stop() {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('pointerup', up)
    },
    getHands: () => [],
    get gesture() {
      return 'POINTER'
    },
    get fps() {
      return 0
    },
    get running() {
      return true
    },
  }
}
