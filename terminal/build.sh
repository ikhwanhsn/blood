#!/bin/sh
# Compiles src/*.blood to web/engine.wasm.
set -eu
cd "$(dirname "$0")"
command -v blood >/dev/null || PATH="$HOME/.blood/bin:$PATH"
blood check
blood build terminal.root --emit cdylib --target wasm32-unknown-unknown --opt 3 -o web/engine.wasm
ls -l web/engine.wasm
