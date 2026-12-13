import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
await mkdir('dist', { recursive: true })
await build({
  entryPoints: ['src/host/index.ts'],
  outfile: 'dist/host.js',
  platform: 'node',
  format: 'esm',
  target: 'node24',
  bundle: true,
})
if (!process.argv.includes('--host-only')) {
  // A dsh Client is a lazy module-table factory. Share React with the renderer.
  const result = await build({
    entryPoints: ['src/client.tsx'],
    outfile: 'dist/client.js',
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    bundle: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    external: ['react', 'react-dom'],
  })
  const asset = (ext) => result.outputFiles.find((x) => x.path.endsWith(ext))?.text || ''
  const code = asset('.js').replaceAll('__DW_STYLE_TEXT__', () => JSON.stringify(asset('.css')))
  if (code === asset('.js')) throw Error('Client stylesheet marker missing')
  await writeFile(
    'dist/client.js',
    `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},factory(require){const module={exports:{}};\n${code}\nreturn module.exports}});\n`,
  )
}
