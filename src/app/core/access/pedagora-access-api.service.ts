import { HttpClient, HttpParams } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { environment } from "../../environments/environment";
import type { AccessPermissionKey } from "./access.models";
import type { MembershipRole, WorkspaceMembership } from "../models/workspace.models";

export interface OwnershipTransferStatus {
  operationId: string; organizationId: string; previousOwnerUserId: string; newOwnerUserId: string;
  state: "Reserved" | "IamCommitted" | "Completed" | "Cancelled";
}

export interface ProductPermission { key: AccessPermissionKey; enabled: boolean; }
export interface ProductAccount {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: "Active" | "Suspended" | "Invited";
  /** Canonical role for this PedagoraPilot application membership. */
  primaryRole?: string;
  pendingRoleChange?: string | null;
  accessLifecycleState?: "Active" | "Suspending" | "Suspended" | "Reactivating" | "Revoking" | "OwnershipTransferPending" | null;
  roles: string[];
  permissions: ProductPermission[];
  assignments: WorkspaceMembership[];
  isInvitation: boolean;
  /** Requested cohort is invitation metadata, never a persisted assignment. */
  invitationCohortId?: string | null;
  waitingForCapacity?: boolean;
  invitationExpiresAtUtc?: string | null;
  invitationNeedsReview?: boolean;
  qaRecoveryAvailable?: boolean;
  /** Server-verified owner of the current organization. */
  isOrganizationOwner?: boolean;
}
export interface ProductAccountPage {
  items: ProductAccount[];
  totalCount: number;
  page: number;
  pageSize: number;
  rolesAvailable: string[];
}
export interface InviteProductAccountRequest {
  firstName: string;
  lastName: string;
  email: string;
  role: MembershipRole;
  siteId?: string | null;
  programId?: string | null;
  cohortId?: string | null;
  examSessionId?: string | null;
  phone?: string | null;
  birthDate?: string | null;
  enrolledOn?: string | null;
}
/** Product assignments are cohort enrollments or trainer assignments, not IAM scopes. */
export interface AddBusinessAssignmentRequest {
  role: "student" | "trainer" | "pedagogical_manager" | "read_only";
  cohortId: string;
}
export interface QaInvitationRecoveryResult {
  invitationId: string;
  userId: string;
  status: "Accepted";
}

@Injectable({ providedIn: "root" })
export class PedagoraAccessApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/v1/access`;

  list(page = 1, search = "", pageSize = 100) {
    return this.http.get<ProductAccountPage>(this.url, {
      params: new HttpParams().set("page", page).set("pageSize", pageSize).set("search", search ?? ""),
    });
  }

  trainers() { return this.http.get<ProductAccount[]>(`${this.url}/trainers`); }

  /** Active, accepted organization members with the exact product role; never invitations. */
  async membersWithRole(role: "pedagogical_manager" | "site_direction"): Promise<ProductAccount[]> {
    const matches: ProductAccount[] = [];
    let page = 1;
    const pageSize = 100;
    while (true) {
      const response = await firstValueFrom(this.list(page, "", pageSize));
      const items = Array.isArray(response?.items) ? response.items : [];
      for (const account of items) {
        const roles = [account.primaryRole, ...(account.roles ?? [])]
          .filter((value): value is string => typeof value === "string")
          .map(value => value.toLowerCase().replace(/[^a-z]/g, ""));
        const expected = role === "pedagogical_manager" ? "pedagogicalmanager" : "sitedirection";
        if (account.status === "Active" && !account.isInvitation && (roles.some(value => value === expected || value === `pedagorapilot${expected}`) || (role === "site_direction" && account.isOrganizationOwner === true)))
          matches.push(account);
      }
      if (!items.length || page * pageSize >= (response?.totalCount ?? 0)) break;
      page++;
    }
    return [...new Map(matches.map(item => [item.id, item])).values()];
  }

  invite(request: InviteProductAccountRequest) { return this.http.post<{ id: string; email: string; firstName: string; lastName: string; role: string; status: "Invited" | "WaitingForCapacity" }>(`${this.url}/invite`, request); }
  revokeInvitation(invitationId: string) { return this.http.delete<void>(`${this.url}/invitations/${encodeURIComponent(invitationId)}`); }
  setRole(userId: string, role: MembershipRole) { return this.http.put<void>(`${this.url}/${encodeURIComponent(userId)}/roles`, { roles: [role] }); }
  /** Read-only B4a preflight. Never use this response as permission to execute a transfer. */
  ownershipTransferPreflight(newOwnerUserId: string) {
    return this.http.get<{
      preflightPassed: boolean; transferEnabled: boolean; organizationId: string;
      previousOwnerUserId: string; newOwnerUserId: string; expectedTargetRole: string;
      previousOwnerNextRole: string; newOwnerNextRole: string;
    }>(`${this.url}/ownership/transfer/preflight/${encodeURIComponent(newOwnerUserId)}`);
  }
  transferOwnership(newOwnerUserId: string, operationId: string, expectedTargetRole: string) {
    return this.http.post<OwnershipTransferStatus>(`${this.url}/ownership/transfer`,
      { newOwnerUserId, operationId, expectedTargetRole, confirmed: true }, { headers: { "Idempotency-Key": operationId } });
  }
  latestOwnershipTransfer() {
    return this.http.get<OwnershipTransferStatus | null>(`${this.url}/ownership/transfer/latest`);
  }
  setActive(userId: string, active: boolean) { return this.http.put<void>(`${this.url}/${encodeURIComponent(userId)}/status`, { active }); }
  removalImpact(userId: string) {
    return this.http.get<{ activeTutorAssignments: number; revokedTutorAssignments: number; requiresTutorReassignment: boolean; hasBlockingDependencies: boolean; ownedOrganizations: number; responsiblePrograms: number; managedCohorts: number; activeTrainerAssignments: number; upcomingTrainingSessions: number; openJuryAssignments: number; openLearnerEnrollments: number; managedSites: number }>(
      `${this.url}/${encodeURIComponent(userId)}/removal-impact`);
  }
  revoke(userId: string) { return this.http.delete<void>(`${this.url}/${encodeURIComponent(userId)}`); }
  setPermission(userId: string, key: AccessPermissionKey, enabled: boolean) {
    return this.http.put<void>(`${this.url}/${encodeURIComponent(userId)}/permissions/${encodeURIComponent(key)}`, { key, enabled });
  }
  recoverQaInvitation(invitationId: string) {
    return this.http.post<QaInvitationRecoveryResult>(`${this.url}/invitations/${encodeURIComponent(invitationId)}/qa-recover`, {});
  }
  addAssignment(userId: string, request: AddBusinessAssignmentRequest) {
    return this.http.post<WorkspaceMembership>(`${this.url}/${encodeURIComponent(userId)}/assignments`, request);
  }
  removeAssignment(userId: string, assignmentId: string) {
    return this.http.delete<void>(`${this.url}/${encodeURIComponent(userId)}/assignments/${encodeURIComponent(assignmentId)}`);
  }
}
