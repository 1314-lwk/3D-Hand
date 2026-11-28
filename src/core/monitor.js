/* ============================================================
   监控窗口：左上角赛博朋克摄像头画面 + 2D 骨架叠加
   独立 canvas，不动 WebGL 主线程
   ============================================================ */
import { HAND_CONNECTIONS } from './handRig.js'

export function createMonitor({ canvas, logEl, fpsEl }) {
  const ctx = canvas.getContext('2d')
  const W = canvas.width
  const H = canvas.height

  let logTimer = 0
  let lastLog = ''

  const TIPS = new Set([4, 8, 12, 16, 20])

  function pushLog(text) {
    if (text === lastLog) return
    lastLog = text
    if (logEl) logEl.textContent = text
  }

  /** 把 video 按 cover 方式画满 canvas（镜像，符合照镜子直觉） */
  function drawVideo(video) {
    const vw = video.videoWidth || 640
    const vh = video.videoHeight || 480
    const scale = Math.max(W / vw, H / vh)
    const dw = vw * scale
    const dh = vh * scale
    const dx = (W - dw) / 2
    const dy = (H - dh) / 2

    ctx.save()
    ctx.translate(W, 0)
    ctx.scale(-1, 1) // 镜像
    ctx.drawImage(video, dx, dy, dw, dh)
    ctx.restore()

    // 冷色调分级
    ctx.save()
    ctx.globalCompositeOperation = 'overlay'
    ctx.fillStyle = 'rgba(6, 30, 60, 0.55)'
    ctx.fillRect(0, 0, W, H)
    ctx.restore()
  }

  function drawSkeleton(landmarks) {
    if (!landmarks) return

    // 骨架连线
    ctx.save()
    ctx.lineCap = 'round'
    ctx.shadowColor = 'rgba(34, 211, 238, 0.9)'
    ctx.shadowBlur = 6
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.92)'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = landmarks[a]
      const pb = landmarks[b]
      ctx.moveTo((1 - pa.x) * W, pa.y * H)
      ctx.lineTo((1 - pb.x) * W, pb.y * H)
    }
    ctx.stroke()
    ctx.restore()

    // 关节
    for (let i = 0; i < landmarks.length; i++) {
      const p = landmarks[i]
      const x = (1 - p.x) * W
      const y = p.y * H
      const tip = TIPS.has(i)
      ctx.save()
      ctx.shadowColor = tip ? 'rgba(244, 114, 182, 0.9)' : 'rgba(255, 255, 255, 0.8)'
      ctx.shadowBlur = tip ? 8 : 5
      ctx.fillStyle = tip ? 'rgba(251, 207, 232, 0.95)' : 'rgba(240, 253, 255, 0.9)'
      ctx.beginPath()
      ctx.arc(x, y, tip ? 2.6 : 1.9, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }

    // 掌心十字准星
    const palm = landmarks[9]
    const px = (1 - palm.x) * W
    const py = palm.y * H
    ctx.save()
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.75)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(px, py, 9, 0, Math.PI * 2)
    ctx.moveTo(px - 14, py)
    ctx.lineTo(px - 10, py)
    ctx.moveTo(px + 10, py)
    ctx.lineTo(px + 14, py)
    ctx.moveTo(px, py - 14)
    ctx.lineTo(px, py - 10)
    ctx.moveTo(px, py + 10)
    ctx.lineTo(px, py + 14)
    ctx.stroke()
    ctx.restore()
  }

  function drawHudText(text) {
    ctx.save()
    ctx.font = '9px ui-monospace, Consolas, monospace'
    ctx.textBaseline = 'top'
    ctx.fillStyle = 'rgba(34, 211, 238, 0.85)'
    ctx.fillText(text, 10, 10)
    ctx.restore()
  }

  function drawIdle() {
    ctx.save()
    ctx.fillStyle = '#06040f'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.12)'
    ctx.lineWidth = 1
    for (let x = 0; x < W; x += 18) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, H)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgba(167, 139, 250, 0.75)'
    ctx.font = '11px ui-monospace, Consolas, monospace'
    ctx.textAlign = 'center'
    ctx.fillText('NO SIGNAL', W / 2, H / 2 - 4)
    ctx.fillStyle = 'rgba(238, 233, 255, 0.32)'
    ctx.font = '9px ui-monospace, Consolas, monospace'
    ctx.fillText('POINTER MODE', W / 2, H / 2 + 12)
    ctx.restore()
  }

  return {
    /**
     * @param {HTMLVideoElement|null} video
     * @param {Array|null} landmarks 归一化 21 点
     * @param {{gesture?:string, fps?:number, active?:boolean}} opts
     */
    draw(video, landmarks, opts = {}) {
      if (video && video.readyState >= 2) {
        drawVideo(video)
      } else {
        drawIdle()
      }

      if (landmarks) drawSkeleton(landmarks)

      const gesture = (opts.gesture || 'IDLE').toUpperCase()
      drawHudText(`TRK ${landmarks ? 21 : 0}  ${gesture}`)

      if (opts.fps != null && fpsEl) fpsEl.textContent = `${opts.fps} FPS`

      // 日志节流，避免每帧写 DOM
      logTimer += 1
      if (logTimer % 30 === 0) {
        if (!video) pushLog('> POINTER MODE · 无摄像头')
        else if (landmarks) pushLog(`> LOCK_21PT · ${gesture}`)
        else pushLog('> SEARCHING HAND…')
      }
    },
    pushLog,
    drawIdle,
  }
}
