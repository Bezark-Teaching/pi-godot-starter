# pi + Ollama + Godot

A starter kit for making games in Godot with a local AI assistant that can
actually see and drive your editor. Clone it, run one command, and you have:

- **pi** — the coding agent, pointed at a model on your own laptop
- **Ollama** — runs that model, no API key, no per-token bill
- **the `godot` skill** — teaches pi how to work in Godot instead of guessing
- **the Godot AI MCP server** — 46 tools that read your live scene tree, run
  your project, take screenshots, and read ClassDB signatures
- **the GDScript language server** — real parse and type errors on `.gd` files
- **a starter project** — one working scene, composed the way the skill teaches

If something does not work, `doctor.mjs` tells you which piece is broken.

---

## 1. Install (one command)

```bash
# macOS
bash scripts/install-macos.sh

# Linux
bash scripts/install-linux.sh

# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
```

It installs Godot 4.8+, Ollama, uv, pi, a local model that fits your RAM, the
godot skill, and the GDScript LSP bridge, then downloads the Godot AI plugin
into `starter/addons/`. Re-running it is safe: it checks before it installs and
backs up every config file it edits.

**Expect two downloads:** Godot (~120 MB, once) and your model (5–7 GB, once).

## 2. Then, in this order

The order matters. pi connects to the Godot editor **once**, at startup, and
never retries — so the editor has to be up first.

1. **Open the project in Godot.** Launch Godot, pick `starter/`, let it import.
2. **In the Godot AI dock, press `Configure` next to "Pi Agent".** This writes
   the MCP entry into `~/.pi/agent/mcp.json` with the right ports and version.
   The dock should say *Connected*.
3. **Open a terminal in this folder and run `pi`.**

Then ask it something real:

```
read starter/scenes/Main.tscn and tell me what the scene tree is
```

If pi answers with a scene tree, the whole stack is live.

## 3. Check it worked

```bash
node scripts/doctor.mjs starter
```

Thirteen checks, each one evidence: node, pi, Ollama installed and answering,
your model is pulled, Godot is 4.7+, the LSP is registered and listening, uv,
the MCP server is registered, the plugin is installed, **the project loads
headless**, and **the scenes are composed of nodes**.

```
✓ node 22.23.5
✓ pi 1.6.1
✓ ollama version is 0.40.18
✓ ollama is serving 3 model(s)
✓ default model ornith-1.5:9b is pulled
✓ godot 4.7.2
✓ GDScript LSP -> ~/.pi-lens/godot-lsp-bridge.mjs
✓ Godot language server is listening on 6005
✓ uv 0.9.2
✓ godot-ai MCP server is registered
✓ Godot AI plugin 4.4.2 in addons/
✓ project loads headless and exits cleanly
✓ scenes are built from nodes
```

A clean parse is not a working game. After doctor passes, run the project and
look at it.

---

## What each piece actually does

| Piece | What it gives you | Where it lives |
|---|---|---|
| pi | the agent you talk to | `~/.pi/agent/` |
| Ollama + model | the brain, on your machine | `~/.ollama/models` |
| `godot` skill | Godot conventions and gotchas, loaded when you ask for Godot work | `~/.pi/agent/skills/godot/SKILL.md` (copied from this repo) |
| Godot AI MCP | live editor access: nodes, scenes, screenshots, ClassDB, `project_run` | `~/.pi/agent/mcp.json` (written by the dock) |
| GDScript LSP | real diagnostics for `.gd` | `~/.pi-lens/config.json` + `~/.pi-lens/godot-lsp-bridge.mjs` |
| this repo | the skill source, the installers, the starter project | here |

### Models, by how much RAM you have

`setup.mjs` detects your RAM and picks one tier for you. Nothing is downloaded
without asking: it prints the model and its pull size, then waits for a `y`
(default is **No**). Only the tiers your machine can actually run get
registered, so `/model` never offers a 27B to an 8 GB laptop.

| RAM | Model | Pull size | Note |
|---|---|---|---|
| under 15 GB | `qwen2.5-coder:7b` | 4.7 GB | smallest that is still useful for code |
| 15–30 GB | `ornith-1.5:9b` | 6.6 GB | default; best quality per GB |
| 31 GB+ | `qwen3.8:27b` | 17 GB | slowest, strongest reasoning |

Declining the download sets the cloud model as the default instead, so pi still
runs — see [If your laptop can't run a local model](#if-your-laptop-cant-run-a-local-model).
For a classroom install with no question asked, pass `--yes`; for a machine
where nothing should ever download, pass `--no-pull`.

Pull another at any time: `ollama pull ornith-1.5:9b`, then `/model` in pi.

### Why the LSP needs a bridge

Godot's language server is a **TCP** server on port 6005; pi-lens speaks
**stdio** LSP. A plain pipe is not enough: pi-lens labels every document with a
language id from its own table, and that table has no `.gd` entry, so it sends
`languageId: "plaintext"` — which Godot silently ignores. No parse, no
diagnostics, ever, on a perfectly healthy server.

`scripts/godot-lsp-bridge.mjs` is that pipe plus one correction: it rewrites the
language id to `gdscript` and logs both directions to
`~/.pi-lens/godot-lsp-bridge.log`. When diagnostics look wrong, read that log.

It needs no Python and no extra dependency — just node, which pi already uses.

## If your laptop can't run a local model

Two escape hatches, both in the same `ollama` provider, so nothing else changes:

```bash
ollama signin                      # free Ollama account
ollama run kimi-k3:cloud           # runs on Ollama's machines
node scripts/setup.mjs --cloud     # registers the cloud models for pi
```

`setup.mjs` does this for you if you decline the local download: it switches the
default to `kimi-k3:cloud` and prints the `ollama signin` line. `doctor.mjs`
reports that state as a pass, with the sign-in reminder.

Or connect a hosted provider directly: run `/login` inside pi.

## Using this for your own game

```bash
cp -r starter ~/my-game     # then open ~/my-game in Godot
```

Three things follow you automatically, because they are machine-level:

- the skill (`~/.pi/agent/skills/godot/`)
- the MCP entry (`~/.pi/agent/mcp.json`)
- the GDScript LSP (`~/.pi-lens/config.json`)

Open the new project in Godot **before** starting pi, same as always.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| pi has no `mcp__godot*` tools | editor was not connected when pi started | open the editor, then `/mcp reconnect godot-ai` |
| `lens_diagnostics` says `inconclusive` on every `.gd` | editor closed, or its language server is off | open the editor; Editor Settings → Network → Language Server |
| "language server already running" | two Godot editors have the LSP on | only one editor may own port 6005 |
| Godot AI dock says disconnected | plugin not enabled | Project → Project Settings → Plugins → Godot AI |
| `godot: command not found` on Windows | winget installed it, PATH not refreshed | open a new terminal; doctor names the missing binary |
| Ollama not answering | the app is not running | start Ollama (`brew services start ollama` / launch the app) |
| Model is painfully slow | too big for your RAM | `/model` and pick `qwen2.5-coder:7b` |
| Plugin updated and the dock reconnected nothing | the update repinned the client entry | press `Configure` again in the dock |
| pi forgets that it is a Godot project | the skill did not load | `/skill:godot` forces it |

## Repo layout

```
pi-godot-starter/
├── README.md
├── AGENTS.md                    instructions pi reads in this folder
├── skill/godot/SKILL.md         the skill (setup.mjs installs it into ~/.pi/agent/skills)
├── scripts/
│   ├── install-macos.sh         binaries only
│   ├── install-linux.sh         binaries only
│   ├── install-windows.ps1      binaries only
│   ├── setup.mjs                config, model, skill, LSP, plugin (all OSes)
│   ├── doctor.mjs               eleven checks, names the broken link
│   └── godot-lsp-bridge.mjs     stdio <-> Godot's TCP LSP, with the language-id fix
└── starter/                     a Godot 4.7 project
    ├── project.godot
    ├── scenes/Main.tscn         composed of nodes, not built in code
    ├── scripts/main.gd          19 lines, wires one button
    └── addons/godot_ai/         fetched by setup.mjs (gitignored)
```

## For whoever maintains this

- Godot AI plugin version: `GODOT_AI_VERSION` in `scripts/setup.mjs`. Bump it
  with the plugin, or the dock's pinned entry and this repo disagree.
- Model catalogue: `MODELS` in `scripts/setup.mjs`.
- Godot version: `GODOT_VERSION` in `scripts/install-linux.sh`, and the floor
  `MIN_GODOT` in `scripts/doctor.mjs` (the plugin needs 4.7+).
- The skill: `skill/godot/SKILL.md`. Edit it here, then re-run
  `node scripts/setup.mjs --force` to redistribute it to a student's home
  (`~/.pi/agent/skills/godot/`, where pi actually reads it).
