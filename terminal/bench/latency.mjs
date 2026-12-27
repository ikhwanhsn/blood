// One feed event at a time: apply the message, copy out 25 rows a side, refresh the indicators.
// Times every event, so slow ones and garbage collection show. Each engine gets its own process.
//   node bench/latency.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { PerformanceObserver } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { bloodEngine } from '../web/blood-engine.js'
import { jsEngine } from '../web/js-engine.js'
import { history, recording } from '../web/market.js'
import { OPTIONS } from '../web/workloads.js'

const LAPS = 25
const WARM = 5

async function measure(name, json) {
  const engine = name === 'blood' ? await bloodEngine(readFileSync(new URL('../web/engine.wasm', import.meta.url))) : jsEngine()
  const tape = recording(42, 20000)
  const h = history(9, 5000, 128000)
  const study = engine.study(h.count, OPTIONS)
  study.load(h.high, h.low, h.close, h.volume)
  study.fill(h.count - 1)
  const book = engine.book()
  // The shape exchanges send: prices and sizes as strings, bids and asks apart.
  const texts = json && Array.from({ length: tape.messages }, (_, m) => {
    const sides = [[], []]
    for (let i = tape.ends[m]; i < tape.ends[m + 1]; i++) {
      sides[tape.codes[i] & 1].push([((tape.codes[i] >>> 1) / 2).toFixed(1), String(tape.sizes[i])])
    }
    return JSON.stringify({ e: 'depthUpdate', s: 'DEMO', u: m, b: sides[0], a: sides[1] })
  })
  const codes = new Uint32Array(8192)
  const sizes = new Float64Array(8192)
  const times = new Float64Array(tape.messages * LAPS)
  let pauses = 0
  let paused = 0
  let from = Infinity
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.startTime < from) continue
      pauses++
      paused += entry.duration
    }
  }).observe({ entryTypes: ['gc'] })
  let sum = 0
  let at = 0
  for (let lap = -WARM; lap < LAPS; lap++) {
    if (lap === 0) from = performance.now()
    book.reset()
    book.apply(tape.codes, tape.sizes, 0, tape.ends[0])
    for (let m = 0; m < tape.messages; m++) {
      const start = performance.now()
      if (json) {
        const message = JSON.parse(texts[m])
        let n = 0
        for (const [price, size] of message.b) {
          codes[n] = Number(price) * 4
          sizes[n++] = Number(size)
        }
        for (const [price, size] of message.a) {
          codes[n] = Number(price) * 4 + 1
          sizes[n++] = Number(size)
        }
        book.apply(codes, sizes, 0, n)
      } else book.apply(tape.codes, tape.sizes, tape.ends[m], tape.ends[m + 1])
      book.depth(25)
      study.peek(64100, 63900, book.bestBid / 2, 5)
      const spent = performance.now() - start
      sum += book.bidTotals[24] + study.now[0] + study.now[2]
      if (lap >= 0) times[at++] = spent
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  await new Promise((resolve) => setTimeout(resolve, 50))
  times.sort()
  const micro = (q) => +(times[Math.min(at - 1, Math.floor(at * q))] * 1000).toFixed(2)
  return { p50: micro(0.5), p99: micro(0.99), p999: micro(0.999), max: micro(1), gcPauses: pauses, gcMs: +paused.toFixed(1), sum }
}

const [name, json] = process.argv.slice(2)
if (name) console.log(JSON.stringify(await measure(name, json === 'json')))
else {
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { encoding: 'utf8' }))
  const table = {}
  for (const mode of ['engine', 'json']) {
    const rows = ['blood', 'js'].map((engine) => [engine, Array.from({ length: 5 }, () => run(engine, mode))])
    if (rows[0][1][0].sum !== rows[1][1][0].sum) throw new Error('engines disagree')
    for (const [engine, runs] of rows) {
      const middle = (k) => runs.map((r) => r[k]).sort((a, b) => a - b)[2]
      table[`${engine}, ${mode === 'json' ? 'JSON.parse included' : 'engine only'}`] = Object.fromEntries(
        ['p50', 'p99', 'p999', 'max', 'gcPauses', 'gcMs'].map((k) => [k, middle(k)]))
    }
  }
  console.log(`${LAPS * 20000} events a run, median of 5 runs, microseconds`)
  console.table(table)
}
