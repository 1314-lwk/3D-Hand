/* ============================================================
   通用数学 / 纹理工具
   ============================================================ */
import * as THREE from 'three'

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a, b, t) => a + (b - a) * t
export const invLerp = (a, b, v) => clamp((v - a) / (b - a))
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a)
export const randInt = (a, b) => Math.floor(rand(a, b + 1))

/** 与帧率无关的指数平滑：lambda 越大跟随越快 */
export const damp = (current, target, lambda, dt) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt))

export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3)
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOutBack = (t, s = 1.70158) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2)

/** 设备像素比上限：高分屏下显著降低 GPU 压力 */
export const PR = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.5)

/** 生成圆形柔光贴图（径向渐变），用于粒子 / 光晕 / 幕布 */
export function makeGlowTexture(
  size = 128,
  stops = [
    [0, 'rgba(255,255,255,1)'],
    [0.32, 'rgba(255,255,255,0.5)'],
    [0.7, 'rgba(255,255,255,0.08)'],
    [1, 'rgba(255,255,255,0)'],
  ],
) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  for (const [p, c] of stops) g.addColorStop(p, c)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** 生成圆环贴图，用于光球 / 地面光斑 */
export function makeRingTexture(size = 256, inner = 0.3, outer = 0.46) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(inner * 0.9, 'rgba(255,255,255,0.03)')
  g.addColorStop((inner + outer) / 2, 'rgba(255,255,255,0.8)')
  g.addColorStop(outer, 'rgba(255,255,255,0)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** 释放物体树上的几何体 / 材质 / 纹理，避免显存泄漏 */
export function disposeObject(obj) {
  obj.traverse?.((child) => {
    if (child.geometry) child.geometry.dispose()
    const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : []
    for (const m of mats) {
      for (const key of Object.keys(m)) {
        const v = m[key]
        if (v && v.isTexture) v.dispose()
      }
      m.dispose?.()
    }
  })
}
