# A trading engine in Blood, raced against JavaScript

An order book and four indicators (SMA, EMA, RSI, VWAP) in [Blood](https://github.com/anomalyco/blood),
compiled to a 16 KB WebAssembly module, next to the same engine in tuned JavaScript. A read-only
terminal page runs on either one and races them on your device. All market data is made up; nothing
connects to an exchange.

## Commands

```sh
python3 -m http.server 4180 -d web          # the page: http://localhost:4180
node --test bench/*.test.mjs                # both engines give the same bits
node bench/race.mjs                         # the race
node bench/latency.mjs                      # p50 to worst case, and garbage collection
./build.sh                                  # src/*.blood to web/engine.wasm

blood build terminal.main --opt 3 -o /tmp/native     # the engine as a native binary
node bench/race.mjs --native /tmp/native --json web/results.json
```

The page, the test and the race need Node 24 or a static server; the module is in the repository.
Building needs Blood 0.0.25, Clang 16+ and `wasm-ld` (`apt install clang lld`).

## Results

AMD EPYC, 4 virtual cores, Linux 6.1, Node 24.22.3 (V8 13.6), Blood 0.0.25, 2026-12-27.
Nanoseconds per unit of work: median of 21 rounds of at least 60 ms, with the middle half of the
rounds in brackets. The engines take turns, after three warm-up rounds.

| Work | Blood in wasm | JavaScript | Faster | Blood native |
|---|---|---|---|---|
| Feed message, 22 level changes on average | 1,437 (1,413 to 1,519) | 1,649 (1,623 to 1,692) | Blood 1.15x | 1,220 |
| One change per call | 83.8 (82.5 to 86.9) | 79.9 (77.9 to 81.2) | JavaScript 1.05x | |
| 448,612 changes in one call, each | 60.8 (60.6 to 61.5) | 71.9 (71.6 to 73.0) | Blood 1.18x | 54.6 |
| Top 25 rows a side with totals | 56.3 (56.0 to 56.7) | 108 (107 to 112) | Blood 1.92x | 40.1 |
| Four indicators over 100,000 candles, each | 13.8 (13.7 to 14.0) | 12.7 (12.6 to 13.0) | JavaScript 1.08x | 10.1 |
| Four indicators on a price change | 15.6 (15.5 to 16.9) | 18.5 (18.1 to 22.6) | Blood 1.19x | 4.1 |
| 64 EMA settings over 100,000 candles, each step | 0.367 (0.366 to 0.368) | 0.871 (0.870 to 0.871) | Blood 2.38x | 0.363 |

The machine is shared, so repeat runs move. Leads under about 1.2x sometimes came out as a tie.
The native column has no crossing or copying, and its compiler can move work out of the benchmark
loop that a real caller would pay for, most likely in the 4.1 ns.

One feed event is a message applied, 25 rows copied out and the indicators refreshed. Over 500,000
events, median of five runs, in microseconds:

| | p50 | p99 | p99.9 | worst | collections | time collecting |
|---|---|---|---|---|---|---|
| Blood | 1.40 | 5.04 | 9.42 | 91 | 1 | 4.8 ms |
| JavaScript | 1.57 | 5.32 | 10.1 | 155 | 12 | 2.5 ms |
| Blood, from JSON text | 6.78 | 22.4 | 32.5 | 433 | 56 | 12.9 ms |
| JavaScript, from JSON text | 6.80 | 22.2 | 30.6 | 385 | 61 | 14.4 ms |

What this says about a real terminal:

- Reading JSON costs several times more than the engine and wipes out the difference between them.
- Neither engine creates garbage worth noticing. JSON does, whichever engine follows it.
- Blood's clear leads are the depth rows and work that fits SIMD lanes, such as trying many settings.
- Work that is a chain of single steps, or many tiny calls, is even or slightly better in JavaScript.

## How the race is kept fair

- Both engines use the same algorithm: sorted levels with the best price last, a short scan and then
  a binary search, and one pass over the candles.
- Blood's times include copying input into wasm memory and the call itself. An empty call is 3.2 ns.
- Each engine has its own thread, so V8 never sees both behind one call site.
- A lead counts only if the middle halves do not overlap and the medians differ by 3% or more.
- Every round returns a sum, and the race fails if the engines disagree.
- Both were tuned. JavaScript got `copyWithin` for long shifts (twice as fast on messages) and a
  lookup in place of a branch in the settings test (1.3x). Tried and dropped, because they were no
  faster: `copyWithin` always, separate shift loops, float keys, galloping and branchless searches,
  other scan lengths, a joined depth loop, and 1, 2 or 8 settings at a time.
- Blood keeps its bounds checks. Overflow checks are off in the hot functions, as JavaScript has none.

Limits: made-up data with about 700 levels a side, one kind of machine, V8 only. Safari and Firefox
run other engines and may rank them differently. No existing terminal was measured.

## Using the engine elsewhere

`web/blood-engine.js` and `web/js-engine.js` have the same interface:

```js
const engine = await bloodEngine(await (await fetch('engine.wasm')).arrayBuffer())
const book = engine.book()
book.apply(codes, sizes, from, to)  // code: ticks * 2, plus 1 for an ask; size 0 removes a level
book.depth(25)                      // then read bidTicks, bidSizes, bidTotals, askTicks...
const study = engine.study(capacity, { sma: 20, ema: 50, rsi: 14, session: 1440 })
study.load(high, low, close, volume)
study.fill(count)                   // then read sma, ema, rsi, vwap
study.peek(high, low, last, volume) // the open candle; read `now`
study.push(high, low, close, volume)
```

A side holds 4,096 levels and drops the worst when full. Ticks go up to 1,073,741,823.

| File | Holds |
|---|---|
| `src/book.blood` | The order book |
| `src/study.blood`, `src/sweep.blood` | Indicators, and many EMA settings at once |
| `src/exports.blood`, `src/native.blood` | The calls JavaScript makes, and the native benchmark |
| `web/market.js` | The made-up market |
| `web/workloads.js`, `web/race.js`, `web/racer.js` | The race, shared by the page and Node |
| `web/main.js`, `web/chart.js` | The page |

The font is Archivo, under the SIL Open Font License in `web/fonts`.
