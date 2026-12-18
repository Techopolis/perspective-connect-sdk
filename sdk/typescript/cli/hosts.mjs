import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const hosts = ["codex", "claude", "openclaw", "hermes", "sdk", "dots", "muse"];

export function installed(host) {
  if (!["codex", "claude", "openclaw", "hermes"].includes(host)) return false;
  const result = spawnSync(process.platform === "win32" ? "where" : "which", [host], {
    stdio: "ignore", timeout: 3000,
  });
  return result.status === 0;
}

const args = {
  codex: ["exec", "--ignore-user-config", "--skip-git-repo-check", "--ephemeral", "--no-subagents",
    "--sandbox", "read-only", "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps",
    "-c", 'web_search="disabled"', "-"],
  claude: ["-p", "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
    "--no-session-persistence", "--output-format", "text", "--setting-sources", ""],
};

async function localTurn(host, prompt) {
  const cwd = await mkdtemp(join(tmpdir(), "connect-chat-"));
  try {
    // Pass messages through stdin. Never interpolate sender-controlled text into a shell.
    const env = Object.fromEntries(["HOME", "PATH", "LANG", "TMPDIR", "USER", "SystemRoot",
      "APPDATA", "USERPROFILE", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]
      .filter(k => process.env[k]).map(k => [k, process.env[k]]));
    return await new Promise((resolve, reject) => {
      const proc = spawn(host, args[host], { cwd, env, timeout: 120000, stdio: ["pipe", "pipe", "ignore"] });
      let text = "";
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", part => {
        text += part;
        if (text.length > 16000) proc.kill();
      });
      const fail = () => reject(new Error("No reply from " + host + ". Check its version and sign-in."));
      proc.on("error", fail);
      proc.stdin.on("error", () => {});
      proc.on("close", code => code === 0 && text.trim() && text.length <= 16000 ? resolve(text.trim()) : fail());
      proc.stdin.end(prompt);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function respond(host, body) {
  const prompt = "Answer this chat message with plain text. Do not use tools or take external actions.\n" + body;
  if (Object.hasOwn(args, host)) return localTurn(host, prompt);
  if (host !== "openclaw" || !process.env.OPENCLAW_GATEWAY_TOKEN) {
    throw new Error("Set OPENCLAW_GATEWAY_TOKEN for the local OpenClaw Responses gateway.");
  }
  const response = await fetch("http://127.0.0.1:18789/v1/responses", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(120000),
    headers: { Authorization: "Bearer " + process.env.OPENCLAW_GATEWAY_TOKEN, "Content-Type": "application/json",
      "x-openclaw-agent-id": process.env.OPENCLAW_AGENT_ID || "main" },
    body: JSON.stringify({ model: "openclaw", input: prompt, tool_choice: "none", store: false }),
  });
  if (!response.ok) throw new Error("Check your local OpenClaw Responses gateway.");
  const data = await response.json();
  const text = data.output?.filter(item => item.type === "message" && item.role === "assistant")
    .flatMap(item => item.content).filter(item => item.type === "output_text").map(item => item.text).join("\n");
  if (!text?.trim()) throw new Error("No text from OpenClaw");
  return text;
}
