/**
 * Assignment scoping for the fulfillment queue. Every role (ADMIN, CS,
 * FULFILLMENT) sees all paid orders by default — rows stay masked for
 * non-owners and actions stay gated — while the explicit `assigned` filter
 * narrows to mine/unassigned.
 */
export function queueAssignmentMatch(
  assigned: "mine" | "unassigned" | "all",
  userSub: string,
): Record<string, unknown> {
  if (assigned === "mine") return { assignedTo: userSub };
  if (assigned === "unassigned") return { assignedTo: null };
  return {};
}

/**
 * Atomic claim filter. A plain claim only wins an unassigned order; a takeover
 * names the owner the caller saw, so a stale screen never overwrites someone
 * the caller was not warned about.
 */
export function claimMatch(id: string, takeOverFrom: string | undefined): Record<string, unknown> {
  return { _id: id, paymentStatus: "PAID", assignedTo: takeOverFrom ?? null };
}

/** Why an atomic claim matched nothing, as the message shown to the caller. */
export function claimConflictMessage(
  existing: { assignedTo?: unknown; paymentStatus?: string },
  callerSub: string,
  ownerName: string | null,
): string {
  if (existing.paymentStatus !== "PAID") return "Only paid orders can be claimed.";
  if (!existing.assignedTo)
    return "This order was released and is unassigned now. Refresh and take ownership again.";
  if (String(existing.assignedTo) === callerSub) return "You already own this order.";
  return `This order is now owned by ${ownerName || "another staff member"}. Refresh and try again.`;
}

/**
 * Message for a non-owner blocked from an owner-only action. Ownership can be
 * taken over mid-work, so a previous owner is told who holds the order now.
 */
export function notOwnerMessage(
  assigned: boolean,
  ownerName: string | null | undefined,
  action: string,
): string {
  return assigned
    ? `This order is now owned by ${ownerName || "another staff member"}. Only the owner or a super-admin may ${action}.`
    : `Only the assigned agent or a super-admin may ${action}.`;
}

type QueueAuditEvent = {
  action?: string;
  metadata?: { status?: string };
  createdAt?: Date | string;
};

/** Returns the latest explicit fulfillment-to-CS handoff timestamp. */
export function latestSentToCsAt(events: QueueAuditEvent[] | undefined): Date | undefined {
  let sentAt: Date | undefined;
  for (const event of events ?? []) {
    if (event.action !== "fulfillment_status_updated" || event.metadata?.status !== "TO_CS")
      continue;
    const timestamp = event.createdAt ? new Date(event.createdAt) : undefined;
    if (timestamp && !Number.isNaN(timestamp.getTime())) sentAt = timestamp;
  }
  return sentAt;
}
