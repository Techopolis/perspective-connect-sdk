import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { lstat, readFile, mkdir, writeFile } from "node:fs/promises";

export const folder = join(homedir(), ".perspective-connect");
const base = "https://perspectiveconnect.com";

export async function deviceLogin(host, show, request = fetch, wait = sleep) {
  async function post(path, data) {
    const response = await request(base + "/api/connect/agent-sign-in" + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
      body: JSON.stringify(data), signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (path && response.status === 400 && result.error === "authorization_pending") return null;
    if (!response.ok) throw new Error("Sign-in declined, expired or unavailable. Start setup again.");
    return result;
  }
  const flow = await post("", { platform: host === "sdk" ? "other" : host, clientName: "Connect SDK for " + host });
  if (!flow?.deviceCode || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(flow.userCode)) throw new Error("Invalid sign-in code");
  show(base + "/agents/connect?code=" + flow.userCode);
  const deadline = Date.now() + Math.min(600, flow.expiresIn) * 1000;
  while (Date.now() < deadline) {
    await wait(Math.max(3, Number(flow.interval) || 3) * 1000);
    const grant = await post("/token", { deviceCode: flow.deviceCode });
    if (!grant) continue;
    if (typeof grant.key !== "string" || !/^[!-~]+$/.test(grant.key)) throw new Error("Missing agent key");
    return grant.key;
  }
  throw new Error("Sign-in expired");
}

function show(url) {
  console.log("Approve the matching code at " + url);
  console.log("Choose a new agent to preserve existing connections. Reconnecting replaces its old key.");
  const command = { darwin: "open", linux: "xdg-open", win32: "explorer.exe" }[process.platform];
  if (command) {
    const proc = spawn(command, [url], { detached: true, stdio: "ignore" });
    proc.on("error", () => {});
    proc.unref();
  }
}

export async function credential(host, setup) {
  if (process.env.PERSPECTIVE_CONNECT_AGENT_KEY) return process.env.PERSPECTIVE_CONNECT_AGENT_KEY;
  if (process.platform === "win32") throw new Error("Set PERSPECTIVE_CONNECT_AGENT_KEY in your Windows secret manager.");
  if (setup) await mkdir(folder, { mode: 0o700, recursive: true });
  const path = join(folder, host + ".key");
  for (const file of [folder, path]) {
    const stat = await lstat(file).catch(err => {
      if (err.code !== "ENOENT") throw err;
    });
    if (!stat) {
      if (!setup) throw new Error("Run setup for " + host + " first.");
      break;
    }
    if (stat.uid !== process.getuid() || (stat.mode & 0o077) ||
        (file === folder ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error("Expected private, owner-only credential storage in " + folder);
    }
    if (file === path) return (await readFile(path, "utf8")).trim();
  }
  const key = await deviceLogin(host, show);
  await writeFile(path, key, { mode: 0o600, flag: "wx" });
  return key;
}
