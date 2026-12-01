#!/usr/bin/env node
// stdio <-> TCP bridge for the Godot editor's GDScript language server.
//
//   node scripts/godot-lsp-bridge.mjs                 # 127.0.0.1:6005
//   node scripts/godot-lsp-bridge.mjs --no-rewrite    # logging proxy only
//   node scripts/godot-lsp-bridge.mjs --port 6006 --log /tmp/godot.log
//
// TWO JOBS, one process.
//
// 1. THE FIX. pi-lens speaks stdio LSP; Godot's language server is a TCP server
//    on port 6005 (Editor Settings -> Network -> Language Server). A plain
//    TCP pipe is not enough: pi-lens labels every document it opens with a
//    language id from its own table, and that table has no `.gd` entry, so its
//    `textDocument/didOpen` carries `languageId: "plaintext"`, which Godot
//    silently ignores. No parse, no `publishDiagnostics`, ever — and
//    `lens_diagnostics` reports "inconclusive" with zero diagnostics while the
//    server itself is perfectly healthy. This bridge rewrites the language id
//    on `didOpen` to `gdscript` before forwarding. Everything else is passed
//    through untouched.
//
// 2. THE EVIDENCE. A bare pipe shows nothing, so a broken wiring is
//    undiagnosable from both ends. This bridge appends one JSON line per frame,
//    in both directions, to ~/.pi-lens/godot-lsp-bridge.log (truncated past
//    1 MB), so "did the client send didOpen, with which language id, and did
//    the server publish, for which URI" is answerable after the fact.
//    `--no-rewrite` makes it a pure observer.
//
// Exit status matters: if the editor's LSP port is not accepting connections
// the bridge says so on stderr and exits 2 instead of becoming a silent empty
// pipe. Requires node (which pi already needs) and nothing else.

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : argv[at + 1];
};

const HOST = flag("--host", process.env.GODOT_LSP_HOST ?? "127.0.0.1");
const PORT = Number(flag("--port", process.env.GODOT_LSP_PORT ?? 6005));
const LANGUAGE_ID = flag("--language-id", "gdscript");
const REWRITE = !argv.includes("--no-rewrite");
const LOG_PATH = flag(
  "--log",
  process.env.GODOT_LSP_LOG ??
    path.join(os.homedir(), ".pi-lens", "godot-lsp-bridge.log"),
);
const LOG_MAX_BYTES = 1 << 20;

let logFd;
function log(direction, detail) {
  try {
    if (logFd === undefined) {
      fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
      if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > LOG_MAX_BYTES) {
        fs.rmSync(LOG_PATH);
      }
      logFd = fs.openSync(LOG_PATH, "a");
    }
    fs.writeSync(
      logFd,
      `${JSON.stringify({ t: new Date().toISOString(), direction, ...detail })}\n`,
    );
  } catch {
    logFd = null; // logging is best-effort; never break the pipe for it
  }
}

// ---------------------------------------------------------------------------
// LSP framing — headers are ASCII, bodies are JSON with a byte Content-Length.
// ---------------------------------------------------------------------------
const HEADER_END = Buffer.from("\r\n\r\n");

function readFrames(onFrame) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const split = buffer.indexOf(HEADER_END);
      if (split === -1) return;
      const header = buffer.subarray(0, split).toString("latin1");
      const length = /content-length:\s*(\d+)/i.exec(header);
      if (!length) {
        buffer = buffer.subarray(split + HEADER_END.length);
        continue;
      }
      const bodyStart = split + HEADER_END.length;
      const bodyEnd = bodyStart + Number(length[1]);
      if (buffer.length < bodyEnd) return;
      const body = buffer.subarray(bodyStart, bodyEnd);
      buffer = buffer.subarray(bodyEnd);
      onFrame(header, body);
    }
  };
}

const frame = (body) =>
  Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "latin1"),
    body,
  ]);

// ---------------------------------------------------------------------------
// The one rewrite. Everything else is forwarded byte-identical.
// ---------------------------------------------------------------------------
function rewrite(message) {
  if (!REWRITE) return { message, changed: false };
  if (message?.method !== "textDocument/didOpen") return { message, changed: false };
  const document = message.params?.textDocument;
  if (!document) return { message, changed: false };
  if (document.languageId === LANGUAGE_ID) return { message, changed: false };
  const before = document.languageId;
  document.languageId = LANGUAGE_ID;
  return { message, changed: true, before };
}

// ---------------------------------------------------------------------------
// Connect. Everything pi-lens sends before the socket is up is queued.
// ---------------------------------------------------------------------------
const socket = net.createConnection({ host: HOST, port: PORT });
const pending = [];
let ready = false;

const send = (buffer) => {
  if (ready) socket.write(buffer);
  else pending.push(buffer);
};

socket.on("connect", () => {
  ready = true;
  for (const buffer of pending.splice(0)) socket.write(buffer);
});

socket.on("data", (chunk) => process.stdout.write(chunk)); // raw relay, flushed

socket.on("error", (error) => {
  if (error.code === "ECONNREFUSED" || error.code === "ECONNRESET") {
    process.stderr.write(
      `godot-lsp-bridge: nothing is listening on ${HOST}:${PORT}.\n` +
        `Open your project in the Godot editor and enable\n` +
        `Editor Settings > Network > Language Server (port ${PORT}).\n`,
    );
    process.exit(2);
  }
  process.stderr.write(`godot-lsp-bridge: ${error.message}\n`);
  process.exit(1);
});

socket.on("close", () => process.exit(0));

process.stdin.on(
  "data",
  readFrames((header, body) => {
    let message;
    try {
      message = JSON.parse(body.toString("utf8"));
    } catch {
      log("client", { raw: body.toString("utf8").slice(0, 400) });
      send(Buffer.concat([Buffer.from(`${header}\r\n\r\n`, "latin1"), body]));
      return;
    }
    const { message: out, changed, before } = rewrite(message);
    log("client", {
      method: out.method ?? (out.id === undefined ? undefined : `response#${out.id}`),
      uri: out.params?.textDocument?.uri,
      languageId: out.params?.textDocument?.languageId,
      ...(changed ? { rewrittenFrom: before } : {}),
    });
    const encoded = Buffer.from(JSON.stringify(out), "utf8");
    send(frame(encoded));
  }),
);

process.stdin.on("end", () => socket.end());
process.stdin.on("error", () => socket.destroy());
