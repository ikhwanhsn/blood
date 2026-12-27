// Runs both engines over every workload, taking turns, and sums up the rounds.

const quantile = (sorted, q) => {
  const at = (sorted.length - 1) * q
  const low = Math.floor(at)
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low)
}

export function summary(xs) {
  const sorted = [...xs].sort((a, b) => a - b)
  return { median: quantile(sorted, 0.5), q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75), min: sorted[0], max: sorted.at(-1) }
}

// A lead counts only when the middle halves of the two sets of rounds do not overlap and the
// medians are at least 3% apart; anything closer is a tie.
export function verdict(blood, js) {
  const ratio = js.median / blood.median
  const apart = blood.q3 < js.q1 || js.q3 < blood.q1
  if (!apart || Math.abs(Math.log(ratio)) < Math.log(1.03)) return { winner: 'tie', ratio }
  return ratio > 1 ? { winner: 'blood', ratio } : { winner: 'js', ratio: 1 / ratio }
}

function lane(worker) {
  const waiting = []
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.shift()
    if (data.error) reject(new Error(data.error))
    else resolve(data.value)
  }
  worker.onerror = (event) => {
    for (const w of waiting.splice(0)) w.reject(new Error(event.message ?? String(event)))
  }
  return (message) => new Promise((resolve, reject) => {
    waiting.push({ resolve, reject })
    worker.postMessage(message)
  })
}

// `spawn` makes a worker running racer.js. `onStep` hears progress from 0 to 1 and each result.
export async function race({ spawn, wasm, rounds, warm, least, onStep = () => {} }) {
  const workers = { blood: spawn(), js: spawn() }
  try {
    const ask = { blood: lane(workers.blood), js: lane(workers.js) }
    const works = await ask.blood({ kind: 'open', engine: 'blood', wasm })
    await ask.js({ kind: 'open', engine: 'js' })
    const results = {}
    let done = 0
    for (const work of works) {
      const times = { blood: [], js: [] }
      const sums = {}
      for (let r = -warm; r < rounds; r++) {
        for (const name of r & 1 ? ['blood', 'js'] : ['js', 'blood']) {
          const { ns, sum } = await ask[name]({ kind: 'round', work, least })
          sums[name] = sum
          if (r >= 0) times[name].push(ns)
        }
        done++
        onStep(done / (works.length * (rounds + warm)), work)
      }
      if (!Object.is(sums.blood, sums.js)) throw new Error(`${work}: Blood gave ${sums.blood}, JavaScript ${sums.js}`)
      const blood = summary(times.blood)
      const js = summary(times.js)
      results[work] = { blood, js, sum: sums.js, ...verdict(blood, js) }
      onStep(done / (works.length * (rounds + warm)), work, results[work])
    }
    const crossing = summary([await ask.blood({ kind: 'crossing' }), await ask.blood({ kind: 'crossing' }), await ask.blood({ kind: 'crossing' })].map((c) => c.ns)).median
    return { results, crossing }
  } finally {
    workers.blood.terminate()
    workers.js.terminate()
  }
}
