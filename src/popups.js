/* ============================================================
   弹窗风暴：张开手 → 祝福弹窗爆发；握拳 → 全部炸成粒子绕蛋糕公转
   - 弹窗用 DOM + canvas 贴图（故障艺术质感靠 CSS，便宜）
   - 极坐标布局，半径 ≥ 屏幕短边 36%，蛋糕永远在中心不被遮
   - 炸裂粒子是单个 Points（1 次 draw call），避免重蹈 4000 Mesh 的覆辙
   ============================================================ */
import * as THREE from 'three'

const BLESSINGS = [
  ['愿你每一年都有光', 'MAY EVERY YEAR HOLD LIGHT'],
  ['生日快乐', 'HAPPY BIRTHDAY'],
  ['今天的光，都属于你', 'ALL LIGHT IS YOURS TODAY'],
  ['愿所求皆如愿', 'MAY ALL WISHES LAND'],
  ['慢慢来，也很好', 'SLOW IS ALSO FINE'],
  ['愿你有酒有肉有朋友', 'WINE · MEAT · FRIENDS'],
  ['新的一岁，继续发光', 'KEEP SHINING'],
  ['愿所有等待都不被辜负', 'NO WAITING IN VAIN'],
  ['今天不用努力，只许愿', 'ONLY WISHES TODAY'],
  ['愿有人替你挡住风', 'SOMEONE BLOCKS THE WIND'],
  ['蜡烛吹灭之前，愿望已生效', 'THE WISH IS ALREADY LIVE'],
  ['愿你被这个世界温柔以待', 'BE HELD GENTLY'],
  ['一年一会，愿你尽兴', 'ENJOY IT FULLY'],
  ['愿你眼里有星，心里有海', 'STARS IN EYES, SEA IN HEART'],
  ['岁岁平安，年年有余', 'SAFE AND FULL, YEAR BY YEAR'],
  ['愿你不必解释，也被理解', 'UNDERSTOOD WITHOUT WORDS'],
]

const PALETTE = [
  // 赛博朋克 2077：招牌柠檬黄 + 电光青 + 荧光品红
  { ink: '#fcee0a', bg0: '#0a0900', bg1: '#141200', glow: 'rgba(252, 238, 10, 0.42)', chip: 'rgba(58, 54, 0, 0.66)' },
  { ink: '#00f0ff', bg0: '#02090c', bg1: '#04161c', glow: 'rgba(0, 240, 255, 0.45)', chip: 'rgba(0, 58, 66, 0.66)' },
  { ink: '#ff2d95', bg0: '#0b0207', bg1: '#1a0512', glow: 'rgba(255, 45, 149, 0.46)', chip: 'rgba(72, 0, 40, 0.66)' },
  { ink: '#b48bff', bg0: '#05030d', bg1: '#0e0820', glow: 'rgba(180, 139, 255, 0.44)', chip: 'rgba(36, 16, 74, 0.66)' },
  { ink: '#39ff88', bg0: '#020a05', bg1: '#04180d', glow: 'rgba(57, 255, 136, 0.42)', chip: 'rgba(0, 54, 26, 0.66)' },
  { ink: '#ffe95c', bg0: '#0a0802', bg1: '#141002', glow: 'rgba(255, 233, 92, 0.4)', chip: 'rgba(64, 52, 0, 0.62)' },
  { ink: '#ff8a3c', bg0: '#0c0402', bg1: '#1a0a03', glow: 'rgba(255, 138, 60, 0.42)', chip: 'rgba(64, 22, 0, 0.66)' },
]

const KINDS = ['popup', 'heart', 'danmaku']
let kindCursor = 0 // 顺序轮换用：弹窗 → 爱心 → 弹幕

const DANMAKU = [
  'HAPPY BIRTHDAY', '生日快乐', 'LEVEL UP', 'WISH GRANTED', '再次上线', 'ALL THE BEST',
  '愿望已生效', 'NEW CHAPTER', '光年之外也祝你快乐', 'SYSTEM: CAKE ONLINE',
  '愿你永远有电', 'NO BUGS TODAY', '岁岁平安', 'KEEP GLOWING', '今日份可爱已到账',
]

const SIZES = [
  { w: 164, h: 80 },
  { w: 196, h: 94 },
  { w: 228, h: 116 },
]

const STYLE = `
#popup-layer {
  position: fixed;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  overflow: hidden;
  contain: layout style paint;
  transition: opacity 0.35s ease, filter 0.35s ease;
}
/* FLOOD：中间挖空，弹窗/弹幕从蛋糕背后绕过去，视觉上蛋糕永远在最上层 */
#popup-layer.flood-time {
  -webkit-mask-image: radial-gradient(ellipse 34% 44% at 50% 50%, transparent 0 52%, rgba(0, 0, 0, 0.25) 72%, rgba(0, 0, 0, 0.75) 88%, #000 100%);
  mask-image: radial-gradient(ellipse 34% 44% at 50% 50%, transparent 0 52%, rgba(0, 0, 0, 0.25) 72%, rgba(0, 0, 0, 0.75) 88%, #000 100%);
}

/* 大标题出现时，底下的弹幕/弹窗退到后面去，两层不要同时抢注意力。
   注意：这里绝对不能用 filter —— 全屏 filter 会让整层每帧重新合成，是最贵的开销 */
#popup-layer.title-time { opacity: 0.22; }
/* 标题期间把底下所有动画暂停：26 张卡 + 40 条弹幕同时动是卡顿主因 */
#popup-layer.title-time .popup,
#popup-layer.title-time .danmaku,
#popup-layer.title-time .popup canvas {
  animation-play-state: paused !important;
}
.popup {
  position: absolute;
  left: 0;
  top: 0;
  border-radius: 10px;
  overflow: hidden;
  transform-origin: center;
  background: rgba(8, 6, 3, 0.9);
  box-shadow:
    0 18px 44px rgba(0, 0, 0, 0.62),
    0 0 0 1px var(--edge),
    0 0 28px -8px var(--glow);
  animation:
    popIn 0.5s cubic-bezier(0.16, 1, 0.3, 1) backwards,
    glitchFlicker 6.5s steps(1, end) infinite;
  will-change: transform, opacity;
  /* 卡内内容自成一个布局/绘制边界，26 张同时动画时不互相牵连重排 */
  contain: layout style paint;
}
/* 浮动交给 canvas 自己：transform 只走合成，不动 layout。
   原来用 margin-top 做浮动，26 张卡每帧要重排 26 次，是主卡顿源之一 */
.popup canvas {
  display: block;
  animation: popFloat 6s ease-in-out infinite;
  animation-delay: inherit;
}
@keyframes popIn {
  0% { opacity: 0; transform: translate(-50%, -50%) rotate(var(--rot)) scale(0.5); }
  62% { opacity: 1; transform: translate(-50%, -50%) rotate(var(--rot)) scale(1.05); }
  100% { opacity: 1; transform: translate(-50%, -50%) rotate(var(--rot)) scale(1); }
}
@keyframes popFloat {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-7px); }
}
/* 只动 opacity：filter 会让每张卡重新光栅化，26 张同时抖动非常贵 */
@keyframes glitchFlicker {
  0%, 90%, 94%, 100% { opacity: 1; }
  91% { opacity: 0.72; }
  92% { opacity: 0.92; }
  93% { opacity: 0.6; }
}
/* 弹窗逐个炸开时的整屏闷震：只动背景层和 HUD，正在炸的卡片有自己的过渡，别重复叠加 */
body.quake #theme-fx { animation: quakeHit 0.42s cubic-bezier(0.36, 0.07, 0.19, 0.97); }
body.quake #ui-layer { animation: quakeHitSoft 0.42s cubic-bezier(0.36, 0.07, 0.19, 0.97); }
@keyframes quakeHit {
  0%, 100% { transform: translate3d(0, 0, 0) rotate(0deg); }
  14% { transform: translate3d(-11px, 7px, 0) rotate(-0.4deg); }
  29% { transform: translate3d(10px, -6px, 0) rotate(0.34deg); }
  44% { transform: translate3d(-8px, 5px, 0) rotate(-0.24deg); }
  60% { transform: translate3d(6px, -4px, 0) rotate(0.16deg); }
  78% { transform: translate3d(-4px, 2px, 0) rotate(-0.08deg); }
}
@keyframes quakeHitSoft {
  0%, 100% { transform: translate3d(0, 0, 0); }
  20% { transform: translate3d(-5px, 3px, 0); }
  42% { transform: translate3d(4px, -3px, 0); }
  66% { transform: translate3d(-2px, 2px, 0); }
}
.shockwave {
  position: absolute;
  transform: translate(-50%, -50%) scale(0.25);
  border-radius: 50%;
  pointer-events: none;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.95) 0 12%, var(--sw, #00f0ff) 30%, transparent 68%);
  opacity: 0.95;
  animation: shockOut 0.72s cubic-bezier(0.1, 0.7, 0.3, 1) forwards;
  mix-blend-mode: screen;
}
@keyframes shockOut {
  0% { transform: translate(-50%, -50%) scale(0.2); opacity: 1; }
  40% { opacity: 0.8; }
  100% { transform: translate(-50%, -50%) scale(3.1); opacity: 0; }
}
.shockwave::after {
  content: '';
  position: absolute;
  inset: 18%;
  border-radius: 50%;
  border: 2px solid var(--sw, #00f0ff);
  box-shadow: 0 0 26px var(--sw, #00f0ff), inset 0 0 26px var(--sw, #00f0ff);
  animation: shockRing 0.9s cubic-bezier(0.1, 0.7, 0.3, 1) forwards;
}
@keyframes shockRing {
  0% { transform: scale(0.35); opacity: 1; }
  100% { transform: scale(2.4); opacity: 0; border-width: 0.5px; }
}
.danmaku.blown {
  animation: none !important;
  transition: transform 0.9s cubic-bezier(0.25, 0, 0.75, 1), opacity 0.9s ease-in, filter 0.6s ease-out;
  transform: translate(calc(var(--dx) * 0.6), calc(var(--dy) * 0.6)) scale(1.12);
  opacity: 0;
  filter: brightness(2.6);
}
.popup.blown {
  animation: none;
  transition: transform 0.95s cubic-bezier(0.25, 0, 0.75, 1), opacity 0.9s ease-in;
  transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) rotate(var(--rot)) scale(1.35);
  opacity: 0;
  filter: brightness(2.4);
}
.popup.heart {
  background: none;
  box-shadow: none;
}
.heart-fall {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  will-change: transform, opacity;
  animation-name: heartFall;
  animation-timing-function: linear;
  animation-fill-mode: both;
}
@keyframes heartFall {
  0% { transform: translate(0, -18vh) rotate(-8deg); opacity: 0; }
  12% { opacity: 0.92; }
  82% { opacity: 0.92; }
  100% { transform: translate(var(--drift, 60px), 112vh) rotate(210deg); opacity: 0; }
}
.heart-fall canvas { display: block; }
.heart-spin {
  display: block;
  will-change: rotate;
  animation-name: heartSpin;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}
@keyframes heartSpin {
  from { rotate: var(--a0, 0deg); }
  to { rotate: calc(var(--a0, 0deg) + 360deg); }
}
.popup.heart::after { display: none; } /* 扫描线不该罩在爱心外框上 */
.popup.heart canvas {
  /* 以前这里挂两层 drop-shadow：18 个 200px+ 的画布 + 每帧 transform 会把滤镜重算一遍，
     是整个爱心阶段最贵的一环。发光已经烘进画布里了，这里必须留空。 */
  filter: none;
  contain: layout paint;
}
.popup.heart { animation: popIn 0.55s cubic-bezier(0.16,1,0.3,1) backwards; }
.popup.heart canvas { animation: heartFloat 4.5s ease-in-out infinite; }

.danmaku {
  position: absolute;
  left: 0;
  top: 0;
  white-space: nowrap;
  font-family: 'Cinzel', 'Noto Sans SC', sans-serif;
  font-weight: 700;
  letter-spacing: 0.14em;
  padding: 7px 18px 8px;
  border-radius: 7px;
  background: var(--chip, rgba(0, 0, 0, 0.55));
  border-left: 3px solid currentColor;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45), inset 0 0 0 1px rgba(255, 255, 255, 0.07);
  pointer-events: none;
  will-change: transform;
  text-shadow: 0 0 6px currentColor, 0 0 20px currentColor, 0 2px 2px rgba(0, 0, 0, 0.6);
  animation-name: dmFly;
  animation-timing-function: linear;
  animation-fill-mode: both;
}
.danmaku::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, currentColor, transparent);
  opacity: 0.5;
}
.danmaku.blown {
  animation-play-state: paused;
  transition: opacity 0.3s ease, filter 0.3s ease;
  opacity: 0;
  filter: brightness(2.6);
}
@keyframes dmFly {
  from { transform: translateX(-70vw); }
  to { transform: translateX(125vw); }
}
@keyframes heartFloat {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-18px) scale(1.075); }
}

/* 炸开时中央的竖排「生日快乐」 */
#big-bday {
  position: fixed;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 7;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  pointer-events: none;
  opacity: 0;
  will-change: transform, opacity;
}
#big-bday.on { opacity: 1; }
#big-bday span {
  position: relative;
  display: block;
  font-family: 'Cinzel', 'Noto Sans SC', 'Songti SC', sans-serif;
  font-weight: 700;
  font-size: clamp(56px, 9.2vw, 120px);
  line-height: 0.94;
  letter-spacing: 0.06em;
  /* 两层阴影足够出霓虹感；四层大字号每帧重绘很贵 */
  text-shadow:
    0 0 18px currentColor,
    0 0 56px currentColor;
}
#big-bday span {
  will-change: opacity, transform;
}
#big-bday.on span {
  /* 只做一次入场，之后保持静止：不再无限抖动，省掉持续重绘 */
  animation: bdayIn 0.85s cubic-bezier(0.16, 1, 0.3, 1) backwards;
}

@keyframes bdayIn {
  /* 只动 transform / opacity：这两个走合成层，不动 layout。
     之前动画 letter-spacing 会让 4 个 120px 的字符每帧重新排版，是卡顿主因之一 */
  0% { opacity: 0; transform: scale(1.32) translateY(14px); }
  60% { opacity: 1; transform: scale(0.98) translateY(0); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes bdayGlitch {
  0%, 86%, 100% { transform: translate(0, 0) skewX(0); }
  87% { transform: translate(-5px, 2px) skewX(-5deg); }
  88% { transform: translate(6px, -2px) skewX(4deg); }
  89% { transform: translate(-3px, 1px) skewX(-2deg); }
  91% { transform: translate(4px, 0) skewX(0); }
}

body.bday h1.cyber { opacity: 0 !important; transition: opacity 0.25s ease; }
/* 许愿 / 终章：页面顶部标题退场，画面只留蛋糕与内容 */
body.mode-wish h1.cyber,
body.mode-flood h1.cyber,
body.mode-finale h1.cyber { opacity: 0 !important; transition: opacity 0.45s ease; }
body.mode-wish .controls-wrapper,
body.mode-flood .controls-wrapper,
body.mode-finale .controls-wrapper { opacity: 0.1; transition: opacity 0.45s ease; }
/* ===== 赛博朋克 2077 皮肤：切角 + 扫描线 + 荧光描边 ===== */
.popup {
  border-radius: 0;
  background: rgba(5, 7, 9, 0.92);
  clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px);
  box-shadow:
    0 0 0 1px var(--edge),
    0 0 18px -6px var(--glow),
    0 0 46px -14px var(--glow);
}
.popup::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-linear-gradient(to bottom, rgba(255, 255, 255, 0.055) 0 1px, transparent 1px 3px);
}
.danmaku {
  border-radius: 0;
  border-left: 2px solid var(--edge, #00f0ff);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%);
  font-family: 'JetBrains Mono', 'Consolas', 'Courier New', monospace;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.2em;
  background: rgba(4, 7, 10, 0.74);
  box-shadow: 0 0 16px -6px var(--glow, rgba(0, 240, 255, 0.5));
  text-shadow: 0 0 9px currentColor;
}
.popup.heart canvas {
  filter: none;
  contain: layout paint;
}

#popup-flash {
  position: fixed;
  inset: 0;
  z-index: 6;
  pointer-events: none;
  opacity: 0;
  background: radial-gradient(circle at 50% 52%, #fff, rgba(255, 236, 190, 0.35) 42%, transparent 70%);
}
#popup-flash.on { animation: flashHit 0.34s ease-out; }
@keyframes flashHit {
  0% { opacity: 0; }
  14% { opacity: 1; }
  100% { opacity: 0; }
}
`

/** 四角括号描边 */
function brackets(c, x0, y0, x1, y1, L) {
  c.beginPath()
  c.moveTo(x0 + L, y0); c.lineTo(x0, y0); c.lineTo(x0, y0 + L)
  c.moveTo(x1 - L, y0); c.lineTo(x1, y0); c.lineTo(x1, y0 + L)
  c.moveTo(x0 + L, y1); c.lineTo(x0, y1); c.lineTo(x0, y1 - L)
  c.moveTo(x1 - L, y1); c.lineTo(x1, y1); c.lineTo(x1, y1 - L)
  c.stroke()
}

/** 按宽度折行 */
function wrapLines(c, text, maxW, maxLines) {
  const out = []
  let line = ''
  for (const ch of text) {
    if (c.measureText(line + ch).width > maxW) {
      out.push(line)
      line = ch
      if (out.length >= maxLines) return out
    } else line += ch
  }
  if (line) out.push(line)
  return out
}

/** 画一张弹窗（同时作为 DOM 显示内容）：4 种版式轮换 */
function drawPopup(canvas, item, dpr) {
  const { w: W, h: H, title, sub, pal, variant, index, total } = item
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  canvas.style.width = W + 'px'
  canvas.style.height = H + 'px'
  const c = canvas.getContext('2d')
  c.scale(dpr, dpr)
  c.textBaseline = 'alphabetic'

  // 底：双向渐变
  const g = c.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, pal.bg0)
  g.addColorStop(1, pal.bg1)
  c.fillStyle = g
  c.fillRect(0, 0, W, H)

  // 噪点
  for (let i = 0; i < 16; i++) {
    c.fillStyle = `rgba(255, 244, 220, ${Math.random() * 0.05})`
    c.fillRect(Math.random() * W, Math.random() * H, 1.2, 1.2)
  }

  // 赛博朋克：细扫描线 + 四角定位角标（只在生成时画一次，不进动画）
  c.globalAlpha = 0.14
  c.fillStyle = pal.ink
  for (let y = 1; y < H; y += 3) c.fillRect(0, y, W, 1)
  c.globalAlpha = 1
  c.strokeStyle = pal.ink
  c.lineWidth = 1.2
  c.globalAlpha = 0.85
  brackets(c, 0.6, 0.6, W - 0.6, H - 0.6, 10)
  c.globalAlpha = 1

  // 边框：三种描边风格
  c.strokeStyle = pal.ink
  if (variant === 1) {
    c.globalAlpha = 0.55
    c.setLineDash([6, 4])
    c.lineWidth = 1
    c.strokeRect(5.5, 5.5, W - 11, H - 11)
    c.setLineDash([])
  } else if (variant === 2) {
    c.globalAlpha = 0.85
    c.lineWidth = 1.6
    brackets(c, 1, 1, W - 1, H - 1, Math.min(16, H * 0.28))
  } else if (variant === 3) {
    c.globalAlpha = 0.8
    c.lineWidth = 1
    c.strokeRect(0.5, 0.5, W - 1, H - 1)
    c.globalAlpha = 0.28
    c.strokeRect(6.5, 6.5, W - 13, H - 13)
  } else {
    c.globalAlpha = 0.6
    c.lineWidth = 1
    c.strokeRect(0.5, 0.5, W - 1, H - 1)
  }
  c.globalAlpha = 1

  if (variant === 1) {
    // 引号 + 小字
    c.font = '600 34px "Cinzel", serif'
    c.fillStyle = pal.ink
    c.globalAlpha = 0.42
    c.fillText('“', 10, 42)
    c.globalAlpha = 1
    c.font = '600 13px "Songti SC", serif'
    c.fillStyle = '#fff6e2'
    const lines = wrapLines(c, title, W - 40, 3)
    let y = 44
    for (const ln of lines) { c.fillText(ln, 32, y); y += 19 }
    c.font = '8px ui-monospace, monospace'
    c.fillStyle = pal.ink
    c.globalAlpha = 0.5
    c.fillText(sub, 32, H - 12)
    c.globalAlpha = 1
  } else if (variant === 2) {
    // 居中大字
    c.textAlign = 'center'
    c.font = `600 ${Math.max(14, Math.min(19, W / 12))}px "Cinzel", "Songti SC", serif`
    c.fillStyle = '#fff8ea'
    const lines = wrapLines(c, title, W - 34, 2)
    let y = H / 2 - (lines.length - 1) * 10 + 6
    for (const ln of lines) { c.fillText(ln, W / 2, y); y += 22 }
    c.font = '8px ui-monospace, monospace'
    c.fillStyle = pal.ink
    c.globalAlpha = 0.55
    c.fillText('— ' + sub + ' —', W / 2, H - 14)
    c.textAlign = 'left'
    c.globalAlpha = 1
  } else if (variant === 3) {
    // 序号 + 正文
    c.font = '700 26px ui-monospace, monospace'
    c.fillStyle = pal.ink
    c.globalAlpha = 0.32
    c.fillText(String(index).padStart(2, '0'), 10, H - 12)
    c.globalAlpha = 1
    c.font = '9px ui-monospace, monospace'
    c.fillStyle = pal.ink
    c.globalAlpha = 0.6
    c.fillText('/ ' + String(total).padStart(2, '0'), 40, H - 12)
    c.globalAlpha = 1
    c.font = '600 13px "Songti SC", serif'
    c.fillStyle = '#fff6e2'
    const lines = wrapLines(c, title, W - 24, 2)
    let y = 26
    for (const ln of lines) { c.fillText(ln, 12, y); y += 19 }
    // 进度条
    c.fillStyle = pal.ink
    c.globalAlpha = 0.18
    c.fillRect(12, H - 26, W - 24, 2)
    c.globalAlpha = 0.75
    c.fillRect(12, H - 26, (W - 24) * (index / total), 2)
    c.globalAlpha = 1
  } else if (variant === 4) {
    // 故障弹窗：标题 RGB 三色错位 + 撕裂条带 + 错误码
    const fs = Math.max(15, Math.min(21, W / 10))
    c.font = `700 ${fs}px "Cinzel", "Songti SC", serif`
    const lines = wrapLines(c, title, W - 30, 2)
    const baseY = 44
    for (const [dx, color] of [
      [-2.4, 'rgba(0,240,255,.8)'],
      [2.4, 'rgba(255,45,149,.8)'],
    ]) {
      c.fillStyle = color
      lines.forEach((ln, i) => c.fillText(ln, 15 + dx, baseY + i * (fs + 5)))
    }
    c.fillStyle = '#fff4c2'
    lines.forEach((ln, i) => c.fillText(ln, 15, baseY + i * (fs + 5)))

    const tears = 4 + Math.floor(Math.random() * 4)
    for (let i = 0; i < tears; i++) {
      const ty = 6 + Math.random() * (H - 26)
      const th = 1.5 + Math.random() * 4.5
      c.globalAlpha = 0.28 + Math.random() * 0.28
      c.fillStyle = Math.random() < 0.5 ? '#00f0ff' : '#ff2d95'
      c.fillRect(Math.random() * 14 - 14, ty, W, th)
      c.globalAlpha = 0.7
      c.fillStyle = 'rgba(3,6,9,.9)'
      c.fillRect(Math.random() * W, ty + th, 10 + Math.random() * 46, 1.5)
    }
    c.globalAlpha = 1
    c.font = '700 11px ui-monospace, monospace'
    c.fillStyle = '#ff2d95'
    c.fillText('ERR 0x' + Math.floor(Math.random() * 0xffff).toString(16).toUpperCase(), 12, H - 12)
    c.fillStyle = pal.ink
    c.globalAlpha = 0.55
    c.font = '8px ui-monospace, monospace'
    c.fillText(sub.slice(0, 22), W - 12 - c.measureText(sub.slice(0, 22)).width, H - 12)
    c.globalAlpha = 1
  } else if (variant === 5) {
    // 终端窗口：黑底绿字 + 命令行 + 光标块
    c.fillStyle = 'rgba(0,0,0,.62)'
    c.fillRect(0, 0, W, H)
    c.font = '9px ui-monospace, monospace'
    c.fillStyle = '#39ff88'
    c.fillText('root@birthday:~$', 8, 15)
    c.globalAlpha = 0.45
    c.fillRect(8, 19, W - 16, 1)
    c.globalAlpha = 1
    c.font = '600 12px ui-monospace, monospace'
    const lines = wrapLines(c, title, W - 16, 3)
    c.fillStyle = '#c8ffdd'
    lines.forEach((ln, i) => c.fillText(ln, 8, 37 + i * 15))
    c.fillStyle = '#39ff88'
    c.fillRect(8, H - 20, 7, 10)
    c.globalAlpha = 0.6
    c.font = '8px ui-monospace, monospace'
    c.fillText('exec ok · ' + sub.slice(0, 16), 20, H - 11)
    c.globalAlpha = 1
  } else if (variant === 6) {
    // 警示弹窗：顶部斜纹警示条 + 三角感叹号 + 红色描边
    c.save()
    c.beginPath()
    c.rect(0, 0, W, 14)
    c.clip()
    c.fillStyle = '#ffb400'
    for (let x = -14; x < W + 14; x += 14) {
      c.beginPath()
      c.moveTo(x, 14)
      c.lineTo(x + 7, 14)
      c.lineTo(x + 14, 0)
      c.lineTo(x + 7, 0)
      c.closePath()
      c.fill()
    }
    c.restore()
    c.fillStyle = 'rgba(8,6,2,.82)'
    c.fillRect(0, 14, W, H - 14)

    const cx = W / 2
    const ic = 18
    c.beginPath()
    c.moveTo(cx, 24)
    c.lineTo(cx + ic, 24 + ic * 1.5)
    c.lineTo(cx - ic, 24 + ic * 1.5)
    c.closePath()
    c.strokeStyle = '#ff3b30'
    c.lineWidth = 2
    c.stroke()
    c.fillStyle = '#ff3b30'
    c.font = '700 18px ui-monospace, monospace'
    c.textAlign = 'center'
    c.fillText('!', cx, 24 + ic * 1.2)
    c.textAlign = 'left'

    c.font = '700 13px "Songti SC", serif'
    c.fillStyle = '#ffe9c7'
    const lines = wrapLines(c, title, W - 20, 2)
    let y = 24 + ic * 1.5 + 18
    for (const ln of lines) {
      c.textAlign = 'center'
      c.fillText(ln, cx, y)
      y += 16
    }
    c.textAlign = 'left'
    c.font = '8px ui-monospace, monospace'
    c.fillStyle = '#ff8a3c'
    c.globalAlpha = 0.85
    c.fillText('WARNING · ' + sub.slice(0, 14), 10, H - 9)
    c.globalAlpha = 1
    c.strokeStyle = '#ff3b30'
    c.globalAlpha = 0.8
    c.lineWidth = 1.4
    c.strokeRect(0.7, 0.7, W - 1.4, H - 1.4)
    c.globalAlpha = 1
  } else {
    // 经典：小标题 + 正文
    c.font = '9px ui-monospace, Menlo, monospace'
    c.fillStyle = pal.ink
    c.globalAlpha = 0.72
    c.fillText(sub.length > 30 ? sub.slice(0, 30) : sub, 12, 20)
    c.globalAlpha = 1
    c.font = '600 15px "Cinzel", "Songti SC", serif'
    c.fillStyle = '#fff7e6'
    const lines = wrapLines(c, title, W - 24, 3)
    let y = 48
    for (const ln of lines) { c.fillText(ln, 12, y); y += 20 }
  }

  // 故障条纹
  const bars = 1 + Math.floor(Math.random() * 3)
  for (let i = 0; i < bars; i++) {
    const by = 6 + Math.random() * (H - 12)
    c.globalAlpha = 0.12 + Math.random() * 0.2
    c.fillStyle = Math.random() < 0.5 ? pal.ink : '#8fe8ff'
    c.fillRect(0, by, W, 1 + Math.random() * 2.4)
  }
  c.globalAlpha = 1
}

/** 霓虹爱心 */
function drawHeart(canvas, item, dpr) {
  const { w: W, h: H, pal } = item
  // 统一实体样式：之前 4 种里只有实心最经得起看，其余三种（线框/同心环/扫描）
  // 放大后都显得"空"，而且描边 + 多层 shadow 更吃栅格化。
  const variant = 1
  // 爱心只是柔光色块，1.25 倍图肉眼无差，显存和栅格化成本直接砍一半
  dpr = Math.min(dpr || 1, 1.25)
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  canvas.style.width = W + 'px'
  canvas.style.height = H + 'px'
  const c = canvas.getContext('2d')
  c.scale(dpr, dpr)

  const cx = W / 2
  const cy = H / 2
  const s = Math.min(W, H) / 34
  const k = item.scaleSeed || 1 // 有的略小，避免整屏一样大

  const heartPath = (cx2, cy2, m) => {
    c.beginPath()
    c.moveTo(cx2, cy2 + 11 * s * m)
    c.bezierCurveTo(cx2 - 16 * s * m, cy2 + 1 * s * m, cx2 - 12 * s * m, cy2 - 10 * s * m, cx2 - 5 * s * m, cy2 - 10 * s * m)
    c.bezierCurveTo(cx2 - 2 * s * m, cy2 - 10 * s * m, cx2, cy2 - 7 * s * m, cx2, cy2 - 5 * s * m)
    c.bezierCurveTo(cx2, cy2 - 7 * s * m, cx2 + 2 * s * m, cy2 - 10 * s * m, cx2 + 5 * s * m, cy2 - 10 * s * m)
    c.bezierCurveTo(cx2 + 12 * s * m, cy2 - 10 * s * m, cx2 + 16 * s * m, cy2 + 1 * s * m, cx2, cy2 + 11 * s * m)
    c.closePath()
  }

  const grad = c.createLinearGradient(cx - 10 * s * k, cy - 10 * s * k, cx + 10 * s * k, cy + 11 * s * k)
  grad.addColorStop(0, pal.ink)
  grad.addColorStop(1, '#ff2d95')

  // 0 线框霓虹（最轻） / 1 实心发光 / 2 同心全息 / 3 扫描充实心
  if (variant === 1) {
    heartPath(cx, cy, k)
    c.fillStyle = grad
    c.shadowColor = pal.ink
    c.shadowBlur = 18
    c.globalAlpha = 0.92
    c.fill()
    c.globalAlpha = 1
    c.shadowBlur = 0
    // 高光
    c.beginPath()
    c.ellipse(cx - 4.4 * s * k, cy - 4.2 * s * k, 2.6 * s * k, 1.9 * s * k, -0.5, 0, Math.PI * 2)
    c.fillStyle = 'rgba(255,255,255,.55)'
    c.fill()
    c.strokeStyle = 'rgba(255,255,255,.75)'
    c.lineWidth = Math.max(1, s * 0.18 * k)
    heartPath(cx, cy, k)
    c.stroke()
  } else if (variant === 2) {
    for (const m of [1, 0.72, 0.46]) {
      heartPath(cx, cy, k * m)
      c.strokeStyle = pal.ink
      c.lineWidth = Math.max(1, s * 0.22 * k)
      c.shadowColor = pal.ink
      c.shadowBlur = 18
      c.globalAlpha = m === 1 ? 0.95 : 0.55
      c.stroke()
    }
    c.globalAlpha = 1
    c.shadowBlur = 0
    heartPath(cx, cy, k)
    c.fillStyle = grad
    c.globalAlpha = 0.1
    c.fill()
    c.globalAlpha = 1
  } else if (variant === 3) {
    heartPath(cx, cy, k)
    c.fillStyle = grad
    c.globalAlpha = 0.8
    c.fill()
    c.globalAlpha = 1
    c.save()
    heartPath(cx, cy, k)
    c.clip()
    c.strokeStyle = 'rgba(0, 0, 0, .55)'
    c.lineWidth = 1.6
    for (let y = cy - 14 * s * k; y < cy + 14 * s * k; y += 4) {
      c.beginPath()
      c.moveTo(cx - 16 * s * k, y)
      c.lineTo(cx + 16 * s * k, y)
      c.stroke()
    }
    c.restore()
    c.shadowColor = pal.ink
    c.shadowBlur = 16
    c.strokeStyle = pal.ink
    c.lineWidth = Math.max(1.2, s * 0.26 * k)
    heartPath(cx, cy, k)
    c.stroke()
    c.shadowBlur = 0
  } else {
    heartPath(cx, cy, k)
    c.fillStyle = grad
    c.globalAlpha = 0.16
    c.fill()
    c.globalAlpha = 1

    c.lineWidth = Math.max(1.4, s * 0.35)
    c.strokeStyle = pal.ink
    c.shadowColor = pal.ink
    c.shadowBlur = 14
    c.stroke()
    c.shadowBlur = 0

    // 内圈细线，像全息投影
    c.globalAlpha = 0.35
    c.lineWidth = 1
    c.strokeStyle = '#ffffff'
    c.stroke()
    c.globalAlpha = 1
  }
}

/* ---------------- 炸裂粒子 ---------------- */
const VERT = /* glsl */ `
  uniform float uPR;
  uniform float uTime;
  attribute float aSeed;
  attribute float aSize;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float tw = 0.55 + 0.45 * sin(uTime * 5.5 + aSeed * 24.0);
    gl_PointSize = aSize * uPR * tw * (120.0 / max(-mv.z, 1.0));
    vAlpha = tw;
    vSeed = aSeed;
  }
`

const FRAG = /* glsl */ `
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 2.2);
    vec3 gold = vec3(1.0, 0.85, 0.45);
    vec3 white = vec3(1.0, 0.98, 0.9);
    vec3 col = mix(gold, white, step(0.72, vSeed));
    gl_FragColor = vec4(col, a * vAlpha);
  }
`

export function createPopups({ scene, camera, cakeLayers, onBurst }) {
  /* 炸开的粒子最后要"收"成蛋糕：按层侧面积加权采样表面点。
     层参数由 cake-main 传进来，避免两处各写一份数字。 */
  const LAYERS = cakeLayers && cakeLayers.length
    ? cakeLayers
    : [
        { y0: -8.85, y1: -3.78, r: 10.6 },
        { y0: -3.78, y1: 0.71, r: 8.3 },
        { y0: 0.71, y1: 4.6, r: 6.1 },
      ]
  const AREAS = LAYERS.map((l) => (l.y1 - l.y0) * l.r)
  const AREA_SUM = AREAS.reduce((a, b) => a + b, 0)
  function sampleCakeTarget() {
    let pick = Math.random() * AREA_SUM
    let layer = LAYERS[0]
    for (let i = 0; i < LAYERS.length; i++) {
      pick -= AREAS[i]
      if (pick <= 0) {
        layer = LAYERS[i]
        break
      }
    }
    const a = Math.random() * Math.PI * 2
    if (Math.random() < 0.16) {
      const rr = layer.r * Math.sqrt(Math.random()) * 0.95
      return new THREE.Vector3(Math.cos(a) * rr, layer.y1 + 0.2 + Math.random() * 0.3, Math.sin(a) * rr)
    }
    return new THREE.Vector3(
      Math.cos(a) * layer.r * 1.04,
      layer.y0 + Math.random() * (layer.y1 - layer.y0),
      Math.sin(a) * layer.r * 1.04,
    )
  }

  /**
   * 满屏散开的落点：直接在相机可视范围内撒点（略超出边界 15%），
   * 竖屏 / 横屏 / 窗口缩放都自动适配——不再统一收成蛋糕轮廓那团。
   */
  function sampleScreenHome() {
    const camZ = Math.max(20, camera.position.z)
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * camZ
    const halfW = halfH * (camera.aspect || 1.6)
    return new THREE.Vector3(
      (Math.random() * 2 - 1) * halfW * 1.15,
      camera.position.y + (Math.random() * 2 - 1) * halfH * 1.05,
      -12 + Math.random() * 24,
    )
  }


  // 样式只注入一次
  if (!document.getElementById('popup-style')) {
    const st = document.createElement('style')
    st.id = 'popup-style'
    st.textContent = STYLE
    document.head.appendChild(st)
  }

  let layer = document.getElementById('popup-layer')
  if (!layer) {
    layer = document.createElement('div')
    layer.id = 'popup-layer'
    document.body.appendChild(layer)
  }
  let flash = document.getElementById('popup-flash')
  if (!flash) {
    flash = document.createElement('div')
    flash.id = 'popup-flash'
    document.body.appendChild(flash)
  }

  const popups = [] // { el, x, y }
  let isOpen = false
  let currentKind = 'popup'
  let domToken = 0
  const danmakuState = { tracks: 6, trackH: 58, top: 56, acc: 0, lastAt: [], next: 0 }
  const orbitEls = []
  let kindNow = 'popup'
  let titleOn = false
  let floodOn = false
  let floodAcc = 0
  let floodPopups = 0
  let spawnQ = null // 分批生成队列：由渲染循环驱动，不依赖 setTimeout（后台/低帧率不会被节流）
  let pendingReady = null // 弹幕/爱心铺开后的回调（标题等它）
  let readyDue = 0
  // 2 倍图在 300px 的卡上收益极小，却让 canvas 面积翻 4 倍（26 张 ≈ 30MB 绘制量）
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5)

  /* ---- 粒子 ---- */
  const MAX = 1700
  const posArr = new Float32Array(MAX * 3)
  const seedArr = new Float32Array(MAX)
  const sizeArr = new Float32Array(MAX)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3).setUsage(THREE.DynamicDrawUsage))
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seedArr, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizeArr, 1))
  geo.setDrawRange(0, 0)

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uPR: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uTime: { value: 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.visible = false
  scene.add(points)

  // 每颗粒子的轨道参数
  const parts = []
  let burstTime = -1
  let scatterMode = false // true = 粒子满屏散开；false = 收成蛋糕
  let fade = 1
  let fading = false

  /** 屏幕坐标 → 世界坐标（放在蛋糕前方的一段距离上） */
  function screenToWorld(px, py, dist = 26) {
    const ndcX = (px / window.innerWidth) * 2 - 1
    const ndcY = -(py / window.innerHeight) * 2 + 1
    const h = 2 * Math.tan((camera.fov * Math.PI) / 360) * (camera.position.z - dist)
    const w = h * camera.aspect
    return new THREE.Vector3((ndcX * w) / 2, (ndcY * h) / 2, 0)
  }

  /** 把一批元素排进队列，之后由 update() 按节奏逐个放出来 */
  function queueSpawn(kind, plan, onReady, per = 2, gap = 0.17) {
    spawnQ = { kind, plan, made: 0, acc: gap, per, gap, onReady, token: domToken }
  }

  /** 生成单个元素（弹窗 / 爱心），按需调用，避免一次性画 26 张 canvas */
  function spawnOne(kind, it, idx, total) {
    if (kind === 'heart') {
      const el = document.createElement('div')
      el.className = 'popup heart'
      el.style.setProperty('--edge', it.pal.ink)
      el.style.setProperty('--glow', it.pal.glow)
      el.style.setProperty('--rot', it.rot + 'deg')
      el.style.animationDelay = `${Math.random() * 0.25}s, ${Math.random() * 3}s, ${Math.random() * 5}s`

      const cv = document.createElement('canvas')
      drawHeart(
        cv,
        {
          w: it.size,
          h: it.size,
          pal: it.pal,
          variant: it.variant != null ? it.variant : Math.floor(Math.random() * 4),
          scaleSeed: it.scaleSeed != null ? it.scaleSeed : 0.82 + Math.random() * 0.3,
        },
        dpr,
      )
      // 缓慢呼吸：每颗的心跳周期都不一样，整屏不会同步起伏
      cv.style.animationDuration = `${5.4 + Math.random() * 3.6}s`

      // 随机自转：用独立的 `rotate` 属性，避开 canvas 上 heartFloat 的 transform
      const spin = document.createElement('div')
      spin.className = 'heart-spin'
      // 外层元素已经带了随机倾角，这里从 0 起转，避免角度叠加
      spin.style.animationDuration = `${12 + Math.random() * 14}s` // 12~26s 一圈，很慢
      spin.style.animationDirection = Math.random() < 0.5 ? 'normal' : 'reverse'
      spin.appendChild(cv)
      el.appendChild(spin)

      el.style.left = it.x + 'px'
      el.style.top = it.y + 'px'
      el.style.transform = `translate(-50%, -50%) rotate(${it.rot}deg)`
      layer.appendChild(el)
      popups.push({ el, x: it.x, y: it.y, kind: 'heart', pal: it.pal })
      return
    }

    const el = document.createElement('div')
    el.className = 'popup'
    el.style.setProperty('--edge', it.pal.ink)
    el.style.setProperty('--glow', it.pal.glow)
    el.style.setProperty('--rot', it.rot + 'deg')
    el.style.borderRadius = it.radius + 'px'
    el.style.animationDelay = `${(idx % 5) * 0.05}s, ${Math.random() * 4}s`

    const cv = document.createElement('canvas')
    drawPopup(
      cv,
      { w: it.w, h: it.h, title: it.text[0], sub: it.text[1], pal: it.pal, variant: it.variant, index: idx + 1, total },
      dpr,
    )
    el.appendChild(cv)
    el.style.left = it.x + 'px'
    el.style.top = it.y + 'px'
    el.style.transform = `translate(-50%, -50%) rotate(${it.rot}deg)`
    layer.appendChild(el)
    popups.push({ el, x: it.x, y: it.y, w: it.w, h: it.h, kind: 'popup', pal: it.pal })
  }

  /** 随机尺寸 + 随机位置；位置一次算完，绘制分帧进行（一帧画 26 张必掉帧） */
  function openPopups(count = 26, extra = [], onReady = null) {
    const W = window.innerWidth
    const H = window.innerHeight
    const cx = W / 2
    const cy = H * 0.52
    const ex = Math.min(W, H) * 0.3
    const ey = Math.min(W, H) * 0.33

    const pool = BLESSINGS.slice()
    if (extra && extra.length) pool.unshift(...extra.map((t) => [t, 'YOUR WORDS']))

    /* ---- 阶段一：纯数学布局，不做任何绘制 ---- */
    const plan = []
    const placed = []
    for (let i = 0; i < count * 4 && plan.length < count; i++) {
      const w = Math.min(W - 40, 148 + Math.random() * 190)
      const h = Math.min(H - 90, 70 + Math.random() * 104)

      let x = 0
      let y = 0
      let ok = false
      for (let t = 0; t < 34; t++) {
        x = w / 2 + 12 + Math.random() * Math.max(1, W - w - 24)
        y = h / 2 + 50 + Math.random() * Math.max(1, H - h - 130)
        if (Math.hypot((x - cx) / ex, (y - cy) / ey) < 1) continue
        if (y < 118 && Math.abs(x - cx) < W * 0.26) continue
        if (y < 112 && x > W - 470) continue
        if (y > H - 158 && Math.abs(x - cx) < W * 0.24) continue
        let clash = false
        for (const q of placed) {
          if (Math.abs(x - q.x) < (w + q.w) * 0.42 && Math.abs(y - q.y) < (h + q.h) * 0.42) {
            clash = true
            break
          }
        }
        if (clash) continue
        ok = true
        break
      }
      if (!ok) continue

      placed.push({ x, y, w, h })
      plan.push({
        x,
        y,
        w,
        h,
        text: pool[plan.length % pool.length],
        pal: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        rot: (Math.random() - 0.5) * 12,
        radius: 5 + Math.round(Math.random() * 10),
        variant: plan.length % 7,
      })
    }

    /* ---- 阶段二：交给渲染循环，每 0.17s 放 2 张，铺完再回调（标题等它） ---- */
    queueSpawn('popup', plan, onReady, 2, 0.17)
    return plan.length
  }


  /** 三种形态随机：祝福弹窗 / 满屏爱心 / 赛博弹幕 */
  function open(count = 30, extra = [], forceKind = null, onReady = null) {
    // 不做"已开就跳过"的短路：重复触发应该是覆盖，而不是静默失败
    burstQueue.length = 0 // 上一轮还没炸完的别继续炸（元素已经不在 DOM 里）
    closeDOM()
    domToken += 1
    isOpen = true
    // 每次炸开只出一种形态，但种类按 弹窗 → 爱心 → 弹幕 轮换（原来是纯随机，节奏忽大忽小）
    const kind = forceKind || KINDS[kindCursor++ % KINDS.length]
    currentKind = kind
    kindNow = kind
    if (kind === 'heart') {
      return openHearts(onReady)
    }
    if (kind === 'danmaku') {
      const n = openDanmaku()
      // 弹幕是持续补流，没有"铺完"的时刻，给 1.1s 让画面先有内容
      pendingReady = onReady
      readyDue = performance.now() + 1100
      return n
    }
    return openPopups(count, extra, onReady)
  }

  /** 从随机空位生成一张弹窗（避开中心蛋糕区与已有卡），成功返回 true */
  function spawnRandomPopup() {
    const W = window.innerWidth
    const H = window.innerHeight
    const cx = W / 2
    const cy = H * 0.52

    for (let t = 0; t < 60; t++) {
      const w = Math.min(W - 40, 148 + Math.random() * 190)
      const h = Math.min(H - 90, 70 + Math.random() * 104)
      const x = w / 2 + 12 + Math.random() * Math.max(1, W - w - 24)
      const y = h / 2 + 50 + Math.random() * Math.max(1, H - h - 130)
      // 超椭圆禁区：蛋糕的屏幕占比很大，用椭圆留白会被四角切进来
      const dx = Math.max(0, Math.abs(x - cx) - w * 0.28) / (W * 0.34)
      const dy = Math.max(0, Math.abs(y - cy) - h * 0.28) / (H * 0.44)
      if (Math.pow(dx, 2.4) + Math.pow(dy, 2.4) < 1) continue // 中心留给蛋糕
      if (y < 118 && Math.abs(x - cx) < W * 0.26) continue
      if (y < 112 && x > W - 470) continue
      if (y > H - 158 && Math.abs(x - cx) < W * 0.24) continue
      let clash = false
      for (const q of popups) {
        if (q.kind !== 'popup') continue
        if (Math.abs(x - q.x) < (w + q.w) * 0.46 && Math.abs(y - q.y) < (h + q.h) * 0.46) {
          clash = true
          break
        }
      }
      if (clash) continue

      const text = BLESSINGS[Math.floor(Math.random() * BLESSINGS.length)]
      try {
      spawnOne(
        'popup',
        {
          x,
          y,
          w,
          h,
          text,
          pal: PALETTE[Math.floor(Math.random() * PALETTE.length)],
          rot: (Math.random() - 0.5) * 12,
          radius: 5 + Math.round(Math.random() * 10),
          variant: floodPopups % 7,
        },
        floodPopups,
        40,
      )
      } catch (err) {
        console.error('[popup] spawn failed', err)
        return false
      }
      floodPopups += 1
      return true
    }
    return false
  }

  /**
   * 吹灭蜡烛后的新形态：故障弹窗与弹幕一波一波涌上来，
   * 直到铺满整屏；中心始终留给蛋糕。
   */
  function flood() {
    burstQueue.length = 0
    closeDOM()
    domToken += 1
    isOpen = true
    floodOn = true
    floodAcc = 0
    floodPopups = 0
    currentKind = 'flood'
    kindNow = 'flood'
    layer.classList.add('flood-time')
    titleOn = false

    const H = window.innerHeight
    danmakuState.tracks = Math.max(2, Math.floor((H - 56 - 96) / 58))
    danmakuState.lastAt = new Array(danmakuState.tracks).fill(-1e9)
    danmakuState.next = 0
    orbitEls.length = 0

    // 起步就要有压迫感：一次性先铺 12 张卡 + 6 条弹幕 + 2 颗爱心，不等帧驱动慢慢爬
    for (let i = 0; i < 12; i++) spawnRandomPopup()
    for (let i = 0; i < 6; i++) spawnDanmaku(true)
    for (let i = 0; i < 2; i++) {
      spawnOne(
        'heart',
        {
          x: window.innerWidth * (0.1 + Math.random() * 0.8),
          y: window.innerHeight * (0.12 + Math.random() * 0.7),
          size: 132 + Math.random() * 138,
          pal: PALETTE[Math.floor(Math.random() * PALETTE.length)],
          rot: (Math.random() - 0.5) * 24,
        },
        i,
        2,
      )
    }
    return popups.length
  }

  /** 从屏幕上方缓缓飘落的爱心（纯 CSS 动画，走合成层，几乎不耗 CPU） */
  function openHeartRain(n = 10) {
    const W = window.innerWidth
    for (let i = 0; i < n; i++) {
      const size = 56 + Math.random() * 96
      const el = document.createElement('div')
      el.className = 'heart-fall'
      el.style.left = Math.round(Math.random() * (W - size)) + 'px'
      el.style.width = size + 'px'
      el.style.height = size + 'px'
      el.style.setProperty('--drift', Math.round((Math.random() - 0.5) * 200) + 'px')
      el.style.animationDuration = `${16 + Math.random() * 12}s` // 16~28s 落到底，很慢
      el.style.animationDelay = `${(i * 1.5 + Math.random()).toFixed(2)}s`
      el.style.zIndex = String(1 + Math.floor(Math.random() * 3))

      const cv = document.createElement('canvas')
      drawHeart(
        cv,
        {
          w: size,
          h: size,
          pal: PALETTE[Math.floor(Math.random() * PALETTE.length)],
          variant: Math.floor(Math.random() * 7),
          scaleSeed: 0.85 + Math.random() * 0.25,
        },
        dpr,
      )
      el.appendChild(cv)
      layer.appendChild(el)
      el.addEventListener('animationend', () => el.remove())
    }
  }

  /** 满屏霓虹爱心：先算位置，交给队列分批画 */
  function openHearts(onReady = null) {
    const W = window.innerWidth
    const H = window.innerHeight
    const n = 11 + Math.floor(Math.random() * 4)
    const rx = Math.min(W, H) * 0.3
    const ry = Math.min(W, H) * 0.33
    const plan = []

    for (let i = 0; i < n; i++) {
      let x = W / 2
      let y = H / 2
      for (let t = 0; t < 26; t++) {
        x = 70 + Math.random() * (W - 140)
        y = 80 + Math.random() * (H - 190)
        const nx = (x - W / 2) / rx
        const ny = (y - H * 0.52) / ry
        if (nx * nx + ny * ny > 1) break
      }
      plan.push({
        x,
        y,
        size: 118 + Math.random() * 152, // 爱心整体放大一档
        pal: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        rot: (Math.random() - 0.5) * 26,
      })
    }

    queueSpawn('heart', plan, onReady, 1, 0.9) // 一颗一颗来，间隔再拉长
    openHeartRain(8) // 同时从上方飘落一批
    return plan.length
  }

  /** 赛博弹幕：持续刷新 + 更大字号 + 彩色底块 + 部分绕蛋糕公转 */
  function openDanmaku() {
    const H = window.innerHeight
    const top = 56
    const trackH = 58 // 字号变大，轨道也要拉开
    const tracks = Math.max(2, Math.floor((H - top - 96) / trackH))
    danmakuState.tracks = tracks
    danmakuState.trackH = trackH
    danmakuState.top = top
    danmakuState.lastAt = new Array(tracks).fill(-1e9)
    danmakuState.next = 0
    orbitEls.length = 0

    // 起步给 3 条垫底（之前只 1 条，开头太空），之后交给 update 一条一条补
    for (let i = 0; i < Math.min(3, tracks); i++) spawnDanmaku(true)

    // 挑 3 条改成绕蛋糕公转，纵向错开
    for (let i = 0; i < 3; i++) {
      const el = spawnDanmaku(true)
      if (!el) continue
      el.style.animation = 'none'
      el.style.opacity = '0.95'
      el.style.left = '0px'
      el.style.top = '0px'
      orbitEls.push({
        el,
        a: (i / 3) * Math.PI * 2 + 0.35,
        R: 16 + i * 0.6,
        y: -7.5 + i * 5, // 上下拉开，不在同一高度叠字
        spin: 0.34 + i * 0.06,
      })
    }
    return popups.length
  }

  /** 生成一条弹幕（自动回收） */
  function spawnDanmaku(immediate = false, gapFactor = 0.5) {
    const H = window.innerHeight
    const pal = PALETTE[Math.floor(Math.random() * PALETTE.length)]
    const el = document.createElement('div')
    el.textContent = DANMAKU[Math.floor(Math.random() * DANMAKU.length)]
    const fs = Math.round(26 + Math.random() * 20) // 26~46px，再大一档
    el.style.color = pal.ink
    el.style.fontSize = fs + 'px'
    el.style.setProperty('--chip', pal.chip)

    const dur = 10 + Math.random() * 8 // 10~18s，停留更久
    const now = performance.now() / 1000

    // 轨道分配：轮询 + 冷却，同一条轨道要等上一条走开才复用
    const tracks = danmakuState.tracks
    let track = -1
    for (let t = 0; t < tracks; t++) {
      const cand = (danmakuState.next + t) % tracks
      if (now - danmakuState.lastAt[cand] > dur * gapFactor) { track = cand; break }
    }
    if (track < 0) return null // 全都在冷却，这一拍跳过，不硬塞
    danmakuState.next = (track + 1) % tracks
    danmakuState.lastAt[track] = now

    el.style.top = Math.round(danmakuState.top + track * danmakuState.trackH + Math.random() * 4) + 'px'
    el.style.animationDuration = dur.toFixed(1) + 's'
    el.style.animationDelay = immediate ? (-Math.random() * dur * 0.75).toFixed(2) + 's' : '0s'
    el.style.opacity = (0.8 + Math.random() * 0.2).toFixed(2)

    el.className = 'danmaku'
    const rec = { el, kind: 'danmaku' }
    el.addEventListener('animationend', () => {
      if (!el.isConnected) return
      el.remove()
      const i = popups.indexOf(rec)
      if (i >= 0) popups.splice(i, 1)
    })

    layer.appendChild(el)
    popups.push(rec)
    return el
  }

  function closeDOM() {
    floodOn = false
    layer?.classList.remove('flood-time')
    spawnQ = null
    pendingReady = null
    for (const p of popups) p.el.remove()
    popups.length = 0
  }

  /** 中央竖排「生日快乐」：四个字四种霓虹色 */
  let bigTitle = null
  let bigTimer = 0
  function showBigTitle(ms = 2000) {
    if (!bigTitle) {
      bigTitle = document.createElement('div')
      bigTitle.id = 'big-bday'
      const chars = [
        ['生', '#22e6ff'],
        ['日', '#ff3ab4'],
        ['快', '#b48bff'],
        ['乐', '#7dffd4'],
      ]
      chars.forEach(([ch, col], i) => {
        const sp = document.createElement('span')
        sp.textContent = ch
        sp.style.color = col
        sp.style.animationDelay = `${i * 0.14}s, ${i * 0.4}s`
        bigTitle.appendChild(sp)
      })
      document.body.appendChild(bigTitle)
    }
    // 炸开瞬间先留半拍，等粒子铺开再把字推上来，避免两个重活撞在一起
    clearTimeout(bigTimer)
    setTimeout(() => {
      if (!bigTitle) return
      bigTitle.classList.remove('on')
      void bigTitle.offsetWidth
      bigTitle.classList.add('on')
      document.body.classList.add('bday')
      // 标题期间压暗弹幕/弹窗，避免两层同时在动（视觉和性能都更稳）
      layer.classList.add('title-time')
      titleOn = true
      bigTimer = window.setTimeout(() => {
        bigTitle.classList.remove('on')
        document.body.classList.remove('bday')
        layer.classList.remove('title-time')
        titleOn = false
      }, ms)
    }, 160)
  }

  /** 立刻收起大标题（捏合看照片时用） */
  function hideBigTitle() {
    if (bigTitle) bigTitle.classList.remove('on')
    document.body.classList.remove('bday')
    layer.classList.remove('title-time')
    titleOn = false
    clearTimeout(bigTimer)
  }

  /** 全部炸开 → 粒子被蛋糕引力捕获，绕蛋糕公转 */
  let burstQueue = [] // 待炸元素（按时间逐个处理，不再一帧全炸）
  let burstAcc = 0
  let burstShardPer = 20

  /** 炸掉单个元素：DOM 向外飞散 + 从它当前位置甩出一把粒子 */
  function burstOne(p) {
    const r = p.el.getBoundingClientRect()
    p.bx = r.left + r.width / 2
    p.by = r.top + r.height / 2
    const dx = (p.bx - window.innerWidth / 2) * 0.5 + (Math.random() - 0.5) * 130
    const dy = (p.by - window.innerHeight / 2) * 0.35 + (Math.random() - 0.5) * 130
    p.el.style.setProperty('--dx', dx + 'px')
    p.el.style.setProperty('--dy', dy + 'px')
    p.el.classList.add('blown')

    // 炸开的一瞬间在该卡片位置放一圈冲击波：粒子本身是 3D 的，光靠点数看不出"爆"
    const shock = document.createElement('div')
    shock.className = 'shockwave'
    shock.style.left = p.bx + 'px'
    shock.style.top = p.by + 'px'
    const palette = (p.pal && p.pal.ink) || '#00f0ff'
    shock.style.setProperty('--sw', palette)
    shock.style.width = shock.style.height = Math.max(200, (p.w || 180) * 2.1) + 'px'
    layer.appendChild(shock)
    shock.addEventListener('animationend', () => shock.remove())

    // 每炸一张就震一下：卡片越大震得越狠，连续炸开时震动会叠加（有上限）
    if (onBurst) onBurst(Math.min(1, 0.45 + (p.w || 180) / 520))

    const origin = screenToWorld(p.bx, p.by, 24)
    for (let k = 0; k < burstShardPer; k++) {
      if (parts.length >= MAX) break
      const rr = 12.5 + Math.random() * 4.5
      parts.push({
        ox: origin.x + (Math.random() - 0.5) * 13,
        oy: origin.y + (Math.random() - 0.5) * 9,
        oz: (Math.random() - 0.5) * 12,
        angle: Math.atan2(origin.y, origin.x) + (Math.random() - 0.5) * 0.7,
        radius: rr,
        spin: 0.62 + (17 - rr) * 0.055, // 开普勒式：内圈更快，同向公转
        y0: (Math.random() - 0.5) * 1.6, // 薄盘：只留一点厚度
        tilt: 0.21 + Math.random() * 0.1,
        seed: Math.random(),
        size: 1.9 + Math.random() * 2.8, // 炸开的颗粒要够大才看得出"爆"
        cake: sampleCakeTarget(),
        birth: burstAcc, // 出生时间：越晚出生的粒子越晚起飞
      })
    }

    for (let i = 0; i < parts.length; i++) {
      seedArr[i] = parts[i].seed
      sizeArr[i] = parts[i].size
    }
    geo.attributes.aSeed.needsUpdate = true
    geo.attributes.aSize.needsUpdate = true
    geo.setDrawRange(0, parts.length)
    points.visible = true
  }

  function burst(showTitle = false) {
    if (!isOpen) return false
    isOpen = false
    floodOn = false
    burstTime = 0
    fading = false
    fade = 1
    parts.length = 0
    burstAcc = 0
    scatterMode = false // 握拳：这一轮粒子最后收成蛋糕

    // 逐个排队：元素一个接一个地炸，前面炸完的粒子已经飞起来了，
    // 后面的卡片还在原处——视觉上是"一串撕开"，而不是一帧全没。
    const n = Math.max(1, popups.length)
    const stagger = Math.min(0.24, Math.max(0.11, 7.2 / n)) // 46 张 ≈ 7.2s 才全部炸完
    burstQueue = popups.map((p, i) => ({ p, at: 0.3 + i * stagger }))
    burstShardPer = Math.max(8, Math.floor(MAX / n))

    flash.classList.remove('on')
    void flash.offsetWidth
    flash.classList.add('on')
    if (showTitle) showBigTitle()
    return true
  }

  /**
   * 张开手 / 进入粒子态：把所有已炸开的粒子改成「满屏散开」。
   * 每个粒子重新分一个屏幕落点，之后原地绕一会儿就一路飘到落点，
   * 之后靠 update 里的慢速游走一直到处跑，不再聚成蛋糕的光粒轮廓。
   */
  function disperse() {
    if (!parts.length) return
    scatterMode = true
    for (const p of parts) {
      p.home = sampleScreenHome()
      p.disperseAt = burstTime
    }
  }

  /** 抽照片时让粒子淡出，别抢画面的主角 */
  function setFade(fast = false) {
    fading = true
    fade = fast ? 0.35 : 1
  }

  const _pv = new THREE.Vector3()

  function update(dt, t) {
    mat.uniforms.uTime.value = t

    if (pendingReady && performance.now() >= readyDue) {
      const cb = pendingReady
      pendingReady = null
      cb?.()
    }

    /* FLOOD：每 0.22s 放一个，弹窗先填满再补弹幕，直到满屏 */
    if (floodOn) {
      floodAcc += dt
      if (floodAcc > 0.095) {
        floodAcc = 0
        const nPopup = popups.filter((p) => p.kind === 'popup').length
        const nHeart = popups.filter((p) => p.kind === 'heart').length
        // 每 7 个里插一个爱心：大颗、颜色重，撑画面最快
        if (nHeart < 14 && popups.length % 7 === 3) {
          spawnOne(
            'heart',
            {
              x: window.innerWidth * (0.12 + Math.random() * 0.76),
              y: window.innerHeight * (0.14 + Math.random() * 0.72),
              size: 84 + Math.random() * 96,
              pal: PALETTE[Math.floor(Math.random() * PALETTE.length)],
              rot: (Math.random() - 0.5) * 24,
            },
            popups.length,
            0,
          )
        } else if (nPopup < 44 && (Math.random() < 0.62 || popups.length < 16)) {
          if (!spawnRandomPopup() && popups.length < 90) spawnDanmaku(true, 0.85)
        } else if (popups.length < 90) {
          spawnDanmaku(true, 0.85)
        }
      }
    }

    /* 分批放出：每 gap 秒 2 个，单帧最多放 3 波，低帧率也不会雪崩 */
    if (spawnQ) {
      const q = spawnQ
      if (q.token !== domToken) {
        spawnQ = null
      } else {
        q.acc += dt
        let waves = 0
        while (q.acc >= q.gap && q.made < q.plan.length && waves < 3) {
          q.acc -= q.gap
          waves += 1
          for (let c = 0; c < q.per && q.made < q.plan.length; c++, q.made++) {
            spawnOne(q.kind, q.plan[q.made], q.made, q.plan.length)
          }
        }
        if (q.made >= q.plan.length) {
          const cb = q.onReady
          spawnQ = null
          cb?.()
        }
      }
    }

    // 弹幕：持续刷新（约 6 条/秒），画面永远不空
    if (isOpen && kindNow === 'danmaku') {
      danmakuState.acc += dt
      if (!titleOn && danmakuState.acc > 0.7 && popups.length < 64) {
        danmakuState.acc = 0
        spawnDanmaku(false)
      }
    }

    // 部分弹幕绕蛋糕公转：把 3D 轨道点投影回屏幕
    if (orbitEls.length) {
      for (const o of orbitEls) {
        o.a += o.spin * dt
        _pv.set(Math.cos(o.a) * o.R, o.y, Math.sin(o.a) * o.R).project(camera)
        if (_pv.z > 1) {
          o.el.style.opacity = '0'
          continue
        }
        const sx = (_pv.x * 0.5 + 0.5) * window.innerWidth
        const sy = (-_pv.y * 0.5 + 0.5) * window.innerHeight
        const depth = (_pv.z + 1) / 2 // 0 近 1 远
        o.el.style.left = '0px'
        o.el.style.top = '0px'
        o.el.style.transform = `translate(-50%, -50%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) scale(${(1.08 - depth * 0.35).toFixed(3)})`
        o.el.style.opacity = (0.95 - depth * 0.45).toFixed(2)
      }
    }

    if (burstTime >= 0) burstTime += dt

    // 逐个炸开：到点的元素才真正爆成粒子
    if (burstQueue.length) {
      burstAcc += dt
      while (burstQueue.length && burstQueue[0].at <= burstAcc) {
        burstOne(burstQueue.shift().p)
      }
      if (!burstQueue.length) {
        const token = domToken
        setTimeout(() => {
          if (token === domToken) closeDOM()
        }, 520)
      }
    }

    if (!parts.length) return

    if (fading) fade = Math.max(0, fade - dt * 1.6)

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      const age = burstTime - (p.birth || 0)
      const k = Math.min(1, Math.max(0, (age - 0.5) / 3.2)) // 先把卡片"化开"，再慢慢飘向轨道
      const ease = 1 - Math.pow(1 - k, 3)
      const a = p.angle + p.spin * burstTime * 1.1
      const rr = p.radius * (0.55 + 0.45 * ease)
      let tx = Math.cos(a) * rr
      let ty = p.y0 * ease + Math.sin(a) * rr * p.tilt
      let tz = Math.sin(a) * rr

      if (scatterMode) {
        // 满屏散开：先绕一小段，再各自飘向自己的屏幕落点，之后一直慢速游走
        const home = p.home || (p.home = sampleScreenHome())
        const since = burstTime - (p.disperseAt || 0)
        const dk = Math.max(0, Math.min(1, (since - 0.15) / 2.8))
        const de = dk * dk * (3 - 2 * dk)
        const wx = Math.sin(t * 0.5 + p.seed * 41) * 2.6
        const wy = Math.cos(t * 0.41 + p.seed * 29) * 2.1
        const wz = Math.sin(t * 0.33 + p.seed * 17) * 2.2
        tx += (home.x + wx - tx) * de
        ty += (home.y + wy - ty) * de
        tz += (home.z + wz - tz) * de
      } else {
        // 飞进轨道之后再"收"到蛋糕表面：炸开 → 绕盘 → 组成蛋糕
        const settle = Math.max(0, Math.min(1, (age - 3.4) / 5.0))
        if (settle > 0) {
          const se = settle * settle * (3 - 2 * settle)
          const wob = Math.sin(burstTime * 2.2 + p.seed * 9) * 0.16
          tx += (p.cake.x + wob - tx) * se
          ty += (p.cake.y + Math.cos(burstTime * 1.9 + p.seed * 7) * 0.16 - ty) * se
          tz += (p.cake.z + wob - tz) * se
        }
      }

      posArr[i * 3] = p.ox + (tx - p.ox) * ease
      posArr[i * 3 + 1] = p.oy + (ty - p.oy) * ease
      posArr[i * 3 + 2] = p.oz + (tz - p.oz) * ease
    }
    geo.attributes.position.needsUpdate = true

    // 用 alpha 表达淡出：粒子材质没有 opacity，靠 material.uniforms 不易改，
    // 直接把点尺寸收小（视觉上等效变暗）
    mat.uniforms.uPR.value = (fading ? fade : 1) * Math.min(window.devicePixelRatio || 1, 1.5)
    if (fading && fade <= 0.01) {
      points.visible = false
      geo.setDrawRange(0, 0)
      parts.length = 0
      fading = false
    }
  }

  /** 手在屏幕上移动时，整层弹窗跟着轻微位移（视差） */
  function setParallax(x, y) {
    if (!layer) return
    layer.style.transform =
      Math.abs(x) < 0.4 && Math.abs(y) < 0.4 ? '' : `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
  }

  /** 全屏白闪（吹灭蜡烛 / 炸开的打击感） */
  function hitFlash() {
    if (!flash) return
    flash.classList.remove('on')
    void flash.offsetWidth
    flash.classList.add('on')
  }

  function reset() {
    isOpen = false
    burstQueue.length = 0
    if (bigTitle) bigTitle.classList.remove('on')
    document.body.classList.remove('bday')
    orbitEls.length = 0
    danmakuState.acc = 0
    closeDOM()
    burstTime = -1
    parts.length = 0
    geo.setDrawRange(0, 0)
    points.visible = false
    fading = false
    fade = 1
  }

  return {
    open,
    flood,
    burst,
    showTitle: showBigTitle,
    hideTitle: hideBigTitle,
    setParallax,
    disperse,
    flash: hitFlash,
    setFade,
    update,
    reset,
    get active() {
      return isOpen
    },
    get kind() {
      return currentKind
    },
    get count() {
      return popups.length
    },
    get hasShards() {
      return parts.length > 0
    },
  }
}
