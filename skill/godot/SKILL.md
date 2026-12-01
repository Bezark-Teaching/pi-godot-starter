---
name: godot
description: Work in a Godot 4.7+ project — open the editor first so the godot-ai MCP tools and the GDScript language server are live, route each question to the tool that can actually answer it, and compose scenes out of nodes instead of scripting an empty root. Use for any .gd/.tscn/project.godot work, a Godot bug or crash, an export, or when asked what is wrong with a Godot scene.
---

# Godot 4 in this class

Three things go wrong before any Godot work starts, and all three are ordering
or setup problems, not code problems. Fix them first; the rest is ordinary.

## 0. Editor first, then pi

Everything interactive depends on a **running Godot editor** with the
**Godot AI** plugin enabled:

- **godot-ai MCP** (scene tree, screenshots, logs, ClassDB, `project_run`,
  `settings_set`) connects in `attach` mode to the backend the plugin starts.
  pi connects every MCP server **once**, at session start, with a 30 s budget,
  and never retries. Lose that race and the session has no godot tools at all,
  silently. Recovery: `/mcp reconnect godot-ai`.
- **The GDScript language server** is the editor's own TCP server on
  `127.0.0.1:6005`, reached through `scripts/godot-lsp-bridge.mjs`. Editor
  closed → the bridge exits 2 and says so on stderr.

So: **open the project in Godot, confirm the Godot AI dock says Connected,
then start pi.** A dead port is not the tell — `godot-ai attach` spawns its own
backend and reports every tool anyway. Only a missing tool list means anything.

Run the doctor when unsure — it checks the whole stack and names the broken
link. `node ~/.pi/agent/skills/godot/doctor.mjs <project>` (setup.mjs installs it
beside this file; it is also `scripts/doctor.mjs` in the starter repo).

## 1. Route the question to the surface that can answer it

| Question | Surface | Notes |
|---|---|---|
| Does this file parse / type-check? | `lens_diagnostics` on the `.gd` path | Needs the editor up. A clean result is `clean=1`, not `inconclusive`. |
| What is the live scene tree / this node's actual value? | godot-ai `get_node_info`, `get_ui_elements` | Editor truth. Rectangles are **parent-relative**. |
| What did the game log? | godot-ai `logs_read` | Takes no `limit`. |
| What is this class / signal / enum signature? | godot-ai ClassDB tools | Cheaper and correct, versus your memory of the 4.x API. |
| Does the project load, and is it well-composed? | `node ~/.pi/agent/skills/godot/doctor.mjs <project>` | Headless, no editor needed. |
| Does it actually *play*? | `project_run` + a screenshot, or the editor | No tool replaces looking at it. |

## 2. Compose scenes from nodes; do not script an empty root

**The rule.** A structural piece is a **node in a scene**. A script belongs to
the node it drives, and does one job. A screen is a scene whose children are
its header, its list, its composer — each either a node placed in the editor or
a sub-scene instantiated as a node. The root script **wires**: it connects
signals, passes data, and stops. Target under ~100 lines.

**Why this is a rule and not a style preference.** A `_ready()` that builds 150
lines of UI is legible only to whoever wrote it, and it is invisible to every
tool: the editor's scene tree is empty, so `get_node_info` and `get_ui_elements`
have nothing to address, the inspector shows nothing, and the diff of a small
change is a slice of a build function. Nodes placed in the editor make the
structure visible, reviewable, and tool-addressable.

`starter/scenes/Main.tscn` in this repo is the worked example: a `Control`
root with a `MarginContainer` → `VBoxContainer` → `Label`/`Button`, and a
19-line `main.gd` that only connects the button.

If you deliberately build something as one throwaway file while probing an
idea, say so out loud and expect to throw it away.

## 3. Gotchas that cost real time

- **`class_name` is not registered until a rescan.** A new `class_name` script
  is invisible to other files until the editor rescans: call
  `filesystem_manage(op="scan")` and check `global_classes_registered_delta`.
- **`project_run` does not restart a running project.**
  `project_manage(op="stop")` then `project_run`, or you screenshot the old
  build.
- **Godot warns "language server already running"** if you enable the LSP in
  two editors at once. Only one editor owns port 6005.
- **Exclude `addons/*` from export presets.** The plugin is editor-only code
  and ships in the PCK otherwise, bloating your export for nothing.
- **HiDPI is on by default.** Blurry text is font **oversampling**, not
  resolution: set `oversampling=3.0` and `hinting=1` in the `.ttf.import`, then
  reimport. MSDF is worse at small sizes.
- **One tap can fire twice on touch.** `emulate_mouse_from_touch` delivers a
  screen-touch *and* an emulated mouse button, emulated **first**. Dedupe
  toggles by place + time, never by event order.
- **A `null` node reference is usually a rename.** Changing a node name in the
  editor breaks every `$Path/To/Node` and `%UniqueName` that assumed the old
  name. Search the project before renaming.

## 4. 3D, shaders, physics: bring eyes and the ClassDB, not vibes

Judge geometry and lighting from **images plus the API**, not prose memory.
godot-ai gives you a screenshot and the ClassDB signature; a multimodal model
over a real screenshot beats a longer guess. For a hard 3D question, say which
evidence you used.

## 5. Verification — name the check, then run it

```bash
node ~/.pi/agent/skills/godot/doctor.mjs <project>   # full stack, loads, composed
godot --headless --path <project> --quit             # the load check by itself
```

`doctor.mjs` answers: is the toolchain installed, does the project **load**
(headless `--quit`, with an `--import` pass first on a cold tree — otherwise
every `class_name` reference reads as a phantom parse error), do the scripts
parse, and are the scenes composed (one-root-node scenes, scripts over 150
lines).

A clean parse is not a working game. After it passes, run the scene in the
editor and look at it. Report both — "doctor passed" alone is a partial claim.
