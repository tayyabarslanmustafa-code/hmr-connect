// Release smoke check for the pinned Vite production format. A CSS asset in
// dist is insufficient: the entry has to request it before the first render.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2] || 'dist')
const html = await readFile(resolve(root, 'index.html'), 'utf8')
const entry = html.match(/<script[^>]*src="\/?(assets\/index-[^"]+\.js)"/)?.[1]
assert.ok(entry, 'Cannot identify the built entry script')
const js = await readFile(resolve(root, entry), 'utf8')
const linked = new Set([...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="\/?([^"]+\.css)"/g)].map(match => match[1]))
const assets = JSON.parse(js.match(/__vite__mapDeps[^\n]*?\.f=(\[[^\]]+\])/)?.[1] || '[]')
for (const match of js.matchAll(/__vite__mapDeps\((\[[\d, ]+\])\)/g)) {
  for (const index of JSON.parse(match[1])) {
    if (assets[index]?.endsWith('.css')) linked.add(assets[index])
  }
}
const css = (await Promise.all([...linked].map(file => readFile(resolve(root, file), 'utf8')))).join('\n')
const missing = ['.app-shell', '.connected-brand', '.account-tabs', '.doc-folder-card', '.scanner-page-preview'].filter(selector => !css.includes(selector))
assert.deepEqual(missing, [], 'Connected release is missing entry-linked styles. Check the built database route and the Vite preload format.')
console.log('Workspace entry styles verified:', [...linked].join(', '))
