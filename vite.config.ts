import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // WGSL files imported as strings via ?raw suffix — no plugin needed
  assetsInclude: [],
})
