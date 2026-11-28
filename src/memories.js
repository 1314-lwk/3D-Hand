/* ============================================================
   回忆篇章：事件驱动的前置播放器
   - 数据来自 /memories.json（用户自定义事件）
   - 时长弹性：由每个事件的照片张数、文案长度、元素决定，可 hold 覆盖
   - 纯文字事件（没有照片）也支持
   - 可跳过（按钮 / 空格 / Esc / 点击）
   ============================================================ */

const STYLE = `
#memory-stage {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: #02040a;
  overflow: hidden;
  opacity: 1;
  transition: opacity 0.8s ease;
}
#memory-stage.out { opacity: 0; pointer-events: none; }

#memory-stage::before {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(34, 230, 255, 0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(34, 230, 255, 0.05) 1px, transparent 1px);
  background-size: 72px 72px, 72px 72px;
  mask-image: radial-gradient(circle at 50% 45%, #000 10%, transparent 78%);
  -webkit-mask-image: radial-gradient(circle at 50% 45%, #000 10%, transparent 78%);
  animation: memGrid 24s linear infinite;
}
@keyframes memGrid {
  0% { background-position: 0 0, 0 0; }
  100% { background-position: 0 72px, 72px 0; }
}

.mem-scan {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.035) 0 1px, transparent 1px 3px);
  mix-blend-mode: screen;
  opacity: 0.5;
}

.mem-card {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 54px;
  padding: 0 clamp(28px, 7vw, 140px);
  transition:
    opacity 0.42s ease,
    transform 0.44s cubic-bezier(0.6, 0, 0.2, 1),
    filter 0.42s ease,
    clip-path 0.46s cubic-bezier(0.6, 0, 0.2, 1);
}
.mem-card.in { animation: memIn 0.5s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes memIn {
  from { opacity: 0; transform: translateY(18px) scale(1.01); filter: blur(8px); }
  to { opacity: 1; transform: none; filter: none; }
}

/* ---- 四种事件转场（data-tr 由 JS 按序号轮换） ---- */
/* 0 故障撕裂：横向错切 + 竖向收拢 */
.mem-card[data-tr="0"].out {
  opacity: 0;
  transform: translateX(-30px) skewX(-5deg) scale(0.99);
  filter: blur(3px);
  clip-path: inset(42% 0 42% 0);
}
.mem-card[data-tr="0"].in { animation: memInTear 0.62s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes memInTear {
  0% { opacity: 0; clip-path: inset(46% 0 46% 0); transform: scale(1.015) skewX(7deg); filter: blur(4px); }
  55% { opacity: 1; clip-path: inset(0 0 0 0); transform: scale(1) skewX(-1.5deg); filter: blur(0); }
  100% { opacity: 1; clip-path: inset(0 0 0 0); transform: none; }
}

/* 1 光圈收束：以画面中心圆形缩放 */
.mem-card[data-tr="1"] { clip-path: circle(150% at 50% 50%); }
.mem-card[data-tr="1"].out { opacity: 0; clip-path: circle(0% at 50% 50%); transform: scale(1.06); }
.mem-card[data-tr="1"].in { animation: memInIris 0.68s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes memInIris {
  0% { opacity: 0; clip-path: circle(0% at 50% 50%); transform: scale(1.08); }
  100% { opacity: 1; clip-path: circle(150% at 50% 50%); transform: none; }
}

/* 2 横向推入：像翻页一样把上一段推走 */
.mem-card[data-tr="2"].out { opacity: 0; transform: translateX(-10%); filter: none; }
.mem-card[data-tr="2"].in { animation: memInPush 0.6s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes memInPush {
  0% { opacity: 0; transform: translateX(10%); }
  100% { opacity: 1; transform: none; }
}

/* 3 深度淡出：缩放 + 强模糊 */
.mem-card[data-tr="3"].out { opacity: 0; transform: translateY(-10px) scale(1.05); filter: blur(16px); }
.mem-card[data-tr="3"].in { animation: memInBlur 0.72s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes memInBlur {
  0% { opacity: 0; transform: scale(1.07); filter: blur(16px); }
  60% { opacity: 1; filter: blur(2px); }
  100% { opacity: 1; transform: none; filter: none; }
}

/* ---- 照片区 ---- */
.mem-photos {
  position: relative;
  width: min(46vw, 620px);
  aspect-ratio: 4 / 3;
  flex: 0 0 auto;
  border-radius: 4px;
  overflow: hidden;
  background: rgba(8, 16, 24, 0.6);
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(34, 230, 255, 0.28);
}
.mem-photos::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(180deg, rgba(2, 8, 14, 0.1), rgba(2, 8, 14, 0.55));
}
.mem-photo {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 0.7s ease;
  transform: scale(1.02);
}
.mem-photo.on {
  opacity: 1;
  animation: memKen 9s ease-out forwards;
}
@keyframes memKen {
  from { transform: scale(1.02); }
  to { transform: scale(1.1); }
}

/* 纯文字事件的全息框 */
.mem-photos.blank { background: rgba(3, 10, 16, 0.75); }
.mem-blank {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.mem-blank-year {
  font-family: 'Cinzel', serif;
  font-size: clamp(46px, 6vw, 82px);
  letter-spacing: 0.16em;
  color: rgba(34, 230, 255, 0.5);
  text-shadow: 0 0 24px rgba(34, 230, 255, 0.55);
}
.mem-blank-hint {
  font-family: ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.3em;
  color: rgba(180, 210, 230, 0.42);
}
.mem-corner {
  position: absolute;
  width: 20px;
  height: 20px;
  border: 1.5px solid rgba(34, 230, 255, 0.6);
}
.mem-corner.tl { left: 12px; top: 12px; border-right: 0; border-bottom: 0; }
.mem-corner.tr { right: 12px; top: 12px; border-left: 0; border-bottom: 0; }
.mem-corner.bl { left: 12px; bottom: 12px; border-right: 0; border-top: 0; }
.mem-corner.br { right: 12px; bottom: 12px; border-left: 0; border-top: 0; }

/* ---- 文字区 ---- */
.mem-side {
  flex: 0 1 480px;
  min-width: 0;
}
.mem-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-family: ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.28em;
  color: rgba(125, 255, 212, 0.72);
  margin-bottom: 16px;
}
.mem-meta .idx { color: rgba(34, 230, 255, 0.9); }
.mem-meta .line {
  flex: 0 0 26px;
  height: 1px;
  background: linear-gradient(90deg, rgba(34, 230, 255, 0.7), transparent);
}
.mem-title {
  margin: 0 0 14px;
  font-family: 'Cinzel', 'Noto Serif SC', 'Songti SC', serif;
  font-weight: 500;
  font-size: clamp(28px, 3.6vw, 46px);
  letter-spacing: 0.06em;
  color: #eaf7ff;
  text-shadow: 0 0 16px rgba(34, 230, 255, 0.35), 0 0 60px rgba(255, 58, 180, 0.18);
  min-height: 1.2em;
}
.mem-caption {
  margin: 0 0 20px;
  font-size: clamp(17px, 1.9vw, 23px);
  line-height: 1.95;
  letter-spacing: 0.05em;
  color: rgba(214, 232, 244, 0.82);
  min-height: 3.4em;
}
.mem-caption .caret {
  display: inline-block;
  width: 8px;
  height: 1.05em;
  margin-left: 3px;
  vertical-align: -0.16em;
  background: #22e6ff;
  box-shadow: 0 0 12px #22e6ff;
  animation: memCaret 0.9s steps(1, end) infinite;
}
@keyframes memCaret { 0%, 50% { opacity: 1; } 50.01%, 100% { opacity: 0; } }

.mem-elems {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.mem-elem {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 4px;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgba(226, 242, 252, 0.9);
  background: rgba(10, 26, 36, 0.7);
  border: 1px solid rgba(34, 230, 255, 0.28);
  box-shadow: inset 0 0 12px rgba(34, 230, 255, 0.08);
  animation: elemIn 0.42s cubic-bezier(0.16, 1, 0.3, 1) backwards;
}
.mem-elem.quote {
  flex-basis: 100%;
  border-color: rgba(255, 58, 180, 0.35);
  color: #ffd9ec;
  font-style: italic;
}
@keyframes elemIn {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}

/* ---- 底部：时间轴与跳过 ---- */
.mem-foot {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 0 clamp(28px, 7vw, 140px) 26px;
  display: flex;
  align-items: center;
  gap: 18px;
}
.mem-dots { display: flex; gap: 8px; flex: 1; }
.mem-dot {
  width: 34px;
  height: 2px;
  border-radius: 2px;
  background: rgba(226, 242, 252, 0.14);
  overflow: hidden;
}
.mem-dot span {
  display: block;
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #22e6ff, #7dffd4);
  box-shadow: 0 0 10px rgba(34, 230, 255, 0.8);
}
.mem-skip {
  flex: 0 0 auto;
  padding: 8px 18px;
  border-radius: 999px;
  font-family: ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.16em;
  color: rgba(226, 242, 252, 0.75);
  background: rgba(8, 20, 28, 0.7);
  border: 1px solid rgba(34, 230, 255, 0.28);
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
}
.mem-skip:hover {
  color: #eaf7ff;
  border-color: rgba(34, 230, 255, 0.7);
  box-shadow: 0 0 20px -4px rgba(34, 230, 255, 0.7);
}

@media (max-width: 860px) {
  .mem-card { flex-direction: column; gap: 24px; padding: 0 22px; justify-content: flex-start; padding-top: 8vh; }
  .mem-photos { width: min(86vw, 460px); aspect-ratio: 3 / 2; }
  .mem-side { flex: 0 1 auto; }
  .mem-title { font-size: 26px; }
  .mem-caption { font-size: 16px; min-height: 2.6em; }
  .mem-foot { padding: 0 22px 18px; }
}
`


const ICONS = { place: '◈', weather: '☀', tag: '#', quote: '❝', text: '·' }

/* ---- 模块级：当前数据 / 当前播放器，供编辑器与重播使用 ---- */
let latestData = null
let currentApi = null

window.addEventListener('memories:open-editor', async () => {
  // 用 ?nostory=1 直接进正片时，数据还没加载过，这里补一次
  if (!latestData) {
    try {
      const saved = localStorage.getItem('memories-data-v1')
      latestData = saved
        ? JSON.parse(saved)
        : await (await fetch('memories.json', { cache: 'no-cache' })).json()
    } catch (e) {
      latestData = { global: {}, memories: [] }
    }
  }
  const { openMemoriesEditor } = await import('./memories-editor.js')
  openMemoriesEditor({
    data: latestData,
    onChange: (m) => { latestData = m },
    onPreview: (m) => {
      latestData = m
      window.dispatchEvent(new CustomEvent('memories:replay'))
    },
  })
})

window.addEventListener('memories:replay', () => {
  try { currentApi?.abort() } catch (e) { /* noop */ }
  document.getElementById('memory-stage')?.remove()
  playMemories({ onDone: () => {} })
})

/* ---------------- 时长：由内容算出来 ---------------- */
export function eventDuration(ev, g = null) {
  if (typeof ev.hold === 'number' && ev.hold > 0) return clamp(ev.hold, 1.2, 20)
  const photos = Math.min(6, (ev.photos || []).length)
  const captionLen = (ev.caption || '').length
  const hasQuote = (ev.elements || []).some((e) => e.type === 'quote')
  // 每张照片的停留时长由配置决定（编辑器里的「每张照片」滑块）
  const photoHold = Number(g?.photoHold) > 0 ? clamp(Number(g.photoHold), 1, 6) : 2.4
  // 文字也要读：按字数给时间，纯文字事件再多留一拍（没有图可看，注意力全在字上）
  const readTime = clamp(captionLen * 0.08, 1.4, 3.4)
  const d = 0.9 + photos * photoHold + readTime + (hasQuote ? 1.2 : 0) + (photos ? 0 : 0.8)
  return clamp(d, 3, 14)
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

function ensureStyle() {
  if (document.getElementById('memory-style')) return
  const st = document.createElement('style')
  st.id = 'memory-style'
  st.textContent = STYLE
  document.head.appendChild(st)
}

/**
 * 播放回忆篇章
 * @param {object} opts
 * @param {() => void} opts.onDone 播完 / 跳过后的回调
 * @param {string} opts.url JSON 地址
 */
export async function playMemories({ onDone, url = 'memories.json', skip = false } = {}) {
  const done = () => {
    try { onDone && onDone() } catch (e) { console.warn(e) }
  }

  // ?nostory=1 直接跳过，方便演示与调试
  const params = new URLSearchParams(location.search)
  if (skip || params.get('nostory') === '1') {
    done()
    return { skipped: true }
  }

  let data = null
  try {
    const saved = localStorage.getItem('memories-data-v1')
    if (saved) data = JSON.parse(saved)
  } catch (e) {
    /* 忽略损坏的本地数据 */
  }
  if (!data) {
    try {
      const res = await fetch(url, { cache: 'no-cache' })
      if (res.ok) data = await res.json()
    } catch (e) {
      console.warn('[memories] 读取失败，直接进入正片', e)
    }
  }

  latestData = data
  const list = (data?.memories || []).filter((m) => m && m.title)
  if (!list.length) {
    done()
    return { skipped: true }
  }

  ensureStyle()

  const g = data?.global || {}
  const captionPx = Number(g.captionSize) > 0 ? Number(g.captionSize) : 20
  const typingMs = Number(g.typingMs) > 0 ? Number(g.typingMs) : 56

  const stage = document.createElement('div')
  stage.id = 'memory-stage'
  stage.innerHTML = `
    <div class="mem-scan"></div>
    <div class="mem-card" id="mem-card"></div>
    <div class="mem-foot">
      <div class="mem-dots" id="mem-dots"></div>
      <button class="mem-skip" id="mem-skip">跳过回忆 →</button>
    </div>
  `
  document.body.appendChild(stage)
  // 回忆先于 3D 启动，页面的 loader 会一直盖在上面，这里先移除
  document.getElementById('loader')?.remove()

  const cardEl = stage.querySelector('#mem-card')
  const dotsEl = stage.querySelector('#mem-dots')

  // 时间轴：每段的宽度按自身时长分配，一眼能看出哪段更长
  const total = list.reduce((s, ev) => s + eventDuration(ev, g), 0)
  list.forEach((ev, i) => {
    const dot = document.createElement('div')
    dot.className = 'mem-dot'
    dot.style.flex = `${eventDuration(ev, g)} 1 0`
    dot.innerHTML = '<span></span>'
    dotsEl.appendChild(dot)
  })

  let index = -1
  let elapsed = 0
  let switching = false
  let running = true
  let typing = null
  let rafId = 0
  let last = performance.now()
  let skipTimer = 0

  function render(ev, i) {
    cardEl.classList.remove('in', 'out')
    // 每段换一种转场，四段一轮
    cardEl.dataset.tr = String(i % 4)
    void cardEl.offsetWidth
    cardEl.classList.add('in')

    const photos = (ev.photos || []).slice(0, 6)
    const year = (ev.date || '').slice(0, 4)
    const elems = (ev.elements || []).filter((e) => e && e.value)

    cardEl.innerHTML = `
      <div class="mem-photos${photos.length ? '' : ' blank'}">
        ${photos.length
          ? photos.map((p, k) => `<img class="mem-photo${k === 0 ? ' on' : ''}" src="${p}" alt="">`).join('')
          : `<div class="mem-blank">
               <div class="mem-blank-year">${year || 'MEMORY'}</div>
               <div class="mem-blank-hint">TEXT ONLY</div>
             </div>
             <i class="mem-corner tl"></i><i class="mem-corner tr"></i>
             <i class="mem-corner bl"></i><i class="mem-corner br"></i>`}
      </div>
      <div class="mem-side">
        <div class="mem-meta">
          <span class="idx">${String(i + 1).padStart(2, '0')}</span>
          <span class="line"></span>
          <span>${ev.date || '—'}</span>
        </div>
        <h2 class="mem-title">${ev.title}</h2>
        <p class="mem-caption" style="font-size:${captionPx}px"><span class="txt"></span><i class="caret"></i></p>
        <div class="mem-elems">
          ${elems.map((e, k) => `<span class="mem-elem${e.type === 'quote' ? ' quote' : ''}" style="animation-delay:${0.1 + k * 0.07}s">
            <b>${ICONS[e.type] || ICONS.text}</b>${e.value}</span>`).join('')}
        </div>
      </div>
    `

    // 多张照片：按各自的呼吸时间轮换
    const imgs = [...cardEl.querySelectorAll('.mem-photo')]
    if (imgs.length > 1) {
      const gap = Math.max(600, (eventDuration(ev, g) * 1000 - 600) / imgs.length)
      imgs.forEach((img, k) => {
        if (k === 0) return
        setTimeout(() => {
          imgs.forEach((o) => o.classList.remove('on'))
          img.classList.add('on')
        }, gap * k)
      })
    }

    // 打字机
    const txtEl = cardEl.querySelector('.mem-caption .txt')
    const full = ev.caption || ''
    let n = 0
    clearInterval(typing)
    if (!full) {
      txtEl.textContent = ''
    } else {
      typing = setInterval(() => {
        n += 1
        txtEl.textContent = full.slice(0, n)
        if (n >= full.length) clearInterval(typing)
      }, typingMs)
    }

    // 时间轴高亮
    ;[...dotsEl.children].forEach((d, k) => {
      d.style.opacity = k === i ? '1' : '0.45'
    })
  }

  function next() {
    if (switching) return
    switching = true
    index += 1
    if (index >= list.length) {
      finish()
      return
    }
    cardEl.classList.add('out')
    clearTimeout(skipTimer)
    skipTimer = window.setTimeout(() => {
      if (!running) return
      elapsed = 0
      switching = false
      render(list[index], index)
    }, 420)
  }

  function finish() {
    if (!running) return
    running = false
    cancelAnimationFrame(rafId)
    clearInterval(typing)
    clearTimeout(skipTimer)
    stage.classList.add('out')
    window.removeEventListener('keydown', onKey, true)
    stage.removeEventListener('click', onClick)
    setTimeout(() => {
      stage.remove()
      done()
    }, 820)
  }

  function onKey(e) {
    if (e.key === ' ' || e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault()
      finish()
    }
  }
  function onClick(e) {
    if (e.target.closest('#mem-skip')) return
    finish()
  }

  // 回忆页可随时打开编辑器（也可以在蛋糕页按 E）
  const editBtn = document.createElement('button')
  editBtn.className = 'mem-skip'
  editBtn.textContent = '编辑回忆 ⚙'
  editBtn.style.marginLeft = '8px'
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    window.dispatchEvent(new CustomEvent('memories:open-editor'))
  })
  stage.querySelector('.mem-foot').appendChild(editBtn)

  stage.querySelector('#mem-skip').addEventListener('click', (e) => {
    e.stopPropagation()
    finish()
  })
  stage.addEventListener('click', onClick)
  window.addEventListener('keydown', onKey, true)

  next()

  function tick(now) {
    if (!running) return
    // 上限放宽到 0.25：低端机掉到 4~8fps 时，0.12 的钳位会让整段回忆被拖成慢放
    const dt = Math.min((now - last) / 1000, 0.25)
    if (switching) {
      // 转场动画期间不计时，否则 420ms 的间隔会被算进下一段，导致连跳两段
      last = now
      rafId = requestAnimationFrame(tick)
      return
    }
    last = now
    elapsed += dt

    const ev = list[index]
    const dur = ev ? eventDuration(ev, g) : 1
    const p = Math.min(1, elapsed / dur)

    // 底部时间轴进度：已完成的段填满，当前段按比例
    const dots = dotsEl.children
    for (let i = 0; i < dots.length; i++) {
      const bar = dots[i].firstElementChild
      if (!bar) continue
      bar.style.width = i < index ? '100%' : i === index ? `${p * 100}%` : '0%'
    }

    if (p >= 1) next()
    rafId = requestAnimationFrame(tick)
  }
  rafId = requestAnimationFrame(tick)

  const api = {
    abort() {
      running = false
      cancelAnimationFrame(rafId)
      clearInterval(typing)
      clearTimeout(skipTimer)
      document.getElementById('memory-stage')?.remove()
    },
    get index() { return index },
    get total() { return list.length },
    get duration() { return total },
    durations: list.map((ev) => eventDuration(ev, g)),
    finish,
  }
  currentApi = api
  if (import.meta.env.DEV) window.__mem = api
  return api
}
