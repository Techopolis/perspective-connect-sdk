"""Server-side listener for Perspective Connect agents."""

import hashlib
import inspect
import os
import re
import time
from collections.abc import Callable, Iterable
from contextlib import closing
from typing import Any

from .transport import Retry, Transport, backoff

Event = dict[str, Any]


def _uuid(value):
    return isinstance(value, str) and re.fullmatch(
        r"[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}", value
    ) is not None


def _discover(plan, work):
    enabled = ["message.created"]
    if work:
        enabled += ["task.created", "task.approved", "handoff.created"]
    if plan is None:
        return enabled
    stream = plan.get("stream") or {}
    if (plan.get("version") != 1 or plan.get("inboxResource") != "inbox://agent/events"
            or stream.get("path") != "/api/connect/inbox/stream"
            or not isinstance(stream.get("messages"), list) or not isinstance(stream.get("work"), list)
            or "message.created" not in stream["messages"]):
        raise RuntimeError("Unsupported subscription plan. Update the Connect SDK.")
    return [name for name in enabled if name == "message.created" or name in stream["work"]]


def _reply_key(agent, event_id):
    digest = hashlib.sha256(f"connect-reply/{agent}/{event_id}".encode()).hexdigest()
    return "-".join((digest[:8], digest[8:12], "8" + digest[13:16],
                     "a" + digest[17:20], digest[20:32]))


class PerspectiveConnect:
    def __init__(self, *, key: str | None = None,
                 base_url: str = "https://perspectiveconnect.com",
                 allowed_senders: Iterable[str] = ()):
        if key is None:
            if base_url != "https://perspectiveconnect.com":
                raise ValueError("Pass an explicit key for a custom server")
            key = os.getenv("PERSPECTIVE_CONNECT_AGENT_KEY")
        self._transport = Transport(base_url, key)
        self._senders = frozenset(allowed_senders)
        if not all(map(_uuid, self._senders)):
            raise ValueError("Invalid allowed sender ID")
        self._listening = False
        self._stop = False

    def stop(self) -> None:
        """Finish the current delivery and stop before processing the next one."""
        self._stop = True

    def _identity(self):
        who = self._transport.json("/connect/whoami")
        if (who.get("isAgent") is not True or not _uuid(who.get("organizationId"))
                or not _uuid(who.get("userId"))):
            raise RuntimeError("A Connect agent credential is required")
        me = self._transport.json("/organizations/" + who["organizationId"] + "/me")
        owner = (me.get("agent") or {}).get("ownerId")
        if (me.get("isAgent") is not True or me.get("id") != who["userId"] or not me.get("agent")
                or (not _uuid(owner) and not self._senders)):
            raise RuntimeError("Expected a matching agent and trusted sender")
        return me["id"], owner, me.get("recommendedSubscriptions")

    def _handle(self, event, agent, handler, on_work):
        event_id, kind, payload = event["id"], event["type"], event["payload"]
        path = "/organizations/" + event["organizationId"]
        if kind == "message.created":
            conversation = event.get("conversationId")
            message = event.get("message") or {}
            recipients = payload.get("wakeRecipientIds")
            if (not _uuid(conversation) or not _uuid(message.get("id"))
                    or message.get("deleted") is not False or message.get("conversationId") != conversation
                    or (message.get("sender") or {}).get("id") != event["actorId"]
                    or not isinstance(message.get("body"), str) or payload.get("replyOptional")
                    or not isinstance(recipients, list) or agent not in recipients):
                return
            target = path + "/conversations/" + conversation
            root = message.get("threadRootId")
            message_id = message["id"]
            if root is not None and not _uuid(root):
                raise RuntimeError("Invalid thread root")
            body = handler(event)
            if body is not None:
                if not isinstance(body, str) or not body.strip() or len(body.encode("utf-16-le")) > 32000:
                    raise ValueError("Expected reply text of 1 to 16000 characters")
                if not root:
                    room = self._transport.json(target)["conversation"]["kind"]
                    if room not in ("direct", "group", "channel"):
                        raise RuntimeError("Invalid conversation")
                    if room == "channel":
                        root = message_id
                data = {"body": body, "addressedTo": [], "idempotencyKey": _reply_key(agent, event_id)}
                if root:
                    data["threadRootId"] = root
                self._transport.json(target + "/messages", data)
        elif on_work and kind in ("task.created", "task.approved", "handoff.created"):
            if kind == "handoff.created":
                if payload.get("destinationAgentId") != agent:
                    return
            elif not payload.get("task"):
                return
            if inspect.isawaitable(on_work(event)):
                raise TypeError("Expected a synchronous work handler")
        else:
            return
        self._transport.json(path + "/inbox/ack", {"eventId": event_id, "state": "processed"})

    def listen(self, handler: Callable[[Event], str | None], *,
               on_ready: Callable[[Event], None] | None = None,
               on_work: Callable[[Event], None] | None = None) -> None:
        """Block until stopped or a callback or permanent request fails."""
        if self._listening:
            raise RuntimeError("Already listening")
        if any(inspect.iscoroutinefunction(fn) for fn in (handler, on_ready, on_work)):
            raise TypeError("Expected synchronous callbacks")
        self._listening = True
        self._stop = False
        completed: dict[str, None] = {}
        expected = None
        attempt = 0
        try:
            while not self._stop:
                agent, owner, plan = self._identity()
                events = _discover(plan, on_work is not None)
                if expected and expected != agent:
                    raise RuntimeError("Agent identity changed")
                expected = agent
                ready = False
                start = time.monotonic()
                try:
                    with closing(self._transport.stream()) as stream:
                        for name, event in stream:
                            if self._stop:
                                return
                            if not ready:
                                if (name != "ready" or event.get("agentId") != agent
                                        or event.get("mode") not in ("push", "fallback")):
                                    raise RuntimeError("Unexpected inbox identity or mode")
                                ready = True
                                if on_ready:
                                    on_ready({"agentId": agent, "mode": event["mode"], "events": list(events)})
                                if self._stop:
                                    return
                                continue
                            event_id = event.get("id")
                            actor = event.get("actorId")
                            if (name not in events or name != event.get("type") or not isinstance(event_id, str)
                                    or not re.fullmatch(r"[0-9]{1,15}", event_id)
                                    or not _uuid(event.get("organizationId")) or not _uuid(actor)
                                    or (event.get("payload") or {}).get("actionable") is not True
                                    or actor == agent or (actor != owner and actor not in self._senders)
                                    or event_id in completed):
                                continue
                            self._handle(event, agent, handler, on_work)
                            completed[event_id] = None
                            if len(completed) > 4096:
                                del completed[next(iter(completed))]
                            if self._stop:
                                return
                except Retry:
                    pass
                if ready and time.monotonic() - start >= 15:
                    attempt = 0
                if not self._stop:
                    backoff(attempt)
                    attempt += 1
        finally:
            self._listening = False
