// Wraps engine.wasm in the same interface as js-engine.js. Everything Blood touches lives in wasm
// memory; inputs that start in JavaScript are copied in here, and results are read in place.

const ROWS = 64
const LEVELS = 4096
const INBOX = 8192
const LADDER = 8
const BIDS = LADDER + ROWS * 40 + 8
const SIDE = LEVELS * 12 + 8
const ASKS = BIDS + SIDE
const NOW = 104

export async function bloodEngine(source) {
  const module = await WebAssembly.compile(source)
  const e = new WebAssembly.Instance(module, {}).exports
  e.__wasm_call_ctors?.()
  if (e.book_bytes() !== ASKS + SIDE) throw new Error('Book layout differs from blood-engine.js')
  if (e.study_bytes() !== NOW + 32) throw new Error('Study layout differs from blood-engine.js')

  // Allocating can grow memory, which detaches every view, so each owner can make its views again.
  const owners = []
  let buffer = e.memory.buffer
  const claim = (bytes) => {
    const at = e.blood_alloc(bytes, 16) >>> 0
    if (at === 0) throw new Error(`wasm memory is full: ${bytes} bytes refused`)
    new Uint8Array(e.memory.buffer, at, bytes).fill(0)
    return at
  }
  const own = (owner) => {
    if (e.memory.buffer !== buffer) {
      buffer = e.memory.buffer
      for (const other of owners) other.bind()
    }
    owner.bind()
    owners.push(owner)
    return owner
  }
  const f64 = (at, n) => new Float64Array(e.memory.buffer, at, n)
  const u32 = (at, n) => new Uint32Array(e.memory.buffer, at, n)

  class Book {
    constructor() {
      this.at = claim(ASKS + SIDE)
      this.codesAt = claim(INBOX * 4)
      this.sizesAt = claim(INBOX * 8)
    }

    bind() {
      this.codes = u32(this.codesAt, INBOX)
      this.sizes = f64(this.sizesAt, INBOX)
      this.head = u32(this.at, 2)
      this.rows = u32(this.at + LADDER + ROWS * 40, 2)
      this.levels = [u32(this.at + BIDS + LEVELS * 12, 1), u32(this.at + ASKS + LEVELS * 12, 1)]
      this.bidTicks = u32(this.at + LADDER, ROWS)
      this.askTicks = u32(this.at + LADDER + ROWS * 4, ROWS)
      this.bidSizes = f64(this.at + LADDER + ROWS * 8, ROWS)
      this.askSizes = f64(this.at + LADDER + ROWS * 16, ROWS)
      this.bidTotals = f64(this.at + LADDER + ROWS * 24, ROWS)
      this.askTotals = f64(this.at + LADDER + ROWS * 32, ROWS)
    }

    reset() {
      this.levels[0][0] = 0
      this.levels[1][0] = 0
    }

    apply(codes, sizes, from, to) {
      const inCodes = this.codes
      const inSizes = this.sizes
      while (from < to) {
        const n = Math.min(to - from, INBOX)
        for (let i = 0; i < n; i++) {
          inCodes[i] = codes[from + i]
          inSizes[i] = sizes[from + i]
        }
        e.book_apply(this.at, this.codesAt, n, this.sizesAt, n)
        from += n
      }
    }

    depth(rows) { e.book_depth(this.at, rows) }
    get bestBid() { return this.head[0] }
    get bestAsk() { return this.head[1] }
    get bidRows() { return this.rows[0] }
    get askRows() { return this.rows[1] }
    bidLevels() { return this.levels[0][0] }
    askLevels() { return this.levels[1][0] }
  }

  class Study {
    constructor(capacity, options) {
      this.capacity = capacity
      this.options = options
      this.at = claim(NOW + 32)
      this.columns = Array.from({ length: 8 }, () => claim(capacity * 8))
      this.reset()
    }

    bind() {
      const views = this.columns.map((at) => f64(at, this.capacity))
      ;[this.high, this.low, this.close, this.volume, this.sma, this.ema, this.rsi, this.vwap] = views
      this.now = f64(this.at + NOW, 4)
      this.count = u32(this.at + 16, 1)
    }

    reset() {
      const { sma, ema, rsi, session } = this.options
      e.study_open(this.at, sma, ema, rsi, session)
    }

    load(high, low, close, volume) {
      this.high.set(high)
      this.low.set(low)
      this.close.set(close)
      this.volume.set(volume)
    }

    push(high, low, close, volume) {
      const i = this.count[0]
      this.high[i] = high
      this.low[i] = low
      this.close[i] = close
      this.volume[i] = volume
      this.fill(i + 1)
    }

    fill(n) {
      const [high, low, close, volume, sma, ema, rsi, vwap] = this.columns
      e.study_fill(this.at, high, n, low, n, close, n, volume, n, sma, n, ema, n, rsi, n, vwap, n)
    }

    peek(high, low, last, volume) {
      e.study_peek(this.at, this.columns[2], this.capacity, high, low, last, volume)
    }
  }

  // Closes, lengths and results are copied across on every call.
  const scratch = own({
    size: 0,
    at: 0,
    bind() {
      this.f = f64(this.at, this.size)
    },
  })
  function sweep(close, lengths, profit) {
    const n = close.length
    const k = lengths.length
    const need = n + k * 2
    if (scratch.size < need) {
      if (scratch.at) e.blood_free(scratch.at, scratch.size * 8)
      scratch.at = claim(need * 8)
      scratch.size = need
      own(scratch)
      owners.pop()
    }
    const lengthsAt = scratch.at + n * 8
    const profitAt = lengthsAt + k * 8
    scratch.f.set(close)
    u32(lengthsAt, k).set(lengths)
    e.sweep_run(scratch.at, n, lengthsAt, k, profitAt, k)
    profit.set(f64(profitAt, k))
  }

  return {
    name: 'blood',
    book: () => own(new Book()),
    study: (capacity, options) => own(new Study(capacity, options)),
    sweep,
    noop: e.engine_noop,
    allocs: () => e.engine_allocs() >>> 0,
  }
}
