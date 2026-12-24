import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/** Everything named VITE_... can be read by anyone who opens the app, so stop before a secret key gets in there. */
function refuseSecrets(mode: string) {
  for (const [name, value] of Object.entries(loadEnv(mode, process.cwd(), 'VITE_'))) {
    const oldKey = Buffer.from(value.split('.')[1] ?? '', 'base64url').toString() // what an older key says about itself
    if (value.startsWith('sb_secret_') || oldKey.includes('"service_role"')) {
      throw new Error(`${name} holds a secret key, which would give everyone full access to the data. Use the publishable key.`)
    }
  }
}

export default defineConfig(({ mode }) => (refuseSecrets(mode), {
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
}))
