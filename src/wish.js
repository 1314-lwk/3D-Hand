/* ============================================================
   许愿倒计时：翻转卡牌
   - 只负责 DOM，不碰 three（相机由 cake-main 控制）
   - start(seconds, onEnd) / stop() / isDone
   ============================================================ */

const CSS = `
#wish-layer {
  position: fixed;
  left: 50%;
  bottom: 5vh;
  /* 中下方：卡片大，放正中会挡住蛋糕，压到下方留出蛋糕 */
  transform: translate(-50%, 30px);
  z-index: 8;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.45s ease, transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
  font-family: ui-monospace, 'PingFang SC', monospace;
}
#wish-layer.on { opacity: 1; transform: translate(-50%, 0); }

#wish-layer .wish-label {
  font-size: 11.5px;
  letter-spacing: 0.3em;
  color: rgba(34, 230, 255, 0.82);
  text-shadow: 0 0 10px rgba(34, 230, 255, 0.55);
  transition: color 0.3s ease;
}
#wish-layer.done .wish-label {
  color: rgba(255, 217, 102, 0.9);
  text-shadow: 0 0 14px rgba(255, 217, 102, 0.6);
  animation: wishBreath 1.8s ease-in-out infinite;
}
@keyframes wishBreath {
  0%, 100% { opacity: 0.72; }
  50% { opacity: 1; }
}

/* 翻转卡牌 */
#wish-layer .wish-flip {
  position: relative;
  width: 208px;
  height: 122px;
  perspective: 700px;
  filter: drop-shadow(0 18px 44px rgba(0, 0, 0, 0.62));
}
#wish-layer .wish-inner {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 0.55s cubic-bezier(0.55, 0, 0.3, 1);
}
#wish-layer .wish-inner.flip { transform: rotateX(180deg); }
#wish-layer .wish-inner.no-anim { transition: none; }

#wish-layer .wish-face {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border-radius: 14px;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
  font-family: ui-monospace, 'SF Mono', Menlo, monospace;
  font-size: 62px;
  font-weight: 600;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  color: #eaf9ff;
  background:
    linear-gradient(160deg, rgba(10, 24, 34, 0.96), rgba(4, 10, 16, 0.96));
  border: 1px solid rgba(34, 230, 255, 0.42);
  box-shadow:
    inset 0 0 40px rgba(34, 230, 255, 0.14),
    0 0 26px -8px rgba(34, 230, 255, 0.7);
  text-shadow: 0 0 14px rgba(34, 230, 255, 0.75), 0 0 40px rgba(255, 58, 180, 0.35);
}
/* 中缝，像翻页钟 */
#wish-layer .wish-face::after {
  content: "";
  position: absolute;
  left: 8px;
  right: 8px;
  top: 50%;
  height: 1px;
  background: rgba(4, 10, 16, 0.9);
  box-shadow: 0 1px 0 rgba(34, 230, 255, 0.16);
}
#wish-layer .wish-face.back { transform: rotateX(180deg); }

/* 完成态：卡牌转成金框 */
#wish-layer.done .wish-face {
  color: #fff3cf;
  border-color: rgba(255, 217, 102, 0.55);
  box-shadow:
    inset 0 0 40px rgba(255, 217, 102, 0.16),
    0 0 30px -8px rgba(255, 217, 102, 0.72);
  text-shadow: 0 0 16px rgba(255, 217, 102, 0.8);
}

#wish-layer .wish-sub {
  font-size: 10.5px;
  letter-spacing: 0.22em;
  color: rgba(214, 232, 244, 0.5);
  max-width: 176px;
  line-height: 1.7;
  text-align: center;
}

/* 窄屏：卡牌缩小、回到正中偏下 */
@media (max-width: 860px) {
  #wish-layer { bottom: 4vh; transform: translate(-50%, 20px); }
  #wish-layer.on { transform: translate(-50%, 0); }
  #wish-layer .wish-flip { width: 164px; height: 96px; }
  #wish-layer .wish-face { font-size: 46px; }
}
`

let injected = false

export function createWish() {
  let root = null
  let inner = null
  let front = null
  let back = null
  let labelEl = null
  let subEl = null
  let timer = 0
  let flipTimers = []
  let running = false
  let left = 0
  let onEnd = null

  function ensure() {
    if (!injected) {
      const st = document.createElement('style')
      st.id = 'wish-style'
      st.textContent = CSS
      document.head.appendChild(st)
      injected = true
    }
    if (root) return
    root = document.createElement('div')
    root.id = 'wish-layer'
    root.innerHTML = `
      <div class="wish-label">双手合十 · 默念心愿</div>
      <div class="wish-flip">
        <div class="wish-inner">
          <div class="wish-face front">00:10</div>
          <div class="wish-face back">00:09</div>
        </div>
      </div>
      <div class="wish-sub">倒计时结束后，双手慢慢分开</div>
    `
    document.body.appendChild(root)
    inner = root.querySelector('.wish-inner')
    front = root.querySelector('.wish-face.front')
    back = root.querySelector('.wish-face.back')
    labelEl = root.querySelector('.wish-label')
    subEl = root.querySelector('.wish-sub')
  }

  const pad = (n) => String(Math.max(0, n)).padStart(2, '0')
  /** 00:10 这种翻页钟格式 */
  const clock = (n) => {
    const v = Math.max(0, Math.round(n))
    return `00:${pad(v)}`
  }

  function clearTimers() {
    clearInterval(timer)
    timer = 0
    for (const id of flipTimers) clearTimeout(id)
    flipTimers = []
  }

  function commit(a, b) {
    front.textContent = clock(a)
    back.textContent = clock(b)
    // 关掉过渡跳回正面，再开回来，为下一次翻转做准备
    inner.classList.add('no-anim')
    inner.classList.remove('flip')
    requestAnimationFrame(() => requestAnimationFrame(() => inner.classList.remove('no-anim')))
  }

  function step() {
    if (!running) return
    inner.classList.add('flip')
    const id = setTimeout(() => {
      left -= 1
      if (left <= 0) {
        running = false
        clearInterval(timer)
        timer = 0
        front.textContent = '00:00'
        inner.classList.add('no-anim')
        inner.classList.remove('flip')
        root.classList.add('done')
        labelEl.textContent = '愿望已收到'
        subEl.textContent = '慢慢分开双手，吹灭蜡烛'
        onEnd?.()
        return
      }
      commit(left, left - 1)
    }, 560)
    flipTimers.push(id)
  }

  return {
    /** 开始倒计时；seconds 秒后回调 onDone */
    start(seconds = 10, onDone = null) {
      ensure()
      clearTimers()
      left = Math.max(1, Math.round(seconds))
      onEnd = onDone
      running = true
      root.classList.remove('done')
      root.classList.add('on')
      labelEl.textContent = '双手合十 · 默念心愿'
      subEl.textContent = '倒计时结束后，双手慢慢分开'
      commit(left, left - 1)
      timer = setInterval(step, 1000)
    },
    stop() {
      running = false
      clearTimers()
      if (root) {
        root.classList.remove('on', 'done')
      }
      onEnd = null
    },
    /** 提前结束倒计时（调试/键盘用） */
    finishNow() {
      if (!running) return
      left = 1
      step()
    },
    get running() {
      return running
    },
  }
}
