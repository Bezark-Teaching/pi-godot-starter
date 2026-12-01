#!/usr/bin/env node
// doctor.mjs — check the whole stack, name the broken link, do not guess.
//
//   node scripts/doctor.mjs            # checks the starter/ project
//   node scripts/doctor.mjs my-game    # checks any Godot project folder
//
// setup.mjs also copies this file next to the godot skill, so it works from
// anywhere:  node ~/.pi/agent/skills/godot/doctor.mjs /path/to/project
//
// Everything here is evidence: installed or not, running or not, loads or not.
// Exit code 0 means every check passed; 1 means at least one failed.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOME = os.homedir();
const PI = path.join(HOME, ".pi", "agent");
const LENS = path.join(HOME, ".pi-lens");
const MIN_GODOT = [4, 7];
const LSP_PORT = 6005;

const requested = process.argv[2] ?? (fs.existsSync(path.join(REPO, "starter")) ? path.join(REPO, "starter") : undefined);
if (!requested) {
  process.stdout.write("usage: node doctor.mjs <godot-project-folder>\n");
  process.exit(1);
}
const PROJECT = path.resolve(requested);

const results = [];
const record = (status, label, detail) => {
  results.push({ status, label, detail });
  const mark = { pass: "\x1b[32m✓\x1b[0m", warn: "\x1b[33m!\x1b[0m", fail: "\x1b[31m✗\x1b[0m" }[status];
  process.stdout.write(`${mark} ${label}${detail ? `\n    ${detail.replace(/\n/g, "\n    ")}` : ""}\n`);
};

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

function shell(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options });
}

function findGodot() {
  const candidates = ["godot", "godot4", "godot-mono"];
  if (process.platform === "darwin") {
    candidates.push("/Applications/Godot.app/Contents/MacOS/Godot");
  }
  for (const candidate of candidates) {
    const probe = shell(candidate, ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
    if (probe.error) continue;
    return { command: candidate, version: (probe.stdout ?? "").trim().split(".").slice(0, 3).join(".") };
  }
  return undefined;
}

function portOpen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(700, () => done(false));
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

async function main() {
  process.stdout.write(`\nGodot project: ${PROJECT}\n`);
  process.stdout.write(`${"─".repeat(60)}\n`);

  // 1. node -----------------------------------------------------------------
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 19)) {
    record("pass", `node ${process.versions.node}`);
  } else {
    record("fail", `node ${process.versions.node} is too old`, "pi needs 22.19 or newer");
  }

  // 2. pi -------------------------------------------------------------------
  const pi = shell("pi", ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
  if (pi.error) record("fail", "pi is not on PATH", "run the OS installer, then reopen your terminal");
  else record("pass", `pi ${(pi.stdout ?? "").trim()}`);

  // 3. ollama ---------------------------------------------------------------
  const ollama = shell("ollama", ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
  if (ollama.error) {
    record("fail", "ollama is not on PATH");
  } else {
    record("pass", (ollama.stdout ?? "").trim());
    let tags;
    try {
      const response = await fetch("http://127.0.0.1:11434/api/tags", {
        signal: AbortSignal.timeout(2500),
      });
      tags = (await response.json()).models?.map((m) => m.name) ?? [];
    } catch {
      record("fail", "ollama is installed but not answering on 11434", "start the Ollama app");
    }
    if (tags) {
      record("pass", `ollama is serving ${tags.length} model(s)`);
      // 4. the model pi will use ---------------------------------------------
      const models = readJson(path.join(PI, "models.json"));
      const settings = readJson(path.join(PI, "settings.json")) ?? {};
      const configured = models?.providers?.ollama?.models?.map((m) => m.id) ?? [];
      const wanted = settings.defaultModel;
      if (!configured.length) {
        record("fail", "~/.pi/agent/models.json does not register any Ollama model", "run: node scripts/setup.mjs");
      } else if (!wanted) {
        record("warn", "no default model in settings.json", `registered: ${configured.join(", ")}`);
      } else if (/cloud/i.test(wanted)) {
        record("pass", `default model ${wanted} (cloud — needs \`ollama signin\`)`);
      } else if (tags.some((t) => t === wanted || t.startsWith(`${wanted}:`))) {
        record("pass", `default model ${wanted} is pulled`);
      } else {
        record("fail", `default model ${wanted} is configured but not pulled`, `run: ollama pull ${wanted}`);
      }
    }
  }

  // 5. godot ----------------------------------------------------------------
  const godot = findGodot();
  if (!godot) {
    record("fail", "godot is not on PATH", "install Godot 4.7+, or add it to PATH (see README)");
  } else {
    const version = godot.version.split(".").map(Number);
    const recent = version[0] > MIN_GODOT[0] || version[1] >= MIN_GODOT[1];
    record(
      recent ? "pass" : "fail",
      `${godot.command} ${godot.version}`,
      recent ? undefined : `the Godot AI plugin needs ${MIN_GODOT.join(".")} or newer`,
    );
  }

  // 7. language server registration -----------------------------------------
  // Two shapes are legal: `command: ["node", "bridge.mjs"]` (this repo) or
  // `command: "/path/to/python3", args: ["bridge.py"]` (the older form), so
  // look for a script argument rather than assuming an index.
  const lensConfig = readJson(path.join(LENS, "config.json"));
  const registered = lensConfig?.lsp?.servers?.gdscript;
  const parts = !registered
    ? []
    : Array.isArray(registered.command)
      ? registered.command
      : [registered.command, ...(registered.args ?? [])].filter(Boolean);
  const script = parts.find((part) => /\.(mjs|js|py|sh)$/.test(String(part)));
  if (!registered) {
    record("fail", "pi-lens has no gdscript LSP registered", "run: node scripts/setup.mjs");
  } else if (!script) {
    record(
      "warn",
      "the gdscript LSP is registered without the language-id bridge",
      "Godot silently ignores documents labelled `plaintext`, so you get no diagnostics at all\n" +
        "run: node scripts/setup.mjs",
    );
  } else if (!fs.existsSync(script)) {
    record("fail", `the LSP bridge is missing: ${script}`, "run: node scripts/setup.mjs");
  } else {
    record("pass", `GDScript LSP -> ${script}`);
  }

  // 7. the editor's LSP port ------------------------------------------------
  if (await portOpen(LSP_PORT)) {
    record("pass", `Godot language server is listening on ${LSP_PORT}`);
  } else {
    record(
      "warn",
      `nothing on 127.0.0.1:${LSP_PORT} — the editor is closed`,
      "open the project in Godot, check Editor Settings > Network > Language Server\n" +
        "pi will still start; lens_diagnostics on .gd files will report inconclusive",
    );
  }

  // 8. uv — the Godot AI MCP server runs through it ----------------------
  const uv = shell("uv", ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
  if (uv.error) {
    record("fail", "uv is not on PATH", "it launches the Godot AI MCP server — run the OS installer");
  } else {
    record("pass", (uv.stdout ?? "").trim());
  }

  // 9. the MCP server -------------------------------------------------------
  const mcp = readJson(path.join(PI, "mcp.json"));
  const projectMcp = readJson(path.join(REPO, ".pi", "mcp.json"));
  const mcpEntry = mcp?.mcpServers?.["godot-ai"] ?? projectMcp?.mcpServers?.["godot-ai"];
  if (!mcpEntry) {
    record(
      "fail",
      "godot-ai is not registered as an MCP server for pi",
      'open starter/ in Godot, then press Configure next to "Pi Agent" in the Godot AI dock',
    );
  } else {
    record("pass", "godot-ai MCP server is registered");
  }

  // 10. the plugin ----------------------------------------------------------
  const plugin = path.join(PROJECT, "addons", "godot_ai", "plugin.cfg");
  if (fs.existsSync(plugin)) {
    const version = /version="([^"]+)"/.exec(fs.readFileSync(plugin, "utf8"))?.[1];
    record("pass", `Godot AI plugin ${version} in addons/`);
  } else {
    record("fail", `${path.relative(process.cwd(), plugin)} is missing`, "run: node scripts/setup.mjs");
  }

  // 11. does the project load? ---------------------------------------------
  if (!fs.existsSync(path.join(PROJECT, "project.godot"))) {
    record("fail", `${PROJECT} has no project.godot`);
  } else if (godot) {
    if (!fs.existsSync(path.join(PROJECT, ".godot"))) {
      process.stdout.write("    (cold tree — importing first, this takes a few seconds)\n");
      shell(godot.command, ["--headless", "--import", "--path", PROJECT], { timeout: 180_000 });
    }
    const load = shell(godot.command, ["--headless", "--quit", "--path", PROJECT], { timeout: 120_000 });
    const stderr = `${load.stdout ?? ""}${load.stderr ?? ""}`;
    if (load.status === 0) {
      record("pass", "project loads headless and exits cleanly");
    } else {
      const problem = stderr.split("\n").filter((line) => /error|ERROR|Parse/.test(line)).slice(0, 6).join("\n");
      record("fail", `project failed to load (exit ${load.status})`, problem || stderr.slice(0, 600));
    }
  }

  // 12. is it composed? -----------------------------------------------------
  if (fs.existsSync(PROJECT)) {
    const findings = [];
    for (const file of walk(PROJECT)) {
      if (file.includes(`${path.sep}addons${path.sep}`)) continue;
      if (file.endsWith(".tscn")) {
        const text = fs.readFileSync(file, "utf8");
        const nodes = text.match(/^\[node /gm)?.length ?? 0;
        const hasScript = /^script = ExtResource/m.test(text);
        if (nodes === 1 && hasScript) {
          findings.push(`${path.relative(PROJECT, file)}: one node and a script — nothing to see in the editor's tree`);
        }
      }
      if (file.endsWith(".gd")) {
        const lines = fs.readFileSync(file, "utf8").split("\n").length;
        if (lines > 150) findings.push(`${path.relative(PROJECT, file)}: ${lines} lines — split it, or say why`);
      }
    }
    if (findings.length) record("warn", `${findings.length} composition smell(s)`, findings.join("\n"));
    else record("pass", "scenes are built from nodes");
  }

  // summary -----------------------------------------------------------------
  const failed = results.filter((r) => r.status === "fail").length;
  const warned = results.filter((r) => r.status === "warn").length;
  process.stdout.write(`${"─".repeat(60)}\n`);
  if (failed) {
    process.stdout.write(`${failed} failed, ${warned} warning(s). Fix the ✗ items above.\n\n`);
  } else if (warned) {
    process.stdout.write(`All checks passed, ${warned} warning(s) you can ignore if the intent is clear.\n\n`);
  } else {
    process.stdout.write("Everything checks out.\n\n");
  }
  process.exit(failed ? 1 : 0);
}

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

await main();
