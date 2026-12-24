import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    // Caches only the app files. Money data is always read live, never from cache.
    VitePWA({
      registerType: 'prompt', // never reload while someone is typing; src/App.tsx asks first
      manifest: {
        id: '/',
        start_url: '/',
        name: 'Tali System',
        short_name: 'Tali',
        description: 'Accounts, sales, stock, salary and meals of the company',
        display: 'standalone',
        theme_color: '#0f766e',
        background_color: '#ffffff',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
