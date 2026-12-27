# One body of liquid

A website written in [Blood](https://github.com/anomalyco/blood), a new programming language. One
body of 24,576 drops (14,336 on phones) spells the title, changes owner, races, falls under four
kinds of gravity, shatters, turns into code, weighs itself, and finally spells whatever you type.
No drop is ever added or lost.

[`terminal/`](terminal) holds a second project: a trading engine in Blood raced against JavaScript.

## Run it

The compiled module is in the repository, so any static server will do:

```sh
python3 -m http.server 4173 -d web
# open http://localhost:4173
```

## Build it

You need Blood 0.0.25 (Linux x86-64 or arm64, or macOS 15+ on Apple silicon), Clang 16+, `wasm-ld`
(Debian and Ubuntu: `apt install clang lld`) and Node.

```sh
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh
sh install.sh --version 0.0.25
./build.sh             # checks src/, writes web/body.wasm and web/excerpts.json
blood test             # unit tests
node tools/soak.mjs    # 160 simulated seconds: no drop lost, no allocation
```

## What runs where

| Blood, in `web/body.wasm` | JavaScript and shaders |
|---|---|
| The 3D liquid: a particle and grid simulation with SIMD | Loading the module, scroll and pointer input |
| Every shape, including the letterforms | HTML text, buttons and both languages |
| Which drop goes to which spot | WebGL2 passes that smooth and light the surface |
| Camera, colours, and the poster rows' heights and slide | Drawing each poster word once from a font |
| The counters on the labels | Frame rate and time per frame |
| Every pixel of liquid when there is no WebGL2 | Stretching the poster rows in that mode |

The module imports nothing. The page hands it one block of memory at the start and calls it once a
frame. The [`motion`](https://github.com/anomalyco/blood/tree/HEAD/pkg/motion) and
[`noise`](https://github.com/anomalyco/blood/tree/HEAD/pkg/noise) packages come from Blood's own
repository.

| File | Holds |
|---|---|
| `src/world.blood` | The one struct everything lives in |
| `src/fluid.blood` | The simulation step |
| `src/gravity.blood` | Gravity as a Blood service with four layers |
| `src/shapes.blood` | Letters, balls, knot, and the matching of drops to spots |
| `src/stage.blood` | Chapters, poster, palette, camera, counters |
| `src/soft.blood` | The renderer that needs no GPU |
| `src/shrink.blood` | The failing property and its shrinker |
| `src/exports.blood` | The calls JavaScript can make |
| `web/gpu.js`, `web/main.js` | The WebGL2 view and the page |

## Limits met on the way

- Blood has no WebGL, WebGPU or general DOM binding, so light and input are JavaScript.
- Blood in WebAssembly has one thread. `race` compiles, but its first arm always won when we tried
  it, so the race on the page is between lumps of liquid, and the page says so.
- Only flat structs cross an export, so `motion.Value` is copied in and out of a flat twin.

Open `/?soft` to start in the mode where Blood draws the pixels. With reduced motion turned on, the
poster holds still, the shapes stop swaying and the camera follows the scroll without a spring.

## Licences

The fonts are Anybody and Martian Mono, both under the SIL Open Font License; the licence texts are
in `web/fonts`. Blood and its packages are MIT licensed.
