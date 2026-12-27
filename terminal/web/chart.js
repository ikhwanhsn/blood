// Candles, overlays, volume and RSI on one canvas. `offset` counts candles hidden past the right
// edge, so 0 follows the newest one.
const style = getComputedStyle(document.documentElement)
const tone = Object.fromEntries(['sheet', 'ink', 'soft', 'line', 'up', 'down', 'sma', 'ema', 'vwap', 'rsi'].map((k) => [k, style.getPropertyValue(`--${k}`).trim()]))
const AXIS = 74
const FOOT = 24

function steps(low, high, want) {
  const raw = (high - low) / want
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw) * power
  const out = []
  for (let v = Math.ceil(low / step) * step; v <= high; v += step) out.push(v)
  return out
}

export function makeChart(canvas, { price, clock }) {
  const g = canvas.getContext('2d')
  const view = { wide: 9, offset: 0, pointer: null, shown: { sma: true, ema: true, vwap: true, rsi: true } }
  let width = 0
  let height = 0
  new ResizeObserver(([entry]) => {
    const { width: w, height: h } = entry.contentRect
    const ratio = Math.min(devicePixelRatio, 2)
    width = w
    height = h
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
  }).observe(canvas)

  // `data` has the columns plus the open candle at index `count - 1`; `lines` the indicator columns.
  function draw(data, lines) {
    if (!width) return null
    g.fillStyle = tone.sheet
    g.fillRect(0, 0, width, height)
    g.font = '13px Archivo, system-ui, sans-serif'
    g.textBaseline = 'middle'
    const right = width - AXIS
    const bottom = height - FOOT
    const rsiTop = view.shown.rsi ? bottom - Math.max(70, bottom * 0.19) : bottom
    const priceBottom = rsiTop - 10
    const fit = Math.ceil(right / view.wide)
    view.offset = Math.max(0, Math.min(view.offset, data.count - fit))
    const end = data.count - Math.floor(view.offset)
    const start = Math.max(0, end - fit)
    const x = (i) => right - (end - i - 0.5) * view.wide - 4

    let low = Infinity
    let high = -Infinity
    let most = 0
    for (let i = start; i < end; i++) {
      low = Math.min(low, data.low[i])
      high = Math.max(high, data.high[i])
      most = Math.max(most, data.volume[i])
    }
    const pad = (high - low) * 0.08 + 1
    low -= pad
    high += pad
    const y = (v) => 8 + ((high - v) / (high - low)) * (priceBottom - 8)

    g.textAlign = 'left'
    g.lineWidth = 1
    for (const v of steps(low, high, Math.max(3, priceBottom / 70))) {
      const at = Math.round(y(v)) + 0.5
      const hidden = Math.abs(at - y(data.close[data.count - 1])) < 18
      g.strokeStyle = tone.line
      g.globalAlpha = 0.55
      g.beginPath()
      g.moveTo(0, at)
      g.lineTo(right, at)
      g.stroke()
      g.globalAlpha = 1
      g.fillStyle = tone.soft
      if (!hidden) g.fillText(price(v), right + 8, at)
    }
    g.textAlign = 'center'
    const every = Math.ceil(96 / view.wide / 10) * 10
    for (let i = Math.ceil(start / every) * every; i < end; i += every) {
      if (x(i) > 30 && x(i) < right - 30) g.fillText(clock(i), x(i), bottom + FOOT / 2)
    }

    g.save()
    g.beginPath()
    g.rect(0, 0, right, bottom)
    g.clip()
    const body = Math.max(1, Math.floor(view.wide * 0.68))
    for (const rising of [true, false]) {
      g.fillStyle = rising ? tone.up : tone.down
      for (let i = start; i < end; i++) {
        if (data.close[i] >= data.open[i] !== rising) continue
        const left = Math.round(x(i) - body / 2)
        const top = y(Math.max(data.open[i], data.close[i]))
        const floor = y(Math.min(data.open[i], data.close[i]))
        g.fillRect(Math.round(x(i) - 0.5), y(data.high[i]), 1, y(data.low[i]) - y(data.high[i]))
        g.fillRect(left, top, body, Math.max(1, floor - top))
        const tall = (data.volume[i] / most) * priceBottom * 0.13
        g.globalAlpha = 0.28
        g.fillRect(left, priceBottom - tall, body, tall)
        g.globalAlpha = 1
      }
    }
    const trace = (column, color, at) => {
      g.strokeStyle = color
      g.lineWidth = 1.5
      g.beginPath()
      let down = false
      for (let i = start; i < end; i++) {
        const v = column[i]
        if (Number.isNaN(v)) continue
        if (down) g.lineTo(x(i), at(v))
        else g.moveTo(x(i), at(v))
        down = true
      }
      g.stroke()
    }
    g.save()
    g.beginPath()
    g.rect(0, 0, right, priceBottom)
    g.clip()
    for (const k of ['vwap', 'ema', 'sma']) if (view.shown[k]) trace(lines[k], tone[k], y)
    g.restore()

    if (view.shown.rsi) {
      const at = (v) => rsiTop + 6 + (1 - v / 100) * (bottom - rsiTop - 12)
      g.fillStyle = tone.line
      g.globalAlpha = 0.35
      g.fillRect(0, at(70), right, at(30) - at(70))
      g.globalAlpha = 1
      g.fillRect(0, rsiTop, right, 1)
      trace(lines.rsi, tone.rsi, at)
      g.restore()
      g.fillStyle = tone.soft
      g.textAlign = 'left'
      for (const v of [70, 30]) g.fillText(String(v), right + 8, at(v))
    } else g.restore()

    const last = data.close[data.count - 1]
    const tag = (v, color) => {
      const at = Math.max(10, Math.min(priceBottom - 10, y(v)))
      g.fillStyle = color
      g.fillRect(right, at - 10, AXIS, 20)
      g.fillStyle = '#fff'
      g.textAlign = 'left'
      g.fillText(price(v), right + 8, at)
    }
    tag(last, last >= data.open[data.count - 1] ? tone.up : tone.down)

    let picked = null
    const p = view.pointer
    if (p && p.x < right && p.y < bottom) {
      picked = Math.max(start, Math.min(end - 1, Math.round(end - 0.5 - (right - 4 - p.x) / view.wide)))
      g.strokeStyle = tone.soft
      g.lineWidth = 1
      g.setLineDash([3, 3])
      g.beginPath()
      g.moveTo(Math.round(x(picked)) + 0.5, 0)
      g.lineTo(Math.round(x(picked)) + 0.5, bottom)
      if (p.y < priceBottom) {
        g.moveTo(0, Math.round(p.y) + 0.5)
        g.lineTo(right, Math.round(p.y) + 0.5)
      }
      g.stroke()
      g.setLineDash([])
      if (p.y < priceBottom) tag(high - ((p.y - 8) / (priceBottom - 8)) * (high - low), tone.ink)
      const words = `B ${price(data.open[picked])}  T ${price(data.high[picked])}  R ${price(data.low[picked])}  P ${price(data.close[picked])}`
      g.textAlign = 'left'
      const long = g.measureText(words).width + 16
      g.fillStyle = tone.ink
      const left = Math.max(4, Math.min(right - long - 4, x(picked) - long / 2))
      g.fillRect(left, 6, long, 24)
      g.fillStyle = '#fff'
      g.fillText(words, left + 8, 18)
    }
    return picked
  }

  let held = null
  const spot = (e) => ({ x: e.offsetX, y: e.offsetY })
  canvas.addEventListener('pointerdown', (e) => {
    held = { x: e.offsetX, offset: view.offset }
    view.pointer = spot(e)
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    view.pointer = spot(e)
    if (held) view.offset = Math.max(0, held.offset + (e.offsetX - held.x) / view.wide)
  })
  const drop = (e) => {
    held = null
    if (e.pointerType !== 'mouse' || e.type !== 'pointerup') view.pointer = null
  }
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(type, drop)
  return { view, draw, zoom: (by) => { view.wide = Math.max(3, Math.min(30, view.wide * by)) } }
}
