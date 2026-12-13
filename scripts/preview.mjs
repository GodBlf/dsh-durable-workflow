import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const { outputFiles } = await build({
  entryPoints: ['src/preview.tsx'],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
  outfile: 'preview.js',
  target: 'es2022',
})
const asset = (ext) => outputFiles.find((file) => file.path.endsWith(ext)).text
const html = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DSH · 工作流 · Offline</title><style>html,body,#app{height:100%;margin:0}${asset('.css')}</style></head><body><div id="app"></div><script>${asset('.js').replace(/<\/script/gi, '<\\/script')}</script></body></html>`
await mkdir('dist', { recursive: true })
await writeFile('dist/preview.html', html)
console.log(resolve('dist/preview.html'))
