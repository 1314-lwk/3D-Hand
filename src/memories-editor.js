/* ============================================================
   回忆编辑器：改事件 / 文案 / 照片 / 元素 / 字幕字号与打字速度
   数据存 localStorage，可导出 JSON
   ============================================================ */

const CSS = `
#mem-editor {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(2, 6, 12, 0.82);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-family: ui-monospace, 'PingFang SC', monospace;
  color: #dceaf5;
}
#mem-editor .me-panel {
  width: min(920px, 94vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  background: #060d14;
  border: 1px solid rgba(34, 230, 255, 0.28);
  box-shadow: 0 40px 120px rgba(0, 0, 0, 0.75), inset 0 0 60px rgba(34, 230, 255, 0.04);
  overflow: hidden;
}
.me-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
  border-bottom: 1px solid rgba(34, 230, 255, 0.16);
  font-size: 12px;
  letter-spacing: 0.16em;
  color: #7dffd4;
}
.me-head .me-total { margin-left: auto; color: #22e6ff; letter-spacing: 0.1em; }
.me-close {
  width: 26px; height: 26px; border-radius: 6px; cursor: pointer;
  background: rgba(34, 230, 255, 0.08); color: #9fd8ea;
  border: 1px solid rgba(34, 230, 255, 0.25); font-size: 14px; line-height: 1;
}
.me-globals {
  display: flex; flex-wrap: wrap; gap: 22px;
  padding: 12px 18px;
  border-bottom: 1px solid rgba(34, 230, 255, 0.12);
  background: rgba(34, 230, 255, 0.03);
}
.me-range { display: flex; align-items: center; gap: 10px; font-size: 11px; color: #9fb8c9; }
.me-range input[type=range] { width: 150px; accent-color: #22e6ff; }
.me-range b { color: #eaf7ff; font-weight: 500; min-width: 56px; }
.me-list::-webkit-scrollbar { width: 8px; }
.me-list::-webkit-scrollbar-thumb { background: rgba(34,230,255,0.25); border-radius: 4px; }
.me-list::-webkit-scrollbar-track { background: transparent; }
.me-list { scrollbar-width: thin; scrollbar-color: rgba(34,230,255,0.28) transparent; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 12px; }
.me-card {
  border: 1px solid rgba(34, 230, 255, 0.16);
  border-radius: 8px;
  padding: 12px;
  background: rgba(8, 18, 26, 0.7);
}
.me-row { display: flex; gap: 10px; margin-bottom: 8px; align-items: center; }
.me-row:last-child { margin-bottom: 0; }
.me-idx { color: #22e6ff; font-size: 11px; opacity: 0.8; width: 26px; }
.me-dur { color: #7dffd4; font-size: 11px; margin-left: auto; }
#mem-editor input[type=text], #mem-editor input[type=date], #mem-editor input[type=number], #mem-editor textarea {
  flex: 1; min-width: 0;
  background: rgba(2, 10, 16, 0.8);
  border: 1px solid rgba(34, 230, 255, 0.2);
  border-radius: 5px; color: #eaf7ff;
  font: 12px/1.6 ui-monospace, monospace;
  padding: 6px 9px; outline: none;
}
#mem-editor input:focus, #mem-editor textarea:focus { border-color: rgba(34, 230, 255, 0.6); }
#mem-editor textarea { resize: vertical; min-height: 54px; }
.me-mini { width: 78px; flex: 0 0 auto; }
.me-btn {
  cursor: pointer; border-radius: 5px; padding: 5px 10px;
  background: rgba(34, 230, 255, 0.08); color: #9fd8ea;
  border: 1px solid rgba(34, 230, 255, 0.25);
  font: 11px ui-monospace, monospace;
}
.me-btn:hover { color: #eaf7ff; border-color: rgba(34, 230, 255, 0.6); }
.me-btn.danger { border-color: rgba(255, 90, 140, 0.35); color: #ff9ab5; }
.me-photos { display: flex; flex-wrap: wrap; gap: 8px; }
.me-thumb { position: relative; width: 72px; height: 54px; border-radius: 5px; overflow: hidden; border: 1px solid rgba(34, 230, 255, 0.25); }
.me-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.me-thumb button {
  position: absolute; top: 1px; right: 1px; width: 16px; height: 16px;
  border: 0; border-radius: 50%; cursor: pointer;
  background: rgba(0, 0, 0, 0.7); color: #ff9ab5; font-size: 10px; line-height: 1;
}
.me-foot {
  display: flex; gap: 10px; align-items: center;
  padding: 12px 18px; border-top: 1px solid rgba(34, 230, 255, 0.16);
}
.me-foot .spacer { flex: 1; }
.me-hint { font-size: 10px; color: #6a8798; letter-spacing: 0.08em; }
`

const ELEM_TYPES = [
  ['place', '◈ 地点'],
  ['weather', '☀ 天气'],
  ['tag', '# 标签'],
  ['quote', '❝ 金句'],
]

function el(tag, cls, html) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (html != null) n.innerHTML = html
  return n
}

export function openMemoriesEditor({ data, onChange, onPreview }) {
  if (document.getElementById('mem-editor')) return

  if (!document.getElementById('mem-editor-style')) {
    const st = document.createElement('style')
    st.id = 'mem-editor-style'
    st.textContent = CSS
    document.head.appendChild(st)
  }

  const model = JSON.parse(JSON.stringify(data || { memories: [] }))
  model.global = model.global || {}
  if (!model.global.captionSize) model.global.captionSize = 20
  if (!model.global.typingMs) model.global.typingMs = 56
  if (!model.global.photoHold) model.global.photoHold = 2.4
  if (!Number.isFinite(Number(model.global.wishTilt))) model.global.wishTilt = 15
  if (!Number(model.global.wishSeconds)) model.global.wishSeconds = 10
  if (typeof model.global.finaleText !== 'string' || !model.global.finaleText.trim()) {
    model.global.finaleText = '19岁，生日快乐'
  }
  model.memories = model.memories || []

  const root = el('div', '', '')
  root.id = 'mem-editor'
  root.innerHTML = `
    <div class="me-panel">
      <div class="me-head">
        <span>回忆编辑器</span>
        <span class="me-total" id="me-total"></span>
        <button class="me-close" id="me-close">×</button>
      </div>
      <div class="me-globals">
        <label class="me-range">字幕字号
          <input type="range" id="me-size" min="14" max="36" step="1">
          <b id="me-size-v"></b>
        </label>
        <label class="me-range">打字速度
          <input type="range" id="me-speed" min="18" max="120" step="2">
          <b id="me-speed-v"></b>
        </label>
        <label class="me-range">每张照片
          <input type="range" id="me-photo" min="1" max="6" step="0.2">
          <b id="me-photo-v"></b>
        </label>
        <label class="me-range">许愿俯视
          <input type="range" id="me-tilt" min="0" max="45" step="1">
          <b id="me-tilt-v"></b>
        </label>
        <label class="me-range">许愿倒计时
          <input type="range" id="me-seconds" min="3" max="30" step="1">
          <b id="me-seconds-v"></b>
        </label>
        <label class="me-range" style="flex:1;min-width:230px">终章文字
          <input type="text" id="me-finale" maxlength="20" placeholder="19岁，生日快乐" style="flex:1;min-width:120px">
        </label>
      </div>
      <div class="me-list" id="me-list"></div>
      <div class="me-foot">
        <button class="me-btn" id="me-add">+ 新增事件</button>
        <span class="me-hint">时长按内容自动算；「许愿俯视 / 倒计时」下次进入许愿时生效；「终章文字」下次握拳定格时生效</span>
        <span class="spacer"></span>
        <button class="me-btn danger" id="me-clear">清除本地</button>
        <button class="me-btn" id="me-export">导出 JSON</button>
        <button class="me-btn" id="me-play">保存并预览</button>
      </div>
    </div>
  `
  document.body.appendChild(root)

  const listEl = root.querySelector('#me-list')
  const sizeEl = root.querySelector('#me-size')
  const speedEl = root.querySelector('#me-speed')

  const photoEl = root.querySelector('#me-photo')
  const tiltEl = root.querySelector('#me-tilt')
  const secondsEl = root.querySelector('#me-seconds')
  const finaleEl = root.querySelector('#me-finale')
  sizeEl.value = model.global.captionSize
  speedEl.value = model.global.typingMs
  photoEl.value = model.global.photoHold
  tiltEl.value = model.global.wishTilt
  secondsEl.value = model.global.wishSeconds
  finaleEl.value = model.global.finaleText || ''

  /** 与 memories.js 的 eventDuration 保持一致 */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  function duration(ev) {
    if (Number(ev.hold) > 0) return clamp(Number(ev.hold), 1.2, 20)
    const photos = Math.min(6, (ev.photos || []).length)
    const len = (ev.caption || '').length
    const hasQuote = (ev.elements || []).some((e) => e.type === 'quote')
    const read = clamp(len * 0.08, 1.4, 3.4)
    const hold = Number(model.global.photoHold) > 0 ? clamp(model.global.photoHold, 1, 6) : 2.4
    return clamp(0.9 + photos * hold + read + (hasQuote ? 1.2 : 0) + (photos ? 0 : 0.8), 3, 14)
  }

  function total() {
    return model.memories.reduce((s, ev) => s + duration(ev), 0)
  }

  function elemOf(ev, type) {
    return (ev.elements || []).find((e) => e.type === type)?.value || ''
  }

  function setElem(ev, type, value) {
    ev.elements = ev.elements || []
    const i = ev.elements.findIndex((e) => e.type === type)
    if (!value) {
      if (i >= 0) ev.elements.splice(i, 1)
      return
    }
    if (i >= 0) ev.elements[i].value = value
    else ev.elements.push({ type, value })
  }

  function render() {
    root.querySelector('#me-total').textContent = `${model.memories.length} 段 · 约 ${total().toFixed(1)} 秒`
    root.querySelector('#me-size-v').textContent = model.global.captionSize + 'px'
    root.querySelector('#me-speed-v').textContent = model.global.typingMs + 'ms/字'
    root.querySelector('#me-photo-v').textContent = Number(model.global.photoHold).toFixed(1) + 's'
    root.querySelector('#me-tilt-v').textContent = model.global.wishTilt + '°'
    root.querySelector('#me-seconds-v').textContent = model.global.wishSeconds + 's'

    listEl.innerHTML = ''
    model.memories.forEach((ev, i) => {
      const card = el('div', 'me-card')
      card.innerHTML = `
        <div class="me-row">
          <span class="me-idx">${String(i + 1).padStart(2, '0')}</span>
          <input type="text" data-k="title" placeholder="事件名（必填）" value="${(ev.title || '').replace(/"/g, '&quot;')}">
          <input type="text" class="me-mini" data-k="date" placeholder="2025-04-18" value="${ev.date || ''}">
          <span class="me-dur">${duration(ev).toFixed(1)}s</span>
        </div>
        <div class="me-row">
          <textarea data-k="caption" placeholder="当时发生了什么…">${ev.caption || ''}</textarea>
        </div>
        <div class="me-row">
          ${ELEM_TYPES.map(([t, label]) => `
            <input type="text" data-e="${t}" placeholder="${label}" value="${(elemOf(ev, t) || '').replace(/"/g, '&quot;')}">
          `).join('')}
        </div>
        <div class="me-row">
          <div class="me-photos" id="ph-${i}"></div>
          <button class="me-btn" data-act="addphoto">+ 照片</button>
          <input type="number" class="me-mini" data-k="hold" min="0" max="20" step="0.5"
                 placeholder="时长" value="${ev.hold || ''}" title="留空=自动算">
          <button class="me-btn" data-act="up">↑</button>
          <button class="me-btn" data-act="down">↓</button>
          <button class="me-btn danger" data-act="del">删除</button>
        </div>
      `

      // 照片缩略图
      const ph = card.querySelector('#ph-' + i)
      ;(ev.photos || []).forEach((src, k) => {
        const t = el('div', 'me-thumb')
        t.innerHTML = `<img src="${src}" alt=""><button data-p="${k}">×</button>`
        t.querySelector('button').addEventListener('click', () => {
          ev.photos.splice(k, 1)
          render()
        })
        ph.appendChild(t)
      })

      // 文本输入
      card.querySelectorAll('[data-k]').forEach((inp) => {
        inp.addEventListener('input', () => {
          const k = inp.dataset.k
          if (k === 'hold') {
            const v = Number(inp.value)
            if (v > 0) ev.hold = v
            else delete ev.hold
          } else {
            ev[k] = inp.value
          }
          const d = card.querySelector('.me-dur')
          if (d) d.textContent = duration(ev).toFixed(1) + 's'
          root.querySelector('#me-total').textContent = `${model.memories.length} 段 · 约 ${total().toFixed(1)} 秒`
        })
      })

      // 元素
      card.querySelectorAll('[data-e]').forEach((inp) => {
        inp.addEventListener('input', () => {
          setElem(ev, inp.dataset.e, inp.value.trim())
          root.querySelector('#me-total').textContent = `${model.memories.length} 段 · 约 ${total().toFixed(1)} 秒`
        })
      })

      // 照片上传
      card.querySelector('[data-act="addphoto"]').addEventListener('click', () => {
        if ((ev.photos || []).length >= 6) {
          alert('单个事件最多 6 张照片')
          return
        }
        const fi = document.createElement('input')
        fi.type = 'file'
        fi.accept = 'image/*'
        fi.multiple = true
        fi.addEventListener('change', async () => {
          const files = [...(fi.files || [])]
          for (const f of files) {
            if ((ev.photos || []).length >= 6) break
            const src = await shrink(f)
            ev.photos = ev.photos || []
            ev.photos.push(src)
          }
          render()
        })
        fi.click()
      })

      card.querySelector('[data-act="up"]').addEventListener('click', () => {
        if (i === 0) return
        const t = model.memories[i - 1]
        model.memories[i - 1] = model.memories[i]
        model.memories[i] = t
        render()
      })
      card.querySelector('[data-act="down"]').addEventListener('click', () => {
        if (i >= model.memories.length - 1) return
        const t = model.memories[i + 1]
        model.memories[i + 1] = model.memories[i]
        model.memories[i] = t
        render()
      })
      card.querySelector('[data-act="del"]').addEventListener('click', () => {
        if (!confirm('删除这一段回忆？')) return
        model.memories.splice(i, 1)
        render()
      })

      listEl.appendChild(card)
    })
  }

  /** 图片压缩成 dataURL，控制 localStorage 体积 */
  function shrink(file, maxW = 1280, q = 0.82) {
    return new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, maxW / img.width)
        const cv = document.createElement('canvas')
        cv.width = Math.round(img.width * scale)
        cv.height = Math.round(img.height * scale)
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height)
        resolve(cv.toDataURL('image/jpeg', q))
      }
      img.onerror = () => resolve('')
      img.src = URL.createObjectURL(file)
    })
  }

  sizeEl.addEventListener('input', () => {
    model.global.captionSize = Number(sizeEl.value)
    root.querySelector('#me-size-v').textContent = model.global.captionSize + 'px'
  })
  speedEl.addEventListener('input', () => {
    model.global.typingMs = Number(speedEl.value)
    root.querySelector('#me-speed-v').textContent = model.global.typingMs + 'ms/字'
    root.querySelector('#me-photo-v').textContent = Number(model.global.photoHold).toFixed(1) + 's'
    root.querySelector('#me-tilt-v').textContent = model.global.wishTilt + '°'
    root.querySelector('#me-seconds-v').textContent = model.global.wishSeconds + 's'
  })

  photoEl.addEventListener('input', () => {
    model.global.photoHold = Number(photoEl.value)
    root.querySelector('#me-photo-v').textContent = model.global.photoHold.toFixed(1) + 's'
    // 只改文本，不重建 DOM：拖滑块时每帧重建 26 个卡片会直接卡死
    root.querySelector('#me-total').textContent =
      `${model.memories.length} 段 · 约 ${total().toFixed(1)} 秒`
    root.querySelectorAll('.me-card').forEach((c, i) => {
      const ev = model.memories[i]
      if (!ev) return
      const d = c.querySelector('.me-dur')
      if (d) d.textContent = duration(ev).toFixed(1) + 's'
    })
  })

  tiltEl.addEventListener('input', () => {
    model.global.wishTilt = Number(tiltEl.value)
    root.querySelector('#me-tilt-v').textContent = model.global.wishTilt + '°'
  })
  secondsEl.addEventListener('input', () => {
    model.global.wishSeconds = Number(secondsEl.value)
    root.querySelector('#me-seconds-v').textContent = model.global.wishSeconds + 's'
  })

  finaleEl.addEventListener('input', () => {
    model.global.finaleText = finaleEl.value
  })

  root.querySelector('#me-add').addEventListener('click', () => {
    model.memories.push({ title: '新的往事', date: '', caption: '', photos: [], elements: [] })
    render()
    listEl.scrollTop = listEl.scrollHeight
  })

  function save() {
    try {
      localStorage.setItem('memories-data-v1', JSON.stringify(model))
      return true
    } catch (e) {
      alert('本地存储已满，照片太多。可以导出 JSON 后减少照片。')
      return false
    }
  }

  root.querySelector('#me-close').addEventListener('click', () => {
    save()
    onChange && onChange(model)
    root.remove()
  })

  root.querySelector('#me-clear').addEventListener('click', () => {
    if (!confirm('清除本地保存，回到 memories.json 的默认数据？')) return
    localStorage.removeItem('memories-data-v1')
    location.reload()
  })

  root.querySelector('#me-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(model, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'memories.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  })

  root.querySelector('#me-play').addEventListener('click', () => {
    if (!save()) return
    root.remove()
    onPreview && onPreview(model)
  })

  render()
  return { close: () => root.remove() }
}
