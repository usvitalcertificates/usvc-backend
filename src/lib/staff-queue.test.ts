import assert from "node:assert/strict";
import test from "node:test";
import {
  claimConflictMessage,
  claimMatch,
  latestSentToCsAt,
  notOwnerMessage,
  queueAssignmentMatch,
} from "./staff-queue.js";

const SUB = "66f123456789abcdef012345";

test("queue shows all orders by default for every role", () => {
  assert.deepEqual(queueAssignmentMatch("all", SUB), {});
});

test("assigned=mine scopes to the caller", () => {
  assert.deepEqual(queueAssignmentMatch("mine", SUB), { assignedTo: SUB });
});

test("assigned=unassigned scopes to the open pool", () => {
  assert.deepEqual(queueAssignmentMatch("unassigned", SUB), { assignedTo: null });
});

test("CS queue age uses the latest To-CS handoff, not a later audit event", () => {
  const sentAt = latestSentToCsAt([
    {
      action: "fulfillment_status_updated",
      metadata: { status: "TO_CS" },
      createdAt: new Date("2026-09-20T09:00:00.000Z"),
    },
    { action: "form_corrected", createdAt: new Date("2026-09-20T10:00:00.000Z") },
    {
      action: "fulfillment_status_updated",
      metadata: { status: "TO_CS" },
      createdAt: new Date("2026-09-21T11:30:00.000Z"),
    },
  ]);

  assert.equal(sentAt?.toISOString(), "2026-09-21T11:30:00.000Z");
});

const OTHER = "66f123456789abcdef0abcde";

test("a plain claim only matches a paid, unassigned order", () => {
  assert.deepEqual(claimMatch("order-1", undefined), {
    _id: "order-1",
    paymentStatus: "PAID",
    assignedTo: null,
  });
});

test("a takeover only matches while the confirmed owner still holds the order", () => {
  assert.deepEqual(claimMatch("order-1", OTHER), {
    _id: "order-1",
    paymentStatus: "PAID",
    assignedTo: OTHER,
  });
});

test("claim conflicts explain what changed since the caller's screen loaded", () => {
  assert.equal(
    claimConflictMessage({ assignedTo: OTHER, paymentStatus: "PENDING" }, SUB, "Jane Doe"),
    "Only paid orders can be claimed.",
  );
  assert.equal(
    claimConflictMessage({ assignedTo: null, paymentStatus: "PAID" }, SUB, null),
    "This order was released and is unassigned now. Refresh and take ownership again.",
  );
  assert.equal(
    claimConflictMessage({ assignedTo: SUB, paymentStatus: "PAID" }, SUB, "Me"),
    "You already own this order.",
  );
  assert.equal(
    claimConflictMessage({ assignedTo: OTHER, paymentStatus: "PAID" }, SUB, "Jane Doe"),
    "This order is now owned by Jane Doe. Refresh and try again.",
  );
  assert.equal(
    claimConflictMessage({ assignedTo: OTHER, paymentStatus: "PAID" }, SUB, null),
    "This order is now owned by another staff member. Refresh and try again.",
  );
});

test("a previous owner is told who holds the order after a takeover", () => {
  assert.equal(
    notOwnerMessage(true, "Jane Doe", "update this order"),
    "This order is now owned by Jane Doe. Only the owner or a super-admin may update this order.",
  );
  assert.equal(
    notOwnerMessage(false, null, "add notes"),
    "Only the assigned agent or a super-admin may add notes.",
  );
});
