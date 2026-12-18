import { discover, type Discovery } from "./discovery.js";
export type { Discovery };
import { createHash } from "node:crypto";
import { backoff, Retry, Transport } from "./transport.js";

export interface Options {
  key?: string;
  baseUrl?: string;
  /** Additional trusted sender IDs. Defaults to the agent's owner only. */
  allowedSenders?: readonly string[];
}

interface Delivery {
  id: string;
  organizationId: string;
  actorId: string;
  payload: Record<string, unknown>;
}

export interface MessageEvent extends Delivery {
  type: "message.created";
  conversationId: string;
  message: {
    id: string;
    conversationId: string;
    body: string;
    threadRootId: string | null;
    deleted: boolean;
    sender: { id: string; isAgent: boolean };
  };
}

export interface WorkEvent extends Delivery {
  type: "task.created" | "task.approved" | "handoff.created";
}

type Result<T> = T | Promise<T>;
type Handler = (event: MessageEvent) => Result<string | void>;

export interface ListenOptions {
  signal?: AbortSignal;
  onReady?: (info: { agentId: string; mode: "push" | "fallback"; subscriptions: Discovery }) => void;
  onWork?: (event: WorkEvent) => Result<void>;
}

const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);

function replyKey(agent: string, id: string) {
  const hex = createHash("sha256").update("connect-reply/" + agent + "/" + id).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

export class PerspectiveConnect {
  #transport: Transport;
  #senders: Set<string>;
  #listening = false;

  constructor(options: Options = {}) {
    const base = options.baseUrl ?? "https://perspectiveconnect.com";
    // An alternate endpoint must never receive a production key implicitly.
    const fromEnv = base === "https://perspectiveconnect.com" ? process.env.PERSPECTIVE_CONNECT_AGENT_KEY : undefined;
    if (base !== "https://perspectiveconnect.com" && options.key === undefined) {
      throw new Error("Pass an explicit key for a custom server");
    }
    this.#transport = new Transport(base, options.key ?? fromEnv);
    this.#senders = new Set(options.allowedSenders);
    if (![...this.#senders].every(uuid)) throw new Error("Invalid allowed sender ID");
  }

  async #identity(signal: AbortSignal, work: boolean) {
    const who = await this.#transport.json("/connect/whoami", signal);
    if (who.isAgent !== true || !uuid(who.organizationId) || !uuid(who.userId)) {
      throw new Error("A Connect agent credential is required");
    }
    const me = await this.#transport.json("/organizations/" + who.organizationId + "/me", signal);
    if (me.isAgent !== true || me.id !== who.userId || !me.agent ||
        (!uuid(me.agent.ownerId) && !this.#senders.size)) {
      throw new Error("Expected a matching agent and trusted sender");
    }
    return { id: who.userId, owner: me.agent.ownerId, home: who.organizationId,
      canSend: me.agent.canSend === true, subscriptions: discover(me.recommendedSubscriptions, work) };
  }

  /** Read-only check. Does not retrieve pending messages or create a listener. */
  async diagnostics(signal = new AbortController().signal) {
    const { id, home, canSend, subscriptions } = await this.#identity(signal, false);
    const result = await this.#transport.json("/organizations/" + home + "/subscriptions", signal);
    const wake = result.inboxWake;
    const streams: string[] = wake?.liveStreams ?? [];
    const callbacks = (wake?.mcpEvents ?? []).filter((event: { active: boolean; name: string }) =>
      event.active && ["agent.inbox_item.created", "agent.message.addressed"].includes(event.name)).length +
      (result.subscriptions ?? []).filter((item: { active: boolean; eventTypes: string[] }) =>
        item.active && item.eventTypes.includes("message.created")).length;
    return { agentId: id, canSend, subscriptions, streams, callbacks, statusAvailable: Boolean(wake) };
  }

  async #handle(event: MessageEvent | WorkEvent, agent: string, handler: Handler,
    options: ListenOptions, signal: AbortSignal) {
    const { id, organizationId, type, payload } = event;
    const path = "/organizations/" + organizationId;
    if (type === "message.created") {
      const { conversationId, message } = event;
      if (!uuid(conversationId) || !message || !uuid(message.id) || message.deleted !== false ||
          message.conversationId !== conversationId || message.sender?.id !== event.actorId ||
          typeof message.body !== "string" || payload.replyOptional ||
          !Array.isArray(payload.wakeRecipientIds) || !payload.wakeRecipientIds.includes(agent)) return;
      const target = path + "/conversations/" + conversationId;
      const root = message.threadRootId;
      const messageId = message.id;
      if (root !== null && !uuid(root)) throw new Error("Invalid thread root");
      const body = await handler(event);
      if (body !== undefined) {
        if (typeof body !== "string" || !body.trim() || body.length > 16000) {
          throw new Error("Expected reply text of 1 to 16000 characters");
        }
        let threadRootId = root;
        if (!root) {
          const { conversation } = await this.#transport.json(target, signal);
          if (!["direct", "group", "channel"].includes(conversation?.kind)) throw new Error("Invalid conversation");
          if (conversation.kind === "channel") threadRootId = messageId;
        }
        await this.#transport.json(target + "/messages", signal, {
          body, addressedTo: [], idempotencyKey: replyKey(agent, id), ...(threadRootId && { threadRootId }),
        });
      }
    } else if (options.onWork && (type === "task.created" || type === "task.approved" || type === "handoff.created")) {
      if (type === "handoff.created" ? payload.destinationAgentId !== agent : !payload.task) return;
      await options.onWork(event);
    } else return;
    await this.#transport.json(path + "/inbox/ack", signal, { eventId: id, state: "processed" });
  }

  /** Runs until aborted, a callback fails, or a permanent request error occurs. */
  async listen(handler: Handler, options: ListenOptions = {}) {
    if (typeof handler !== "function") throw new Error("Expected a message handler");
    if (this.#listening) throw new Error("Already listening");
    this.#listening = true;
    const signal = options.signal ?? new AbortController().signal;
    const completed = new Set<string>();
    let attempt = 0;
    let expected: string | undefined;
    try {
      while (!signal.aborted) {
        const { id, owner, subscriptions } = await this.#identity(signal, Boolean(options.onWork));
        if (expected && expected !== id) throw new Error("Agent identity changed");
        expected = id;
        let ready = false;
        const start = Date.now();
        try {
          for await (const { name, value } of this.#transport.stream(signal)) {
            if (signal.aborted) return;
            if (!ready) {
              if (name !== "ready" || value.agentId !== id || !["push", "fallback"].includes(value.mode)) {
                throw new Error("Unexpected inbox identity or mode");
              }
              ready = true;
              options.onReady?.({ agentId: id, mode: value.mode, subscriptions });
              continue;
            }
            const eventId = value.id;
            if (!subscriptions.events.includes(name) || name !== value.type || typeof eventId !== "string" || !/^\d{1,15}$/.test(eventId) ||
                !uuid(value.organizationId) || !uuid(value.actorId) || value.payload?.actionable !== true ||
                value.actorId === id || (value.actorId !== owner && !this.#senders.has(value.actorId)) ||
                completed.has(eventId)) continue;
            await this.#handle(value, id, handler, options, signal);
            completed.add(eventId);
            if (completed.size > 4096) completed.delete(completed.values().next().value!);
          }
        } catch (err) {
          if (!(err instanceof Retry)) throw err;
        }
        if (ready && Date.now() - start >= 15000) attempt = 0;
        await backoff(attempt++, signal);
      }
    } catch (err) {
      if (!signal.aborted) throw err;
    } finally {
      this.#listening = false;
    }
  }
}
