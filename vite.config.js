import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
// MediaPipe Hands 的模型权重 / wasm / 计算图都放在项目根的 mediapipe/ 目录里，
// 不复制、不打包进 bundle，直接作为静态资源按 /mediapipe/** 提供。
const MEDIA_ROOT = path.join(ROOT, 'mediapipe')

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.binarypb': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
}

/** 逐文件复制（Windows 上非 ASCII 路径用 fs.cpSync 会报 EIO，这里手动递归） */
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) copyDir(src, dst)
    else fs.copyFileSync(src, dst)
  }
}

/** 开发期用中间件直出 mediapipe/；构建后把整个目录拷进 dist/，保证产物离线可用 */
function mediapipeAssets() {
  return {
    name: 'mediapipe-assets',

    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/mediapipe/')) return next()

        const rel = decodeURIComponent(req.url.split('?')[0].slice('/mediapipe/'.length))
        const file = path.join(MEDIA_ROOT, rel)

        // 防目录穿越
        if (!file.startsWith(MEDIA_ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
          res.statusCode = 404
          res.end('Not found')
          return
        }

        res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream')
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        res.setHeader('Cache-Control', 'no-cache')
        fs.createReadStream(file).pipe(res)
      })
    },

    closeBundle() {
      if (!fs.existsSync(MEDIA_ROOT)) return
      copyDir(MEDIA_ROOT, path.join(ROOT, 'dist', 'mediapipe'))
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [mediapipeAssets()],
  server: {
    port: 5173,
    host: true,
  },
  // 预览时禁止缓存 HTML：否则改了代码，浏览器还在跑旧 bundle（"改了没反应"）
  preview: {
    port: 4173,
    host: true,
    headers: { 'Cache-Control': 'no-store' },
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: path.join(ROOT, 'index.html'),
        v3: path.join(ROOT, 'v3-flow.html'),
      },
    },
  },
})
