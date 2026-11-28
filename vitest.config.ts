import stylex from '@stylexjs/unplugin/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Compile StyleX in tests too, so widgets that call stylex.create can render.
  plugins: [stylex({ useCSSLayers: true })],
  test: {
    environment: 'jsdom',
    restoreMocks: true,
  },
})
