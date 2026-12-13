import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, delimiter } from 'node:path'
import { chromium } from '@playwright/test'

export async function install(origin) {
  const root = resolve(import.meta.dirname, '../..')
  const parent = join(root, '.tmp/host-smoke')
  await mkdir(parent, { recursive: true })
  const cwd = await mkdtemp(join(parent, 'run-'))
  console.log('Temporary Web profile and screenshots', cwd)
  const local = join(root, '.tmp/dsh/node_modules/.bin/dsh')
  const dsh = process.env.DSH_BIN || (existsSync(local) ? local : 'dsh')
  const env = {
    PATH: [dirname(dsh), process.env.PATH].join(delimiter),
    HOME: join(cwd, 'home'),
    TMPDIR: join(cwd, 'tmp'),
    DSH_HOME: join(cwd, 'dsh'),
    DSH_AGENTS_HOME: join(cwd, 'agents'),
    DSH_TELEMETRY_DISABLED: '1',
    DEEPSEEK_API_KEY: 'loopback-fixture',
    DEEPSEEK_BASE_URL: origin + '/anthropic',
    LANG: 'en_US.UTF-8',
  }
  await mkdir(env.HOME)
  await mkdir(env.TMPDIR)
  const archive = execFileSync(
    'npm',
    ['pack', '--offline', '--silent', '--ignore-scripts', '--pack-destination', cwd],
    {
      cwd: root,
      env,
      encoding: 'utf8',
    },
  ).trim()
  execFileSync('tar', ['-xf', archive], { cwd, env })
  execFileSync(
    dsh,
    ['plugin', '--profile', 'web', 'add', join(cwd, 'package'), '--offline', '--ignore-scripts'],
    {
      cwd,
      env,
      stdio: 'inherit',
    },
  )
  // macOS resolves Documents via the OS even with HOME set.
  const patch = join(cwd, 'workspace.patch.yml')
  await writeFile(
    patch,
    JSON.stringify([{ id: 'workspace-controller', config: { documentsDirectory: cwd } }]),
  )
  let child, url
  const browser = await chromium.launch({ env })
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit')
      child.kill('SIGKILL')
      await exit
    }
  }
  return {
    cwd,
    async start() {
      child = spawn(
        dsh,
        ['--profile', 'web', '--patch', patch, '--host', '127.0.0.1', '--port', '0', '--no-open'],
        { env, cwd },
      )
      url = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('dsh startup timed out')), 30000)
        const onLine = (chunk) => {
          const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\/\S+/)
          if (match) {
            clearTimeout(timer)
            resolve(match[0])
          } else console.error(String(chunk).trimEnd())
        }
        child.stderr.on('data', onLine)
        child.stdout.on('data', onLine)
        child.once('error', reject)
        child.once('exit', (code) => {
          clearTimeout(timer)
          reject(Error('dsh exited ' + code))
        })
      })
      return this.open()
    },
    async open(options = {}) {
      const page = await browser.newPage({
        locale: 'en-US',
        viewport: { width: 1440, height: 900 },
        ...options,
      })
      page.setDefaultTimeout(12000)
      page.on('pageerror', (error) => console.error(error.message))
      page.on('console', (message) => {
        if (message.text().includes('slot entry crashed')) console.error(message.text().slice(0, 500))
      })
      await page.goto(url)
      await page.getByRole('button', { name: /^(Plugins|插件)$/ }).waitFor()
      return page
    },
    stop,
    async close() {
      await stop()
      await browser.close()
    },
  }
}

export function rpc(page, payload = null) {
  return page.evaluate(async (payload) => {
    const method = payload ? 'send' : 'read'
    const response = await fetch('/durable-workflow/' + method, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload }),
    })
    if (!response.ok) throw Error('RPC HTTP ' + response.status)
    const { result } = await response.json()
    if (!result.ok) throw Error(result.error.message)
    return result.value
  }, payload)
}
