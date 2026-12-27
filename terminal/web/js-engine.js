// The rival: the same engine in JavaScript, written for speed. Typed arrays allocated once,
// integer keys that stay small integers in V8, state held in locals inside hot loops, and nothing
// allocated per update. README.md lists the alternatives that were measured and lost.

const LEVELS = 4096
const ROWS = 64
const FLIP = 0x3fffffff
// Above this many levels copyWithin beats a loop.
const LONG = 32
const THIRD = 1 / 3

class Side {
  constructor() {
    this.keys = new Int32Array(LEVELS)
    this.sizes = new Float64Array(LEVELS)
    this.len = 0
  }

  set(key, size) {
    const keys = this.keys
    const sizes = this.sizes
    const len = this.len
    let at = len
    const near = len > 8 ? len - 8 : 0
    while (at > near && keys[at - 1] >= key) at--
    if (at === near && at > 0) {
      let lo = 0
      while (lo < at) {
        const mid = (lo + at) >> 1
        if (keys[mid] < key) lo = mid + 1
        else at = mid
      }
    }
    if (at < len && keys[at] === key) {
      if (size > 0) {
        sizes[at] = size
        return
      }
      if (len - at > LONG) {
        keys.copyWithin(at, at + 1, len)
        sizes.copyWithin(at, at + 1, len)
      } else {
        for (let i = at + 1; i < len; i++) {
          keys[i - 1] = keys[i]
          sizes[i - 1] = sizes[i]
        }
      }
      this.len = len - 1
      return
    }
    if (!(size > 0)) return
    if (len === LEVELS) {
      if (at === 0) return
      for (let i = 1; i < at; i++) {
        keys[i - 1] = keys[i]
        sizes[i - 1] = sizes[i]
      }
      keys[at - 1] = key
      sizes[at - 1] = size
      return
    }
    if (len - at > LONG) {
      keys.copyWithin(at + 1, at, len)
      sizes.copyWithin(at + 1, at, len)
    } else {
      for (let i = len; i > at; i--) {
        keys[i] = keys[i - 1]
        sizes[i] = sizes[i - 1]
      }
    }
    keys[at] = key
    sizes[at] = size
    this.len = len + 1
  }
}

class Book {
  constructor() {
    this.bids = new Side()
    this.asks = new Side()
    this.bestBid = 0
    this.bestAsk = 0
    this.bidTicks = new Uint32Array(ROWS)
    this.askTicks = new Uint32Array(ROWS)
    this.bidSizes = new Float64Array(ROWS)
    this.askSizes = new Float64Array(ROWS)
    this.bidTotals = new Float64Array(ROWS)
    this.askTotals = new Float64Array(ROWS)
    this.bidRows = 0
    this.askRows = 0
  }

  reset() {
    this.bids.len = 0
    this.asks.len = 0
  }

  apply(codes, sizes, from, to) {
    const { bids, asks } = this
    for (let i = from; i < to; i++) {
      const code = codes[i]
      const tick = code >>> 1
      if ((code & 1) === 0) bids.set(tick, sizes[i])
      else asks.set(FLIP - tick, sizes[i])
    }
    this.bestBid = bids.len > 0 ? bids.keys[bids.len - 1] : 0
    this.bestAsk = asks.len > 0 ? FLIP - asks.keys[asks.len - 1] : 0
  }

  depth(rows) {
    const want = Math.min(rows, ROWS)
    const { bids, asks, bidTicks, bidSizes, bidTotals, askTicks, askSizes, askTotals } = this
    const bidRows = Math.min(want, bids.len)
    let total = 0
    for (let r = 0, at = bids.len - 1; r < bidRows; r++, at--) {
      const size = bids.sizes[at]
      total += size
      bidTicks[r] = bids.keys[at]
      bidSizes[r] = size
      bidTotals[r] = total
    }
    const askRows = Math.min(want, asks.len)
    total = 0
    for (let r = 0, at = asks.len - 1; r < askRows; r++, at--) {
      const size = asks.sizes[at]
      total += size
      askTicks[r] = FLIP - asks.keys[at]
      askSizes[r] = size
      askTotals[r] = total
    }
    this.bidRows = bidRows
    this.askRows = askRows
  }

  bidLevels() { return this.bids.len }
  askLevels() { return this.asks.len }
}

class Study {
  constructor(capacity, { sma, ema, rsi, session }) {
    this.smaLen = sma
    this.emaLen = ema
    this.rsiLen = rsi
    this.session = session
    this.sma = new Float64Array(capacity)
    this.ema = new Float64Array(capacity)
    this.rsi = new Float64Array(capacity)
    this.vwap = new Float64Array(capacity)
    this.high = new Float64Array(capacity)
    this.low = new Float64Array(capacity)
    this.close = new Float64Array(capacity)
    this.volume = new Float64Array(capacity)
    this.now = new Float64Array(4)
    this.reset()
  }

  reset() {
    this.count = 0
    this.into = 0
    this.sum = 0
    this.avg = 0
    this.gain = 0
    this.loss = 0
    this.prev = 0
    this.money = 0
    this.traded = 0
  }

  // Memory is shared with the caller here, so history needs no copy.
  load(high, low, close, volume) {
    this.high = high
    this.low = low
    this.close = close
    this.volume = volume
  }

  // Close one candle and take it in.
  push(high, low, close, volume) {
    const i = this.count
    this.high[i] = high
    this.low[i] = low
    this.close[i] = close
    this.volume[i] = volume
    this.fill(i + 1)
  }

  fill(n) {
    const { high, low, close, volume, sma, ema, rsi, vwap, now, smaLen, emaLen, rsiLen, session } = this
    const ready = Math.min(n, Math.max(smaLen, emaLen, rsiLen + 1))
    let i = this.count
    for (; i < ready; i++) {
      this.warm(high[i], low[i], close[i], volume[i])
      sma[i] = now[0]
      ema[i] = now[1]
      rsi[i] = now[2]
      vwap[i] = now[3]
    }
    const share = 1 / smaLen
    const rate = 2 / (emaLen + 1)
    const keep = 1 / rsiLen
    let { into, sum, avg, gain, loss, prev, money, traded } = this
    for (; i < n; i++) {
      const c = close[i]
      sum += c
      sum -= close[i - smaLen]
      sma[i] = sum * share
      avg += (c - avg) * rate
      ema[i] = avg
      const change = c - prev
      const up = Math.max(change, 0)
      prev = c
      gain += (up - gain) * keep
      loss += (up - change - loss) * keep
      const both = gain + loss
      rsi[i] = both > 0 ? (100 * gain) / both : 50
      if (into === session) {
        into = 0
        money = 0
        traded = 0
      }
      into++
      const v = volume[i]
      money += (high[i] + low[i] + c) * THIRD * v
      traded += v
      vwap[i] = traded > 0 ? money / traded : c
    }
    this.count = i
    this.into = into
    this.sum = sum
    this.avg = avg
    this.gain = gain
    this.loss = loss
    this.prev = prev
    this.money = money
    this.traded = traded
  }

  // One candle while some indicator may still lack history.
  warm(high, low, close, volume) {
    const { now, smaLen, emaLen, rsiLen } = this
    const i = this.count
    this.sum += close
    if (i >= smaLen) this.sum -= this.close[i - smaLen]
    now[0] = i + 1 >= smaLen ? this.sum * (1 / smaLen) : NaN
    if (i >= emaLen) this.avg += (close - this.avg) * (2 / (emaLen + 1))
    else {
      this.avg += close
      if (i + 1 === emaLen) this.avg /= emaLen
    }
    now[1] = i + 1 >= emaLen ? this.avg : NaN
    const change = i === 0 ? 0 : close - this.prev
    const up = Math.max(change, 0)
    const down = up - change
    this.prev = close
    if (i > rsiLen) {
      const keep = 1 / rsiLen
      this.gain += (up - this.gain) * keep
      this.loss += (down - this.loss) * keep
    } else {
      this.gain += up
      this.loss += down
      if (i === rsiLen) {
        this.gain /= rsiLen
        this.loss /= rsiLen
      }
    }
    const both = this.gain + this.loss
    now[2] = i >= rsiLen ? (both > 0 ? (100 * this.gain) / both : 50) : NaN
    if (this.into === this.session) {
      this.into = 0
      this.money = 0
      this.traded = 0
    }
    this.into++
    this.money += (high + low + close) * THIRD * volume
    this.traded += volume
    now[3] = this.traded > 0 ? this.money / this.traded : close
    this.count = i + 1
  }

  // The indicators with the open candle, read without changing the closed state.
  peek(high, low, last, volume) {
    const { now, smaLen, emaLen, rsiLen } = this
    const i = this.count
    let sum = this.sum + last
    if (i >= smaLen) sum -= this.close[i - smaLen]
    now[0] = i + 1 >= smaLen ? sum * (1 / smaLen) : NaN
    if (i >= emaLen) now[1] = this.avg + (last - this.avg) * (2 / (emaLen + 1))
    else now[1] = i + 1 === emaLen ? (this.avg + last) / emaLen : NaN
    const change = i === 0 ? 0 : last - this.prev
    const up = Math.max(change, 0)
    const down = up - change
    if (i >= rsiLen) {
      let gain = this.gain
      let loss = this.loss
      if (i > rsiLen) {
        const keep = 1 / rsiLen
        gain += (up - gain) * keep
        loss += (down - loss) * keep
      } else {
        gain = (gain + up) / rsiLen
        loss = (loss + down) / rsiLen
      }
      const both = gain + loss
      now[2] = both > 0 ? (100 * gain) / both : 50
    } else now[2] = NaN
    const fresh = this.into === this.session
    const money = (fresh ? 0 : this.money) + (high + low + last) * THIRD * volume
    const traded = (fresh ? 0 : this.traded) + volume
    now[3] = traded > 0 ? money / traded : last
  }
}

// Four lengths per pass, so the processor can overlap their chains of additions.
function sweep(close, lengths, profit) {
  // Reading 0 or the change from a table avoids a branch the processor cannot predict.
  const pick = new Float64Array(2)
  const n = close.length
  const whole = lengths.length & ~3
  for (let k = 0; k < whole; k += 4) {
    const k0 = 2 / (lengths[k] + 1)
    const k1 = 2 / (lengths[k + 1] + 1)
    const k2 = 2 / (lengths[k + 2] + 1)
    const k3 = 2 / (lengths[k + 3] + 1)
    let last = close[0]
    let e0 = last, e1 = last, e2 = last, e3 = last
    let p0 = 0, p1 = 0, p2 = 0, p3 = 0
    for (let i = 1; i < n; i++) {
      const now = close[i]
      pick[1] = now - last
      p0 += pick[+(last > e0)]
      p1 += pick[+(last > e1)]
      p2 += pick[+(last > e2)]
      p3 += pick[+(last > e3)]
      e0 += (now - e0) * k0
      e1 += (now - e1) * k1
      e2 += (now - e2) * k2
      e3 += (now - e3) * k3
      last = now
    }
    profit[k] = p0
    profit[k + 1] = p1
    profit[k + 2] = p2
    profit[k + 3] = p3
  }
  for (let k = whole; k < lengths.length; k++) {
    const rate = 2 / (lengths[k] + 1)
    let e = close[0]
    let held = 0
    for (let i = 1; i < n; i++) {
      if (close[i - 1] > e) held += close[i] - close[i - 1]
      e += (close[i] - e) * rate
    }
    profit[k] = held
  }
}

export function jsEngine() {
  return {
    name: 'js',
    book: () => new Book(),
    study: (capacity, options) => new Study(capacity, options),
    sweep,
  }
}
