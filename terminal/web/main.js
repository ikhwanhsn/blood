import { bloodEngine } from './blood-engine.js'
import { makeChart } from './chart.js'
import { jsEngine } from './js-engine.js'
import { Market, TICK, history } from './market.js'
import { race } from './race.js'
import { OPTIONS } from './workloads.js'

const $ = (id) => document.getElementById(id)
const wasm = await (await fetch('engine.wasm')).arrayBuffer()
const engines = { blood: await bloodEngine(wasm), js: jsEngine() }

const number = (digits) => {
  const f = new Intl.NumberFormat('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return (v) => f.format(v)
}
const one = number(1)
const two = number(2)
const three = number(3)
const whole = number(0)

// The market, and the candles built from its trades. The last candle is the open one.
const START = 128000
const PAST = 3000
const ROOM = 20000
const SPAN = 3000
const market = new Market(Date.now(), START)
const COLUMNS = ['time', 'open', 'high', 'low', 'close', 'volume']
const data = { count: PAST + 1 }
{
  const past = history(11, PAST, START)
  const opening = Date.now()
  past.time = Float64Array.from({ length: PAST }, (_, i) => opening - (PAST - i) * SPAN)
  // Match the volume the live market trades in one candle.
  past.volume = past.volume.map((v) => v * 15)
  for (const k of COLUMNS) {
    data[k] = new Float64Array(ROOM)
    data[k].set(past[k])
  }
}
let last = START * TICK
const dayOpen = data.open[PAST - 1440]
let opened = performance.now()

function openCandle() {
  const i = data.count - 1
  for (const k of ['open', 'high', 'low', 'close']) data[k][i] = last
  data.volume[i] = 0
  data.time[i] = Date.now()
}
openCandle()
market.snapshot()

let name = 'blood'
let book
let study
const desks = {}

// Hand the current market and candles to an engine, new or returning.
function hire(next) {
  name = next
  desks[name] ??= { book: engines[name].book(), study: engines[name].study(ROOM, OPTIONS) }
  ;({ book, study } = desks[name])
  const levels = [...market.bids].map(([t, s]) => [t * 2, s]).concat([...market.asks].map(([t, s]) => [t * 2 + 1, s]))
  book.reset()
  book.apply(Uint32Array.from(levels, (l) => l[0]), Float64Array.from(levels, (l) => l[1]), 0, levels.length)
  study.reset()
  study.load(data.high, data.low, data.close, data.volume)
  study.fill(data.count - 1)
  $('who').textContent = name === 'blood' ? 'Blood' : 'JavaScript'
  restart(performance.now())
}
const meter = {}
function restart(now) {
  Object.assign(meter, { engine: 0, paint: 0, frames: 0, changes: 0, since: now })
}
hire('blood')

const chart = makeChart($('chart'), {
  price: one,
  clock: (i) => new Date(data.time[i]).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
})

const ROWS = 25
const ladder = (id) => Array.from({ length: ROWS }, () => {
  const row = document.createElement('div')
  row.className = 'row'
  const cells = [0, 1, 2].map(() => row.appendChild(document.createElement('span')).appendChild(document.createTextNode('')))
  $(id).append(row)
  return { row, cells }
})
const askRows = ladder('asks')
const bidRows = ladder('bids')
const put = (node, text) => { if (node.data !== text) node.data = text }
const say = (id, text) => { const el = $(id); if (el.textContent !== text) el.textContent = text }

let visible = 12
new ResizeObserver(([e]) => { 
  visible = Math.min(ROWS, Math.max(1, Math.floor(e.contentRect.height / 21)))
  for (const rows of [askRows, bidRows]) rows.forEach(({ row }, r) => { row.hidden = r >= visible })
}).observe($('asks'))

function paintBook() {
  const most = Math.max(book.bidTotals[visible - 1], book.askTotals[visible - 1])
  const side = (rows, ticks, sizes, totals) => {
    for (let r = 0; r < visible; r++) {
      const { row, cells } = rows[r]
      put(cells[0], one(ticks[r] * TICK))
      put(cells[1], three(sizes[r]))
      put(cells[2], two(totals[r]))
      row.style.setProperty('--part', (totals[r] / most).toFixed(3))
    }
  }
  side(askRows, book.askTicks, book.askSizes, book.askTotals)
  side(bidRows, book.bidTicks, book.bidSizes, book.bidTotals)
  say('spread', one((book.bestAsk - book.bestBid) * TICK))
}

let rate = 100
let paused = false
let racing = false
let owed = 0
let before = performance.now()
let codes = new Uint32Array(1 << 16)
let sizes = new Float64Array(1 << 16)
const ends = []

function frame(now) {
  requestAnimationFrame(frame)
  const passed = Math.min(now - before, 100)
  before = now
  if (racing) return
  ends.length = 0
  let filled = 0
  const i = data.count - 1
  if (paused) opened += passed
  else {
    owed += (passed * rate) / 1000
    market.restless = 30 / rate
    while (owed >= 1) {
      owed--
      market.next()
      if (filled + market.count > codes.length) {
        const wider = new Uint32Array(codes.length * 2)
        wider.set(codes)
        codes = wider
        const longer = new Float64Array(sizes.length * 2)
        longer.set(sizes)
        sizes = longer
      }
      codes.set(market.codes.subarray(0, market.count), filled)
      sizes.set(market.sizes.subarray(0, market.count), filled)
      filled += market.count
      ends.push(filled)
      for (const t of market.trades) {
        last = t.tick * TICK
        data.high[i] = Math.max(data.high[i], last)
        data.low[i] = Math.min(data.low[i], last)
        data.volume[i] += t.size
      }
    }
    data.close[i] = last
  }

  const start = performance.now()
  let from = 0
  for (const end of ends) {
    book.apply(codes, sizes, from, end)
    from = end
  }
  book.depth(ROWS)
  study.peek(data.high[i], data.low[i], last, data.volume[i])
  const middle = performance.now()

  const lines = study
  lines.sma[i] = study.now[0]
  lines.ema[i] = study.now[1]
  lines.rsi[i] = study.now[2]
  lines.vwap[i] = study.now[3]
  const at = chart.draw(data, lines) ?? i
  paintBook()
  say('last', one(last))
  const change = last / dayOpen - 1
  say('move', `${change < 0 ? '−' : '+'}${two(Math.abs(change) * 100)}%`)
  $('move').className = change < 0 ? 'move fall' : 'move rise'
  for (const k of ['sma', 'ema', 'vwap', 'rsi']) say(`v-${k}`, one(lines[k][at]))
  $('now').hidden = chart.view.offset < 1
  meter.engine += middle - start
  meter.paint += performance.now() - middle
  meter.changes += filled
  meter.frames++
  if (now - meter.since > 1000) {
    say('cost', `${three(meter.engine / meter.frames)} ms`)
    say('paint', `${three(meter.paint / meter.frames)} ms`)
    say('flow', whole((meter.changes * 1000) / (now - meter.since)))
    restart(now)
  }

  if (now - opened > SPAN) {
    opened = now
    study.push(data.high[i], data.low[i], last, data.volume[i])
    data.count++
    if (chart.view.offset >= 1) chart.view.offset++
    openCandle()
    if (data.count === ROOM) {
      for (const k of COLUMNS) data[k].copyWithin(0, ROOM - PAST, ROOM)
      data.count = PAST
      hire(name)
    }
  }
}

$('engines').addEventListener('change', (e) => {
  hire(e.target.value)
  say('cost', '…')
})
$('rates').addEventListener('change', (e) => { rate = Number(e.target.value) })
$('legend').addEventListener('change', (e) => { chart.view.shown[e.target.value] = e.target.checked })
$('in').addEventListener('click', () => chart.zoom(1.3))
$('out').addEventListener('click', () => chart.zoom(1 / 1.3))
$('now').addEventListener('click', () => { chart.view.offset = 0 })
$('pause').addEventListener('click', () => {
  paused = !paused
  $('pause').textContent = paused ? 'Lanjut' : 'Jeda'
})

// The race.
const WORKS = {
  message: ['Pesan feed', 'satu pesan, rata-rata 22 perubahan level'],
  single: ['Perubahan satuan', 'satu perubahan per panggilan mesin'],
  replay: ['Putar ulang', '449 ribu perubahan, dihitung per perubahan'],
  depth: ['Kedalaman', '25 baris tiap sisi beserta totalnya'],
  history: ['Muat riwayat', '4 indikator, 100 ribu candle, per candle'],
  tick: ['Candle berjalan', '4 indikator saat harga berubah'],
  sweep: ['Uji 64 setelan EMA', '100 ribu candle, per langkah'],
}
const time = (ns) => (ns >= 1000 ? `${two(ns / 1000)} µs` : `${ns < 10 ? two(ns) : one(ns)} ns`)

const entries = Object.fromEntries(Object.entries(WORKS).map(([work, [title, about]]) => {
  const li = document.createElement('li')
  li.innerHTML = `<p><b>${title}</b><small>${about}</small></p>
    <div class="lanes"><div class="lane blood"><small>Blood</small><i></i><span></span></div><div class="lane js"><small>JS</small><i></i><span></span></div></div>
    <p class="verdict"></p>`
  $('results').append(li)
  return [work, li]
}))

function show(work, r) {
  const li = entries[work]
  li.classList.remove('waiting')
  const most = Math.max(r.blood.median, r.js.median)
  for (const k of ['blood', 'js']) {
    const lane = li.querySelector(`.${k}`)
    lane.style.setProperty('--part', r[k].median / most)
    lane.querySelector('span').textContent = time(r[k].median)
    lane.title = `Setengah putaran di tengah: ${time(r[k].q1)} sampai ${time(r[k].q3)}`
  }
  const v = li.querySelector('.verdict')
  v.className = `verdict ${r.winner}`
  v.innerHTML = r.winner === 'tie' ? 'Imbang<small>selisihnya tak pasti</small>' : `${r.winner === 'blood' ? 'Blood' : 'JavaScript'} ${two(r.ratio)}×<small>lebih cepat</small>`
}

const reference = await (await fetch('results.json')).json()
for (const [work, r] of Object.entries(reference.results)) show(work, r)
const about = 'Median waktu per satuan kerja, makin pendek makin cepat.'
$('race-note').textContent = `${about} Angka ini berasal dari server uji (${reference.machine.cpu}, Node ${reference.machine.node.slice(1)}). Jalankan untuk melihat angka perangkat Anda.`

$('go').addEventListener('click', async () => {
  racing = true
  $('go').disabled = true
  $('progress').hidden = false
  $('progress').value = 0
  for (const li of Object.values(entries)) li.classList.add('waiting')
  try {
    const { results, crossing } = await race({
      spawn: () => new Worker('racer.js', { type: 'module' }),
      wasm,
      rounds: 9,
      warm: 2,
      least: 40,
      onStep(part, work, result) {
        $('progress').value = part
        say('status', `Mengukur: ${WORKS[work][0]}`)
        if (result) show(work, result)
      },
    })
    const wins = Object.values(results).reduce((n, r) => ({ ...n, [r.winner]: n[r.winner] + 1 }), { blood: 0, js: 0, tie: 0 })
    $('race-note').textContent = `${about} Angka ini berasal dari perangkat ini, 9 putaran bergantian setelah pemanasan.`
    say('status', `Selesai. Blood unggul di ${wins.blood}, JavaScript di ${wins.js}, imbang di ${wins.tie}. Panggilan kosong ke WebAssembly: ${time(crossing)}.`)
  } catch (error) {
    console.error(error)
    say('status', `Pengukuran gagal: ${error.message}`)
  } finally {
    racing = false
    restart(performance.now())
    $('go').disabled = false
    $('go').textContent = 'Jalankan lagi'
    $('progress').hidden = true
  }
})

requestAnimationFrame(frame)
