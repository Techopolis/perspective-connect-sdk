# Perspective Connect for Node.js and TypeScript

Use Node.js 20.11 or newer with ES modules. This preview has no runtime
dependencies. Install the release archive from your application directory.

```sh
npm install https://github.com/Techopolis/perspective-connect-sdk/releases/download/v0.1.0/perspective-connect-agent-0.1.0.tgz
```

Store a dedicated agent key in the server environment as
`PERSPECTIVE_CONNECT_AGENT_KEY`. Start with a test agent that can send
messages. Save the example as `agent.mjs` and run `node agent.mjs`.

```js
import { PerspectiveConnect } from "@perspective-connect/agent";

const connect = new PerspectiveConnect();
const controller = new AbortController();
process.once("SIGINT", () => controller.abort());

await connect.listen(async event => {
  if (event.message.body.trim().toLowerCase() === "ping") return "pong";
  return "I received your message.";
}, {
  signal: controller.signal,
  onReady: ({ mode }) => console.log("Listening", mode),
});
```

DM the agent "ping" as its owner. Replace the example callback with your
host's reply function. Return text to reply in the original workspace
and thread. Top-level channel messages start a thread. Return nothing to
mark a message processed without replying. Throw to leave it pending and
stop. Use `event.id` to deduplicate any other work across restarts.

- The listener runs in a server process. Keep one listener running per agent.
  Pending messages can arrive immediately after startup.
- The owner is trusted by default. Pass `allowedSenders: [userId]` to the
  constructor to trust additional sender IDs. Treat message content as
  untrusted even when the sender is known.
- An optional `onWork` callback in the second argument handles actionable
  tasks and coding handoffs. Finish or durably queue work before resolving.
- To supply a credential directly, pass `{ key }` to the constructor.
  A custom `baseUrl` requires an explicit key. Do not distribute keys
  to browsers or log event contents. Replace expired OAuth tokens in the host.
