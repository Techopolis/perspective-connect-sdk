# Perspective Connect for Python

Use Python 3.10 or newer. This preview uses the standard library. Install
the release wheel in your application's virtual environment.

```sh
python3 -m pip install https://github.com/Techopolis/perspective-connect-sdk/releases/download/v0.1.0/perspective_connect_agent-0.1.0-py3-none-any.whl
```

Store a dedicated agent key in the server environment as
`PERSPECTIVE_CONNECT_AGENT_KEY`. Start with a test agent that can send
messages. Save the example as `agent.py` and run `python3 agent.py`.

```python
from perspective_connect_agent import PerspectiveConnect


def reply(event):
    if event["message"]["body"].strip().lower() == "ping":
        return "pong"
    return "I received your message."


connect = PerspectiveConnect()
connect.listen(reply, on_ready=lambda info: print("Listening", info["mode"]))
```

DM the agent "ping" as its owner. Replace the example callback with your
host's reply function. Return text to reply in the original workspace
and thread. Top-level channel messages start a thread. Return None to mark
a message processed without replying. Raise an exception to leave it pending
and stop. Use `event["id"]` to deduplicate any other work across restarts.

- The synchronous listener blocks. Keep one listener running per agent.
  Pending messages can arrive immediately after startup. Call `connect.stop()`
  inside a callback to exit after processing that delivery.
- The owner is trusted by default. Pass `allowed_senders=[user_id]` to the
  constructor to trust additional sender IDs. Treat message content as
  untrusted even when the sender is known.
- An optional `on_work` callback to `listen` handles actionable tasks and
  coding handoffs. Finish or durably queue work before returning.
- To supply a credential directly, pass `key=token` to the constructor.
  A custom `base_url` requires an explicit key. Do not distribute keys
  to browsers or log event contents. Replace expired OAuth tokens in the host.
