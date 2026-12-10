import { cp, mkdir, readFile } from 'node:fs/promises'

const source = new URL('../node_modules/pdfjs-dist/', import.meta.url)
const { version } = JSON.parse(await readFile(new URL('package.json', source), 'utf8'))
if (version !== '6.5.438') throw new Error('Update the viewer asset version alongside the pinned PDF.js dependency.')
const destination = new URL(`../public/pdfjs-assets/${version}/`, import.meta.url)
await mkdir(destination, { recursive: true })
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(new URL(`${folder}/`, source), new URL(`${folder}/`, destination), { recursive: true, force: true })
}
await cp(new URL('LICENSE', source), new URL('LICENSE', destination), { force: true })
process.stdout.write(`Prepared local PDF.js ${version} assets.\n`)
