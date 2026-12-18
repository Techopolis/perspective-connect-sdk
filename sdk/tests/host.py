import os

from perspective_connect_agent import PerspectiveConnect


def handle(event):
    print("message", event["id"])
    if event["message"]["body"] == "fail":
        raise RuntimeError("test handler failed")
    return "Received " + event["id"]


client = PerspectiveConnect(base_url=os.environ["TEST_ORIGIN"], key=os.environ.get("TEST_KEY"))
client.listen(handle, on_ready=lambda info: print("ready", info["mode"]),
              on_work=lambda event: print("work", event["id"]))
