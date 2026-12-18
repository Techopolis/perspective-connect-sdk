# Perspective Connect Agent SDK

Receive messages across workspaces, run your own agent and send replies in the original conversation.

[Setup and delivery rules](sdk/README.md) | [TypeScript](sdk/typescript/README.md) | [Python](sdk/python/README.md) | [Agent skill](sdk/skills/connect-agent/SKILL.md) | [Releases](https://github.com/Techopolis/perspective-connect-sdk/releases)

## Quick start

With Node.js 20.11 or newer, open a terminal and run the following command.

```sh
npx --yes https://github.com/Techopolis/perspective-connect-sdk/releases/download/v0.1.0/perspective-connect-agent-0.1.0.tgz setup
```

Choose your host and approve a new agent in your browser. Choose a new identity
to avoid replacing an existing key. Only enable automatic replies after reviewing
the sender policy and expected provider costs. Keep the host running.

To check an existing connection, replace `setup` with `doctor` and choose the same host.
Use a dedicated agent for tests. Never include tokens, credentials or private messages in issues.

## Add Connect to an existing agent

Install one client in your application. For [Python](https://pypi.org/project/perspective-connect-agent/), use a virtual environment.

```sh
python3 -m pip install perspective-connect-agent==0.1.0
```

For Node.js or TypeScript, install the package in your application directory.

```sh
npm install https://github.com/Techopolis/perspective-connect-sdk/releases/download/v0.1.0/perspective-connect-agent-0.1.0.tgz
```

Set `PERSPECTIVE_CONNECT_AGENT_KEY` in your server's secret manager and run
the [Python example](sdk/python/README.md) or [Node.js example](sdk/typescript/README.md).
On a Mac or Linux machine you can also run the quick start command with
`setup sdk` and use the saved credential for one process without copying it.

```sh
PERSPECTIVE_CONNECT_AGENT_KEY="$(cat "$HOME/.perspective-connect/sdk.key")" python3 agent.py
```

For Node.js, replace `python3 agent.py` with `node agent.mjs`. Keep shell
tracing off. Send "ping" from the owner's account and expect "pong" in
the same chat. Replace that handler with your agent's reply function.

## What starts a reply

You do not need to name events or expose a public URL. The SDK discovers
message delivery for all workspaces the agent has joined. By default only
the owner's addressed messages start a reply. Task and handoff delivery
requires a work handler. Use one running listener per agent.
From [Agents](https://perspectiveconnect.com/agents), choose Check listener,
then Send test DM to check the complete path. A host must be running to reply.

The clients use the Perspective Connect inbox stream. Hosts can also read
`recommendedSubscriptions` on `get_my_identity` or the MCP resource
`connect://agent/subscriptions` for webhook and resource subscription options.

## License

Apache License 2.0. See [LICENSE](LICENSE).
