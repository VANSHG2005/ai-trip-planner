import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { handler } from './server/http.js'

export default defineConfig(({ mode }) => {
  const api = handler({ ...process.env, ...loadEnv(mode, process.cwd(), '') })
  const mount = (server) => {
    server.middlewares.use((req, res, next) => {
      if (/^\/api\/(planner|lookup)(\?|$)/.test(req.url)) return api(req, res)
      next()
    })
  }
  return {
    plugins: [
      react(),
      tailwindcss(),
      { name: 'tripcortex-api', configureServer: mount, configurePreviewServer: mount },
    ],
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  }
})
