#!/usr/bin/env node
// setup.mjs — the cross-platform half of the install.
//
// The OS installers (install-macos.sh / install-linux.sh / install-windows.ps1)
// get the binaries here. Everything after that — which is cross-platform —
// happens in this file, so it is written once and tested once:
//
//   1. point pi at Ollama and pick a model that fits this machine
//   2. pull that model
//   3. install the `godot` skill for pi
//   4. install the GDScript LSP bridge and register it with pi-lens
//   5. fetch the Godot AI plugin into starter/addons/
//
// Safe to re-run: it merges config instead of overwriting it, backs up every
// file it changes to <file>.bak-<timestamp>, and does nothing twice.
//
//   node scripts/setup.mjs                 # full setup; asks before downloading
//   node scripts/setup.mjs --yes            # download without asking (classroom)
//   node scripts/setup.mjs --no-pull        # never download; just print the command
//   node scripts/setup.mjs --model ornith-1.5:9b
//   node scripts/setup.mjs --cloud          # register Ollama cloud models up front
//   node scripts/setup.mjs --force          # overwrite an existing godot skill
//
// Nothing multi-gigabyte downloads without a typed `y`. The recommended local
// model depends on this machine's RAM, only the tiers that fit are registered,
// and declining sets up the cloud model instead (a one-time `ollama signin`).
// A non-interactive run (no TTY, no --yes) declines: never download blind.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOME = os.homedir();
const PI = path.join(HOME, ".pi", "agent");
const LENS = path.join(HOME, ".pi-lens");
const isWindows = process.platform === "win32";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const value = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : argv[at + 1];
};

// ---------------------------------------------------------------------------
// Local model catalogue. Sizes are the pull size as reported by `ollama list`
// on a machine that has them; the tier is what fits comfortably in RAM
// alongside Godot, a browser and the editor.
// ---------------------------------------------------------------------------
const MODELS = {
  small: {
    id: "qwen2.5-coder:7b",
    name: "Qwen 2.5 Coder 7B (local)",
    minRamGb: 0,
    sizeGb: 4.7,
    contextWindow: 32768,
    maxTokens: 4096,
  },
  medium: {
    id: "ornith-1.5:9b",
    name: "Ornith 1.5 9B (local, coding)",
    minRamGb: 15,
    sizeGb: 6.6,
    contextWindow: 65536,
    maxTokens: 8192,
    reasoning: true,
  },
  large: {
    id: "qwen3.8:27b",
    name: "Qwen3.8 27B (local, dense)",
    minRamGb: 31,
    sizeGb: 17,
    contextWindow: 65536,
    maxTokens: 8192,
  },
};

const CLOUD_MODELS = [
  { id: "kimi-k3:cloud", name: "Kimi K3 Cloud (Ollama)", contextWindow: 1048576, reasoning: true },
  {
    id: "kimi-k3.1-pro:cloud",
    name: "Kimi K3.1 Pro Cloud (Ollama)",
    contextWindow: 1048576,
    maxTokens: 16384,
    reasoning: true,
  },
];

const GODOT_AI_VERSION = "4.4.2";
const GODOT_AI_ZIP = `https://github.com/hi-godot/godot-ai/releases/download/v${GODOT_AI_VERSION}/godot-ai-plugin.zip`;
const GODOT_AI_SHA = `${GODOT_AI_ZIP}.sha256`;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const say = (message = "") => process.stdout.write(`${message}\n`);
const step = (n, message) => say(`\n\x1b[1m[${n}]\x1b[0m ${message}`);
const ok = (message) => say(`    \x1b[32mok\x1b[0m   ${message}`);
const warn = (message) => say(`    \x1b[33mwarn\x1b[0m ${message}`);
const fail = (message) => say(`    \x1b[31mfail\x1b[0m ${message}`);

function have(command) {
  const probe = spawnSync(command, ["--version"], { stdio: "ignore" });
  return !probe.error;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    stdio: options.quiet ? "pipe" : "inherit",
    encoding: "utf8",
    ...options,
  });
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

// Write JSON, keeping a timestamped copy of whatever was there before.
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const backup = `${file}.bak-${stamp()}`;
    fs.copyFileSync(file, backup);
  }
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// Deep merge that keeps `base` values when `extra` does not mention them, and
// merges objects (so a student's other providers and LSP entries survive).
function merge(base, extra) {
  if (Array.isArray(base) || Array.isArray(extra)) return extra ?? base;
  if (base && extra && typeof base === "object" && typeof extra === "object") {
    const out = { ...base };
    for (const [key, next] of Object.entries(extra)) {
      out[key] = key in out ? merge(out[key], next) : next;
    }
    return out;
  }
  return extra === undefined ? base : extra;
}

function modelEntry(model) {
  return {
    id: model.id,
    name: model.name,
    input: ["text"],
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    ...(model.reasoning ? { reasoning: true } : {}),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

function recommendedModel() {
  const ramGb = os.totalmem() / 1024 ** 3;
  const ordered = [MODELS.large, MODELS.medium, MODELS.small];
  return { model: ordered.find((m) => ramGb >= m.minRamGb) ?? MODELS.small, ramGb };
}

// Only the tiers this machine can run. Registering a 27B on an 8 GB laptop is
// a trap in `/model`: it swaps itself to death instead of refusing.
function fittingTiers(ramGb) {
  return [MODELS.small, MODELS.medium, MODELS.large].filter((m) => ramGb >= m.minRamGb);
}

function sizeOf(id) {
  const model = Object.values(MODELS).find((m) => m.id === id);
  return model ? `~${model.sizeGb} GB` : "multi-gigabyte";
}

// A typed `y`, and nothing else, starts a multi-gigabyte download. A
// non-interactive run (piped stdin, CI) counts as "no".
function confirm(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

// ---------------------------------------------------------------------------
// 1. pi -> Ollama, with a model this machine can actually run
// ---------------------------------------------------------------------------
function configurePi(cloud) {
  const { model, ramGb } = recommendedModel();
  const chosen = value("--model", model.id);
  const settingsFile = path.join(PI, "settings.json");
  const settings = readJson(settingsFile, {});
  const currentDefault = settings.defaultModel;

  // Tiers that fit, plus an explicit --model even when it is oversized (the
  // student asked for it; say so rather than silently ignoring it).
  const tiers = fittingTiers(ramGb);
  const forced = Object.values(MODELS).find((m) => m.id === chosen);
  if (forced && !tiers.includes(forced)) {
    warn(`--model ${chosen} wants ${forced.minRamGb} GB RAM; this machine has ${ramGb.toFixed(1)} GB`);
    tiers.push(forced);
  }
  const localModels = tiers.map(modelEntry);
  const cloudModels = cloud ? CLOUD_MODELS.map(modelEntry) : [];

  const modelsFile = path.join(PI, "models.json");
  const models = readJson(modelsFile, {});
  models.$schema ??= "https://pi.dev/schemas/models.schema.json";
  // Keep any models the student already had that we do not know about. merge()
  // replaces arrays, so the union has to be built here or a re-run would drop
  // a student's own ollama entries.
  const ours = [...localModels, ...cloudModels].map((m) => m.id);
  const keep = (models.providers?.ollama?.models ?? []).filter((m) => !ours.includes(m.id));
  models.providers = merge(models.providers ?? {}, {
    ollama: {
      baseUrl: "http://127.0.0.1:11434/v1",
      api: "openai-completions",
      apiKey: "ollama",
      models: [...localModels, ...cloudModels, ...keep],
    },
  });
  const registered = models.providers.ollama.models.map((m) => m.id);
  ok(`models.json registers ${registered.join(", ")}`);
  writeJson(modelsFile, models);

  if (settings.defaultProvider === undefined) {
    settings.defaultProvider = "ollama";
  }
  if (settings.defaultModel === undefined) {
    settings.defaultModel = chosen;
  }
  writeJson(settingsFile, settings);
  ok(
    `pi default: ${settings.defaultProvider}/${settings.defaultModel}` +
      (settings.defaultProvider === "ollama" ? "" : " (left as it was)"),
  );
  say(`    this machine has ${ramGb.toFixed(1)} GB RAM -> recommended ${chosen}`);
  if (tiers.length < 3) {
    say(
      `    registering ${tiers.length} of 3 local tiers; the rest need more RAM ` +
        `(re-run after upgrading)`,
    );
  }
  return { model: chosen, ramGb, currentDefault };
}

// Declining the download has to leave pi in a state that works, so the cloud
// model becomes the default (one `ollama signin` and it runs). Returns false
// when the student's provider or default model was their own choice.
function switchDefaultToCloud() {
  const entry = CLOUD_MODELS[0];
  const settingsFile = path.join(PI, "settings.json");
  const settings = readJson(settingsFile, {});
  if (settings.defaultProvider && settings.defaultProvider !== "ollama") return false;

  const modelsFile = path.join(PI, "models.json");
  const models = readJson(modelsFile, {});
  const ollama = models.providers?.ollama;
  if (!ollama) return false;
  if (!(ollama.models ?? []).some((m) => m.id === entry.id)) {
    ollama.models = [...(ollama.models ?? []), modelEntry(entry)];
    writeJson(modelsFile, models);
  }

  settings.defaultProvider ??= "ollama";
  settings.defaultModel = entry.id;
  writeJson(settingsFile, settings);
  return true;
}

// ---------------------------------------------------------------------------
// 2. Pull the model through Ollama
// ---------------------------------------------------------------------------
function pullModel(id) {
  if (!have("ollama")) {
    fail("ollama is not on PATH — install it, then re-run this script");
    return false;
  }
  const tags = run("ollama", ["list"], { quiet: true });
  if (tags.status !== 0) {
    fail("ollama is installed but not answering — is the Ollama app running?");
    return false;
  }
  if (new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m").test(tags.stdout)) {
    ok(`${id} is already pulled`);
    return true;
  }
  say(`    pulling ${id} (${sizeOf(id)} — this is the long download)`);
  const pull = spawn("ollama", ["pull", id], { stdio: "inherit" });
  return new Promise((resolve) =>
    pull.on("exit", (code) => {
      if (code === 0) ok(`${id} pulled`);
      else fail(`ollama pull ${id} exited ${code}`);
      resolve(code === 0);
    }),
  );
}

// ---------------------------------------------------------------------------
// Declining the download: leave the student with a pi that runs.
// ---------------------------------------------------------------------------
function skipLocalModel(plan, why) {
  say(`    skipped (${why}).`);
  if (switchDefaultToCloud()) {
    say(`    pi default is now ${CLOUD_MODELS[0].id} (cloud) — one-time sign-in:`);
    say("        ollama signin");
    say(`    for a local model later:  ollama pull ${plan.model}`);
    return;
  }
  say(`    when you are ready, run:  ollama pull ${plan.model}   (${sizeOf(plan.model)})`);
  say("    or, for the cloud models:  ollama signin && node scripts/setup.mjs --cloud");
}

// ---------------------------------------------------------------------------
// 3. Install the godot skill for pi
// ---------------------------------------------------------------------------
function installSkill(force) {
  const source = path.join(REPO, "skill", "godot");
  const sourceSkill = path.join(source, "SKILL.md");
  const targetDir = path.join(PI, "skills", "godot");
  const target = path.join(targetDir, "SKILL.md");
  // doctor.mjs travels with the skill so the check works from any project dir.
  const shipDoctor = () => {
    fs.copyFileSync(path.join(REPO, "scripts", "doctor.mjs"), path.join(targetDir, "doctor.mjs"));
    ok(`doctor.mjs -> ${path.join(targetDir, "doctor.mjs")}`);
  };
  if (!fs.existsSync(sourceSkill)) {
    fail(`missing ${sourceSkill}`);
    return false;
  }
  if (fs.existsSync(target)) {
    const same =
      fs.readFileSync(target, "utf8") === fs.readFileSync(sourceSkill, "utf8");
    if (same) {
      ok("godot skill already installed and identical");
      shipDoctor();
      return true;
    }
    if (!force) {
      warn(
        `you already have a godot skill at ${target}\n` +
          `         (it is your own — this repo will not overwrite it).\n` +
          `         Re-run with --force to replace it.`,
      );
      return true;
    }
    fs.copyFileSync(target, `${target}.bak-${stamp()}`);
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.copyFileSync(sourceSkill, target);
  ok(`godot skill -> ${target}`);
  shipDoctor();
  return true;
}

// ---------------------------------------------------------------------------
// 4. GDScript language server: bridge + pi-lens registration
// ---------------------------------------------------------------------------
function installLsp() {
  const bridge = path.join(LENS, "godot-lsp-bridge.mjs");
  fs.mkdirSync(LENS, { recursive: true });
  fs.copyFileSync(path.join(REPO, "scripts", "godot-lsp-bridge.mjs"), bridge);

  const configFile = path.join(LENS, "config.json");
  const config = readJson(configFile, {});
  config.lsp ??= {};
  config.lsp.servers ??= {};
  config.lsp.servers.gdscript = {
    name: "Godot GDScript LSP",
    extensions: [".gd"],
    // Absolute path: pi-lens spawns LSP servers with the *project* as cwd, and
    // the project is wherever the student's game lives, not this repo.
    command: ["node", bridge],
    rootMarkers: ["project.godot"],
  };
  writeJson(configFile, config);
  ok(`GDScript LSP registered in ${configFile}`);
  say(
    "    needs the Godot editor open: Editor Settings > Network >\n" +
      "    Language Server (port 6005). The bridge exits 2 and says so if not.",
  );
  return true;
}

// ---------------------------------------------------------------------------
// 5. Godot AI plugin into starter/addons/
// ---------------------------------------------------------------------------
async function download(url, destination) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// No zip library in node, so use whatever the OS already ships: bsdtar reads
// zips on macOS and Windows 10+, unzip covers most Linux installs.
function extractZip(zip, destination) {
  const attempts = [
    ["tar", ["-xf", zip, "-C", destination]],
    ["unzip", ["-oq", zip, "-d", destination]],
    ...(isWindows
      ? [["powershell", ["-NoProfile", "-Command", `Expand-Archive -Force -LiteralPath '${zip}' -DestinationPath '${destination}'`]]]
      : []),
  ];
  for (const [command, args] of attempts) {
    const result = run(command, args, { quiet: true });
    if (result.status === 0) return command;
  }
  throw new Error(`could not extract ${zip} (tried tar, unzip${isWindows ? ", PowerShell" : ""})`);
}

async function installPlugin() {
  const project = path.join(REPO, "starter");
  const pluginCfg = path.join(project, "addons", "godot_ai", "plugin.cfg");
  if (fs.existsSync(pluginCfg)) {
    const version = /version="([^"]+)"/.exec(fs.readFileSync(pluginCfg, "utf8"))?.[1];
    ok(`Godot AI plugin ${version ?? "(unknown version)"} already in starter/addons/`);
    return true;
  }
  const temp = path.join(os.tmpdir(), `godot-ai-plugin-${GODOT_AI_VERSION}.zip`);
  try {
    say(`    downloading Godot AI plugin ${GODOT_AI_VERSION} (~4.5 MB)`);
    await download(GODOT_AI_ZIP, temp);
    const expected = (await (await fetch(GODOT_AI_SHA)).text()).trim().split(/\s+/)[0];
    const actual = sha256(temp);
    if (expected && expected !== actual) {
      throw new Error(`sha256 mismatch: expected ${expected}, got ${actual}`);
    }
    ok(`checksum ${actual.slice(0, 16)}... verified`);
    const how = extractZip(temp, project);
    if (!fs.existsSync(pluginCfg)) throw new Error("extracted, but addons/godot_ai/plugin.cfg is missing");
    ok(`Godot AI plugin installed via ${how}`);
    return true;
  } catch (error) {
    fail(error.message);
    say(
      "    fallback: open starter/ in Godot, use the AssetLib tab, search\n" +
        '    "Godot AI", install, then Project > Project Settings > Plugins.',
    );
    return false;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// ---------------------------------------------------------------------------
async function main() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 19)) {
    fail(`node ${process.versions.node} is too old — pi needs 22.19 or newer`);
    process.exit(1);
  }

  say("\npi + Ollama + Godot setup");
  say("=========================");
  say(`repo:   ${REPO}`);
  say(`node:   ${process.versions.node}`);
  say(`pi:     ${have("pi") ? "found" : "MISSING — run the OS installer first"}`);
  say(`ollama: ${have("ollama") ? "found" : "MISSING — run the OS installer first"}`);
  say(`godot:  ${have("godot") ? "found" : "MISSING — run the OS installer first"}`);

  step(1, "pointing pi at Ollama");
  const plan = configurePi(has("--cloud"));

  step(2, "local model");
  if (has("--no-pull")) {
    warn(`skipped (--no-pull) — pi will fail until you run: ollama pull ${plan.model}`);
  } else if (!process.stdin.isTTY && !has("--yes")) {
    skipLocalModel(plan, "no terminal to ask on");
  } else if (has("--yes")) {
    await pullModel(plan.model);
  } else if (await confirm(`    ${plan.model} is a ${sizeOf(plan.model)} download.\n    Download it now? [y/N] `)) {
    await pullModel(plan.model);
  } else {
    skipLocalModel(plan, "nothing downloaded");
  }

  step(3, "godot skill for pi");
  installSkill(has("--force"));

  step(4, "GDScript language server");
  installLsp();

  step(5, "Godot AI plugin");
  await installPlugin();

  step("next", "verify");
  say("    node scripts/doctor.mjs starter");
  say("");
  say("Then, in this order:");
  say("    1. open starter/ in the Godot editor");
  say('    2. in the Godot AI dock, press Configure next to "Pi Agent"');
  say("    3. cd to this folder and run: pi");
  say("");
}

await main();
