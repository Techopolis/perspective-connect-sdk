"""Bounded, non-redirecting requests to a single Connect origin."""

import http.client as http
import json
import random
import re
import time
from contextlib import contextmanager
from urllib.parse import urlsplit


class Retry(Exception):
    pass


def backoff(attempt):
    time.sleep(min(30, 0.5 * 2 ** min(attempt, 6)) * random.uniform(1, 1.25))


class Transport:
    def __init__(self, base, key):
        url = urlsplit(base)
        local = url.scheme == "http" and url.hostname in ("127.0.0.1", "::1", "localhost")
        if ((not local and url.scheme != "https") or not url.hostname
                or url.username is not None or url.path not in ("", "/")
                or url.query or url.fragment):
            raise ValueError("Expected an HTTPS origin or local development server")
        if not key or not re.fullmatch(r"[!-~]+", key):
            raise ValueError("Set PERSPECTIVE_CONNECT_AGENT_KEY")
        self._host = url.hostname
        self._port = url.port
        self._client = http.HTTPConnection if local else http.HTTPSConnection
        self._key = key

    @contextmanager
    def _open(self, path, data=None, stream=False):
        client = self._client(self._host, self._port, timeout=45 if stream else 20)
        headers = {
            "Authorization": "Bearer " + self._key,
            "Accept": "text/event-stream" if stream else "application/json",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        try:
            body = json.dumps(data).encode() if data is not None else None
            client.request("POST" if body else "GET", "/api" + path, body, headers)
            with client.getresponse() as response:
                if not 200 <= response.status < 300:
                    transient = response.status in (408, 429) or response.status >= 500
                    raise (Retry if transient else RuntimeError)(f"Connect HTTP {response.status}")
                yield response
        except (OSError, http.HTTPException) as exc:
            raise Retry("Network unavailable") from exc
        finally:
            client.close()

    def json(self, path, data=None):
        for attempt in range(5):
            try:
                with self._open(path, data) as response:
                    return json.load(response)
            except (Retry, json.JSONDecodeError) as exc:
                if attempt == 4:
                    raise RuntimeError("Connect request failed") from exc
                backoff(attempt)

    def stream(self):
        # Omitting the cursor recovers pending events even after out-of-order commits.
        with self._open("/connect/inbox/stream", stream=True) as response:
            if response.headers.get_content_type() != "text/event-stream":
                raise RuntimeError("Expected Connect inbox stream")
            name = ""
            data = bytearray()
            limit = 2097152
            while line := response.readline(limit + 1):
                if len(line) > limit:
                    raise RuntimeError("Inbox line too large")
                line = line.rstrip(b"\r\n")
                if line.startswith(b"event:"):
                    name = line[6:].strip().decode()
                elif line.startswith(b"data:"):
                    data.extend(line[5:].lstrip() + b"\n")
                    if len(data) > limit:
                        raise RuntimeError("Inbox event too large")
                elif not line:
                    if name == "error":
                        raise Retry("Inbox closed")
                    if data:
                        yield name, json.loads(data)
                    name = ""
                    data.clear()
