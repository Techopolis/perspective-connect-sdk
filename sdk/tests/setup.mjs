import test from "node:test";
import assert from "node:assert/strict";
import { deviceLogin } from "../typescript/cli/login.mjs";
import { discover } from "../typescript/dist/discovery.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { respond } from "../typescript/cli/hosts.mjs";

test("device code stays off the browser URL and the host polls only Connect", async () => {
  let count = 0;
  let shown;
  const key = await deviceLogin("sdk", url => { shown = url; }, async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(url, "https://perspectiveconnect.com/api/connect/agent-sign-in" + (count ? "/token" : ""));
    if (++count === 1) return Response.json({ deviceCode: "private", userCode: "TEST-ABCD",
      interval: 3, expiresIn: 120, verificationUriComplete: "https://example.test" });
    assert.deepEqual(JSON.parse(options.body), { deviceCode: "private" });
    if (count === 2) return Response.json({ error: "authorization_pending" }, { status: 400 });
    return Response.json({ key: "fictional-key" });
  }, async () => {});
  assert.equal(key, "fictional-key");
  assert.equal(shown, "https://perspectiveconnect.com/agents/connect?code=TEST-ABCD");
});

test("denied sign-in stops before storing a key", async () => {
  await assert.rejects(deviceLogin("codex", () => {}, async () =>
    Response.json({ error: "access_denied" }, { status: 403 })), /declined/);
});

test("subscription recommendations cannot enable work or mail implicitly", () => {
  const plan = { version: 1, automatic: ["mail.received", "agent.inbox_item.created"],
    withWorkHandler: ["agent.handoff.created"], inboxResource: "inbox://agent/events",
    stream: { path: "/api/connect/inbox/stream", messages: ["message.created", "mail.received"], work: ["handoff.created"] } };
  assert.deepEqual(discover(plan, false).events, ["message.created"]);
  assert.deepEqual(discover(plan, true).events, ["message.created", "handoff.created"]);
  assert.deepEqual(discover(plan, true).webhookEvents, ["agent.inbox_item.created", "agent.handoff.created"]);
});

test("local adapters use stdin and never pass Connect credentials", async () => {
  const folder = await mkdtemp(join(tmpdir(), "fake-host-"));
  const original = process.env.PATH;
  const key = process.env.PERSPECTIVE_CONNECT_AGENT_KEY;
  try {
    process.env.PATH = folder + ":" + original;
    process.env.PERSPECTIVE_CONNECT_AGENT_KEY = "fixture";
    for (const host of ["codex", "claude"]) {
      await writeFile(join(folder, host), '#!/bin/sh\ntest -z "$PERSPECTIVE_CONNECT_AGENT_KEY" || exit 2\ncat\n', { mode: 0o700 });
      const result = await respond(host, "literal $(echo wrong)");
      assert.ok(result.endsWith("literal $(echo wrong)"));
    }
  } finally {
    process.env.PATH = original;
    if (key === undefined) delete process.env.PERSPECTIVE_CONNECT_AGENT_KEY;
    else process.env.PERSPECTIVE_CONNECT_AGENT_KEY = key;
    await rm(folder, { recursive: true, force: true });
  }
});
