import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export function host(language, origin, key) {
  const node = language === "node";
  const child = spawn(node ? process.execPath : "python3",
    node ? ["sdk/tests/host.mjs"] : ["-u", "sdk/tests/host.py"], {
      env: { PATH: process.env.PATH, TEST_ORIGIN: origin, TEST_KEY: key, PERSPECTIVE_CONNECT_AGENT_KEY: "never-forward",
        PYTHONPATH: resolve("sdk/python/src") },
      timeout: 20000,
    });
  const output = { text: "", error: "" };
  child.stdout.on("data", chunk => { output.text += chunk; });
  child.stderr.on("data", chunk => { output.error += chunk; });
  const exit = once(child, "close");
  return {
    output, exit,
    async until(check) {
      for (let i = 0; i < 160; i++) {
        if (await check()) return;
        if (child.exitCode !== null) break;
        await delay(50);
      }
      throw new Error(language + " host failed: " + output.text + output.error);
    },
    async stop() {
      child.kill();
      await exit;
    },
  };
}
