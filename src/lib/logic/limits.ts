// Shared field limits. Settings enforces them on the workspace defaults; other
// surfaces that set the same values (the check-in dialog's policy override) must
// accept exactly the same range, so the numbers live in one place.
/** Longest boarding-house name. */
export const MAX_NAME_LENGTH = 255;
/** How many days before a due date a bill shows as incoming. */
export const MAX_INCOMING_DAYS = 90;
/** How many days after the due date a late fee can wait. */
export const MAX_GRACE_DAYS = 365;
