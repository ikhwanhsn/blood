// Both engines get the same input and must give the same bits back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bloodEngine } from '../web/blood-engine.js'
import { jsEngine } from '../web/js-engine.js'
import { dice, history, recording } from '../web/market.js'

const blood = await bloodEngine(readFileSync(new URL('../web/engine.wasm', import.meta.url)))
const js = jsEngine()
const bits = (xs) => Buffer.from(xs.buffer, xs.byteOffset, xs.byteLength)
const same = (a, b, what) => {
  if (!bits(a).equals(bits(b))) {
    const at = a.findIndex((x, i) => !Object.is(x, b[i]))
    assert.fail(`${what}: index ${at} is ${a[at]} in Blood and ${b[at]} in JavaScript`)
  }
}
const sameBook = (a, b, where) => {
  a.depth(64)
  b.depth(64)
  for (const k of ['bestBid', 'bestAsk', 'bidRows', 'askRows']) assert.equal(a[k], b[k], `${k} ${where}`)
  assert.equal(a.bidLevels(), b.bidLevels(), where)
  assert.equal(a.askLevels(), b.askLevels(), where)
  for (const k of ['bidTicks', 'askTicks', 'bidSizes', 'askSizes', 'bidTotals', 'askTotals']) {
    const rows = k.startsWith('bid') ? a.bidRows : a.askRows
    same(a[k].subarray(0, rows), b[k].subarray(0, rows), `${k} ${where}`)
  }
}

// The obvious book: a Map and a sort. Slow, and hard to get wrong.
function plain() {
  const sides = [new Map(), new Map()]
  return {
    apply(codes, sizes, from, to) {
      for (let i = from; i < to; i++) {
        const side = sides[codes[i] & 1]
        if (sizes[i] > 0) side.set(codes[i] >>> 1, sizes[i])
        else side.delete(codes[i] >>> 1)
      }
    },
    rows(ask) { return [...sides[ask]].sort((a, b) => (ask ? a[0] - b[0] : b[0] - a[0])) },
  }
}

test('the book matches after every message, and matches a plain Map', () => {
  const tape = recording(7, 20000)
  const a = blood.book()
  const b = js.book()
  const c = plain()
  for (let m = 0; m <= tape.messages; m++) {
    const from = m === 0 ? 0 : tape.ends[m - 1]
    for (const book of [a, b, c]) book.apply(tape.codes, tape.sizes, from, tape.ends[m])
    if (m % 10 === 0) sameBook(a, b, `after message ${m}`)
    if (m % 500 === 0) {
      for (const [ask, ticks, sizes] of [[0, a.bidTicks, a.bidSizes], [1, a.askTicks, a.askSizes]]) {
        c.rows(ask).slice(0, 64).forEach(([tick, size], r) => {
          assert.equal(ticks[r], tick)
          assert.equal(sizes[r], size)
        })
      }
      assert.ok(a.bestBid < a.bestAsk, 'the made-up market crossed')
    }
  }
})

test('the book matches on hostile input: random prices, a full side, removals of nothing', () => {
  const roll = dice(99)
  const n = 60000
  const codes = Uint32Array.from({ length: n }, () => Math.floor(roll() * 2 * 9000))
  const sizes = Float64Array.from({ length: n }, (_, i) => (i > 45000 && roll() < 0.9) || roll() < 0.1 ? 0 : roll() < 0.02 ? -1 : roll() * 5)
  codes[0] = 0
  codes[1] = 0x3fffffff * 2 + 1
  const a = blood.book()
  const b = js.book()
  let fullest = 0
  for (let i = 0; i < n; i += 97) {
    a.apply(codes, sizes, i, Math.min(n, i + 97))
    b.apply(codes, sizes, i, Math.min(n, i + 97))
    sameBook(a, b, `at ${i}`)
    fullest = Math.max(fullest, a.bidLevels())
  }
  assert.equal(fullest, 4096)
})

for (const options of [
  { sma: 20, ema: 50, rsi: 14, session: 1440 },
  { sma: 1, ema: 1, rsi: 1, session: 1 },
  { sma: 200, ema: 9, rsi: 250, session: 77 },
]) {
  test(`indicators match: ${JSON.stringify(options)}`, () => {
    const h = history(3, 30000, 128000)
    const studies = [blood, js].map((engine) => {
      const s = engine.study(h.count, options)
      s.load(h.high, h.low, h.close, h.volume)
      return s
    })
    // Closing in pieces must equal closing in one go, and a peek must foretell the close.
    const [a, b] = studies
    for (const end of [1, 2, 13, 15, 60, 300, 301, 1441, 29000]) {
      for (const s of studies) s.fill(end)
      const args = [h.high[end], h.low[end], h.close[end], h.volume[end]]
      for (const s of studies) s.peek(...args)
      same(a.now, b.now, `peek at ${end}`)
      const told = [...a.now]
      for (const s of studies) s.fill(end + 1)
      assert.deepEqual([a.sma[end], a.ema[end], a.rsi[end], a.vwap[end]], told)
    }
    for (const s of studies) s.fill(h.count)
    for (const k of ['sma', 'ema', 'rsi', 'vwap']) same(a[k], b[k], k)
    const once = blood.study(h.count, options)
    once.load(h.high, h.low, h.close, h.volume)
    once.fill(h.count)
    for (const k of ['sma', 'ema', 'rsi', 'vwap']) same(once[k], b[k], `${k} in one go`)
  })
}

test('indicators match the textbook definitions', () => {
  const h = history(5, 600, 128000)
  const s = blood.study(h.count, { sma: 20, ema: 50, rsi: 14, session: 1440 })
  s.load(h.high, h.low, h.close, h.volume)
  s.fill(h.count)
  const close = [...h.close]
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
  const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-7 * Math.max(1, Math.abs(want)), `${got} vs ${want}`)
  assert.ok(Number.isNaN(s.sma[18]) && Number.isNaN(s.ema[48]) && Number.isNaN(s.rsi[13]))
  for (const i of [19, 20, 333, 599]) near(s.sma[i], mean(close.slice(i - 19, i + 1)))
  let ema = mean(close.slice(0, 50))
  for (let i = 50; i < 600; i++) ema = (2 / 51) * close[i] + (49 / 51) * ema
  near(s.ema[599], ema)
  const moves = close.slice(1).map((c, i) => c - close[i])
  let up = mean(moves.slice(0, 14).map((d) => Math.max(d, 0)))
  let down = mean(moves.slice(0, 14).map((d) => Math.max(-d, 0)))
  for (const d of moves.slice(14)) {
    up = (up * 13 + Math.max(d, 0)) / 14
    down = (down * 13 + Math.max(-d, 0)) / 14
  }
  near(s.rsi[599], 100 - 100 / (1 + up / down))
  let money = 0
  let volume = 0
  for (let i = 0; i < 600; i++) {
    money += ((h.high[i] + h.low[i] + h.close[i]) / 3) * h.volume[i]
    volume += h.volume[i]
  }
  near(s.vwap[599], money / volume)
})

test('the sweep matches for every group size', () => {
  const { close } = history(11, 20000, 128000)
  for (const n of [1, 4, 7, 8, 13, 64]) {
    const lengths = Uint32Array.from({ length: n }, (_, i) => 2 + i * 3)
    const a = new Float64Array(n)
    const b = new Float64Array(n)
    blood.sweep(close, lengths, a)
    js.sweep(close, lengths, b)
    same(a, b, `sweep of ${n}`)
  }
})

test('Blood allocated nothing while working', () => {
  const before = blood.allocs()
  const book = blood.book()
  const made = blood.allocs()
  const tape = recording(1, 2000)
  book.apply(tape.codes, tape.sizes, 0, tape.updates)
  book.depth(64)
  assert.equal(blood.allocs(), made)
  assert.ok(made >= before)
})
