/* ============================================================
   终章文字设置：年龄 + 祝福语
   - 右上角「导入文件夹」旁边一个「设置」按钮，点开一个小面板
   - 年龄可以留空（只剩祝福语），祝福语也能留空（只显示「生日快乐」）
   - 和 memories-editor 共用 localStorage 的 memories-data-v1，
     多写两个字段 finaleAge / finaleWord，同时同步 finaleText 保持兼容
   ============================================================ */

const KEY = 'memories-data-v1'
const DEFAULT_WORD = '生日快乐'

function loadCfg() {
  try {
    const raw = localStorage.getItem(KEY)
    const o = raw ? JSON.parse(raw) : {}
    return o && typeof o === 'object' ? o : {}
  } catch (e) {
    return {}
  }
}

function saveCfg(cfg) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg))
  } catch (e) {
    /* 隐私模式忽略 */
  }
}

/** 当前生效的文字：优先 finaleAge/finaleWord，老数据从 finaleText 里拆 */
function readCurrent() {
  const g = loadCfg().global || {}
  let age = g.finaleAge
  let word = g.finaleWord
  if ((age == null || age === '') && typeof g.finaleText === 'string') {
    const m = g.finaleText.match(/^\s*(\d+)\s*岁\s*[，,、\s]*(.*)$/)
    if (m) {
      if (age == null) age = m[1]
      if (!word) word = m[2]
    }
  }
  return {
    age: age == null ? '19' : String(age).replace(/\D/g, ''),
    word: typeof word === 'string' && word.trim() ? word.trim() : DEFAULT_WORD,
  }
}

/** 组合成终章那一行字：年龄空 → 只有祝福语 */
export function composeFinaleText(age, word) {
  const a = String(age == null ? '' : age).replace(/\D/g, '')
  const w = String(word == null ? '' : word).trim() || DEFAULT_WORD
  return a ? `${a}岁，${w}` : w
}

function injectStyle() {
  if (document.getElementById('age-panel-style')) return
  const st = document.createElement('style')
  st.id = 'age-panel-style'
  st.textContent = `
#age-panel {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: none;
  align-items: center;
  justify-content: center;
  background: rgba(2, 5, 9, .72);
  backdrop-filter: blur(6px);
}
#age-panel.on { display: flex; }
.ap-card {
  width: min(360px, calc(100vw - 40px));
  padding: 22px 22px 18px;
  background: linear-gradient(160deg, rgba(9, 14, 20, .98), rgba(5, 9, 14, .98));
  border: 1px solid rgba(252, 238, 10, .38);
  box-shadow: 0 0 0 1px rgba(0, 240, 255, .16), 0 24px 70px -20px rgba(0, 240, 255, .45);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
  color: #eaf7ff;
  font: 12px/1.6 "Songti SC", "Microsoft YaHei", system-ui, sans-serif;
  animation: apIn .22s ease-out;
}
@keyframes apIn { from { opacity: 0; transform: translateY(8px) scale(.98); } }
.ap-title {
  font: 700 13px/1 "JetBrains Mono", Consolas, monospace;
  letter-spacing: .22em;
  color: #fcee0a;
  margin-bottom: 16px;
}
.ap-row { display: block; margin-bottom: 12px; }
.ap-row span {
  display: block;
  margin-bottom: 5px;
  font-size: 10px;
  letter-spacing: .18em;
  color: rgba(0, 240, 255, .8);
  text-transform: uppercase;
}
.ap-row input {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 11px;
  background: rgba(0, 240, 255, .05);
  border: 1px solid rgba(0, 240, 255, .28);
  color: #fff;
  font: 14px/1.4 "JetBrains Mono", Consolas, monospace;
  outline: none;
}
.ap-row input:focus { border-color: #fcee0a; box-shadow: 0 0 14px -4px rgba(252, 238, 10, .8); }
.ap-preview {
  margin: 4px 0 16px;
  padding: 9px 11px;
  border-left: 2px solid #ff2d95;
  background: rgba(255, 45, 149, .08);
  font-size: 13px;
  letter-spacing: .06em;
}
.ap-preview b { color: #fff; font-weight: 700; }
.ap-btns { display: flex; gap: 10px; justify-content: flex-end; }
.ap-btns button {
  padding: 8px 20px;
  background: transparent;
  border: 1px solid rgba(252, 238, 10, .5);
  color: #fcee0a;
  font: 600 11px/1 "JetBrains Mono", Consolas, monospace;
  letter-spacing: .16em;
  cursor: pointer;
  transition: all .18s ease;
}
.ap-btns button:hover { background: #fcee0a; color: #08090b; }
.ap-btns button.ghost { border-color: rgba(255, 255, 255, .25); color: rgba(255, 255, 255, .7); }
.ap-btns button.ghost:hover { background: rgba(255, 255, 255, .14); color: #fff; }
.ap-note { margin-top: 12px; font-size: 10px; color: rgba(234, 247, 255, .45); letter-spacing: .04em; }
`
  document.head.appendChild(st)
}

function buildPanel() {
  const wrap = document.createElement('div')
  wrap.id = 'age-panel'
  wrap.innerHTML = `
    <div class="ap-card">
      <div class="ap-title">FINALE TEXT</div>
      <label class="ap-row">
        <span>年龄（可留空）</span>
        <input id="ap-age" inputmode="numeric" maxlength="3" placeholder="留空则不显示年龄">
      </label>
      <label class="ap-row">
        <span>祝福语</span>
        <input id="ap-word" maxlength="14" placeholder="生日快乐">
      </label>
      <div class="ap-preview">预览：<b id="ap-prev">19岁，生日快乐</b></div>
      <div class="ap-btns">
        <button class="ghost" id="ap-cancel">取消</button>
        <button id="ap-save">保存</button>
      </div>
      <div class="ap-note">只影响许愿成功后的那行粒子字，保存后下一次播放生效。</div>
    </div>
  `
  document.body.appendChild(wrap)
  return wrap
}

export function initAgeSettings() {
  injectStyle()
  const panel = buildPanel()
  const btn = document.getElementById('age-btn')
  const ageEl = panel.querySelector('#ap-age')
  const wordEl = panel.querySelector('#ap-word')
  const prevEl = panel.querySelector('#ap-prev')

  const refreshPreview = () => {
    prevEl.textContent = composeFinaleText(ageEl.value, wordEl.value)
  }

  const open = () => {
    const cur = readCurrent()
    ageEl.value = cur.age
    wordEl.value = cur.word
    refreshPreview()
    panel.classList.add('on')
    setTimeout(() => ageEl.focus(), 30)
  }
  const close = () => panel.classList.remove('on')

  const save = () => {
    const age = ageEl.value.replace(/\D/g, '').slice(0, 3)
    const word = wordEl.value.trim() || DEFAULT_WORD
    const cfg = loadCfg()
    cfg.global = cfg.global || {}
    cfg.global.finaleAge = age
    cfg.global.finaleWord = word
    cfg.global.finaleText = composeFinaleText(age, word)
    saveCfg(cfg)
    close()
    window.dispatchEvent(new CustomEvent('cake:finale-text', { detail: cfg.global.finaleText }))
  }

  btn?.addEventListener('click', open)
  panel.querySelector('#ap-save').addEventListener('click', save)
  panel.querySelector('#ap-cancel').addEventListener('click', close)
  panel.addEventListener('click', (e) => {
    if (e.target === panel) close()
  })
  ageEl.addEventListener('input', refreshPreview)
  wordEl.addEventListener('input', refreshPreview)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('on')) close()
  })
  // 输入框里按回车直接保存
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save()
  })
}
