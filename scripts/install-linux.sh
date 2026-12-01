#!/usr/bin/env bash
# install-linux.sh — binaries only. Everything after this is node scripts/setup.mjs.
#
#   bash scripts/install-linux.sh          # full setup
#   bash scripts/install-linux.sh --no-pull
#
# Re-runnable: every step checks first and skips what is already there.
# Godot is downloaded from godotengine.org at a pinned version, because distro
# packages lag behind and the Godot AI plugin needs 4.7+.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

GODOT_VERSION="4.7.2"

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '    %s\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*"; }

bold "Linux setup"

# --- system bits ------------------------------------------------------------
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; fi
need_pkgs=()
command -v curl >/dev/null 2>&1 || need_pkgs+=(curl)
command -v unzip >/dev/null 2>&1 || need_pkgs+=(unzip)
if [ ${#need_pkgs[@]} -gt 0 ]; then
  note "installing: ${need_pkgs[*]}"
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -qq && $SUDO apt-get install -y "${need_pkgs[@]}"
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y "${need_pkgs[@]}"
  elif command -v pacman >/dev/null 2>&1; then
    $SUDO pacman -Sy --noconfirm "${need_pkgs[@]}"
  elif command -v zypper >/dev/null 2>&1; then
    $SUDO zypper --non-interactive install "${need_pkgs[@]}"
  else
    fail "no known package manager — install ${need_pkgs[*]} yourself, then re-run"
    exit 1
  fi
fi

# --- Ollama -----------------------------------------------------------------
bold "Ollama"
if command -v ollama >/dev/null 2>&1; then
  note "already installed: $(ollama --version 2>/dev/null | head -1)"
else
  note "installing Ollama (official script; it will ask for your password)"
  curl -fsSL https://ollama.com/install.sh | sh
fi
if ! curl -sf --max-time 3 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  note "starting ollama.service"
  $SUDO systemctl enable --now ollama >/dev/null 2>&1 || (ollama serve >/tmp/ollama.log 2>&1 &)
  sleep 2
fi

# --- Godot 4.7+ -------------------------------------------------------------
bold "Godot ${GODOT_VERSION}"
if command -v godot >/dev/null 2>&1; then
  note "already installed: $(godot --version)"
else
  case "$(uname -m)" in
    x86_64|amd64) GODOT_ARCH="x86_64" ;;
    aarch64|arm64) GODOT_ARCH="arm64" ;;
    *) fail "unsupported CPU: $(uname -m) — download Godot yourself"; exit 1 ;;
  esac
  BIN_DIR="$HOME/.local/bin"
  mkdir -p "$BIN_DIR"
  ZIP="/tmp/Godot_v${GODOT_VERSION}-stable_linux.${GODOT_ARCH}.zip"
  URL="https://github.com/godotengine/godot/releases/download/${GODOT_VERSION}-stable/Godot_v${GODOT_VERSION}-stable_linux.${GODOT_ARCH}.zip"
  note "downloading ${URL} (~78 MB)"
  curl -fL --progress-bar -o "$ZIP" "$URL"
  unzip -oq "$ZIP" -d /tmp/
  install -m 0755 "/tmp/Godot_v${GODOT_VERSION}-stable_linux.${GODOT_ARCH}" "$BIN_DIR/godot"
  rm -f "$ZIP"
  note "installed to $BIN_DIR/godot"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *)
      fail "$BIN_DIR is not on your PATH. Add this to ~/.bashrc (or ~/.zshrc), then reopen the terminal:"
      note 'export PATH="$HOME/.local/bin:$PATH"'
      exit 0
      ;;
  esac
fi

# --- uv (runs the Godot AI MCP server) --------------------------------------
bold "uv"
if command -v uv >/dev/null 2>&1; then
  note "already installed: $(uv --version)"
else
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

# --- pi ---------------------------------------------------------------------
bold "pi"
if command -v pi >/dev/null 2>&1; then
  note "already installed: $(pi --version)"
else
  note "installing pi (pins its own node, so you do not need node installed)"
  curl -fsSL https://pi.dev/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

# --- the cross-platform half ------------------------------------------------
if ! command -v node >/dev/null 2>&1; then
  fail "pi was just installed, and node came with it — but this shell cannot see it yet."
  note "Close this terminal, open a new one, and run:"
  note "cd $(pwd) && node scripts/setup.mjs"
  exit 0
fi

bold "configuring pi, models, the godot skill and the LSP"
node scripts/setup.mjs "$@"
