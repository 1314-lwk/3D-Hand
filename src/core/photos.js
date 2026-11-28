/* ============================================================
   照片池：读取本地图片 → 缩略图 / 纹理 / 像素数据
   全部在浏览器本地完成；objectURL 用完即释放
   ============================================================ */
import * as THREE from 'three'

const MAX_PHOTOS = 9

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      URL.revokeObjectURL(url) // 图片已解码进内存，立刻释放 blob
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片解码失败'))
    }
    img.src = url
  })
}

function makeThumb(img, w = 120, h = 88) {
  const cvs = document.createElement('canvas')
  cvs.width = w
  cvs.height = h
  const ctx = cvs.getContext('2d')
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const dw = img.naturalWidth * scale
  const dh = img.naturalHeight * scale
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)
  return cvs
}

export function createPhotoPool({ onChange } = {}) {
  const items = []
  let pickIndex = -1

  async function addFiles(fileList) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'))
    const added = []
    for (const file of files) {
      if (items.length >= MAX_PHOTOS) break
      try {
        const img = await loadImage(file)
        items.push({
          id: items.length,
          name: file.name,
          img,
          aspect: img.naturalWidth / Math.max(1, img.naturalHeight),
          thumb: makeThumb(img),
          texture: null,
        })
        added.push(items[items.length - 1])
      } catch (err) {
        console.warn('[PhotoPool] 跳过：', file.name, err)
      }
    }
    if (added.length) onChange?.({ total: items.length, added: added.length })
    return added
  }

  function remove(id) {
    const i = items.findIndex((it) => it.id === id)
    if (i < 0) return
    const [item] = items.splice(i, 1)
    item.texture?.dispose()
    onChange?.({ total: items.length, removed: id })
  }

  function getTexture(item) {
    if (!item.texture) {
      item.texture = new THREE.Texture(item.img)
      item.texture.colorSpace = THREE.SRGBColorSpace
      item.texture.needsUpdate = true
    }
    return item.texture
  }

  /** 随机抽一张（同一张不连抽） */
  function random() {
    if (!items.length) return null
    if (items.length === 1) return items[0]
    let i = Math.floor(Math.random() * items.length)
    if (i === pickIndex) i = (i + 1) % items.length
    pickIndex = i
    return items[i]
  }

  return {
    items,
    addFiles,
    remove,
    getTexture,
    random,
    get total() {
      return items.length
    },
    get first() {
      return items[0] || null
    },
    dispose() {
      items.forEach((it) => it.texture?.dispose())
      items.length = 0
    },
  }
}
