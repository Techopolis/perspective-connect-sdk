const supported = ["message.created", "task.created", "task.approved", "handoff.created"];

export interface Discovery {
  version: number;
  events: string[];
  webhookEvents: string[];
  resource: string;
}

// Only intersect known delivery types with the host's enabled handlers.
// Discovery must never redirect credentials or silently expand permissions.
export function discover(plan: unknown, work: boolean): Discovery {
  const enabled = work ? supported : supported.slice(0, 1);
  const resource = "inbox://agent/events";
  const webhook = ["agent.inbox_item.created"];
  if (work) webhook.push("agent.assignment.created", "agent.handoff.created");
  if (plan === undefined) return { version: 0, events: enabled, webhookEvents: webhook, resource };
  const p = plan as Record<string, any>;
  if (p?.version !== 1 || p.inboxResource !== resource || p.stream?.path !== "/api/connect/inbox/stream" ||
      !Array.isArray(p.stream.messages) || !Array.isArray(p.stream.work) ||
      !Array.isArray(p.automatic) || !Array.isArray(p.withWorkHandler)) {
    throw new Error("Unsupported subscription plan. Update the Connect SDK.");
  }
  const events = enabled.filter(name => (name === "message.created" ? p.stream.messages : p.stream.work).includes(name));
  if (!events.includes("message.created")) throw new Error("Message subscription unavailable");
  return { version: 1, events, resource, webhookEvents: webhook.filter(name =>
    (name === "agent.inbox_item.created" ? p.automatic : p.withWorkHandler).includes(name)) };
}
