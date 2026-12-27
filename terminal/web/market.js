// A made-up market, the same every time for the same seed. Only integer hashing and + - * / are
// used, so every JavaScript engine and the native build see identical numbers.

export function dice(seed) {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const TICK = 0.5
const DEEP = 1000

// `next()` fills `codes`, `sizes` and `count` with one message of level changes, and `trades` with
// the trades behind it. Codes are ticks times two, plus one for asks; size 0 removes a level.
export class Market {
  constructor(seed, tick) {
    this.roll = dice(seed)
    this.bids = new Map()
    this.asks = new Map()
    this.bid = tick - 1
    this.ask = tick
    this.lean = 0
    // How often a message moves the price.
    this.restless = 0.3
    this.codes = new Uint32Array(8192)
    this.sizes = new Float64Array(8192)
    this.count = 0
    this.trades = []
  }

  size() {
    const u = this.roll()
    return Math.round((0.002 + u * u * u * 4) * 1000) / 1000
  }

  put(ask, tick, size) {
    const side = ask ? this.asks : this.bids
    if (size > 0) side.set(tick, size)
    else if (!side.delete(tick)) return
    this.codes[this.count] = tick * 2 + (ask ? 1 : 0)
    this.sizes[this.count++] = size
  }

  snapshot() {
    this.count = 0
    for (let i = 0; i < DEEP; i++) {
      this.put(false, this.bid - i, this.size())
      this.put(true, this.ask + i, this.size())
    }
  }

  // Move the spread one tick, eating the level in the way and filling the one left behind.
  shift(up) {
    const front = up ? this.asks : this.bids
    const at = up ? this.ask : this.bid
    const size = front.get(at) ?? this.size()
    this.trades.push({ tick: at, size, buy: up })
    this.put(up, at, 0)
    if (up) {
      this.ask++
      this.bid++
      if (!this.asks.has(this.ask)) this.put(true, this.ask, this.size())
      this.put(false, this.bid, this.size())
      this.put(false, this.bid - DEEP, 0)
      this.put(true, this.ask + DEEP - 1, this.size())
    } else {
      this.ask--
      this.bid--
      if (!this.bids.has(this.bid)) this.put(false, this.bid, this.size())
      this.put(true, this.ask, this.size())
      this.put(true, this.ask + DEEP, 0)
      this.put(false, this.bid - DEEP + 1, this.size())
    }
  }

  next() {
    const { roll } = this
    this.count = 0
    this.trades.length = 0
    this.lean = this.lean * 0.98 + (roll() - 0.5) * 0.06
    const moves = roll() < this.restless ? 1 + Math.floor(roll() * 3) : 0
    const up = roll() < 0.5 + this.lean
    for (let i = 0; i < moves; i++) this.shift(up)
    const changes = 4 + Math.floor(roll() * roll() * 72)
    for (let i = 0; i < changes; i++) {
      const ask = roll() < 0.5
      const u = roll()
      const far = Math.floor(u * u * u * u * (DEEP - 1))
      const tick = ask ? this.ask + far : this.bid - far
      const gone = far > 0 && roll() < 0.3
      this.put(ask, tick, gone ? 0 : this.size())
    }
  }
}

// One-minute candles as columns, ending exactly on `lastTick`.
export function history(seed, count, lastTick) {
  const roll = dice(seed)
  const open = new Float64Array(count)
  const high = new Float64Array(count)
  const low = new Float64Array(count)
  const close = new Float64Array(count)
  const volume = new Float64Array(count)
  let price = lastTick
  let drift = 0
  let heat = 1
  for (let i = count - 1; i >= 0; i--) {
    drift = drift * 0.97 + (roll() - 0.5) * 3
    heat = heat * 0.96 + (0.25 + roll() * 1.5) * 0.04
    const pull = (120000 - price) * 0.00002
    const move = Math.round((drift + (roll() + roll() + roll() - 1.5) * 34) * heat - pull)
    const start = price - move
    const top = Math.max(price, start) + Math.floor(roll() * roll() * 30 * heat)
    const floor = Math.min(price, start) - Math.floor(roll() * roll() * 30 * heat)
    open[i] = start * TICK
    high[i] = top * TICK
    low[i] = floor * TICK
    close[i] = price * TICK
    volume[i] = Math.round((1 + Math.abs(move) * 0.2 + roll() * 9) * heat * 1000) / 1000
    price = start
  }
  return { open, high, low, close, volume, count }
}

// A whole recorded session: a snapshot, then `messages` messages, flattened into two columns.
export function recording(seed, messages, tick = 128000) {
  const market = new Market(seed, tick)
  market.snapshot()
  const codes = [...market.codes.subarray(0, market.count)]
  const sizes = [...market.sizes.subarray(0, market.count)]
  const ends = new Uint32Array(messages + 1)
  ends[0] = codes.length
  for (let m = 1; m <= messages; m++) {
    market.next()
    for (let i = 0; i < market.count; i++) {
      codes.push(market.codes[i])
      sizes.push(market.sizes[i])
    }
    ends[m] = codes.length
  }
  return { codes: Uint32Array.from(codes), sizes: Float64Array.from(sizes), ends, messages, updates: codes.length }
}
