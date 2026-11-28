/* ============================================================
   DOM HUD 控制层
   ============================================================ */

const $ = (sel) => document.querySelector(sel)

export function createHud() {
  const el = {
    boot: $('#boot'),
    btnCamera: $('#btn-camera'),
    btnSkip: $('#btn-skip'),
    monitor: $('#monitor'),
    monitorLog: $('#monitor-log'),
    monitorFps: $('#monitor-fps'),
    monitorCanvas: $('#monitor-canvas'),
    chipHand: $('#chip-hand'),
    chipGesture: $('#chip-gesture'),
    chipFps: $('#chip-fps'),
    guide: $('#guide'),
    guideIndex: $('#guide-index'),
    guideTitle: $('#guide-title'),
    guideDesc: $('#guide-desc'),
    progress: $('#guide-progress-fill'),
    actionBtn: $('#action-btn'),
    dock: $('#dock'),
    thumbs: $('#thumbs'),
    photoCount: $('#photo-count'),
    customMsg: $('#custom-msg'),
    fileInput: $('#file-input'),
    finale: $('#finale'),
    toast: $('#toast'),
    flash: $('#flash'),
    stormLayer: $('#storm-layer'),
    video: $('#input-video'),
  }

  let toastTimer = 0
  let actionHandler = null

  el.actionBtn?.addEventListener('click', () => {
    if (el.actionBtn.disabled) return
    actionHandler?.()
  })

  return {
    el,
    toast(text, ms = 2400) {
      el.toast.textContent = text
      el.toast.classList.add('show')
      clearTimeout(toastTimer)
      toastTimer = window.setTimeout(() => el.toast.classList.remove('show'), ms)
    },

    onAction(fn) {
      actionHandler = fn
    },

    /** 行动按钮：文案 / 可用 / 显隐 */
    setAction(label, { enabled = true, visible = true } = {}) {
      if (!el.actionBtn) return
      el.actionBtn.textContent = label
      el.actionBtn.disabled = !enabled
      el.actionBtn.classList.toggle('hide', !visible)
    },

    hideBoot() {
      el.boot.classList.add('hide')
    },

    showMonitor() {
      el.monitor.classList.remove('is-off')
      el.monitorLog.textContent = '> SENSOR ONLINE'
    },

    setGuide(index, title, desc) {
      el.guide.classList.remove('hide')
      el.guideIndex.textContent = `STEP ${String(index).padStart(2, '0')}`
      el.guideTitle.textContent = title
      el.guideDesc.textContent = desc
    },

    hideGuide() {
      el.guide.classList.add('hide')
    },

    setProgress(p) {
      el.progress.style.transform = `scaleX(${Math.max(0, Math.min(1, p)).toFixed(3)})`
    },

    setHandTracked(tracked) {
      el.chipHand.classList.toggle('on', !!tracked)
    },

    setGesture(label) {
      el.chipGesture.textContent = label
    },

    setFps(fps) {
      el.chipFps.textContent = `${fps} FPS`
    },

    setMonitorFps(fps) {
      el.monitorFps.textContent = `${fps} FPS`
    },

    setPhotoCount(total, opened = 0) {
      el.photoCount.textContent = total ? `${total} 张记忆` : '0 张记忆'
    },

    showDock(show) {
      el.dock.classList.toggle('hide', !show)
    },

    showFinale(show = true) {
      el.finale.classList.toggle('show', show)
    },

    flash() {
      el.flash.classList.remove('on')
      void el.flash.offsetWidth
      el.flash.classList.add('on')
    },

    setCameraButtonBusy(busy, text = '正在唤醒摄像头…') {
      el.btnCamera.disabled = busy
      el.btnCamera.textContent = busy ? text : '开启摄像头'
    },

    /** 缩略图条 */
    renderThumbs(items, onRemove) {
      el.thumbs.innerHTML = ''
      items.forEach((item) => {
        const box = document.createElement('div')
        box.className = 'thumb'
        const cvs = item.thumb
        box.appendChild(cvs)
        const del = document.createElement('button')
        del.className = 'thumb-del'
        del.type = 'button'
        del.textContent = '×'
        del.addEventListener('click', (e) => {
          e.stopPropagation()
          onRemove?.(item.id)
        })
        box.appendChild(del)
        el.thumbs.appendChild(box)
      })
      this.setPhotoCount(items.length)
    },

    log(text) {
      el.monitorLog.textContent = text
    },
  }
}
