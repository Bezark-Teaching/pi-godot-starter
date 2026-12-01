#!/usr/bin/env bash
# install-macos.sh — binaries only. Everything after this is node scripts/setup.mjs.
#
#   bash scripts/install-macos.sh          # full setup
#   bash scripts/install-macos.sh --no-pull
#
# Re-runnable: every step checks first and skips what is already there.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '    %s\n' "$*"; }

bold "macOS setup"

# --- Homebrew ---------------------------------------------------------------
if ! command -v brew >/dev/null 2>&1; then
  printf '\n\033[31mHomebrew is required and is not installed.\033[0m\n'
  note "Install it, then run this script again:"
  note '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
  exit 1
fi
note "homebrew  $(brew --version | head -1)"

# --- Godot 4.7+ -------------------------------------------------------------
bold "Godot"
if command -v godot >/dev/null 2>&1; then
  note "already installed: $(godot --version)"
else
  note "installing Godot (cask, ~120 MB)"
  brew install --cask godot
  note "installed: $(godot --version 2>/dev/null || echo 'run godot --version in a new terminal')"
fi

# --- Ollama -----------------------------------------------------------------
bold "Ollama"
if command -v ollama >/dev/null 2>&1; then
  note "already installed: $(ollama --version 2>/dev/null | head -1)"
else
  brew install ollama
fi
if ! curl -sf --max-time 3 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  note "starting the Ollama service"
  brew services start ollama >/dev/null 2>&1 || open -a Ollama || true
  note "if this fails: open the Ollama app once, then re-run this script"
fi

# --- uv (runs the Godot AI MCP server) --------------------------------------
bold "uv"
if command -v uv >/dev/null 2>&1; then
  note "already installed: $(uv --version)"
else
  brew install uv
fi

# --- pi ---------------------------------------------------------------------
bold "pi"
if command -v pi >/dev/null 2>&1; then
  note "already installed: $(pi --version)"
else
  note "installing pi (pins its own node, so you do not need node installed)"
  curl -fsSL https://pi.dev/install.sh | sh
fi

# --- the cross-platform half ------------------------------------------------
if ! command -v node >/dev/null 2>&1; then
  printf '\n\033[33mpi was just installed, and node came with it — but this shell\n'
  printf 'cannot see it yet. Close this terminal, open a new one, and run:\033[0m\n\n'
  note "cd $(pwd) && node scripts/setup.mjs"
  exit 0
fi

bold "configuring pi, models, the godot skill and the LSP"
node scripts/setup.mjs "$@"
