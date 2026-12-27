// One engine in its own thread. In a page this is a Web Worker; bench/race.mjs runs the same file
// in a Node worker. Every message is answered in order.
import { bloodEngine } from './blood-engine.js'
import { jsEngine } from './js-engine.js'
import { round, workloads } from './workloads.js'

let works
let engine

async function answer({ kind, engine: name, wasm, work, least }) {
  if (kind === 'open') {
    engine = name === 'blood' ? await bloodEngine(wasm) : jsEngine()
    works = workloads(engine)
    return Object.keys(works)
  }
  if (kind === 'round') return round(works[work], least)
  if (kind === 'crossing') {
    // An empty call into wasm and back, in nanoseconds.
    let sum = 0
    const start = performance.now()
    for (let i = 0; i < 2e7; i++) sum += engine.noop(i & 1)
    return { ns: (performance.now() - start) / 20, sum }
  }
  throw new Error(`racer: unknown request ${kind}`)
}

export function serve(port) {
  let queue = Promise.resolve()
  port.onmessage = ({ data }) => {
    queue = queue.then(async () => {
      try {
        port.postMessage({ value: await answer(data) })
      } catch (error) {
        port.postMessage({ error: String(error) })
      }
    })
  }
}

if (typeof WorkerGlobalScope !== 'undefined') serve(self)
