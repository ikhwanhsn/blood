// Lifts every `// [name]` ... `// [/name]` region out of src/*.blood into web/excerpts.json,
// so the code printed on the page is the code that was compiled.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const src = new URL('../src/', import.meta.url)
const out = {}
for (const file of readdirSync(src).filter((f) => f.endsWith('.blood')).sort()) {
  const text = readFileSync(new URL(file, src), 'utf8')
  for (const [, name, body] of text.matchAll(/^\/\/ \[(\w+)\]\n([\s\S]*?)^\/\/ \[\/\1\]/gm)) {
    out[name] = { file: `src/${file}`, code: body.trimEnd() }
  }
}
writeFileSync(new URL('../web/excerpts.json', import.meta.url), JSON.stringify(out, null, 1) + '\n')
