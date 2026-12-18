import { setTimeout as sleep } from "node:timers/promises";

export class Retry extends Error {}

function origin(input: string) {
  const url = new URL(input);
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Expected an HTTPS origin or local development server");
  }
  return url.origin;
}

export async function backoff(attempt: number, signal?: AbortSignal) {
  const ms = Math.min(30000, 500 * 2 ** Math.min(6, attempt));
  await sleep(ms + Math.random() * ms / 4, undefined, { signal });
}

export class Transport {
  #base: string;
  #key: string;

  constructor(base: string, key?: string) {
    this.#base = origin(base);
    if (!key || !/^[!-~]+$/.test(key)) throw new Error("Set PERSPECTIVE_CONNECT_AGENT_KEY");
    this.#key = key;
  }

  async #open(path: string, stream: boolean, signal: AbortSignal, data?: object) {
    const response = await fetch(this.#base + "/api" + path, {
      method: data ? "POST" : "GET", redirect: "manual", signal,
      headers: {
        Authorization: "Bearer " + this.#key,
        Accept: stream ? "text/event-stream" : "application/json",
        ...(data && { "Content-Type": "application/json" }),
      },
      body: data && JSON.stringify(data),
    }).catch(() => { throw new Retry("Network unavailable"); });
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      const Failure = status === 408 || status === 429 || status >= 500 ? Retry : Error;
      throw new Failure("Connect HTTP " + status);
    }
    return response;
  }

  async json(path: string, signal: AbortSignal, data?: object) {
    // Retry the same operation in place. Never rerun a callback on a lost POST response.
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
        const response = await this.#open(path, false, deadline, data);
        return await response.json().catch(() => { throw new Retry("Invalid Connect response"); });
      } catch (err) {
        if (!(err instanceof Retry)) throw err;
        if (attempt >= 4) throw new Error("Connect request failed", { cause: err });
        await backoff(attempt, signal);
      }
    }
  }

  async *stream(signal: AbortSignal) {
    const idle = new AbortController();
    const timeout = () => setTimeout(() => idle.abort(), 45000);
    let timer = timeout();
    try {
      // No cursor. Connect returns all pending events including late commits.
      const res = await this.#open("/connect/inbox/stream", true, AbortSignal.any([signal, idle.signal]));
      if (!res.body || res.headers.get("content-type")?.split(";")[0] !== "text/event-stream") {
        throw new Error("Expected Connect inbox stream");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let buffer = "";
      let name = "";
      let data = "";
      while (true) {
        const chunk = await reader.read().catch(() => { throw new Retry("Inbox disconnected"); });
        clearTimeout(timer);
        if (chunk.done) return;
        buffer += decoder.decode(chunk.value, { stream: true });
        let end;
        while ((end = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, end).replace(/\r$/, "");
          buffer = buffer.slice(end + 1);
          if (line.startsWith("event:")) name = line.slice(6).trim();
          if (line.startsWith("data:")) data += line.slice(5).trimStart() + "\n";
          if (data.length > 2097152) throw new Error("Inbox event too large");
          if (!line) {
            if (name === "error") throw new Retry("Inbox closed");
            if (data) yield { name, value: JSON.parse(data) };
            data = name = "";
          }
        }
        if (buffer.length > 2097152) throw new Error("Inbox line too large");
        timer = timeout();
      }
    } finally {
      clearTimeout(timer);
      idle.abort();
    }
  }
}
