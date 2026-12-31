import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// While developing, the portal runs on 5173 and passes everything else on to Django.
const server = 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/api': server,
      '/call': server,
      '/static': server,
      '/ws': { target: server, ws: true },
    },
  },
})
