/**
 * Post-build verification: `dist/unkernel/` must match `public/unkernel/` byte-for-byte.
 *
 * The unkernel page is a prebuilt and minified upstream Vite bundle copied directly
 * into the build output. If the copy step runs through a minifier a second time
 * (for example, if `info.minimized` is missing on CopyRspackPlugin), SWC can rewrite
 * already-minified code — folding calls in the `vk-host` chunk into
 * `for (let [e,t,r] of (a(...), a(...)))`, where the loop head shadows the outer `r`
 * and hits a TDZ error during evaluation, breaking Vulkan renderer loading
 * ("can't access lexical declaration 'r' before initialization") even though the
 * same page works on unkernel.dev. This check catches that regression at build time
 * instead of after a user installs Debian inside the VM.
 *
 * Usage: pnpm build (called automatically at the end), or node scripts/check-unkernel-assets.mjs
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const source = path.join(root, 'public/unkernel')
const built = path.join(root, 'dist/unkernel')

/** Recursively list files under a directory (relative paths, sorted for comparison) */
const listFiles = async (dir, prefix = '') => {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path.join(dir, entry.name), rel)))
    } else if (entry.isFile()) {
      files.push(rel)
    }
  }
  return files.sort()
}

const fail = (message) => {
  console.error(`✗ unkernel page check failed: ${message}`)
  console.error('  Hint: The rule copying public/unkernel in rspack.config.ts must include info: { minimized: true },')
  console.error('  otherwise the production minifier re-minifies upstream pre-minified chunks and breaks runtime semantics (Vulkan renderer load failure).')
  process.exit(1)
}

let sourceExists = true
try {
  await stat(source)
} catch {
  sourceExists = false
}
if (!sourceExists) {
  console.log('○ No public/unkernel directory found, skipping page check')
  process.exit(0)
}

const [sourceFiles, builtFiles] = await Promise.all([listFiles(source), listFiles(built)])

const missing = sourceFiles.filter((file) => !builtFiles.includes(file))
const extra = builtFiles.filter((file) => !sourceFiles.includes(file))
if (missing.length) {
  fail(`dist/unkernel is missing ${missing.length} file(s) (for example: ${missing[0]})`)
}
if (extra.length) {
  fail(`dist/unkernel has ${extra.length} extra file(s) (for example: ${extra[0]})`)
}

/** Compare only scripts, styles, and HTML byte-for-byte: disk images (.erofs) are large and copied as-is by CopyRspackPlugin */
const compareExt = new Set(['.js', '.mjs', '.css', '.html', '.json', '.webmanifest', '.md', '.svg'])

const changed = []
for (const file of sourceFiles) {
  if (!compareExt.has(path.extname(file))) {
    continue
  }
  const [a, b] = await Promise.all([
    readFile(path.join(source, file)),
    readFile(path.join(built, file)),
  ])
  if (!a.equals(b)) {
    changed.push(file)
  }
}

if (changed.length) {
  fail(
    `${changed.length} file(s) were modified during the build (for example: ${changed.slice(0, 3).join(', ')}): ` +
      'they must match public/unkernel exactly'
  )
}

console.log(
  `✓ unkernel page check passed: ${sourceFiles.length} file(s) match public/unkernel byte-for-byte (checked ${sourceFiles.filter((f) => compareExt.has(path.extname(f))).length} script / style / HTML file(s))`
)