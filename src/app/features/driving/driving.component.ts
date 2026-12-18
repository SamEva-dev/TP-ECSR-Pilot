import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { toSignal } from "@angular/core/rxjs-interop";
import { firstValueFrom } from "rxjs";
import { SessionExecutionComponent } from "../session-execution/session-execution.component";
import { DrivingApiStoreService } from "../../core/api-data/driving-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { SessionService } from "../../core/session/session.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { RealtimeService } from "../../core/realtime/realtime.service";
import { SignatureApiService, type DailyObservationSignatureCandidate } from "../../core/signatures/signature-api.service";
import { ApplicationNotificationService } from "../../core/notifications/application-notification.service";
import type { DrivingLevel } from "../../core/models/driving.models";

@Component({
  selector: "app-driving",
  imports: [TranslatePipe, SessionExecutionComponent],
  templateUrl: "./driving.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrivingComponent {
  readonly sessionService=inject(SessionService);
  readonly store=inject(DrivingApiStoreService);
  readonly accessPolicy=inject(AccessPolicyService);
  private readonly workspace=inject(WorkspaceContextService);
  private readonly realtime=inject(RealtimeService);
  private readonly signatureApi=inject(SignatureApiService);
  private readonly notifications=inject(ApplicationNotificationService);
  private readonly query=toSignal(inject(ActivatedRoute).queryParamMap);
  readonly requestedSessionId=computed(()=>this.query()?.get("sessionId") ?? "");
  readonly requestedCohortId=computed(()=>this.query()?.get("cohortId") ?? "");
  readonly isStudent=computed(()=>this.sessionService.role()==="stagiaire");
  readonly selectedStudentId=signal("");
  readonly students=this.store.students;
  readonly visibleHistory=this.store.history;
  readonly canOpenExecution=computed(()=>this.accessPolicy.can("sessions.view") &&
    (this.accessPolicy.can("sessions.manage") || this.isStudent()));

  readonly dailyCandidates = signal<DailyObservationSignatureCandidate[]>([]);
  readonly selectedForDailySend = signal<ReadonlySet<string>>(new Set());
  readonly dailyDate = signal(new Date().toISOString().slice(0, 10));
  readonly dailyBusy = signal(false);
  // Les observations quotidiennes nécessitent DEUX permissions côté API.
  readonly canLoadDailyObservations = computed(() => {
    const session = this.sessionService.session();
    if (!session || this.isStudent()) return false;
    if (session.authMode !== "authgate") {
      return this.accessPolicy.can("driving.view") && this.accessPolicy.can("signatures.view");
    }
    const permissions = new Set(session.permissions ?? []);
    return (permissions.has("pedagora.signatures.request") || permissions.has("signatures.request"))
      && (permissions.has("pedagora.driving.view") || permissions.has("driving.view"));
  });
  readonly dailyBatchResult = signal<{sent: number; failed: number} | null>(null);
  private dailyGeneration = 0;
  private dailyContext():string {
    const actor=this.sessionService.session();
    return JSON.stringify([actor?.userId,actor?.organizationId,actor?.permissions,this.workspace.selection(),this.dailyDate()]);
  }


  updateDailyDate(event: Event): void {
    this.dailyDate.set((event.target as HTMLInputElement).value);
  }

  async loadDailyCandidates(): Promise<void> {
    const generation = ++this.dailyGeneration, context=this.dailyContext();
    this.dailyCandidates.set([]);
    this.selectedForDailySend.set(new Set());
    if (!this.canLoadDailyObservations() || !this.dailyDate()) return;
    try {
      const rows = await firstValueFrom(this.signatureApi.myDailyObservations(this.dailyDate()));
      if (generation === this.dailyGeneration && context===this.dailyContext()) this.dailyCandidates.set(Array.isArray(rows) ? rows : []);
    } catch {
      if (generation === this.dailyGeneration && context===this.dailyContext()) this.notifications.error('signatures.errors.load', '/conduite');
    }
  }

  toggleDailyCandidate(sourceId: string, checked: boolean): void {
    if (this.dailyBusy()) return;
    this.selectedForDailySend.update((old) => {
      const next = new Set(old);
      if (checked) next.add(sourceId); else next.delete(sourceId);
      return next;
    });
  }

  async sendDailySelection(): Promise<void> {
    if (this.dailyBusy() || !this.canLoadDailyObservations()) return;
    const selected = this.dailyCandidates().filter((item) => item.signatureStatus === 'not-requested'
      && this.selectedForDailySend().has(item.sourceId));
    if (!selected.length) return;
    const context=this.dailyContext();
    this.dailyBusy.set(true);
    this.dailyBatchResult.set(null);
    let sent = 0, failed = 0;
    try {
      for (const candidate of selected) {
        if(context!==this.dailyContext() || !this.canLoadDailyObservations())break;
        try {
          const draft = await firstValueFrom(this.signatureApi.createDraft({
            sourceType: 'pedagogical-observation',
            sourceId: candidate.sourceId, enrollmentId: candidate.enrollmentId,
          }));
          if (!draft?.id) throw new Error('Invalid envelope');
          if(context!==this.dailyContext() || !this.canLoadDailyObservations())break;
          await firstValueFrom(this.signatureApi.requestObservation(draft.id));
          sent++;
        } catch { failed++; }
      }
      if(context!==this.dailyContext())return;
      this.dailyBatchResult.set({sent, failed});
      if (failed) this.notifications.error('signatures.errors.request', '/conduite');
      await this.loadDailyCandidates();
    } finally { this.dailyBusy.set(false); }
  }


  constructor(){
    effect(()=>{
      this.dailyContext();
      if(this.canLoadDailyObservations()) untracked(()=>{void this.loadDailyCandidates();});
      else {
        ++this.dailyGeneration;
        this.dailyCandidates.set([]);
        this.selectedForDailySend.set(new Set());
      }
      this.dailyBatchResult.set(null);
    });
    effect(()=>{
      const event=this.realtime.lastEvent();
      if(event?.typeKey==="pedagora.learning.driving-evaluation.recorded.v1" && this.canLoadDailyObservations())
        untracked(()=>{if(!this.dailyBusy())void this.loadDailyCandidates();});
    });
    effect(()=>{
      const students=this.students(), current=this.selectedStudentId();
      const selected=students.some(s=>s.id===current) ? current : students[0]?.id ?? "";
      if(selected!==current)this.selectedStudentId.set(selected);
      this.store.selectStudent(selected);
    });
  }
  refreshAfterAssessment(enrollmentId:string):void{
    if(enrollmentId===this.selectedStudentId())this.store.refreshHistory();
    if(this.canLoadDailyObservations() && !this.dailyBusy())void this.loadDailyCandidates();
  }
  selectHistoryLearner(id:string):void{
    if(!this.isStudent() && this.students().some(s=>s.id===id))this.selectedStudentId.set(id);
  }
  historyLevelClasses(level:DrivingLevel):string{
    return level==="acquired" ? "bg-[#d8f8df] text-[#168c40]" :
      level==="progress" ? "bg-[#fff0c9] text-[#8b5e00]" : "bg-[#ffe1df] text-[#d93434]";
  }
}
