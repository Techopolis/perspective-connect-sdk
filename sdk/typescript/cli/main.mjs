#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { PerspectiveConnect } from "../dist/index.js";
import { hosts, installed, respond } from "./hosts.mjs";
import { credential } from "./login.mjs";

async function ask(question) {
  if (!stdin.isTTY) throw new Error("Run interactively or specify a host and --yes.");
  const reader = createInterface({ input: stdin, output: stdout });
  try { return (await reader.question(question)).trim().toLowerCase(); }
  finally { reader.close(); }
}

async function main() {
  const args = process.argv.slice(2);
  const action = ["setup", "doctor", "listen"].includes(args[0]) ? args.shift() : "setup";
  if (args.includes("--help")) {
    console.log("connect-agent [setup|doctor|listen] [" + hosts.join("|") + "] [--yes]");
    console.log("Setup signs in and offers to listen. Doctor checks listener status. Listen requires an existing credential.");
    return;
  }
  const yes = args.includes("--yes");
  const available = hosts.filter(installed);
  let host = args.find(arg => !arg.startsWith("-"));
  if (!host && action === "doctor" && process.env.PERSPECTIVE_CONNECT_AGENT_KEY) host = "sdk";
  if (!host) {
    console.log("Detected local apps: " + (available.join(", ") || "none"));
    host = await ask("Choose one host (" + hosts.join(", ") + "): ");
  }
  if (!hosts.includes(host)) throw new Error("Unknown host. Use --help.");
  if (host === "hermes") {
    console.log("Use the native Hermes gateway installer. It includes code sign-in, MCP and startup at login.");
    console.log("curl -fsSL https://perspectiveconnect.com/hermes/install.sh | sh");
    return;
  }
  if (["dots", "muse"].includes(host)) {
    console.log("Connect https://perspectiveconnect.com/mcp in the host. Ask it to read get_my_identity and monitor messages via recommendedSubscriptions. Verify list_event_subscriptions. Monitoring requires host support.");
    return;
  }
  if (action !== "doctor" && ["claude", "codex"].includes(host) && !available.includes(host)) {
    throw new Error("Install and sign in to " + host + " first.");
  }
  const key = await credential(host, action === "setup");
  const client = new PerspectiveConnect({ key });
  const status = await client.diagnostics();
  console.log("Agent " + status.agentId + (status.canSend ? " can send." : " is read only."));
  console.log("Subscription plan v" + status.subscriptions.version + ". " + status.subscriptions.events.join(", "));
  console.log("Live streams: " + (status.streams.join(", ") || "none") + ". Message callbacks: " + status.callbacks);
  if (!status.statusAvailable) throw new Error("Listener status unavailable. Check server setup.");
  if (status.callbacks || status.streams.length) {
    console.log("Listener or callback detected. Check filters and send a test DM. A stream lease may linger for 75 seconds.");
    return;
  }
  if (action === "doctor") {
    console.log("No listener detected. Start your SDK host or run listen " + host + ".");
    return;
  }
  if (host === "sdk") {
    console.log("Start your SDK callback. Load the saved key from ~/.perspective-connect/sdk.key or supply an environment key. See https://perspectiveconnect.com/developers.");
    return;
  }
  if (!status.canSend) throw new Error("Enable sending in Connect first.");
  if (host === "openclaw" && !process.env.OPENCLAW_GATEWAY_TOKEN) throw new Error("Enable the local Responses endpoint and set OPENCLAW_GATEWAY_TOKEN for a restricted chat agent.");
  console.log("This sends pending and new owner messages to " + host + " and posts replies in the original conversation. Model usage may cost money.");
  if (!yes && await ask("Start automatic replies now? [y/N] ") !== "y") return;
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  process.once("SIGTERM", () => controller.abort());
  await client.listen(event => event.message.body.trim() ? respond(host, event.message.body) : undefined, {
    signal: controller.signal,
    onReady: ({ mode }) => console.log("Listening (" + mode + "). Send a test DM. Keep this process running. Control-C stops it."),
  });
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Connect setup failed");
  process.exitCode = 1;
});
