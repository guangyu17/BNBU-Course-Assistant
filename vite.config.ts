import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'desktop-icon',
    generateBundle() {
      const svg = readFileSync('public/book.svg')
      const icon = new Resvg(svg, { fitTo: { mode:'width', value:256 } })
      this.emitFile({ type:'asset', fileName:'icon.png', source:icon.render().asPng() })
    },
  }],
  build: { target: 'chrome132', sourcemap: false },
})
