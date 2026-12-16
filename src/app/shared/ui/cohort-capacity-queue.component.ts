import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from "@angular/core";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import { ConfirmationService } from "../../core/confirmation/confirmation.service";
import { TrainingCatalogApiService, type CohortCapacityQueueSnapshot, type CohortCapacityQueueEntry } from "../../core/training/training-catalog-api.service";
import { CohortApiStoreService } from "../../core/api-data/cohort-api-store.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { SessionService } from "../../core/session/session.service";

@Component({
  selector: "app-cohort-capacity-queue",
  imports: [TranslatePipe],
  templateUrl: "./cohort-capacity-queue.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CohortCapacityQueueComponent {
  readonly cohortId = input.required<string>();
  readonly snapshot = input<CohortCapacityQueueSnapshot | undefined>();
  private readonly api = inject(TrainingCatalogApiService);
  private readonly store = inject(CohortApiStoreService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly translate = inject(TranslateService);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly expanded = signal(true);
  readonly available = computed(() => {
    const data = this.snapshot();
    return data ? Math.max(0, data.capacity - data.occupiedSeats - data.reservedSeats) : 0;
  });
  private scope(): string {
    const s = this.workspace.selection(), actor = this.session.session();
    return JSON.stringify([actor?.userId, actor?.organizationId, s.organizationId, s.siteId, s.programId, s.cohortId, this.cohortId()]);
  }
  async cancel(row: CohortCapacityQueueEntry): Promise<void> {
    const id = this.cohortId();
    const scope = this.scope();
    if (this.busy() || !id || !this.snapshot()?.canCancel || !this.snapshot()?.waiting.some(x => x.id === row.id) ||
        !this.workspace.contextCohorts().some(x => x.apiId === id)) return;
    if (!await this.confirmation.ask({ titleKey: "confirmation.removeTitle", confirmKey: "confirmation.remove", tone: "danger",
      message: this.translate.instant("capacityQueue.cancelConfirm", { name: `${row.firstName} ${row.lastName}`.trim() }) })) return;
    if (scope !== this.scope() || this.busy() || !this.snapshot()?.canCancel || !this.snapshot()?.waiting.some(x => x.id === row.id)) return;
    this.busy.set(true); this.error.set("");
    try {
      await this.api.cancelWaiting(id, row.id);
      if (scope === this.scope() && !await this.store.reload()) this.error.set("capacityQueue.refreshFailed");
    } catch {
      if (scope === this.scope()) { this.error.set("capacityQueue.cancelFailed"); await this.store.reload(); }
    } finally { this.busy.set(false); }
  }
}
