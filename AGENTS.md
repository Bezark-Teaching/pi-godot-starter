# This folder is a Godot 4.7 project plus a pi setup.

You are helping a student learn game design in Godot. The toolchain is already
installed; do not re-install it.

## Order of operations

The Godot editor must be **running** before the Godot tools can answer anything.
But a tool list with no `mcp__godot*` entries is **not** evidence the editor is
down — those tools are also reachable through codemode, which is where a session
often actually sees them (see below). Never tell the student to reconnect on the
strength of the tool list alone: ask `editor_state` first, and believe only
`readiness` (`"ready"`) and `game_status`.

## Talking to the editor (godot-ai MCP)

Discover, don't guess:

```js
// codemode: the whole godot surface, even when pi's own tool list omits it
ALL_TOOLS.filter(t => t.name.startsWith("mcp__godot_ai__")).map(t => t.name)
await describeTool("mcp__godot_ai__node_create")   // full schema + gotchas
await tools.mcp__godot_ai__editor_state({})        // readiness: "ready"
```

- Tool reference, offline and version-matched:
  `starter/addons/godot_ai/tool_catalog.gd` lists every tool by domain. The
  upstream operation breakdown is
  <https://github.com/hi-godot/godot-ai/blob/main/docs/TOOLS.md> (4.5.3-era
  plugin here — when the two disagree, the local catalog wins).
- `describeTool` before the first call of any tool. A wrong argument name fails
  **validation** and aborts the whole codemode script; the calls already made
  are *not* rolled back.
- Argument shapes differ per tool: `scene_file` is top-level on `node_create` and
  `node_set_property` but lives inside `params` on `node_manage`; `scene_save`
  takes no arguments; `scene_manage` has no `save` op (only close / create /
  get_roots / instantiate / save_as).
- `anchors_preset = 15` does nothing unless `layout_mode = 1` is set **first**.
  Anchor properties are editor-only and absent from `node_get_properties`, so
  verify a layout by reading `size`, not by reading the anchors back.
- `scene_save` can time out at 5 s and still have written the file. `grep` the
  `.tscn` before retrying, and don't report the write as failed.
- `editor_screenshot` fails on a Control-rooted 2D scene unless you pass
  `source: "viewport_2d"`.
- Godot 4.7 stamps `uid=` / `unique_id=` into a `.tscn` on any editor save, so
  saving an untouched scene produces a git diff of a few lines.

## Where things are

- `starter/` — the Godot project. This is where work happens.
- `skill/godot/SKILL.md` — the Godot skill. `setup.mjs` copies it to
  `~/.pi/agent/skills/godot/`, which is where pi reads it from — but only when
  that path is empty or already identical. A different skill already installed
  is left alone (with a warning), so check what is actually there before
  assuming the class copy is live. Read the skill before doing anything
  structural with scenes or scripts.
- `scripts/doctor.mjs` — the verification tool. `node scripts/doctor.mjs starter`.
- `scripts/setup.mjs` — installs/repairs everything (skill, LSP, plugin, model).

## Rules of the house

1. **Compose scenes from nodes.** Add a node to a `.tscn`, not a block of
   `add_child()` calls in `_ready()`. See the skill, §2.
2. **One job per script.** Root scripts wire; they do not build.
3. **Verify, then claim.** `node scripts/doctor.mjs starter` passing means the
   project loads and is composed. It does not mean the game is fun or even
   correct — run it and look at it before saying it works.
4. **Never edit `addons/`.** That is the Godot AI plugin, fetched by
   `setup.mjs`. Update it through the plugin's own dock.
5. **The student is learning.** Explain the change in one or two sentences
   after making it, and prefer the smallest change that teaches the mechanism.

## If the toolchain is broken

Run `node scripts/doctor.mjs starter` first. Every failure it reports names the
file, the port, or the command to fix. Do not guess at causes before running it.
