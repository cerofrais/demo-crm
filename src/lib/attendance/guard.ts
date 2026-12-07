import { ApiError } from "../api";
import { isFeatureEnabled } from "../features";

/**
 * Refuse a request for a feature that is switched off.
 *
 * 404, not 403: a feature that is off is not "forbidden to you", it does not
 * exist in this deployment, and an API that answers 403 would invite someone
 * to go looking for the permission that unlocks it.
 */
export function requireAttendanceEnabled(): void {
  if (!isFeatureEnabled("attendance")) {
    throw new ApiError("NOT_FOUND", "Attendance is not enabled on this deployment", 404);
  }
}
