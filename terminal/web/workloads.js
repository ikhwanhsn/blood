// The work both engines race on. Each engine runs in its own thread, so V8 specialises the
// JavaScript engine without ever seeing the other one. Work is timed here, inside that thread, and
// includes every copy into and out of wasm memory.
import { history, recording } from './market.js'

export const SIZES = { messages: 20000, singles: 200000, depths: 200000, candles: 100000, ticks: 500000, lengths: 64, rows: 25 }
export const OPTIONS = { sma: 20, ema: 50, rsi: 14, session: 1440 }

export function workloads(engine) {
  const tape = recording(20261227, SIZES.messages)
  const candles = history(1227, SIZES.candles, 128000)
  const { codes, sizes, ends } = tape
  const lengths = Uint32Array.from({ length: SIZES.lengths }, (_, i) => 5 + i * 3)
  const profit = new Float64Array(SIZES.lengths)

  const book = engine.book()
  const still = engine.book()
  still.apply(codes, sizes, 0, tape.updates)
  const study = engine.study(SIZES.candles, OPTIONS)
  const live = engine.study(SIZES.candles, OPTIONS)
  live.load(candles.high, candles.low, candles.close, candles.volume)
  live.fill(SIZES.candles - 1)

  // Each entry does `ops` units of work and returns a sum that must agree between engines.
  return {
    message: {
      ops: SIZES.messages,
      run() {
        let sum = 0
        book.reset()
        book.apply(codes, sizes, 0, ends[0])
        for (let m = 0; m < SIZES.messages; m++) {
          book.apply(codes, sizes, ends[m], ends[m + 1])
          sum += book.bestBid + book.bestAsk
        }
        return sum
      },
    },
    single: {
      ops: SIZES.singles,
      run() {
        let sum = 0
        book.reset()
        book.apply(codes, sizes, 0, ends[0])
        for (let i = ends[0], end = ends[0] + SIZES.singles; i < end; i++) {
          book.apply(codes, sizes, i, i + 1)
          sum += book.bestBid
        }
        return sum
      },
    },
    replay: {
      ops: tape.updates,
      run() {
        book.reset()
        book.apply(codes, sizes, 0, tape.updates)
        return book.bestBid + book.bestAsk + book.bidLevels() + book.askLevels()
      },
    },
    depth: {
      ops: SIZES.depths,
      run() {
        let sum = 0
        for (let i = 0; i < SIZES.depths; i++) {
          still.depth(SIZES.rows)
          sum += still.bidTotals[SIZES.rows - 1] + still.askTotals[SIZES.rows - 1]
        }
        return sum
      },
    },
    history: {
      ops: SIZES.candles,
      run() {
        study.reset()
        study.load(candles.high, candles.low, candles.close, candles.volume)
        study.fill(SIZES.candles)
        const at = SIZES.candles - 1
        return study.sma[at] + study.ema[at] + study.rsi[at] + study.vwap[at]
      },
    },
    tick: {
      ops: SIZES.ticks,
      run() {
        let sum = 0
        for (let i = 0; i < SIZES.ticks; i++) {
          const last = 64000 + (i & 63)
          live.peek(64100, 63900, last, 5)
          sum += live.now[0] + live.now[1] + live.now[2] + live.now[3]
        }
        return sum
      },
    },
    sweep: {
      ops: SIZES.candles * SIZES.lengths,
      run() {
        engine.sweep(candles.close, lengths, profit)
        let sum = 0
        for (const p of profit) sum += p
        return sum
      },
    },
  }
}

// Repeat a workload until at least `least` milliseconds have passed.
export function round(work, least) {
  let runs = 0
  let sum = 0
  const start = performance.now()
  let spent = 0
  do {
    sum = work.run()
    runs++
    spent = performance.now() - start
  } while (spent < least)
  return { ns: (spent * 1e6) / (runs * work.ops), sum }
}
