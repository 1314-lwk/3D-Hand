/* ============================================================
   启动引导（极轻量入口）

   为什么要有这个文件：
   cake-main.js 顶部 import 了 three + 三个 postprocessing 模块 + RoomEnvironment，
   合计约 1.2MB（gzip 后 ~340KB）。如果它作为入口，浏览器必须先下完并编译这些，
   才轮得到执行 playMemories() —— 回忆篇章这个"第一眼看到的东西"被 3D 引擎拖住，
   在国内网络下就是几秒白屏。

   现在：入口只依赖 memories.js（~20KB）。回忆一开始播放，就在后台预热 3D 模块；
   回忆播完（或跳过）时直接 start()，几乎无等待。
   ============================================================ */
import { playMemories } from './memories.js'
import { initAgeSettings } from './age-settings.js'

const BASE = import.meta.env.BASE_URL || '/'

let modPromise = null

/** 后台预热 3D 模块：只 import，不执行（本模块顶层不做任何副作用） */
function warmup() {
  if (!modPromise) {
    modPromise = import('./cake-main.js').catch((e) => {
      console.error('[boot] 3D 模块加载失败', e)
      return null
    })
  }
  return modPromise
}

/** 极简加载提示：立刻插入 DOM（不做延迟，否则会被 init 的同步阻塞吞掉） */
let hintEl = null
let hintShownAt = 0
function showHint() {
  if (hintEl) return
  hintShownAt = performance.now()
  hintEl = document.createElement('div')
  hintEl.id = 'boot-hint'
  hintEl.textContent = '正在点燃蜡烛…'
  hintEl.style.cssText = [
    'position:fixed',
    'left:50%',
    'top:50%',
    'transform:translate(-50%,-50%)',
    'z-index:9999',
    'padding:10px 22px',
    'border-radius:999px',
    'font:12.5px/1 "Songti SC","Microsoft YaHei",system-ui,sans-serif',
    'letter-spacing:.16em',
    'color:#eaf7ff',
    'background:rgba(6,14,20,.8)',
    'border:1px solid rgba(34,230,255,.32)',
    'box-shadow:0 10px 30px rgba(0,0,0,.5)',
  ].join(';')
  document.body.appendChild(hintEl)
}

/** 等浏览器真的把上一帧画出来，否则 init 一开始阻塞，提示就永远看不见 */
const nextPaint = () =>
  new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))

async function hideHint(minShowMs = 420) {
  if (!hintEl) return
  const left = minShowMs - (performance.now() - hintShownAt)
  if (left > 0) await new Promise((r) => setTimeout(r, left))
  hintEl.remove()
  hintEl = null
}

// 终章文字设置面板：纯 DOM，不依赖 3D，立刻挂上（回忆阶段也能改）
initAgeSettings()

/* 回忆开始后 300ms 再预热：先让首屏动画跑起来，别抢带宽 */
requestAnimationFrame(() => setTimeout(warmup, 300))

playMemories({
  url: `${BASE}memories.json`,
  onDone: async () => {
    showHint()
    await nextPaint() // 关键：先把提示画到屏幕上，再去跑会阻塞的 init
    const mod = await warmup()
    if (!mod?.start) {
      hideHint(0)
      return
    }
    // 等第一帧真的画出来再收提示，否则会是"提示消失 → 黑屏 → 画面"三段
    const ready = new Promise((r) => {
      if (window.__cakeReady) return r()
      window.addEventListener('cake:ready', r, { once: true })
      setTimeout(r, 9000) // 兜底，别把提示永远挂着
    })
    mod.start()
    await ready
    hideHint()
  },
})
