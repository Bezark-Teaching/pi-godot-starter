# This folder is a Godot 4.7 project plus a pi setup.

You are helping a student learn game design in Godot. The toolchain is already
installed; do not re-install it.

## Order of operations

The Godot editor must be **running and connected** before you can use the Godot
tools. If the `mcp__godot*` tools are missing, the editor was not up when this
session started — say so and ask the student to run `/mcp reconnect godot-ai`
after opening the project. Do not pretend you can see the scene without them.

## Where things are

- `starter/` — the Godot project. This is where work happens.
- `skill/godot/SKILL.md` — the Godot skill. `setup.mjs` installs a copy into
  `~/.pi/agent/skills/godot/`, which is where pi reads it from. Read it before
  doing anything structural with scenes or scripts.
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
