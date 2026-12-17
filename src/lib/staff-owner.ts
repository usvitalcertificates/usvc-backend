import { isValidObjectId } from "mongoose";
import { StaffUser } from "../models/staff.js";

/**
 * Display name of an order's current owner, for messages only. A failed or
 * impossible lookup returns null so it never masks the caller's own error.
 */
export async function ownerNameOf(assignedTo: unknown): Promise<string | null> {
  if (!assignedTo || !isValidObjectId(assignedTo)) return null;
  try {
    const owner = await StaffUser.findById(assignedTo, { fullName: 1 }).lean();
    return owner?.fullName || null;
  } catch {
    return null;
  }
}
