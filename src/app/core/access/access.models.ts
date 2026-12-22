export type AppPermission =
  | "home.view"
  | "organization.dashboard"
  | "organization.ownership.transfer"
  | "organization.commercial.read"
  | "organization.commercial.manage"
  | "sites.view"
  | "sites.workspace.view"
  | "sites.manage"
  | "sites.delete"
  | "programs.view"
  | "programs.manage"
  | "programs.delete"
  | "referentials.view"
  | "referentials.manage"
  | "referentials.publish"
  | "planning.view"
  | "remoteWork.view"
  | "distanceLearning.view"
  | "students.view"
  | "students.create"
  | "students.update"
  | "studentDetail.view"
  | "promotions.view"
  | "promotions.create"
  | "promotions.manage"
  | "promotions.delete"
  | "sessions.manage"
  | "sessions.view"
  | "sessions.viewOthers"
  | "sessions.assignTrainer"
  | "driving.view"
  | "driving.viewOthers"
  | "driving.assignTrainer"
  | "sheets.view"
  | "sheets.manage"
  | "skills.view"
  | "attendance.view"
  | "signatures.view"
  | "internships.view"
  | "internships.tutor.evaluateAssigned"
  | "internships.tutor.viewAssigned"
  | "documents.view"
  | "certification.view"
  | "certification.manage"
  | "candidateCertification.view"
  | "jury.view"
  | "results.view"
  | "success.view"
  | "reports.view"
  | "statistics.view"
  | "access.manage"
  | "access.siteDirectory.view"
  | "access.privileged.manage"
  | "administration.manage";


import type { MembershipRole, WorkspaceMembership } from "../models/workspace.models";

export type AccessState = "active" | "invited" | "suspended";
export type AccessPermissionKey =
  | "tutorViewAssigned"
  | "tutorEvaluateAssigned"
  | "students"
  | "sessions"
  | "sessionsOthers"
  | "evaluations"
  | "drivingOthers"
  | "documents"
  | "certification"
  | "reports"
  | "administration";

export interface AccessPermission {
  key: AccessPermissionKey;
  enabled: boolean;
}

export interface AccessAccount {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: MembershipRole;
  access: AccessState;
  permissions: AccessPermission[];
  assignments: WorkspaceMembership[];
  isInvitation?: boolean;
  /** Requested cohort is invitation metadata, never a persisted assignment. */
  invitationCohortId?: string | null;
  waitingForCapacity?: boolean;
  invitationExpiresAtUtc?: string | null;
  invitationNeedsReview?: boolean;
  qaRecoveryAvailable?: boolean;
  isOrganizationOwner?: boolean;
  pendingRoleChange?: string | null;
  accessLifecycleState?: "Suspending" | "Suspended" | "Reactivating" | "Revoking" | "OwnershipTransferPending" | null;
}
