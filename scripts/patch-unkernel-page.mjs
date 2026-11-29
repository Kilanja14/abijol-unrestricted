/**
 * Adapt unkernel's static page to the app's `/unkernel/` prefix.
 *
 * Unkernel build output assumes deployment at the site root: pages reference `/assets/`,
 * distro images use `/distros/…`, the preview Service Worker registers at `/vm-sw.js` / `/vm/`,
 * and the manifest scope is `/`. The app serves the page under `/unkernel/`, so paths need
 * a consistent prefix after syncing. Running the script repeatedly is safe: paths that
 * already have the prefix are not prefixed a second time.
 *
 * Usage: pnpm patch:unkernel [pageDir]
 * Default directory is public/unkernel.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(process.argv[2] ?? 'public/unkernel')
const PREFIX = '/unkernel'
const read = (file) => readFile(path.join(root, file), 'utf8')
const write = (file, text) => writeFile(path.join(root, file), text)

const requireOnce = (text, marker, what) => {
  if (!text.includes(marker)) {
    throw new Error(`Could not find ${what} (${marker}) in page; build output may have changed`)
  }
}

/** Add prefix: skip paths that already start with /unkernel/ so repeated runs don't stack prefixes */
const withPrefix = (value) => (value.startsWith(`${PREFIX}/`) ? value : `${PREFIX}${value}`)

const HTML_FILES = ['index.html', 'profile.html', 'smp-probe.html', 'reset.html']

/** Rewrite href="/…" and src="/…" in HTML files to /unkernel/… */
const patchHtml = async (files) => {
  const patched = []
  for (const file of files) {
    let text
    try {
      text = await read(file)
    } catch {
      continue
    }
    text = text.replace(/\b(href|src)="(\/[^"]*)"/g, (_match, attr, value) => `${attr}="${withPrefix(value)}"`)
    await write(file, text)
    patched.push(file)
  }
  return patched
}

/** Rewrite url(/assets/…) (such as font files) in CSS */
const patchStyles = async () => {
  const assets = await readdir(path.join(root, 'assets'))
  const patched = []
  for (const name of assets.filter((item) => item.endsWith('.css'))) {
    const file = path.join('assets', name)
    let text = await read(file)
    text = text.replace(/url\((\/[^)]*)\)/g, (_match, value) => `url(${withPrefix(value)})`)
    await write(file, text)
    patched.push(file)
  }
  return patched
}

/**
 * Absolute paths inside JS chunks:
 * - Distro images: `` `/distros/…` ``
 * - Prefetch Service Worker `` `/vm-sw.js` `` and preview paths `` `/vm/…` ``
 * - Dynamic assets `` `/assets/…` `` (workers, wasm, fonts, etc., resolved against page root via `new URL(…)`)
 * - License page: `` `/licenses.md` ``
 */
const patchScripts = async () => {
  const assets = await readdir(path.join(root, 'assets'))
  const scripts = assets.filter((name) => name.endsWith('.js'))
  if (scripts.length === 0) {
    throw new Error('No JS chunks found in assets/; build output may have changed')
  }
  let distros = 0
  let serviceWorker = 0
  let prefixedDistros = 0
  let prefixedServiceWorker = 0
  for (const name of scripts) {
    const file = path.join('assets', name)
    let text = await read(file)
    const before = text
    prefixedDistros += text.split(`\`${PREFIX}/distros/`).length - 1
    prefixedServiceWorker += text.split(`\`${PREFIX}/vm-sw.js\``).length - 1
    text = text.replace(/`\/distros\//g, () => {
      distros += 1
      return `\`${PREFIX}/distros/`
    })
    text = text.replace(/`\/vm-sw\.js`/g, () => {
      serviceWorker += 1
      return `\`${PREFIX}/vm-sw.js\``
    })
    text = text.replace(/`\/vm\//g, `\`${PREFIX}/vm/`)
    text = text.replace(/`\/vm-ws\.js`/g, `\`${PREFIX}/vm-ws.js\``)
    text = text.replace(/`\/assets\//g, `\`${PREFIX}/assets/`)
    text = text.replace(/`\/licenses\.md`/g, `\`${PREFIX}/licenses.md\``)
    if (text !== before) {
      await write(file, text)
    }
  }
  // On repeated runs (such as every build), paths were already prefixed on a prior run, so raw forms aren't required again
  if (distros === 0 && prefixedDistros === 0) {
    throw new Error('No distro image URLs (`\x60/distros/…\x60`) found in JS chunks; build output may have changed')
  }
  if (serviceWorker === 0 && prefixedServiceWorker === 0) {
    throw new Error('No Service Worker URL (`\x60/vm-sw.js\x60`) found in JS chunks; build output may have changed')
  }
  return scripts.length
}

/** Patch the preview Service Worker's own paths and regexes */
const patchServiceWorker = async () => {
  let text = await read('vm-sw.js')
  text = text.replaceAll('/^\\/vm\\//', `/^\\${PREFIX}\\/vm\\//`)
  text = text.replaceAll('`/vm/', `\`${PREFIX}/vm/`)
  text = text.replaceAll('"/vm/', `"${PREFIX}/vm/`)
  text = text.replaceAll('"/vm-ws.js"', `"${PREFIX}/vm-ws.js"`)
  requireOnce(text, `${PREFIX}/vm/`, 'preview prefix')
  requireOnce(text, `${PREFIX}/vm-ws.js`, 'WebSocket shim prefix')
  await write('vm-sw.js', text)
  return 'vm-sw.js'
}

const patchManifest = async () => {
  const manifest = JSON.parse(await read('manifest.webmanifest'))
  manifest.id = `${PREFIX}/`
  manifest.start_url = `${PREFIX}/`
  manifest.scope = `${PREFIX}/`
  for (const icon of manifest.icons ?? []) {
    if (typeof icon.src === 'string' && icon.src.startsWith('/') && !icon.src.startsWith(`${PREFIX}/`)) {
      icon.src = `${PREFIX}${icon.src}`
    }
  }
  await write('manifest.webmanifest', `${JSON.stringify(manifest, null, '\t')}\n`)
  return 'manifest.webmanifest'
}

const html = await patchHtml(HTML_FILES)
const styles = await patchStyles()
const scripts = await patchScripts()
const serviceWorker = await patchServiceWorker()
const manifest = await patchManifest()
console.log(
  `Adapted /unkernel/ prefix: ${[...html, ...styles, `${scripts} JS chunk(s)`, serviceWorker, manifest].join(', ')}`
)