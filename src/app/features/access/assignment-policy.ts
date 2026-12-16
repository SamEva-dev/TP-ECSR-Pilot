import type { AccessAccount } from "../../core/access/access.models";
import type { MembershipRole, WorkspaceMembership } from "../../core/models/workspace.models";
import { apiErrorCode } from "../../core/errors/api-error-code";

export interface AssignmentDrawerTarget {
  context: string;
  id: string;
  email: string;
  wasInvitation: boolean;
}
export type BusinessAssignmentRole = "student" | "trainer" | "pedagogical_manager" | "read_only";
export const normalizedEmail = (email: string | null | undefined): string => (email ?? "").trim().toLowerCase();
const sameId = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
export function isBusinessAssignmentRole(role: MembershipRole): role is BusinessAssignmentRole {
  return role === "student" || role === "trainer" || role === "pedagogical_manager" || role === "read_only";
}
export function assignmentBlockReason(account: AccessAccount): string {
  if (account.isInvitation || account.access === "invited") return "access.assignments.pendingAcceptance";
  if (account.pendingRoleChange || account.accessLifecycleState)
    return "access.assignments.transitionBlocked";
  if (account.access !== "active") return "access.assignments.memberInactive";
  if (!isBusinessAssignmentRole(account.role)) return "access.assignments.unsupportedRole";
  return "";
}
/** An invitation ID is not a user ID. Rebind only an exact email in the SAME tenant
 * after the pending row has disappeared and a unique active member is returned. */
export function resolveAssignmentAccount(target: AssignmentDrawerTarget, accounts: readonly AccessAccount[]): AccessAccount | null {
  const rows = accounts.filter(row => normalizedEmail(row.email) === target.email);
  const exact = rows.find(row => sameId(row.id, target.id));
  if (exact) return exact;
  if (!target.wasInvitation || rows.some(row => row.isInvitation || row.access === "invited")) return null;
  const active = rows.filter(row => !row.isInvitation && row.access === "active");
  return rows.length === 1 && active.length === 1 ? active[0] : null;
}
export interface ExpectedBusinessAssignment {
  userId: string; organizationId: string; siteId: string; programId: string; cohortId: string; role: BusinessAssignmentRole;
}
export function matchesBusinessAssignment(row: WorkspaceMembership | null | undefined, expected: ExpectedBusinessAssignment): boolean {
  const persistedRole = expected.role === "pedagogical_manager" ? "trainer" : expected.role;
  return !!row?.id && row.active === true && row.scope === "cohort" && row.role === persistedRole &&
    sameId(row.userId, expected.userId) && sameId(row.organizationId, expected.organizationId) &&
    sameId(row.siteId, expected.siteId) && sameId(row.programId, expected.programId) && sameId(row.cohortId, expected.cohortId);
}
export function matchesQueuedBusinessAssignment(row: WorkspaceMembership | null | undefined, expected: ExpectedBusinessAssignment): boolean {
  return expected.role === "student" && row?.active === false && row.warningKey === "ACCESS_ASSIGNMENT_WAITING_FOR_CAPACITY" &&
    matchesBusinessAssignment({ ...row, active: true }, expected);
}
export function isQueuedAssignmentConfirmed(receipt: WorkspaceMembership | null | undefined, rows: readonly WorkspaceMembership[], expected: ExpectedBusinessAssignment): boolean {
  return matchesQueuedBusinessAssignment(receipt, expected) && rows.some(row => sameId(row.id, receipt?.id) && matchesQueuedBusinessAssignment(row, expected));
}
export function isAssignmentConfirmed(receipt: WorkspaceMembership | null | undefined, rows: readonly WorkspaceMembership[], expected: ExpectedBusinessAssignment): boolean {
  return matchesBusinessAssignment(receipt, expected) && rows.some(row => sameId(row.id, receipt?.id) && matchesBusinessAssignment(row, expected));
}
export function assignmentErrorKey(error: unknown): string {
  const code = apiErrorCode(error);
  switch (code) {
    case "ACCESS_INVITATION_ACCEPTANCE_REQUIRED": return "access.assignments.pendingAcceptance";
    case "MEMBER_INACTIVE": return "access.assignments.memberInactive";
    case "MEMBER_NOT_FOUND": return "access.assignments.accountUnavailable";
    case "ACCESS_LIFECYCLE_PENDING": case "ACCESS_ROLE_TRANSITION_PENDING": return "access.assignments.transitionBlocked";
    case "ASSIGNMENT_ROLE_NOT_SUPPORTED": case "ASSIGNMENT_ROLE_MISMATCH": return "access.assignments.unsupportedRole";
    case "COHORT_CLOSED": return "access.assignments.cohortClosed";
    case "COHORT_CAPACITY_REACHED": return "access.assignments.cohortFull";
    case "COHORT_NOT_FOUND": case "PROGRAM_OFFERING_NOT_FOUND": case "ACCESS_INVITATION_SCOPE_INVALID":
    case "ACCESS_ASSIGNMENT_COHORT_REQUIRED": case "ACCESS_STUDENT_COHORT_REQUIRED": return "access.assignments.invalidSelection";
    case "COHORT_PEDAGOGICAL_MANAGER_ALREADY_ASSIGNED": case "TRAINER_ASSIGNMENT_IS_PEDAGOGICAL_MANAGER": return "access.assignments.managerConflict";
    case "COMPLETED_ENROLLMENT_ASSIGNMENT_LOCKED": return "access.assignments.enrollmentLocked";
    case "ENROLLMENT_TERMINAL_REENROLLMENT_FORBIDDEN": return "errors.ENROLLMENT_TERMINAL_REENROLLMENT_FORBIDDEN";
    case "LEARNER_AUTHGATE_IDENTITY_CONFLICT": return "access.assignments.identityConflict";
    case "ACCESS_QA_RECOVERY_EXISTING_IDENTITY": return "access.assignments.recoveryExistingIdentity";
    case "ACCESS_QA_RECOVERY_IDENTITY_CONFLICT": return "access.assignments.recoveryIdentityConflict";
    case "ACCESS_QA_RECOVERY_DISABLED": return "access.assignments.recoveryDisabled";
    case "ACCESS_INVITATION_NOT_FOUND": case "ACCESS_INVITATION_INVALID_OR_EXPIRED": return "access.assignments.accountUnavailable";
    case "AUTH_FORBIDDEN": return "access.assignments.forbidden";
  }
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403) return "access.assignments.forbidden";
  // Includes response loss and server errors. Do not automatically replay a write.
  return "access.assignments.unconfirmed";
}
