import { openGpu } from './gpu.js'

const WORDS = ['BLOOD', 'MOVE', 'RACE', 'NEEDS', 'SHRINK', 'CHECK', 'WASM', 'TYPE']
const SOFT = [480, 270]
const $ = (id) => document.getElementById(id)
const root = document.documentElement
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

/** One poster word, stretched to fill its canvas edge to edge. */
function setWord(text) {
  const c = document.createElement('canvas')
  c.width = 2048
  c.height = 512
  const g = c.getContext('2d')
  g.font = '900 ultra-expanded 400px Anybody'
  const m = g.measureText(text)
  const wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight
  const high = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
  g.fillStyle = '#fff'
  g.scale((c.width * 0.965) / wide, (c.height * 0.996) / high)
  g.fillText(text, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent + high * 0.002)
  return c
}

async function open() {
  const [bytes, excerpts] = await Promise.all([
    fetch('body.wasm').then((r) => r.arrayBuffer()),
    fetch('excerpts.json').then((r) => r.json()),
    document.fonts.load('900 ultra-expanded 40px Anybody', 'BLOOD'),
  ])
  const module = await WebAssembly.compile(bytes)
  const imports = WebAssembly.Module.imports(module).length
  const blood = (await WebAssembly.instantiate(module, {})).exports
  blood.__wasm_call_ctors?.()

  const small = Math.min(innerWidth, innerHeight) < 560 || (navigator.hardwareConcurrency || 4) < 4
  const drops = small ? 14336 : 24576
  const size = blood.body_size() >>> 0
  const world = blood.blood_alloc(size, 16) >>> 0
  new Uint8Array(blood.memory.buffer, world, size).fill(0)
  const aspect = () => innerWidth / innerHeight
  blood.body_open(world, drops, aspect(), calm ? 1 : 0, bytes.byteLength)
  const floor = blood.body_allocs()

  const f = (at, n) => new Float32Array(blood.memory.buffer, world + at * 4, n)
  const frame = {
    view: f(0, 16), proj: f(16, 16), rows: f(32, 96), get count() { return f(128, 1)[0] | 0 },
    paint: f(129, 4), tints: f(133, 64), lens: f(197, 4), tally: f(201, 8),
  }
  const pos = f(blood.body_where(1) / 4, drops * 4)
  const pixels = new Uint8ClampedArray(blood.memory.buffer, world + blood.body_where(2), SOFT[0] * SOFT[1] * 4)

  const words = WORDS.map(setWord)
  const glass = $('gpu'), paper = $('soft')
  let gpu = null
  try { gpu = openGpu(glass, words, drops) } catch (e) { console.warn('WebGL2 path refused, Blood will draw:', e.message) }
  let byBlood = !gpu || new URLSearchParams(location.search).has('soft')
  const ink = paper.getContext('2d')
  const slate = document.createElement('canvas')
  glass.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gpu = null; choosePixels(true) })

  let sharp = 1
  function fit() {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr)
    const k = Math.min(1, Math.sqrt(3.2e6 / (w * h)))
    glass.width = Math.round(w * k)
    glass.height = Math.round(h * k)
    gpu?.resize(glass.width, glass.height, Math.min(1, Math.sqrt((1.0e6 * sharp) / (glass.width * glass.height))))
    paper.width = Math.round(innerWidth)
    paper.height = Math.round(innerHeight)
  }
  fit()
  let shape = aspect()
  addEventListener('resize', () => {
    // A phone's address bar sliding away is not worth pouring the liquid again for.
    if (Math.abs(aspect() / shape - 1) > (small ? 0.2 : 0.01)) { shape = aspect(); blood.body_resize(world, shape) }
    fit()
  })

  function choosePixels(blooded) {
    byBlood = blooded || !gpu
    root.dataset.pixels = byBlood ? 'blood' : 'gpu'
    $('pixels').setAttribute('aria-pressed', String(byBlood))
    $('pixels').disabled = !gpu
  }
  choosePixels(byBlood)
  $('pixels').onclick = () => choosePixels(!byBlood)

  const css = (i) => 'rgb(' + [0, 1, 2].map((k) => Math.round(frame.tints[i * 4 + k] * 255)).join() + ')'
  const tinted = new Map()
  function inked(c) {
    if (!tinted.has(c)) {
      const t = document.createElement('canvas')
      t.width = words[c].width
      t.height = words[c].height
      const g = t.getContext('2d')
      g.drawImage(words[c], 0, 0)
      g.globalCompositeOperation = 'source-in'
      g.fillStyle = css(c * 2 + 1)
      g.fillRect(0, 0, t.width, t.height)
      tinted.set(c, t)
    }
    return tinted.get(c)
  }
  /** No GPU: rows are plain stretched images, and every pixel of liquid is packed by Blood. */
  function drawSoft() {
    const w = paper.width, h = paper.height, tile = w / ((w / h) / (w < h ? 1.35 : 2.05))
    for (let i = 0; i < frame.count; i++) {
      const [top, end, c, slide] = frame.rows.subarray(i * 4, i * 4 + 4)
      ink.fillStyle = css(c * 2)
      ink.fillRect(0, Math.floor(top * h), w, Math.ceil((end - top) * h) + 1)
      const start = -((((slide % 1) + 1) % 1) * tile)
      if ((end - top) * h > 3) for (let x = start; x < w; x += tile) ink.drawImage(inked(c), x, top * h + 4, tile, Math.max((end - top) * h - 8, 1))
    }
    const k = Math.min(SOFT[0] / w, SOFT[1] / h, 1) * (w < h ? 1.33 : 1)
    const a = Math.floor(w * k), b = Math.min(Math.floor(h * k), Math.floor((SOFT[0] * SOFT[1]) / a))
    blood.body_draw(world, a, b)
    if (slate.width !== a || slate.height !== b) { slate.width = a; slate.height = b }
    slate.getContext('2d').putImageData(new ImageData(pixels.slice(0, a * b * 4), a, b), 0, 0)
    ink.imageSmoothingQuality = 'high'
    ink.drawImage(slate, 0, 0, w, h)
  }

  const hand = { x: 0, y: 0, vx: 0, vy: 0, seen: 0, down: false }
  function feel(e) {
    const vx = e.clientX - hand.x, vy = e.clientY - hand.y
    if (performance.now() - hand.seen < 120) { hand.vx = hand.vx * 0.5 + vx * 0.5; hand.vy = hand.vy * 0.5 + vy * 0.5 }
    hand.x = e.clientX
    hand.y = e.clientY
    hand.seen = performance.now()
  }
  addEventListener('pointermove', feel, { passive: true })
  addEventListener('touchmove', (e) => feel(e.touches[0]), { passive: true })
  addEventListener('pointerdown', (e) => { feel(e); hand.down = !e.target.closest('.label, .corner') })
  for (const up of ['pointerup', 'pointercancel', 'blur']) addEventListener(up, () => { hand.down = false })

  const parts = [...document.querySelectorAll('main > section')]
  /** Where the scroll is, in chapters: it dwells while a label is pinned and moves between them. */
  function chapterAt() {
    const y = scrollY
    for (let i = parts.length - 1; i >= 0; i--) {
      const top = parts[i].offsetTop
      if (y + 1 >= top) {
        if (i === parts.length - 1) return i
        const f = (y - top) / (parts[i + 1].offsetTop - top)
        return i + Math.min(Math.max((f - 0.3) / 0.62, 0), 1)
      }
    }
    return 0
  }

  for (const b of document.querySelectorAll('[data-act]')) {
    b.onclick = () => {
      blood.body_act(world, Number(b.dataset.act))
      if (b.getAttribute('role') === 'radio') for (const o of b.parentElement.children) o.setAttribute('aria-checked', String(o === b))
    }
  }
  const word = $('word')
  word.addEventListener('input', () => {
    const codes = [...word.value.toUpperCase()].map((c) => c.codePointAt(0)).slice(0, 14)
    if (!codes.length) codes.push(60)
    const at = blood.blood_alloc(codes.length * 4, 16) >>> 0
    new Uint32Array(blood.memory.buffer, at, codes.length).set(codes)
    blood.body_type(world, at, codes.length)
    blood.blood_free(at, codes.length * 4)
  })

  for (const box of document.querySelectorAll('[data-code]')) {
    const { file, code } = excerpts[box.dataset.code]
    box.querySelector('summary b').textContent = file
    box.querySelector('pre').textContent = code
  }
  $('lang').onclick = () => {
    root.lang = root.lang === 'id' ? 'en' : 'id'
    try { localStorage.setItem('lang', root.lang) } catch {}
  }

  const num = (n) => n.toLocaleString(root.lang === 'id' ? 'id-ID' : 'en-US')
  const show = (id, v) => { const el = $(id); if (el.textContent !== v) el.textContent = v }
  const cost = { sum: 0, n: 0, ms: 0, frames: 0, since: performance.now(), fps: 0 }
  for (const el of document.querySelectorAll('.drops')) el.textContent = num(drops)
  const kb = String(Math.round(bytes.byteLength / 1024))
  for (const el of document.querySelectorAll('.kb')) el.textContent = kb
  function report() {
    const t = frame.tally, chapter = t[7]
    if (chapter === 1) {
      const [from, to] = t[5] % 2 ? [t[2], t[1]] : [t[1], t[2]]
      show('own-a', num(t[1]))
      show('own-b', num(t[2]))
      show('own-air', num(drops - from - to))
      show('own-all', num(t[0]))
    } else if (chapter === 2) {
      for (let l = 0; l < 3; l++) {
        const row = $('lane-' + l)
        show('ms-' + l, blood.body_lane(world, l, 1).toFixed(0) + ' ms')
        row.dataset.state = t[4] === 0 ? 'run' : t[5] === l + 1 ? 'won' : 'cut'
      }
    } else if (chapter === 4) show('rows', num(t[4]))
    else if (chapter === 5) show('line', String(t[6] + 1))
    else if (chapter === 6) {
      show('w-size', num(bytes.byteLength))
      show('w-imports', String(imports))
      show('w-heap', String(blood.body_allocs() - floor))
      show('w-ms', cost.ms.toFixed(1))
      show('w-fps', String(cost.fps))
    }
    root.style.setProperty('--ink', css(Math.round(chapter) * 2 + 1))
  }

  let last = performance.now(), heavy = 0
  function turn(now) {
    const dt = Math.min(Math.max((now - last) / 1000, 0.001), 0.05)
    last = now
    const lens = frame.lens
    const px = innerWidth / 2, py = innerHeight / 2
    if (now - hand.seen > 60) { hand.vx *= 0.8; hand.vy *= 0.8 }
    if (hand.seen) {
      const k = lens[1] / py
      blood.body_hand(world, lens[2] + (hand.x - px) * k, lens[3] - (hand.y - py) * k, hand.vx * k * 1.4, -hand.vy * k * 1.4, hand.down ? -0.045 : 0.02)
    }
    const steps = heavy > 90 ? 1 : dt < 0.011 ? 1 : 2
    const t0 = performance.now()
    blood.body_tick(world, dt, chapterAt(), steps)
    const spent = performance.now() - t0
    heavy = spent > 12 ? heavy + 1 : Math.max(heavy - 0.2, 0)
    cost.sum += spent
    cost.n++
    if (byBlood) drawSoft()
    else gpu.draw(frame, pos, now / 1000)
    if (now - cost.since > 1000) {
      cost.ms = cost.sum / cost.n
      cost.fps = Math.round((cost.n * 1000) / (now - cost.since))
      if (!byBlood && sharp > 0.3 && cost.fps < 40 && !document.hidden && cost.ms < 12) { sharp *= 0.6; fit() }
      cost.sum = cost.n = 0
      cost.since = now
    }
    report()
    requestAnimationFrame(turn)
  }
  root.dataset.ready = ''
  requestAnimationFrame(turn)
}

open().catch((e) => {
  root.dataset.failed = ''
  console.error(e)
})
