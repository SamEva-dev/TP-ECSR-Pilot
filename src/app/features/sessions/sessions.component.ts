import { SessionService } from "../../core/session/session.service";
import { SessionExecutionComponent } from "../session-execution/session-execution.component";
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { StudentProfileApiService, type CompetencyDefinitionApi } from "../../core/students/student-profile-api.service";
import { currentSessionDefaults, parisClock, parisInstant, isPastSessionStart, sessionStartBlocker } from "../../core/training-delivery/paris-time";
import type { LearnerProfileApi } from "../../core/students/student-profile-api.service";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { TrainingSessionApiStoreService } from "../../core/api-data/training-session-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import type {
  PedagogicalSessionType,
  ProgrammedSession,
  SessionModality,
} from "../../core/models/sessions.models";
import { ApplicationNotificationService } from "../../core/notifications/application-notification.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { ContextualTrainingDataService } from "../../core/workspace/contextual-training-data.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";

@Component({
  selector: "app-sessions",
  imports: [FormsModule, RouterLink, TranslatePipe, SessionExecutionComponent],
  templateUrl: "./sessions.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionsComponent {
  readonly contextData = inject(ContextualTrainingDataService);
  readonly access = inject(AccessPolicyService);
  private readonly actorSession = inject(SessionService);
  readonly canAssignTrainer = computed(()=>this.access.can("sessions.assignTrainer"));
  readonly connectedTrainerName = computed(()=>{
    const actor=this.actorSession.session();
    return [actor?.firstName,actor?.lastName].filter(Boolean).join(" ").trim() || actor?.email || "";
  });
  readonly canManageSessions = () => this.access.can("sessions.manage");
  private readonly workspace = inject(WorkspaceContextService);
  private readonly router = inject(Router);
  private readonly notifications = inject(ApplicationNotificationService);
  private active = true;
  readonly canOpenAttendance = () => this.access.can("attendance.view");
  readonly store = inject(TrainingSessionApiStoreService);
  private readonly profileApi = inject(StudentProfileApiService);
  readonly workedOptions = signal<CompetencyDefinitionApi[]>([]);
  readonly workedSelected = signal<string[]>([]);
  readonly workedLoadError = signal(false);
  private workedRequest = 0;
  readonly promotionChoice = signal("");
  readonly selectedParticipants = signal<string[]>([]);
  readonly ownSessionFilter = signal<"all" | "planned" | "inprogress" | "completed" | "cancelled">("all");
  readonly visibleSessions = computed(() => {
    const filter = this.ownSessionFilter();
    return this.store.sessions().filter(row => filter === "all" || row.status === filter);
  });
  async loadWorked(): Promise<void> {
    const request = ++this.workedRequest;
    const cohort = this.workspace.contextCohorts().find(c => c.id === this.promotionChoice());
    this.workedOptions.set([]); this.workedSelected.set([]); this.workedLoadError.set(false);
    if (!cohort?.referentialVersionId || !this.canManageSessions()) return;
    try {
      const rows = await firstValueFrom(this.profileApi.competencyDefinitions(cohort.referentialVersionId));
      if (request === this.workedRequest && this.active)
        this.workedOptions.set(rows.filter(x => x.active).sort((a,b) => a.sortOrder-b.sortOrder));
    } catch { if (request === this.workedRequest && this.active) this.workedLoadError.set(true); }
  }
  toggleWorked(id: string, checked: boolean): void {
    this.workedSelected.update(rows => checked ? [...new Set([...rows,id])] : rows.filter(x => x !== id));
  }
  readonly wholeCohort = signal(true);
  readonly participantsSignal=signal<LearnerProfileApi[]>([]);
  readonly participantLoading=signal(false);
  readonly participantError=signal(false);
  private participantGeneration=0;
  get participantOptions(){return this.participantsSignal();}
  reloadParticipants():void{void this.loadParticipants(this.promotionChoice());}
  private async loadParticipants(id:string):Promise<void>{
    const generation=++this.participantGeneration;
    const cohort=this.workspace.contextCohorts().find(c=>c.id===id);
    this.participantsSignal.set([]);this.selectedParticipants.set([]);this.participantError.set(false);
    if(!cohort?.apiId||!this.canManageSessions()){this.participantLoading.set(false);return;}
    this.participantLoading.set(true);
    try{
      const rows=await firstValueFrom(this.profileApi.cohortLearners(cohort.apiId));
      if(generation===this.participantGeneration&&this.active)
        this.participantsSignal.set(rows.filter(x=>x.cohortId===cohort.apiId&&x.enrollmentStatus.toLowerCase()==="active"&&!!x.enrollmentId));
    }catch{if(generation===this.participantGeneration&&this.active)this.participantError.set(true);}
    finally{if(generation===this.participantGeneration)this.participantLoading.set(false);}
  }
  resetParticipants(): void { this.selectedParticipants.set([]); this.wholeCohort.set(true); this.promotionChoice.set(this.promotionId); }
  toggleParticipant(id: string, checked: boolean): void {
    this.selectedParticipants.update(rows => checked ? [...new Set([...rows,id])] : rows.filter(x => x !== id));
  }
  readonly types: PedagogicalSessionType[] = [
    "classroom",
    "presentation",
    "evaluation",
    "sensitization",
    "catchup",
    "event",
  ];
  readonly sessions = this.store.sessions;
  executionCohort(id:string):string { return this.store.apiSessions().find(x=>x.id===id)?.cohortId ?? ""; }
  readonly modalities: SessionModality[] = ["onsite", "remote-live", "remote-async", "practical"];

  private initialTimes=currentSessionDefaults(Date.now(),240);
  readonly clock=signal(Date.now());
  readonly minDate=computed(()=>parisClock(this.clock()).date);
  get minimumStart():string{return this.date===this.minDate()?parisClock(this.clock()).time:"00:00";}
  private timeTouched=false;
  private endTouched=false;
  date=this.initialTimes.date;
  start=this.initialTimes.start;
  end=this.initialTimes.end;
  markTimeEdited(field:"date"|"start"|"end"):void{if(field==="end")this.endTouched=true;else this.timeTouched=true;}
  startBlocker(session:ProgrammedSession):string{
    const row=this.store.apiSessions().find(x=>x.id===session.id);
    return row?sessionStartBlocker(row.startsAtUtc,row.endsAtUtc,this.clock()):"";
  }
  trainer = "";
  promotionId = "";
  selectedType = signal<PedagogicalSessionType>("classroom");
  selectedModality = signal<SessionModality>("onsite");
  theme = "";
  objectives = "";
  supports = "";
  comments = "";
  readonly completing = signal(false);
  readonly validationError = signal<"" | "required" | "trainer" | "trainerUnavailable" | "time" | "past">("");

  get trainers() { return this.store.trainers(); }

  get promotions(): Array<{ id: string; name: string }> {
    return this.workspace.contextCohorts().map((cohort) => ({
      id: cohort.id ?? "", name: cohort.name ?? "",
    }));
  }

  constructor() {
    const timer=setInterval(()=>{
      this.clock.set(Date.now());
      if(!this.timeTouched&&!this.store.creating()){
        const times=currentSessionDefaults(Date.now(),240);
        this.date=times.date;this.start=times.start;if(!this.endTouched)this.end=times.end;
      }
    },1000);
    inject(DestroyRef).onDestroy(() => { this.active = false; ++this.participantGeneration;clearInterval(timer); });
    effect(()=>{this.workspace.selection();this.actorSession.session();const id=this.promotionChoice();void this.loadParticipants(id);});
    effect(() => { this.promotionChoice(); this.workspace.selection(); this.selectedType(); void this.loadWorked(); });
    effect(() => {
      const options = this.promotions;
      if (!options.some((item) => item.id === this.promotionId)) {
        const selected = this.contextData.cohort()?.id ?? "";
        this.promotionId = options.some((item) => item.id === selected) ? selected : "";
        this.resetParticipants();
      }
      const trainers = this.store.trainers();
      if (!this.canAssignTrainer()) this.trainer = this.actorSession.session()?.userId ?? "";
      else if (!this.trainer || !trainers.some((item) => item.id === this.trainer)) this.trainer = trainers[0]?.id ?? "";
    });
  }

  typeKey(type: PedagogicalSessionType): string {
    return `sessions.types.${type}`;
  }

  typeBadgeClasses(type: PedagogicalSessionType): string {
    switch (type) {
      case "classroom": return "bg-[#2b66a4] text-white";
      case "distance": return "bg-[#efe9ff] text-[#6f4ec7]";
      case "driving": return "bg-[#e6f2ff] text-[#205a98]";
      case "internship": return "bg-[#d8f8df] text-[#18a547]";
      case "presentation": return "bg-[#f0f2f5] text-[#6b7280]";
      case "evaluation": return "bg-[#fff0c9] text-[#7a5300]";
      case "sensitization": return "bg-[#d8f8df] text-[#18a547]";
      case "catchup": return "bg-[#ffe1df] text-[#f04438]";
      case "event": return "bg-[#e5f2ff] text-[#2b66a4]";
    }
  }

  modalityKey(modality: SessionModality): string {
    return `sessions.modalities.${modality}`;
  }

  modalityBadgeClasses(modality: SessionModality): string {
    switch (modality) {
      case "remote-live": return "bg-[#efe9ff] text-[#6f4ec7]";
      case "remote-async": return "bg-[#fff0d6] text-[#a26100]";
      case "practical": return "bg-[#e6f2ff] text-[#205a98]";
      case "onsite": return "bg-[#f0f3f7] text-[#667085]";
    }
  }

  modalityChipClasses(modality: SessionModality): string {
    return this.selectedModality() === modality
      ? "border-[#6f4ec7] bg-[#f3efff] text-[#6548b8] ring-1 ring-[#6f4ec7]/15"
      : "border-[#dce3eb] bg-white text-[#475569] hover:bg-[#f7f9fc]";
  }

  typeChipClasses(type: PedagogicalSessionType): string {
    return this.selectedType() === type
      ? "border-[#2b66a4] bg-[#eaf3fc] text-[#245c97] ring-1 ring-[#2b66a4]/15"
      : "border-[#dce3eb] bg-white text-[#475569] hover:bg-[#f7f9fc]";
  }

  attendancePercent(session: ProgrammedSession): number {
    return session.expected === 0 ? 0 : Math.round((session.present / session.expected) * 100);
  }

  attendanceClasses(session: ProgrammedSession): string {
    return session.present === session.expected
      ? "bg-[#d8f8df] text-[#18a547]"
      : "bg-[#fff0c9] text-[#8b5e00]";
  }

  async createSession(openAttendance = false): Promise<void> {
    if (!this.active || !this.canManageSessions() || this.store.creating() ||
        (openAttendance && !this.canOpenAttendance())) return;
    if (this.canAssignTrainer() && !this.trainers.length) { this.validationError.set("trainerUnavailable"); return; }
    if (!this.theme.trim() || !this.promotions.some((item) => item.id === this.promotionId) || !this.date || !this.start || !this.end) {
      this.validationError.set("required"); return;
    }
    const trainerId = this.canAssignTrainer() ? this.trainer : this.actorSession.session()?.userId;
    if (!trainerId || (this.canAssignTrainer() && !this.trainers.some((item) => item.id === trainerId))) {
      this.validationError.set("trainer"); return;
    }
    const start=parisInstant(this.date,this.start),end=parisInstant(this.date,this.end);
    if (!start||!end||start>=end) { this.validationError.set("time"); return; }
    if(isPastSessionStart(start)||Date.parse(end)<=Date.now()){this.validationError.set("past");return;}
    const participants = this.selectedParticipants().filter(id => this.participantOptions.some(x => x.enrollmentId === id));
    if (!this.wholeCohort() && (this.participantLoading()||this.participantError()||!participants.length)) { this.validationError.set("required"); return; }
    this.validationError.set("");
    const created = await this.store.create({
      cohortId: this.promotionId,
      date: this.date ?? "",
      startTime: this.start ?? "",
      endTime: this.end ?? "",
      trainerAuthGateUserId: trainerId,
      trainerDisplayName: this.canAssignTrainer() ? this.trainers.find((item) => item.id === trainerId)?.name ?? "" : this.connectedTrainerName(),
      type: this.selectedType(),
      modality: this.selectedModality(),
      title: this.theme.trim(),
      location: "",
      objective: this.objectives.trim(),
      supports: this.supports.trim(),
      comments: this.comments.trim(),
      participantEnrollmentIds: this.wholeCohort() ? undefined : participants,
      workedCompetencyIds: this.workedSelected().filter(id => this.workedOptions().some(x => x.id === id)),
    });
    if (!created || !this.active) return;
    this.theme = "";
    this.objectives = "";
    this.supports = "";
    this.comments = "";
    this.workedSelected.set([]);
    this.resetParticipants();
    if (openAttendance && this.canOpenAttendance()) {
      const navigated = await this.router.navigate(["/presences"], {
        queryParams: { sessionId: created.id },
      }).catch(() => false);
      if (!navigated && this.active) this.notifications.error("sessions.real.attendanceNavigationError", "/seances");
    }
  }

  async startSession(session: ProgrammedSession): Promise<void> {
    if (!this.canManageSessions() || this.completing() || session.status !== "planned" || this.startBlocker(session)) return;
    this.completing.set(true);
    try { await this.store.start(session.id); }
    finally { this.completing.set(false); }
  }

  async completeSession(session: ProgrammedSession): Promise<void> {
    if (!this.canManageSessions() || this.completing() || session.status === "completed" || session.status === "cancelled") return;
    this.completing.set(true);
    try { await this.store.complete(session.id); }
    finally { this.completing.set(false); }
  }

  sessionTitle(session: ProgrammedSession): string | null {
    return session.titleKey.startsWith("sessions.") || session.titleKey.startsWith("workspaceOperational.")
      ? session.titleKey
      : null;
  }

  sessionObjective(session: ProgrammedSession): string | null {
    return session.objectiveKey.startsWith("sessions.") || session.objectiveKey.startsWith("workspaceOperational.")
      ? session.objectiveKey
      : null;
  }

  sessionSupports(session: ProgrammedSession): string | null {
    return session.supportsKey.startsWith("sessions.") || session.supportsKey.startsWith("workspaceOperational.")
      ? session.supportsKey
      : null;
  }

}
