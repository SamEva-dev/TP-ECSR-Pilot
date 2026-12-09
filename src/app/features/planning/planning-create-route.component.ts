import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { Router } from "@angular/router";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { TrainingSessionApiStoreService } from "../../core/api-data/training-session-api-store.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import {
  AddPlanningDrawerComponent,
  type AddPlanningPayload,
} from "./add-planning-drawer/add-planning-drawer.component";

@Component({
  selector: "app-planning-create-route",
  imports: [AddPlanningDrawerComponent],
  template: `<app-add-planning-drawer
    [open]="true"
    [saving]="sessions.creating()"
    (closed)="close()"
    (eventCreated)="create($event)"
  />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanningCreateRouteComponent {
  private readonly router = inject(Router);
  private readonly access = inject(AccessPolicyService);
  readonly sessions = inject(TrainingSessionApiStoreService);
  private readonly workspace = inject(WorkspaceContextService);

  close(): void {
    if (this.sessions.creating()) return;
    void this.router.navigateByUrl("/planning");
  }

  async create(payload: AddPlanningPayload): Promise<void> {
    if (this.sessions.creating()) return;
    if (!this.access.can("sessions.manage")) {
      void this.router.navigateByUrl("/planning");
      return;
    }
    // Do not submit a cohort that the current workspace cannot address.
    // The drawer and the API store must agree on the same authorized scope.
    if (!this.workspace.contextCohorts().some(cohort => cohort.id === payload.promotionId)) return;
    const created = await this.sessions.create(
      {
        cohortId: payload.promotionId ?? "",
        date: payload.date ?? "",
        startTime: payload.startTime ?? "",
        endTime: payload.endTime ?? "",
        type: payload.type,
        modality:
          payload.type === "driving"
            ? "practical"
            : payload.type === "distance"
              ? "remote-live"
              : "onsite",
        title: payload.title ?? "",
        trainerAuthGateUserId: payload.trainerAuthGateUserId,
        trainerDisplayName: payload.responsible ?? "",
        location: payload.location ?? "",
        objective: payload.competence ?? "",
        supports: "",
        comments: "",
      },
      "/planning",
    );
    if (!created) return;
    void this.router.navigateByUrl("/planning");
  }
}
