import { cp, mkdir, writeFile } from 'node:fs/promises'
const base = new URL('../', import.meta.url)
const out = new URL('dist/', base)
await mkdir(out, { recursive: true })
for (const path of ['index.html', 'client', 'shared']) {
  await cp(new URL(path, base), new URL(path, out), { recursive: true })
}
await writeFile(new URL('.nojekyll', out), '')
console.log('Static game ready in dist/')
