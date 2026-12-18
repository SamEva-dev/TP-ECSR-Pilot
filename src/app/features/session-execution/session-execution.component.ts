import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked } from "@angular/core";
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
  selector:"app-session-execution", imports:[FormsModule,RouterLink,TranslatePipe],
  templateUrl:"./session-execution.component.html", changeDetection:ChangeDetectionStrategy.OnPush,
})
export class SessionExecutionComponent {
  readonly drivingOnly = input(false);
  private readonly access = inject(AccessPolicyService);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly api = inject(SessionExecutionApiService);
  private readonly delivery = inject(TrainingDeliveryApiService);
  private readonly sessionStore = inject(TrainingSessionApiStoreService);
  readonly drivingTrainers = this.sessionStore.trainers;
  readonly canCreateDriving = computed(()=>this.drivingOnly() && this.access.can("sessions.manage") &&
    (this.session.session()?.permissions ?? []).some(p=>["driving.manage","pedagora.driving.manage"].includes(p.toLowerCase())));
  readonly showDrivingCreation=signal(false);
  readonly driveTitle=signal("");
  readonly driveDate=signal("");
  readonly driveStart=signal("08:00");
  readonly driveEnd=signal("10:00");
  readonly driveTrainer=signal("");
  async createDriving():Promise<void>{
    const c=this.cohorts().find(x=>x.apiId===this.activeCohort());
    const trainer=this.drivingTrainers().find(x=>x.id===this.driveTrainer());
    if(!this.canCreateDriving()||this.saving()||!c||!trainer||!this.driveTitle().trim()||!this.driveDate()||
       !this.driveStart()||!this.driveEnd()||this.driveEnd()<=this.driveStart())return;
    const key=this.contextKey();this.saving.set(true);this.actionError.set(false);
    try{
      const created=await this.sessionStore.create({cohortId:c.id,date:this.driveDate(),startTime:this.driveStart(),endTime:this.driveEnd(),
        type:"driving",modality:"practical",title:this.driveTitle().trim(),trainerAuthGateUserId:trainer.id,
        trainerDisplayName:trainer.name,location:"",objective:"",supports:"",comments:""},"/conduite");
      if(key===this.contextKey()&&!this.destroyed){
        if(!created){this.actionError.set(true);return;}
        this.showDrivingCreation.set(false);this.driveTitle.set("");
        this.saving.set(false);await this.chooseCohort(c.apiId,created.id);
      }
    } finally {this.saving.set(false);}
  }
  private readonly realtime = inject(RealtimeService);
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly enabled = computed(() => this.access.can("sessions.view") &&
    (this.access.can("sessions.manage") || this.access.hasAnyRole("student")));
  readonly cohorts = computed(() => this.workspace.contextCohorts().filter(c=>!!c.apiId));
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
      const scope = JSON.stringify([actor?.userId,actor?.organizationId,this.workspace.selection(),this.cohorts().map(c=>c.apiId),this.enabled(),this.drivingOnly(),this.workspace.remoteWorkspaceLoaded()]);
      if (scope===this.scope) return;
      this.scope=scope;
      untracked(()=>{
        ++this.listGeneration; ++this.detailGeneration;
        this.activeCohort.set(""); this.selectedId.set(""); this.choices.set([]);this.detail.set(null);
        this.loading.set(false);this.error.set(false);this.stale.set(false);this.actionError.set(false);this.resetDraft();this.showDrivingCreation.set(false);this.driveTitle.set("");this.driveTrainer.set("");
        if (!this.enabled() || !this.workspace.remoteWorkspaceLoaded()) return;
        const preferred = this.workspace.cohort()?.apiId;
        const first = this.cohorts().find(c=>c.apiId===preferred)?.apiId ?? (this.cohorts().length===1 ? this.cohorts()[0].apiId : "");
        if (first) void this.chooseCohort(first);
      });
    });
    effect(()=>{
      const event=this.realtime.lastEvent();
      if (!event || !/^pedagora\.training\.session\./.test(event.typeKey)) return;
      untracked(()=>{ if(!this.saving() && this.activeCohort()) void this.refresh(); });
    });
    const timer=setInterval(()=>this.clock.set(Date.now()),1000);
    // Fallback when another tab/trainer's realtime message is delayed or unavailable.
    const poll=setInterval(()=>{if(!this.saving() && this.activeCohort()) void this.refresh();},10000);
    inject(DestroyRef).onDestroy(()=>{this.destroyed=true;++this.detailGeneration;++this.listGeneration;clearInterval(timer);clearInterval(poll);});
  }

  private contextKey(): string {
    return JSON.stringify([this.scope,this.session.session()?.userId,this.session.session()?.organizationId,this.activeCohort(),this.selectedId(),this.workspace.selection(),this.enabled()]);
  }
  private resetDraft(session?:ExecutionSessionChoice): void {
    this.draftSessionId=session?.id ?? "";
    this.kind.set(session?.type==="driving" || this.drivingOnly() ? "driving" :
      session?.type==="presentation" ? "presentation" : session?.type==="evaluation" ? "practice" : "lecture");
    this.enrollment.set("");this.theme.set(session?.title ?? "");
    this.topic.set("");this.competencies.set([]);this.observation.set("");this.assessmentPerformance.set("");
    this.assessmentCompetency.set("");this.assessmentComment.set("");this.startRequestId="";this.assessmentRequestId="";
  }
  async chooseCohort(id:string, preferredSession=""): Promise<void> {
    if (this.destroyed || !this.enabled() || !this.cohorts().some(c=>c.apiId===id)) return;
    this.activeCohort.set(id);this.showDrivingCreation.set(false);this.driveTitle.set("");this.driveTrainer.set("");this.selectedId.set("");this.detail.set(null);this.choices.set([]);
    ++this.detailGeneration;this.resetDraft();this.error.set(false);this.stale.set(false);this.loading.set(true);
    const sequence=++this.listGeneration, scope=this.scope;
    try {
      const rows=await this.api.list(id);
      if (this.destroyed || sequence!==this.listGeneration || scope!==this.scope || id!==this.activeCohort() || !this.cohorts().some(c=>c.apiId===id)) return;
      this.choices.set(rows.filter(x=>x.cohortId===id));
      if (preferredSession && this.sessions().some(x=>x.id===preferredSession)) await this.selectSession(preferredSession);
    } catch { if(sequence===this.listGeneration && scope===this.scope) this.error.set(true); }
    finally {if(sequence===this.listGeneration) this.loading.set(false);}
  }
  openSession(sessionId:string,cohortId:string): void {
    if (!this.enabled() || this.saving()) return;
    void this.chooseCohort(cohortId,sessionId);
    this.host.nativeElement.scrollIntoView({block:"start",behavior:"smooth"});
  }
  async selectSession(id:string): Promise<void> {
    if (this.saving() || !this.sessions().some(x=>x.id===id)) return;
    this.selectedId.set(id);this.detail.set(null);this.resetDraft();this.error.set(false);this.stale.set(false);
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
    if(!data?.canManage || data.session.status!=="inprogress" || this.running())return "execution.startUnavailable";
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
    if(!this.canBegin())return;
    if(!this.startRequestId)this.startRequestId=crypto.randomUUID();
    await this.mutate(()=>this.api.begin(this.selectedId(),{performanceId:this.startRequestId,enrollmentId:this.kind()==="lecture"?null:this.enrollment(),
      kind:this.kind(),theme:this.theme().trim(),topicId:this.topic()||null,competencyIds:this.competencies()}),()=>this.resetDraft(this.detail()?.session));
  }
  async end(row:SessionPerformance):Promise<void>{
    if(!this.detail()?.canStop || row.endedAtUtc || this.running()?.id!==row.id)return;
    await this.mutate(()=>this.api.end(this.selectedId(),row.id,this.observation()),()=>this.observation.set(""));
  }
  openAssessment(row:SessionPerformance):void{
    if(!this.detail()?.canEvaluate || !row.endedAtUtc || !row.enrollmentId || !row.competencies.length)return;
    this.assessmentPerformance.set(row.id);this.assessmentCompetency.set(row.competencies[0].id);
    this.assessmentLevel.set("in_progress");this.assessmentComment.set("");this.assessmentRequestId="";
  }
  async assess(row:SessionPerformance):Promise<void>{
    if(!this.detail()?.canEvaluate || this.assessmentPerformance()!==row.id || !row.competencies.some(c=>c.id===this.assessmentCompetency()))return;
    if(!this.assessmentRequestId)this.assessmentRequestId=crypto.randomUUID();
    await this.mutate(()=>this.api.assess(this.selectedId(),row.id,{assessmentId:this.assessmentRequestId,
      competencyId:this.assessmentCompetency(),level:this.assessmentLevel(),comment:this.assessmentComment()}),()=>{
      this.assessmentPerformance.set("");this.assessmentRequestId="";
    });
  }
  async transition(action:"start"|"complete"):Promise<void>{
    if(!this.detail()?.canManage || (action==="start"?this.detail()?.session.status!=="planned":this.detail()?.session.status!=="inprogress"||!!this.running()))return;
    const id=this.selectedId();
    await this.mutate(async()=>{if(action==="start")await this.delivery.start(id);else await this.delivery.complete(id);return this.api.get(id);},()=>undefined);
  }
  private async mutate(action:()=>Promise<SessionExecution>,done:()=>void):Promise<void>{
    if(this.saving()||this.stale()||!this.selectedId())return;
    const key=this.contextKey();++this.detailGeneration;++this.listGeneration;this.saving.set(true);this.error.set(false);this.actionError.set(false);
    try{
      const row=await action();
      if(key===this.contextKey()&&!this.destroyed&&row.session.id===this.selectedId()&&row.session.cohortId===this.activeCohort()){this.accept(row);done();}
    }catch{if(key===this.contextKey()){this.error.set(true);this.stale.set(true);this.actionError.set(true);}}
    finally{this.saving.set(false);if(this.stale()&&key===this.contextKey()&&!this.destroyed)void this.loadDetail(false);}
  }
  elapsed(row:SessionPerformance):string{
    const end=row.endedAtUtc?Date.parse(row.endedAtUtc):this.clock()+this.offset();
    const seconds=Math.max(0,Math.floor((end-Date.parse(row.startedAtUtc))/1000));
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(x=>String(x).padStart(2,"0")).join(":");
  }
  competencyLabel(row:SessionPerformance,id:string):string{return row.competencies.find(x=>x.id===id)?.title??id;}
  canAttendance():boolean{return this.access.can("attendance.view");}
}
