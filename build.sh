#!/bin/sh
# Compiles src/*.blood to web/body.wasm and copies the marked source excerpts the labels show.
set -eu
cd "$(dirname "$0")"
command -v blood >/dev/null || PATH="$HOME/.blood/bin:$PATH"
blood check
blood build body.root --emit cdylib --target wasm32-unknown-unknown --opt 3 -o web/body.wasm
node tools/excerpts.mjs
ls -l web/body.wasm
