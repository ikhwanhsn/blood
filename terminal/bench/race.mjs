// Races the two engines in Node, then the native Blood build when it is there.
//   node bench/race.mjs [--json web/results.json] [--native path/to/binary]
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir, type, release } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { Worker } from 'node:worker_threads'
import { history, recording } from '../web/market.js'
import { race, summary } from '../web/race.js'
import { SIZES } from '../web/workloads.js'

const { values: args } = parseArgs({ options: { json: { type: 'string' }, native: { type: 'string' } } })
const ROUNDS = { rounds: 21, warm: 3, least: 60 }

function spawn() {
  const worker = new Worker(new URL('./node-worker.mjs', import.meta.url))
  const page = { postMessage: (m) => worker.postMessage(m), terminate: () => worker.terminate() }
  worker.on('message', (data) => page.onmessage({ data }))
  worker.on('error', (error) => page.onerror(error))
  return page
}

function native(path) {
  const tape = recording(20261227, SIZES.messages)
  const h = history(1227, SIZES.candles, 128000)
  const file = join(mkdtempSync(join(tmpdir(), 'race-')), 'tape.bin')
  const parts = [Uint32Array.of(tape.messages, tape.updates, h.count), tape.ends, tape.codes, tape.sizes, h.high, h.low, h.close, h.volume]
  writeFileSync(file, Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))))
  const lines = execFileSync(path, [file], { encoding: 'utf8' }).trim().split('\n')
  return Object.fromEntries(lines.map((line) => {
    const [name, sum, ...ns] = line.split(' ')
    return [name, { sum: Number(sum), ...summary(ns.map(Number)) }]
  }))
}

const wasm = readFileSync(new URL('../web/engine.wasm', import.meta.url))
const tape = recording(20261227, SIZES.messages)
const machine = {
  cpu: `${cpus()[0].model.trim()} x${cpus().length}`,
  os: `${type()} ${release()}`,
  node: process.version,
  v8: process.versions.v8,
  blood: '0.0.25',
}
const data = { messages: tape.messages, updates: tape.updates, candles: SIZES.candles, ...ROUNDS }
console.log(machine, data)
const { results, crossing } = await race({ spawn, wasm, ...ROUNDS })
if (args.native) {
  if (!existsSync(args.native)) throw new Error(`no native binary at ${args.native}`)
  for (const [name, n] of Object.entries(native(args.native))) {
    if (n.sum !== results[name].sum) throw new Error(`${name}: native gave ${n.sum}, JavaScript ${results[name].sum}`)
    results[name].native = n
  }
}
const cell = (s) => (s ? `${s.median.toPrecision(4)} (${s.q1.toPrecision(4)}..${s.q3.toPrecision(4)})` : '')
console.table(Object.fromEntries(Object.entries(results).map(([name, r]) => [name, {
  'Blood wasm, ns': cell(r.blood),
  'JavaScript, ns': cell(r.js),
  'Blood native, ns': cell(r.native),
  winner: r.winner === 'tie' ? 'tie' : `${r.winner} ${r.ratio.toFixed(2)}x`,
}])))
console.log(`Median and middle half of ${ROUNDS.rounds} rounds, per unit of work. An empty call into wasm takes ${crossing.toFixed(1)} ns.`)
if (args.json) writeFileSync(args.json, `${JSON.stringify({ date: new Date().toISOString().slice(0, 10), machine, data, crossing, results }, null, 1)}\n`)
