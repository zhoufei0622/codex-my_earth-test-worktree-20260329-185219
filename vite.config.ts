import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const cesiumCjsCompatDeps = [
  'autolinker',
  'bitmap-sdf',
  'draco3d/draco_decoder_nodejs.js',
  'grapheme-splitter',
  'lerc',
  'mersenne-twister',
  'nosleep.js',
  'pako/lib/inflate.js',
  'urijs',
]

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    // Cesium has dynamic worker/module URLs that can break when pre-bundled.
    exclude: ['@cesium/engine', '@cesium/widgets'],
    // Keep Cesium's CJS deep imports pre-bundled so source-mode imports get proper default interop.
    include: cesiumCjsCompatDeps,
    needsInterop: cesiumCjsCompatDeps,
  },
})

