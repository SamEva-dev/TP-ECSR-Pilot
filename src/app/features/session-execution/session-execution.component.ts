import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { StudentProfileApiService, type LearnerProfileApi } from "../../core/students/student-profile-api.service";
import { currentSessionDefaults, parisClock, parisInstant, isPastSessionStart, sessionStartBlocker } from "../../core/training-delivery/paris-time";
import { sessionErrorKey, sessionReservationConflicts, type ReservationConflict } from "../../core/training-delivery/session-error-key";
import { ConfirmationService } from "../../core/confirmation/confirmation.service";
import { DatePipe } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { SessionService } from "../../core/session/session.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { RealtimeService } from "../../core/realtime/realtime.service";
import { TrainingSessionApiStoreService } from "../../core/api-data/training-session-api-store.service";
import { TrainingDeliveryApiService } from "../../core/training-delivery/training-delivery-api.service";
import { SessionExecutionApiService, type SessionExecution, type ExecutionSessionChoice, type PerformanceKind, type PerformanceLevel, type SessionPerformance } from "../../core/training-delivery/session-execution-api.service";

@Component({
  selector:"app-session-execution", imports:[FormsModule,RouterLink,TranslatePipe,DatePipe],
  templateUrl:"./session-execution.component.html", changeDetection:ChangeDetectionStrategy.OnPush,
})
export class SessionExecutionComponent {
  readonly drivingOnly = input(false);
  readonly requestedSessionId = input("");
  readonly requestedCohortId = input("");
  readonly cohortSelected = output<string>();
  readonly drivingAssessmentSaved = output<string>();
  private readonly confirmation = inject(ConfirmationService);
  private readonly access = inject(AccessPolicyService);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly api = inject(SessionExecutionApiService);
  private readonly delivery = inject(TrainingDeliveryApiService);
  private readonly sessionStore = inject(TrainingSessionApiStoreService);
  readonly drivingTrainers = this.sessionStore.trainers;
  readonly canCreateDriving = computed(()=>this.drivingOnly() && this.access.can("sessions.manage") &&
    (this.session.session()?.permissions ?? []).some(p=>["driving.manage","pedagora.driving.manage"].includes(p.toLowerCase())));
  readonly canAssignDrivingTrainer = computed(()=>this.access.can("sessions.assignTrainer"));
  readonly connectedTrainerName = computed(()=>{
    const actor=this.session.session();
    return [actor?.firstName,actor?.lastName].filter(Boolean).join(" ") || actor?.email || "";
  });
  readonly selectedDrivingTrainer = computed(()=>this.canAssignDrivingTrainer()
    ? this.drivingTrainers().find(x=>x.id===this.driveTrainer())
    : this.session.session()?.userId ? {id:this.session.session()!.userId,name:this.connectedTrainerName()} : undefined);
  private readonly profileApi=inject(StudentProfileApiService);
  readonly showDrivingCreation=signal(false);
  readonly driveWholeCohort=signal(true);
  readonly driveParticipants=signal<string[]>([]);
  readonly driveLearners=signal<LearnerProfileApi[]>([]);
  readonly driveRosterLoading=signal(false);
  readonly driveRosterError=signal(false);
  private driveRosterGeneration=0;
  private driveTimeTouched=false;
  private driveEndTouched=false;
  readonly minDate=computed(()=>parisClock(this.clock()).date);
  readonly minDriveStart=computed(()=>this.driveDate()===this.minDate()?parisClock(this.clock()).time: "00:00");
  private resetDrivingTimes():void{
    const times=currentSessionDefaults();
    this.driveDate.set(times.date);this.driveStart.set(times.start);this.driveEnd.set(times.end);
  }
  changeDrivingTime(field:"date"|"start"|"end",value:string):void {
    if(field==="end")this.driveEndTouched=true;else this.driveTimeTouched=true;
    (field==="date"?this.driveDate:field==="start"?this.driveStart:this.driveEnd).set(value);
  }
  async toggleDrivingCreation():Promise<void>{
    if(this.saving())return;
    if(this.showDrivingCreation()){this.showDrivingCreation.set(false);++this.driveRosterGeneration;return;}
    this.driveTimeTouched=false;this.driveEndTouched=false;this.resetDrivingTimes();this.driveWholeCohort.set(true);this.driveParticipants.set([]);
    this.showDrivingCreation.set(true);await this.loadDrivingLearners();
  }
  async loadDrivingLearners():Promise<void>{
    const generation=++this.driveRosterGeneration, cohort=this.activeCohort();
    const scope=JSON.stringify([this.scope,cohort]);this.driveLearners.set([]);this.driveRosterError.set(false);
    this.driveRosterLoading.set(true);
    try{
      const rows=await firstValueFrom(this.profileApi.cohortLearners(cohort));
      if(generation===this.driveRosterGeneration && scope===JSON.stringify([this.scope,this.activeCohort()]) && this.showDrivingCreation())
        this.driveLearners.set(rows.filter(x=>x.cohortId===cohort && x.enrollmentStatus.toLowerCase()==="active" && !!x.enrollmentId));
    }catch{if(generation===this.driveRosterGeneration && scope===JSON.stringify([this.scope,this.activeCohort()]))this.driveRosterError.set(true);}
    finally{if(generation===this.driveRosterGeneration)this.driveRosterLoading.set(false);}
  }
  toggleDrivingParticipant(id:string,checked:boolean):void{
    if(!this.driveLearners().some(x=>x.enrollmentId===id))return;
    this.driveParticipants.update(rows=>checked?[...new Set([...rows,id])]:rows.filter(x=>x!==id));
  }
  readonly driveDateBlocker=computed(()=>{
    this.clock();
    const start=parisInstant(this.driveDate(),this.driveStart()), end=parisInstant(this.driveDate(),this.driveEnd());
    if(!start||!end||end<=start)return "qaFix.sessionTime";
    return isPastSessionStart(start)||Date.parse(end)<=Date.now()?"execution.dateInPast":"";
  });
  readonly driveAudienceValid=computed(()=>this.driveWholeCohort() ||
    (!this.driveRosterLoading()&&!this.driveRosterError()&&this.driveParticipants().length>0 &&
      this.driveParticipants().every(id=>this.driveLearners().some(x=>x.enrollmentId===id))));
  readonly driveTitle=signal("");
  readonly driveDate=signal("");
  readonly driveStart=signal("08:00");
  readonly driveEnd=signal("10:00");
  readonly driveTrainer=signal("");
  async createDriving():Promise<void>{
    const c=this.cohorts().find(x=>x.apiId===this.activeCohort());
    const trainer=this.selectedDrivingTrainer();
    if(!this.canCreateDriving()||this.saving()||!c||!trainer?.id||!this.driveTitle().trim()||!this.driveDate()||
       !this.driveStart()||!this.driveEnd()||this.driveDateBlocker()||!this.driveAudienceValid())return;
    const key=this.contextKey();
    if(!await this.confirmAssessmentChange() || key!==this.contextKey() || !this.canCreateDriving() || this.driveDateBlocker() || !this.driveAudienceValid())return;
    this.saving.set(true);this.actionError.set(false);this.actionErrorKey.set("execution.actionError");
    try{
      const created=await this.sessionStore.create({cohortId:c.id,date:this.driveDate(),startTime:this.driveStart(),endTime:this.driveEnd(),
        type:"driving",modality:"practical",title:this.driveTitle().trim(),trainerAuthGateUserId:trainer.id,
        trainerDisplayName:trainer.name,location:"",objective:"",supports:"",comments:"",
        participantEnrollmentIds:this.driveWholeCohort()?undefined:this.driveParticipants()},"/conduite");
      if(key===this.contextKey()&&!this.destroyed){
        if(!created){this.actionErrorKey.set(this.sessionStore.lastCreateErrorKey() || "execution.actionError");this.actionError.set(true);return;}
        this.showDrivingCreation.set(false);this.driveTitle.set("");
        this.saving.set(false);await this.chooseCohort(c.apiId,created.id);
      }
    } finally {this.saving.set(false);}
  }
  private readonly realtime = inject(RealtimeService);
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly enabled = computed(() => this.access.can("sessions.view") &&
    (this.access.can("sessions.manage") || this.access.hasAnyRole("student")));
  readonly cohorts = computed(() => {
    const rows = this.workspace.contextCohorts().filter(c=>!!c.apiId);
    if(this.session.role()==="stagiaire" && this.workspace.activeLevel()==="organization"){
      const known=new Set(rows.map(c=>c.apiId));
      for(const row of this.sessionStore.apiSessions()) if(!known.has(row.cohortId)){
        known.add(row.cohortId);
        rows.push({id:row.cohortId,apiId:row.cohortId,name:this.sessionStore.cohortName(row.cohortId)||row.cohortId});
      }
    }
    return rows;
  });
  readonly activeCohort = signal("");
  readonly selectedId = signal("");
  readonly choices = signal<ExecutionSessionChoice[]>([]);
  readonly sessions = computed(()=>this.choices().filter(x=>this.drivingOnly() ? x.type==="driving" : x.type!=="driving"));
  readonly detail = signal<SessionExecution|null>(null);
  readonly running = computed(()=>this.detail()?.performances.find(p=>!p.endedAtUtc) ?? null);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly stale = signal(false);
  readonly actionError = signal(false);
  readonly actionErrorKey = signal("execution.actionError");
  readonly reservationConflicts = signal<ReservationConflict[]>([]);
  readonly selectedConflict = signal("");
  private readonly conflictNames=signal<Record<string,string>>({});
  readonly conflictLearners = computed(()=>{
    const ids=[...new Set(this.reservationConflicts().map(x=>x.enrollmentId))];
    const names=this.conflictNames();
    return ids.map(id=>({id,name:names[id] || ""}));
  });
  readonly selectedReservations = computed(()=>this.reservationConflicts().filter(x=>x.enrollmentId===this.selectedConflict()));
  hasReservationConflict(id:string):boolean{return this.reservationConflicts().some(x=>x.enrollmentId===id);}
  toggleReservation(id:string):void {this.selectedConflict.update(value=>value===id?"":id);}
  private clearReservations():void {this.reservationConflicts.set([]);this.selectedConflict.set("");this.conflictNames.set({});}
  private rememberReservations(error:unknown):void {
    const rows=sessionReservationConflicts(error);
    const names=Object.fromEntries((this.detail()?.learners ?? []).map(x=>[x.id,x.name]));
    this.conflictNames.set(names);this.reservationConflicts.set(rows);
  }

  readonly saving = signal(false);
  readonly kind = signal<PerformanceKind>("lecture");
  readonly enrollment = signal("");
  readonly theme = signal("");
  readonly topic = signal("");
  readonly competencies = signal<string[]>([]);
  readonly observation = signal("");
  readonly assessmentPerformance = signal("");
  readonly assessmentCompetency = signal("");
  readonly assessmentLevel = signal<PerformanceLevel>("in_progress");
  readonly assessmentComment = signal("");
  readonly assessmentPositive = signal("");
  readonly assessmentDifficulty = signal("");
  readonly assessmentNextGoal = signal("");
  readonly assessmentDiscarded = signal(false);
  readonly assessmentDirty = computed(()=>!!this.assessmentPerformance() && (
    !!this.assessmentComment() || !!this.assessmentPositive() || !!this.assessmentDifficulty() ||
    !!this.assessmentNextGoal() || this.assessmentLevel()!=="in_progress" ||
    this.assessmentCompetency()!==this.detail()?.performances.find(p=>p.id===this.assessmentPerformance())?.competencies[0]?.id));
  private clearAssessment(notice=false):void {
    const dirty=this.assessmentDirty();
    this.assessmentPerformance.set("");this.assessmentCompetency.set("");this.assessmentLevel.set("in_progress");
    this.assessmentComment.set("");this.assessmentPositive.set("");this.assessmentDifficulty.set("");this.assessmentNextGoal.set("");
    this.assessmentRequestId="";
    if(!notice || dirty)this.assessmentDiscarded.set(notice && dirty);
  }
  private async confirmAssessmentChange():Promise<boolean>{
    if(this.saving())return false;
    if(!this.assessmentDirty())return true;
    const key=this.contextKey(), performance=this.assessmentPerformance();
    const accepted=await this.confirmation.ask({message:"drivingSession.draft.confirmDiscard",tone:"warning"});
    return accepted && !this.destroyed && key===this.contextKey() && performance===this.assessmentPerformance() && !this.saving();
  }
  async cancelAssessment():Promise<void>{
    if(await this.confirmAssessmentChange())this.clearAssessment(true);
  }
  async changeCohort(id:string,control:HTMLSelectElement):Promise<void>{
    control.value=this.activeCohort();
    if(id===this.activeCohort() || !this.cohorts().some(c=>c.apiId===id))return;
    if(await this.confirmAssessmentChange())await this.chooseCohort(id);
  }
  async changeSession(id:string,control:HTMLSelectElement):Promise<void>{
    control.value=this.selectedId();
    if(id===this.selectedId() || !this.sessions().some(x=>x.id===id))return;
    if(await this.confirmAssessmentChange())await this.selectSession(id);
  }
  async selectReadySession(id:string):Promise<void>{
    if(id===this.selectedId() || !this.displayedSessions().some(x=>x.id===id))return;
    if(await this.confirmAssessmentChange())await this.selectSession(id);
  }
  readonly drivingStatus = signal("active");
  readonly displayedSessions = computed(()=>{
    const status=this.drivingStatus(), now=this.clock()+this.offset();
    return this.sessions().filter(x=>status==="active" ? x.status==="inprogress" ||
      (x.status==="planned" && !sessionStartBlocker(x.startsAtUtc,x.endsAtUtc,now)) :
      status==="all" || x.status===status);
  });
  readonly lifecycleAction = signal<"complete"|"cancel"|null>(null);
  readonly lifecycleReason = signal("");
  readonly overtimeSeconds = computed(()=>{
    const row=this.detail()?.session;
    if(!row)return 0;
    return row.status==="inprogress" ? Math.max(0,Math.floor((this.clock()+this.offset()-Date.parse(row.endsAtUtc))/1000)) : row.overtimeSeconds ?? 0;
  });
  overtimeLabel():string {
    const n=this.overtimeSeconds();
    return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,"0")).join(":");
  }
  beginLifecycle(action:"complete"|"cancel"):void {
    this.lifecycleReason.set("");this.lifecycleAction.set(action);
  }
  async submitLifecycle():Promise<void>{
    const row=this.detail(), action=this.lifecycleAction(), reason=this.lifecycleReason().trim(), key=this.contextKey();
    if(!row?.canEndLifecycle || !action || !reason || reason.length>1000 || this.running() || this.saving() ||
      (action==="complete" ? row.session.status!=="inprogress" : !["planned","inprogress"].includes(row.session.status)))return;
    if(!await this.confirmAssessmentChange() || key!==this.contextKey())return;
    await this.mutate(async()=>{if(action==="complete")await this.delivery.complete(row.session.id,reason);else await this.delivery.cancel(row.session.id,reason);return this.api.get(row.session.id);},()=>{this.lifecycleAction.set(null);this.lifecycleReason.set("");});
  }
  async releaseParticipant(id:string):Promise<void>{
    const d=this.detail(), key=this.contextKey();
    if(!d?.canEndLifecycle || !["planned","inprogress"].includes(d.session.status) || d.learners.length<=1 ||
      !d.learners.some(x=>x.id===id) || d.performances.some(p=>!p.enrollmentId || p.enrollmentId===id))return;
    if(!await this.confirmAssessmentChange() || key!==this.contextKey() ||
      !await this.confirmation.ask({message:"execution.releaseConfirm",tone:"warning",subject:d.learners.find(x=>x.id===id)?.name}) || key!==this.contextKey())return;
    await this.mutate(async()=>{await this.delivery.releaseParticipant(d.session.id,id);return this.api.get(d.session.id);},()=>{if(this.enrollment()===id)this.enrollment.set("");});
  }
  canRelease(id:string):boolean {
    const d=this.detail();
    return !!d?.canEndLifecycle && ["planned","inprogress"].includes(d.session.status) && d.learners.length>1 &&
      !d.performances.some(p=>!p.enrollmentId || p.enrollmentId===id);
  }
  async changeStatusFilter(status:string, control:HTMLSelectElement):Promise<void>{
    control.value=this.drivingStatus();
    if(!["active","all","planned","inprogress","completed","cancelled"].includes(status)||this.saving())return;
    const selected=this.sessions().find(x=>x.id===this.selectedId());
    if(status!=="all" && selected && (status==="active" ? !(selected.status==="inprogress" || selected.status==="planned" && !sessionStartBlocker(selected.startsAtUtc,selected.endsAtUtc,this.clock()+this.offset())) : selected.status!==status)){
      if(!await this.confirmAssessmentChange())return;
      ++this.detailGeneration;this.resetDraft();this.selectedId.set("");this.detail.set(null);
      this.loading.set(false);this.error.set(false);this.stale.set(false);this.actionError.set(false);
    }
    this.drivingStatus.set(status);
  }
  readonly startWindowBlocker=computed(()=>{
    const row=this.detail()?.session;
    return row?sessionStartBlocker(row.startsAtUtc,row.endsAtUtc,this.clock()+this.offset()):"";
  });
  readonly clock = signal(Date.now());
  private readonly offset = signal(0);
  private listGeneration = 0;
  private detailGeneration = 0;
  private destroyed = false;
  private scope = "";
  private draftSessionId = "";
  private startRequestId = "";
  private assessmentRequestId = "";

  constructor() {
    void this.realtime.start().catch(()=>undefined);
    effect(()=>{
      const actor = this.session.session();
      const scope = JSON.stringify([actor?.userId,actor?.organizationId,actor?.permissions,this.workspace.selection(),this.cohorts().map(c=>c.apiId),this.enabled(),this.drivingOnly(),this.workspace.remoteWorkspaceLoaded(),this.requestedCohortId(),this.requestedSessionId()]);
      if (scope===this.scope) return;
      this.scope=scope;
      untracked(()=>{
        ++this.listGeneration; ++this.detailGeneration;
        this.clearAssessment(true);
        this.activeCohort.set(""); if(this.drivingOnly())this.cohortSelected.emit(""); this.selectedId.set(""); this.choices.set([]);this.detail.set(null);
        this.loading.set(false);this.error.set(false);this.stale.set(false);this.actionError.set(false);this.resetDraft();this.showDrivingCreation.set(false);++this.driveRosterGeneration;this.driveLearners.set([]);this.driveParticipants.set([]);this.driveTitle.set("");this.driveTrainer.set("");
        if (!this.enabled() || !this.workspace.remoteWorkspaceLoaded()) return;
        const requested = this.cohorts().find(c=>c.apiId===this.requestedCohortId());
        const preferred = requested?.apiId ?? this.workspace.cohort()?.apiId;
        const first = this.cohorts().find(c=>c.apiId===preferred)?.apiId ?? (this.cohorts().length===1 ? this.cohorts()[0].apiId : "");
        if (first) void this.chooseCohort(first,requested ? this.requestedSessionId() : "");
      });
    });
    effect(()=>{
      const event=this.realtime.lastEvent();
      if (!event || !/^pedagora\.training\.session\./.test(event.typeKey)) return;
      untracked(()=>{ if(!this.saving() && this.activeCohort()) void this.refresh(); });
    });
    const timer=setInterval(()=>{this.clock.set(Date.now());if(this.showDrivingCreation()&&!this.driveTimeTouched&&!this.saving()){const times=currentSessionDefaults();this.driveDate.set(times.date);this.driveStart.set(times.start);if(!this.driveEndTouched)this.driveEnd.set(times.end);}},1000);
    // Fallback when another tab/trainer's realtime message is delayed or unavailable.
    const poll=setInterval(()=>{if(!this.saving() && this.activeCohort()) void this.refresh();},10000);
    inject(DestroyRef).onDestroy(()=>{this.destroyed=true;++this.detailGeneration;++this.listGeneration;clearInterval(timer);clearInterval(poll);});
  }

  private contextKey(): string {
    return JSON.stringify([this.scope,this.session.session()?.userId,this.session.session()?.organizationId,this.activeCohort(),this.selectedId(),this.workspace.selection(),this.enabled()]);
  }
  private resetDraft(session?:ExecutionSessionChoice): void {
    this.clearReservations();
    this.lifecycleAction.set(null);this.lifecycleReason.set("");
    this.draftSessionId=session?.id ?? "";
    this.kind.set(session?.type==="driving" || this.drivingOnly() ? "driving" :
      session?.type==="presentation" ? "presentation" : session?.type==="evaluation" ? "practice" : "lecture");
    this.enrollment.set("");this.theme.set(session?.title ?? "");
    this.topic.set("");this.competencies.set([]);this.observation.set("");this.clearAssessment(true);this.startRequestId="";
  }
  async chooseCohort(id:string, preferredSession=""): Promise<void> {
    if (this.destroyed || !this.enabled() || !this.cohorts().some(c=>c.apiId===id)) return;
    this.activeCohort.set(id);if(this.drivingOnly())this.cohortSelected.emit(id);this.showDrivingCreation.set(false);++this.driveRosterGeneration;this.driveLearners.set([]);this.driveParticipants.set([]);this.driveTitle.set("");this.driveTrainer.set("");this.selectedId.set("");this.detail.set(null);this.choices.set([]);this.drivingStatus.set("active");
    ++this.detailGeneration;this.resetDraft();this.error.set(false);this.stale.set(false);this.loading.set(true);
    const sequence=++this.listGeneration, scope=this.scope;
    try {
      const rows=await this.api.list(id);
      if (this.destroyed || sequence!==this.listGeneration || scope!==this.scope || id!==this.activeCohort() || !this.cohorts().some(c=>c.apiId===id)) return;
      this.choices.set(rows.filter(x=>x.cohortId===id));
      if (preferredSession && this.sessions().some(x=>x.id===preferredSession)) {
        const preferred=this.sessions().find(x=>x.id===preferredSession)!;
        if(!this.displayedSessions().some(x=>x.id===preferredSession))this.drivingStatus.set(preferred.status);
        await this.selectSession(preferredSession);
      }
    } catch { if(sequence===this.listGeneration && scope===this.scope) this.error.set(true); }
    finally {if(sequence===this.listGeneration) this.loading.set(false);}
  }
  async openSession(sessionId:string,cohortId:string): Promise<void> {
    if (!this.enabled() || this.saving() || !await this.confirmAssessmentChange()) return;
    void this.chooseCohort(cohortId,sessionId);
    this.host.nativeElement.scrollIntoView({block:"start",behavior:"smooth"});
  }
  async selectSession(id:string): Promise<void> {
    if (this.saving() || !this.sessions().some(x=>x.id===id)) return;
    this.selectedId.set(id);this.detail.set(null);this.resetDraft();this.error.set(false);this.stale.set(false);this.actionError.set(false);
    await this.loadDetail(true);
  }
  async refresh(): Promise<void> {
    const id=this.activeCohort(); if(!id || this.saving() || this.loading() || !this.enabled() || this.destroyed) return;
    const generation=++this.listGeneration,scope=this.scope;
    try {
      const rows=await this.api.list(id);
      if(generation!==this.listGeneration || scope!==this.scope || this.destroyed || id!==this.activeCohort() || !this.cohorts().some(c=>c.apiId===id))return;
      this.choices.set(rows.filter(x=>x.cohortId===id));this.error.set(false);
      if(this.selectedId() && !this.sessions().some(x=>x.id===this.selectedId())){
        ++this.detailGeneration;this.selectedId.set("");this.detail.set(null);this.resetDraft();
      }
      if(this.selectedId())await this.loadDetail(false);
    } catch {if(generation===this.listGeneration && scope===this.scope){this.error.set(true);this.stale.set(true);this.detail.set(null);}}
  }
  private accept(row:SessionExecution): void {
    const initial = this.draftSessionId !== row.session.id;
    this.offset.set(Date.parse(row.serverNowUtc)-Date.now());this.clock.set(Date.now());this.detail.set(row);this.stale.set(false);
    if(initial)this.resetDraft(row.session);
    if(row.session.type==="driving")this.kind.set("driving");
    this.choices.update(rows=>rows.map(x=>x.id===row.session.id?row.session:x));
    if(this.drivingStatus()==="active" && (row.session.status==="completed" || row.session.status==="cancelled"))
      this.drivingStatus.set(row.session.status);
    else if(this.drivingStatus()!=="all"&&this.drivingStatus()!=="active"&&this.drivingStatus()!==row.session.status)this.drivingStatus.set(row.session.status);
  }
  private async loadDetail(showLoading:boolean): Promise<void> {
    const id=this.selectedId(); if(!id)return;
    const generation=++this.detailGeneration,key=this.contextKey();if(showLoading)this.loading.set(true);
    try {
      const row=await this.api.get(id);
      if(generation!==this.detailGeneration || key!==this.contextKey() || this.destroyed || this.saving())return;
      if(row.session.cohortId!==this.activeCohort() || row.session.id!==id)return;
      this.accept(row);this.error.set(false);
    } catch {if(generation===this.detailGeneration && key===this.contextKey()){this.detail.set(null);this.error.set(true);this.stale.set(true);}}
    finally{if(generation===this.detailGeneration && showLoading)this.loading.set(false);}
  }
  chooseTopic(id:string):void {this.topic.set(id);if(!this.theme().trim() || this.theme()===this.detail()?.session.title){const topic=this.detail()?.topics.find(t=>t.id===id);if(topic)this.theme.set(topic.title);}this.startRequestId="";}
  updateKind(value:PerformanceKind):void{this.kind.set(value);this.enrollment.set("");this.topic.set("");this.competencies.set([]);this.startRequestId="";}
  toggleCompetency(id:string,checked:boolean):void{this.competencies.update(rows=>checked?[...new Set([...rows,id])]:rows.filter(x=>x!==id));this.startRequestId="";}
  readonly beginBlocker=computed(()=> {
    const data=this.detail();
    if(!data?.canManage || !["planned","inprogress"].includes(data.session.status) || this.running())return "execution.startUnavailable";
    if(this.startWindowBlocker())return this.startWindowBlocker();
    if(!this.theme().trim())return "execution.themeRequired";
    if(this.kind()!=="lecture"){
      if(!data.learners.length)return "execution.noLearners";
      if(!data.learners.some(learner=>learner.id===this.enrollment()))return "execution.learnerRequired";
      if(!this.competencies().length)return "execution.competencyRequired";
    }
    if(this.competencies().length>30 || this.competencies().some(id=>!data.competencies.some(c=>c.id===id)))
      return "execution.invalidCompetencies";
    return "";
  });
  readonly canBegin=computed(()=>!this.beginBlocker());
  async begin():Promise<void>{
    if(!this.canBegin() || !await this.confirmAssessmentChange() || !this.canBegin())return;
    if(!this.startRequestId)this.startRequestId=crypto.randomUUID();
    await this.mutate(()=>this.api.begin(this.selectedId(),{performanceId:this.startRequestId,enrollmentId:this.kind()==="lecture"?null:this.enrollment(),
      kind:this.kind(),theme:this.theme().trim(),topicId:this.topic()||null,competencyIds:this.competencies()}),()=>this.resetDraft(this.detail()?.session));
  }
  async end(row:SessionPerformance):Promise<void>{
    if(!this.detail()?.canStop || row.endedAtUtc || this.running()?.id!==row.id)return;
    await this.mutate(()=>this.api.end(this.selectedId(),row.id,this.observation()),()=>this.observation.set(""));
  }
  async openAssessment(row:SessionPerformance):Promise<void>{
    if(!this.detail()?.canEvaluate || !row.endedAtUtc || !row.enrollmentId || !row.competencies.length ||
       this.assessmentPerformance()===row.id || !this.detail()?.performances.some(p=>p.id===row.id))return;
    if(!await this.confirmAssessmentChange() || !this.detail()?.canEvaluate ||
       !this.detail()?.performances.some(p=>p.id===row.id))return;
    this.clearAssessment(true);
    this.assessmentPerformance.set(row.id);this.assessmentCompetency.set(row.competencies[0].id);
  }
  async assess(row:SessionPerformance):Promise<void>{
    if(!this.detail()?.canEvaluate || this.assessmentPerformance()!==row.id || !row.competencies.some(c=>c.id===this.assessmentCompetency()))return;
    if(!this.assessmentRequestId)this.assessmentRequestId=crypto.randomUUID();
    await this.mutate(()=>this.api.assess(this.selectedId(),row.id,{assessmentId:this.assessmentRequestId,
      competencyId:this.assessmentCompetency(),level:this.assessmentLevel(),comment:this.assessmentComment(),
      ...(row.kind==="driving" ? {positive:this.assessmentPositive(),difficulty:this.assessmentDifficulty(),nextGoal:this.assessmentNextGoal()} : {})}),()=>{
      this.clearAssessment();
      if(row.kind==="driving" && row.enrollmentId)this.drivingAssessmentSaved.emit(row.enrollmentId);
    });
  }
  private async mutate(action:()=>Promise<SessionExecution>,done:()=>void):Promise<void>{
    if(this.saving()||this.stale()||!this.selectedId())return;
    const key=this.contextKey();++this.detailGeneration;++this.listGeneration;this.saving.set(true);this.error.set(false);this.actionError.set(false);this.clearReservations();
    try{
      const row=await action();
      if(key===this.contextKey()&&!this.destroyed&&row.session.id===this.selectedId()&&row.session.cohortId===this.activeCohort()){this.accept(row);done();}
    }catch(error){if(key===this.contextKey()){this.error.set(true);this.stale.set(true);this.actionErrorKey.set(sessionErrorKey(error,"execution.actionError"));this.rememberReservations(error);this.actionError.set(true);}}
    finally{this.saving.set(false);if(this.stale()&&key===this.contextKey()&&!this.destroyed)void this.loadDetail(false);}
  }
  elapsed(row:SessionPerformance):string{
    const end=row.endedAtUtc?Date.parse(row.endedAtUtc):this.clock()+this.offset();
    const seconds=Math.max(0,Math.min(row.endedAtUtc ? Number.MAX_SAFE_INTEGER : 10800,Math.floor((end-Date.parse(row.startedAtUtc))/1000)));
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(x=>String(x).padStart(2,"0")).join(":");
  }
  competencyLabel(row:SessionPerformance,id:string):string{return row.competencies.find(x=>x.id===id)?.title??id;}
  canAttendance():boolean{return this.access.can("attendance.view");}
}
