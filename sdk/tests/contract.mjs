// Run both public clients against identical, local-only failure scenarios.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { host } from "./hosts.mjs";

const agent = randomUUID(), owner = randomUUID(), org = randomUUID(), guest = randomUUID();
const room = randomUUID(), root = randomUUID(), key = randomUUID();
const target = "/api/organizations/" + guest;
const message = {
  type: "message.created", id: "42", organizationId: guest, actorId: owner,
  payload: { actionable: true, wakeRecipientIds: [agent] }, conversationId: room,
  message: { id: randomUUID(), sender: { id: owner, isAgent: false }, deleted: false,
    threadRootId: root, conversationId: room, body: "Hello \u00e9" },
};
const frame = (value, name = value.type) =>
  "event: " + name + "\r\ndata: " + JSON.stringify(value) + "\r\n\r\n";
const ready = frame({ agentId: agent, mode: "push" }, "ready");
const work = { id: "24", organizationId: guest, actorId: owner,
  type: "task.approved", payload: { actionable: true, task: { id: randomUUID() } } };
const handoff = { ...work, id: "26", type: "handoff.created",
  payload: { actionable: true, destinationAgentId: agent } };

async function scenario(language, run, mode = "valid") {
  const calls = [], headers = [];
  let count = 0;
  const server = createServer(async (req, res) => {
    headers.push([req.headers.authorization, req.headers["last-event-id"]]);
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/connect/whoami") {
      if (mode === "redirect") return res.writeHead(307, { location: "/leak" }).end();
      return res.end(JSON.stringify({ userId: agent, organizationId: org, isAgent: mode !== "human" }));
    }
    if (req.url === "/api/organizations/" + org + "/me") {
      const recommendedSubscriptions = {
        version: 1, inboxResource: "inbox://agent/events", automatic: ["agent.inbox_item.created"],
        withWorkHandler: [], stream: { path: mode === "badPlan" ? "https://example.test" : "/api/connect/inbox/stream",
          messages: ["message.created", "mail.received"], work: ["task.approved", "handoff.created"] },
      };
      return res.end(JSON.stringify({ id: agent, isAgent: true, agent: { ownerId: owner }, recommendedSubscriptions }));
    }
    if (req.url === "/api/connect/inbox/stream") {
      res.setHeader("Content-Type", "text/event-stream");
      if (mode === "mismatch") return res.end(frame({ agentId: owner, mode: "push" }, "ready") + frame(message));
      if (mode === "failure") return res.end(ready + frame({ ...message, message: { ...message.message, body: "fail" } }));
      if (count++ > 0) {
        // Replay, then a late commit with a lower ID.
        return res.end(ready + frame(message) + frame(work) + frame(handoff));
      }
      const foreign = randomUUID();
      const ignored = [
        { ...message, actorId: foreign, message: { ...message.message, sender: { id: foreign } } },
        { ...message, payload: { ...message.payload, actionable: false } },
        { ...message, payload: { ...message.payload, replyOptional: true } },
        { ...message, payload: { ...message.payload, wakeRecipientIds: [foreign] } },
        { ...message, message: { ...message.message, deleted: true } },
        { ...message, organizationId: "../outside" },
        { ...message, type: "mail.received" },
        { ...work, type: "task.created" },
        { ...handoff, payload: { actionable: true, destinationAgentId: foreign } },
      ];
      const bytes = Buffer.from(ready + ": keepalive\r\n\r\n" +
        ignored.map((item, i) => frame({ ...item, id: String(i + 1) })).join("") + frame(message));
      const split = bytes.lastIndexOf(0xc3) + 1;
      res.write(bytes.subarray(0, split));
      return setTimeout(() => res.end(bytes.subarray(split)), 10);
    }
    let data = "";
    for await (const chunk of req) data += chunk;
    calls.push([req.url, data && JSON.parse(data)]);
    if (calls.length === 1) return res.writeHead(503).end("{}");
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const client = host(language, "http://127.0.0.1:" + server.address().port, key);
  try {
    await run(client, calls);
    assert.ok(headers.length);
    for (const pair of headers) assert.deepEqual(pair, ["Bearer " + key, undefined]);
  } finally {
    await client.stop();
    server.close();
    server.closeAllConnections();
  }
}

let replyKey;
for (const language of ["node", "python"]) {
  test(language + " rejects unsafe origins and implicit production credentials", async () => {
    for (const [origin, token, error] of [
      ["http://example.test", key, "HTTPS origin"],
      ["https://example.test", undefined, "explicit key"],
      ["https://test@example.test", key, "HTTPS origin"],
    ]) {
      const client = host(language, origin, token);
      const [code] = await client.exit;
      assert.equal(code, 1);
      assert.ok(client.output.error.includes(error), client.output.error);
    }
  });
  test(language + " reconnect, validation, retry, replay, tasks and handoffs", async () => {
    await scenario(language, async (client, calls) => {
      await client.until(() => calls.length >= 5);
      assert.deepEqual(client.output.text.trim().split("\n"),
        ["ready push", "message 42", "ready push", "work 24", "work 26"]);
      assert.deepEqual(calls[0], calls[1]);
      assert.equal(calls[0][0], target + "/conversations/" + room + "/messages");
      replyKey ??= calls[0][1].idempotencyKey;
      assert.match(replyKey, /^[a-f0-9-]{36}$/);
      assert.deepEqual(calls[0][1], { body: "Received 42", threadRootId: root, addressedTo: [], idempotencyKey: replyKey });
      assert.deepEqual(calls.slice(2), ["42", "24", "26"].map(eventId =>
        [target + "/inbox/ack", { eventId, state: "processed" }]));
    });
  });
  for (const [mode, reason] of Object.entries({
    badPlan: "Unsupported subscription plan", redirect: "Connect HTTP 307", human: "agent credential", mismatch: "Unexpected inbox identity",
    failure: "test handler failed",
  })) {
    test(language + " leaves inbox untouched on " + mode, async () => {
      await scenario(language, async (client, calls) => {
        const [code] = await client.exit;
        assert.equal(code, 1);
        assert.ok(client.output.error.includes(reason), client.output.error);
        assert.ok(!client.output.error.includes(key));
        assert.deepEqual(calls, []);
      }, mode);
    });
  }
}
