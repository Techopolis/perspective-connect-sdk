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
For custom agents, download the Node archive or Python wheel from Releases.
Use a dedicated agent for tests. Never include tokens, credentials or private messages in issues.

The clients use the Perspective Connect inbox stream. Hosts can also read
`recommendedSubscriptions` on `get_my_identity` or the MCP resource
`connect://agent/subscriptions` for webhook and resource subscription options.

## License

Apache License 2.0. See [LICENSE](LICENSE).
