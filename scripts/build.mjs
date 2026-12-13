import { build, transform } from 'esbuild'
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
  // Keep CSS module names stable across independent chunks. Minify the JS
  // separately so two panels don't accidentally share a short CSS class.
  const buildEntry = async (entry, chunk) => {
    const result = await build({
      entryPoints: [entry],
      outfile: 'dist/' + chunk,
      write: false,
      format: 'cjs',
      platform: 'browser',
      target: 'es2022',
      bundle: true,
      define: { 'process.env.NODE_ENV': '"production"', __loadPanel: '__dshLoadPanel' },
      plugins: [
        {
          name: 'host-only-imports',
          setup(b) {
            // The fallback imports only exist in the standalone preview.
            b.onResolve({ filter: /^\.\/(Editor|Artifact|RunView)$/ }, (args) =>
              args.kind === 'dynamic-import' ? { path: args.path, external: true } : undefined,
            )
          },
        },
      ],
      external: ['react', 'react-dom'],
    })
    const asset = (ext) => result.outputFiles.find((file) => file.path.endsWith(ext))?.text || ''
    const { code } = await transform(asset('.js'), {
      loader: 'js',
      minify: true,
      target: 'es2022',
      legalComments: 'eof',
    })
    return { chunk, code, css: asset('.css') }
  }
  const main = await buildEntry('src/client.tsx', 'client.js')
  const panels = await Promise.all(
    ['Editor', 'Artifact', 'RunView'].map((name) =>
      buildEntry('src/ui/' + name + '.tsx', 'client.' + name.toLowerCase() + '.js'),
    ),
  )
  const css = Array.from(new Set([main, ...panels].map((entry) => entry.css))).join('\n')
  if (!main.code.includes('__DW_STYLE_TEXT__')) throw Error('Client stylesheet marker missing')
  main.code = main.code.replaceAll('__DW_STYLE_TEXT__', () => JSON.stringify(css))
  for (const entry of [main, ...panels]) {
    const registration = JSON.stringify({
      id: manifest.name,
      chunk: entry === main ? undefined : entry.chunk,
    }).slice(0, -1)
    await writeFile(
      'dist/' + entry.chunk,
      `window.__ModuleLoader__.load(${registration},factory(require){const module={exports:{}};const __dshLoadPanel=file=>require.async(file);\n${entry.code}\nreturn module.exports}});\n`,
    )
  }
}
