// Runs web/body.wasm without a browser: every chapter, every button, both screen shapes, for
// 160 simulated seconds. Fails if a drop is lost, leaves the tank, stops being a number, or
// if Blood allocates.
import { readFileSync } from 'node:fs'

const bytes = readFileSync(new URL('../web/body.wasm', import.meta.url))
const module = new WebAssembly.Module(bytes)
const e = new WebAssembly.Instance(module, {}).exports
e.__wasm_call_ctors?.()
const drops = 24576
const size = e.body_size() >>> 0
const w = e.blood_alloc(size, 16) >>> 0
new Uint8Array(e.memory.buffer, w, size).fill(0)
e.body_open(w, drops, 1.6, 0, bytes.length)
const before = e.body_allocs()
const pos = new Float32Array(e.memory.buffer, w + e.body_where(1), drops * 4)
const cost = []

function check(where) {
  for (let i = 0; i < pos.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      if (!(pos[i + k] >= 2 && pos[i + k] <= 122)) throw new Error(`drop ${i / 4} is at ${pos.slice(i, i + 3)} in ${where}`)
    }
  }
}

for (let lap = 0; lap < 4; lap++) {
  if (lap > 1) e.body_resize(w, lap === 2 ? 0.46 : 1.6)
  for (let chapter = 0; chapter < 8; chapter++) {
    for (let i = 0; i < 300; i++) {
      if (i === 120) e.body_act(w, lap % 4)
      e.body_hand(w, 40 + 30 * Math.sin(i / 9), 30 + 20 * Math.cos(i / 7), 3, -3, i % 200 < 40 ? -0.045 : 0.02)
      const t = performance.now()
      e.body_tick(w, 1 / 60, chapter, 2)
      cost.push(performance.now() - t)
    }
    check(`lap ${lap}, chapter ${chapter}`)
  }
}
if (e.body_allocs() !== before) throw new Error('Blood allocated while running')
cost.sort((a, b) => a - b)
const at = (q) => cost[Math.floor(cost.length * q)].toFixed(2)
console.log(`${cost.length} frames, ${drops} drops held, 0 allocations, ${WebAssembly.Module.imports(module).length} imports`)
console.log(`Blood per frame: median ${at(0.5)} ms, 99th percentile ${at(0.99)} ms`)
