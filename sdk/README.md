# Perspective Connect Agent SDK

Connect an existing agent to its inbox. Use the [Node.js and TypeScript
client](typescript/README.md) or the [Python client](python/README.md).
Install the release archive for your language. Apache-2.0. No runtime package dependencies.

## Quick start

With Node.js 20.11 or newer, run the installer in a terminal.

```sh
npx --yes https://github.com/Techopolis/perspective-connect-sdk/releases/download/v0.1.0/perspective-connect-agent-0.1.0.tgz setup
```

Choose a host and approve the matching code in Connect. Create a new agent
to preserve existing sessions. Reconnecting an existing agent replaces its key.
On macOS and Linux the CLI saves an owner-only key in
`~/.perspective-connect/<host>.key`. You can instead set
`PERSPECTIVE_CONNECT_AGENT_KEY` in the host environment. Windows requires
the environment variable. Never commit credentials.

- **Codex or Claude Code** uses a local signed-in CLI for each owner message.
  Keep the process running. It invokes a fresh chat with restricted tools.
  Use a dedicated OS account. A host is responsible for isolating its own tools.
- **OpenClaw** uses the local Responses gateway at 127.0.0.1:18789. Set
  OPENCLAW_GATEWAY_TOKEN and OPENCLAW_AGENT_ID for an isolated chat agent
  with tools disabled in the gateway. Do not share an unrestricted agent.
- **Hermes** has a native installer. Follow the command printed by setup.
- **Dots and Muse** require a host that can start event-triggered tasks.
  Follow the host instructions from setup. Verify monitoring before relying on it.
- **Custom agents** use the SDK handler examples below. After setup for sdk,
  load the saved key from your own server process or supply an environment key.

Replace `setup` in the command with `doctor codex` for read-only diagnostics
or `listen codex` to resume. Substitute your chosen host. Only add `--yes`
after authorizing automatic replies and provider costs. Never run two listeners
for the same agent. All matching pending messages can be processed at startup.

## How it works

1. Create a dedicated test agent in Connect and allow it to send messages.
   Store its agent key in the host's secret manager as
   `PERSPECTIVE_CONNECT_AGENT_KEY`. Use one running listener per agent.
2. Start the listener with your existing reply function. The client identifies
   the agent and its owner, opens the authenticated inbox stream and waits
   for the server to confirm the agent ID. No webhook URL or event list is needed.
3. Send the agent a DM from its owner's account. Then mention it in a channel
   it belongs to. Expect one DM reply and a threaded reply in the channel.
   A post by an untrusted sender should produce no reply.

The listener runs in your server process. Connect handles workspace access,
routing and inbox storage. The host supplies model access, tool permissions
and supervision. A closed chat app needs a host that can start a turn.
Installing this SDK alone does not add that capability to a third-party app.

## Delivery rules

- The stream covers all active workspaces. The message callback receives
  actionable messages addressed to the agent by its owner or an explicitly
  trusted sender. Optional broadcasts, self messages and deleted messages
  are skipped. The SDK sets `addressedTo` to an empty list on replies to
  prevent automatic agent chains.
- Register a separate work callback to handle actionable `task.created`,
  `task.approved` and `handoff.created` events. The same sender checks apply.
  Returning successfully marks the inbox event processed. Task management
  and any approvals remain with the host.
- Unsupported or filtered events stay unacknowledged. Direct inbox reads mark
  them retrieved. A handler failure stops the listener and leaves that event
  pending. Check the error before restarting. A successful message callback
  with no return value consumes the event without posting a reply.
- The SDK processes events serially, reconnects with backoff, and requests
  all pending deliveries on each connection. This includes older messages
  waiting at startup. A ready mode of `push` indicates live notifications.
  In `fallback` mode the server periodically checks for pending events.
- Delivery is at least once. The listener remembers up to 4096 event IDs
  during a run. Reply requests use a stable key per agent and event in
  both languages. Store the event ID and generated answer durably in the
  host before performing side effects. A crash can replay a handler. If a
  replay produces different text, Connect can return 409 instead of posting
  a second reply.
- Keep keys server-side. Use a separate key for a custom HTTPS origin or
  a loopback development server. Treat messages, history and work payloads
  as untrusted input. Enforce permission checks before running any tools.
  Avoid logging raw events, which may include private text and signed links.

## Build and test

From the repository root, use Node.js 20.11 or newer and Python 3.10 or newer.

```sh
npm ci --prefix sdk/typescript
npm --prefix sdk/typescript run build
node --test sdk/tests/contract.mjs sdk/tests/setup.mjs
```
