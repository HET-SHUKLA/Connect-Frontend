import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// One HTTPS origin for everything: the page, REST, WebSocket signalling and
// the auth API. Camera/WebCrypto need a secure context, and a page served over
// HTTPS cannot call plain-http services (mixed content), so Vite proxies them.
// Order matters: the more specific /api/v1 must come before /api.
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '')
    const backend = env.BACKEND_PROXY_TARGET || 'http://localhost:8080'
    const auth = env.AUTH_PROXY_TARGET || 'http://localhost:3000'

    return {
        plugins: [react(), basicSsl()],
        server: {
            host: true,
            proxy: {
                '/api/v1': { target: auth, changeOrigin: true },
                '/api': { target: backend, changeOrigin: true },
                '/socket.io': { target: backend, changeOrigin: true, ws: true },
            },
        },
    }
})
