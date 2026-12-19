import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from "@angular/core";
import { DatePipe } from "@angular/common";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { SessionExecutionApiService, type LearnerPerformanceHistory, type SessionPerformance } from "../../core/training-delivery/session-execution-api.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { SessionService } from "../../core/session/session.service";
import { filterPerformanceHistory } from "./performance-history-filter";
import { RealtimeService } from "../../core/realtime/realtime.service";

@Component({
  selector:"app-learner-performance-history", imports:[TranslatePipe,DatePipe],
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`
  <article class="mt-4 rounded-[17px] border bg-white p-5 shadow-sm">
    <div class="flex items-center justify-between gap-2"><h2 class="font-bold">{{ "execution.learnerHistory" | t }}</h2>
      <button type="button" class="rounded border px-3 py-2 text-sm" [disabled]="loading()" (click)="reload()">{{ "execution.refresh" | t }}</button></div>
    @if (loading()) { <p class="mt-3 text-sm text-slate-600" role="status">{{ "execution.loading" | t }}</p> }
    @if (error()) { <p role="alert" class="mt-3 rounded bg-amber-50 p-3 text-sm">{{ "execution.error" | t }}</p> }
    @if (!error()) {
      <div class="mt-3 grid gap-2 sm:grid-cols-2">
        <label class="text-sm">{{ "execution.historySearch" | t }}
          <input type="search" class="mt-1 w-full rounded-lg border px-3 py-2" [value]="query()" (input)="query.set($any($event.target).value)" [placeholder]="'execution.historySearchPlaceholder' | t">
        </label>
        <label class="text-sm">{{ "execution.historyType" | t }}
          <select class="mt-1 w-full rounded-lg border px-3 py-2" [value]="kind()" (change)="kind.set($any($event.target).value)">
            <option value="">{{ "execution.historyAll" | t }}</option>
            @for (k of ["lecture","presentation","practice","driving"]; track k) { <option [value]="k">{{ ("execution.kind."+k) | t }}</option> }
          </select>
        </label>
        <label class="text-sm">{{ "execution.historyState" | t }}
          <select class="mt-1 w-full rounded-lg border px-3 py-2" [value]="state()" (change)="state.set($any($event.target).value)">
            <option value="">{{ "execution.historyAll" | t }}</option>
            <option value="running">{{ "execution.running" | t }}</option>
            <option value="stopped">{{ "execution.performanceStopped" | t }}</option>
          </select>
        </label>
        <label class="text-sm">{{ "execution.historySort" | t }}
          <select class="mt-1 w-full rounded-lg border px-3 py-2" [value]="sort()" (change)="sort.set($any($event.target).value)">
            @for (order of ["recent","oldest","duration"]; track order) { <option [value]="order">{{ ("execution.historyOrder."+order) | t }}</option> }
          </select>
        </label>
      </div>
    }
    @for (row of visibleRows(); track row.performance.id) {
      <div class="mt-3 rounded-xl border p-3">
        <div class="flex flex-wrap justify-between gap-2"><div><p class="font-bold">{{ row.session.title }} — {{ row.performance.theme }}</p>
          <p class="text-sm text-slate-600">{{ row.performance.startedAtUtc | date:"short" }} · {{ ("execution.kind."+row.performance.kind) | t }} · {{ row.performance.startedByName }}</p>
          @if (row.performance.endedAtUtc) { <p class="text-xs text-slate-600">{{ "execution.endedBy" | t }} {{ row.performance.endedAutomatically ? ("execution.autoEnded" | t) : (row.performance.endedByName || ("execution.unknownActor" | t)) }}</p> }
          @if (row.performance.topicTitle) { <p class="text-sm">{{ row.performance.topicTitle }}</p> }
        </div><span class="rounded bg-slate-100 px-2 py-1 text-sm font-bold tabular-nums">{{ row.performance.endedAtUtc ? duration(row.performance) : ("execution.running" | t) }}</span></div>
        @for (c of row.performance.competencies; track c.id) {
          <span class="mr-1 mt-2 inline-block rounded bg-blue-50 px-2 py-1 text-xs">{{ c.code }} — {{ c.title }}</span>
        }
        @if (row.performance.observation) { <p class="mt-2 whitespace-pre-wrap text-sm">{{ row.performance.observation }}</p> }
        @for (a of row.performance.assessments; track a.id) {
          <div class="mt-2 rounded border bg-slate-50 p-2 text-sm">
            <strong>{{ competencyLabel(row.performance,a.competencyId) }} — {{ ("skills.level."+a.level) | t }}</strong>
            <p class="text-xs text-slate-600">{{ a.evaluatorName }} · {{ a.evaluatedAtUtc | date:"short" }}</p>
            @if (a.comment) { <p class="whitespace-pre-wrap">{{ a.comment }}</p> }
          </div>
        }
      </div>
    } @empty { @if (!loading() && !error()) { <p class="mt-3 text-sm text-slate-600">{{ (topicRows().length ? "execution.historyNoMatch" : "execution.emptyHistory") | t }}</p> } }
  </article>`,
})
export class LearnerPerformanceHistoryComponent {
  readonly enrollmentId=input.required<string>();
  readonly topicId=input<string>("");
  private readonly api=inject(SessionExecutionApiService);
  private readonly workspace=inject(WorkspaceContextService);
  private readonly session=inject(SessionService);
  private readonly realtime=inject(RealtimeService);
  readonly rows=signal<LearnerPerformanceHistory[]>([]);
  readonly query=signal("");
  readonly kind=signal("");
  readonly state=signal("");
  readonly sort=signal("recent");
  readonly topicRows=computed(()=>this.topicId() ? this.rows().filter(row=>row.performance.topicId===this.topicId()) : this.rows());
  readonly visibleRows=computed(()=>filterPerformanceHistory(this.topicRows(),this.query(),this.kind(),this.state(),this.sort()));
  readonly loading=signal(false);
  readonly error=signal(false);
  private generation=0;
  private scope="";
  private destroyed=false;
  constructor(){
    effect(()=>{
      const key=this.key();
      if(key===this.scope)return;
      this.scope=key; ++this.generation; this.rows.set([]);this.error.set(false);
      untracked(()=>void this.reload());
    });
    effect(()=>{
      const event=this.realtime.lastEvent();
      if(event && /^pedagora\.training\.session\./.test(event.typeKey))untracked(()=>void this.reload(false));
    });
    const timer=setInterval(()=>void this.reload(false),10000);
    inject(DestroyRef).onDestroy(()=>{this.destroyed=true;++this.generation;clearInterval(timer);});
  }
  private key():string{return JSON.stringify([this.enrollmentId(),this.session.session()?.userId,this.session.session()?.organizationId,this.workspace.selection()]);}
  async reload(showLoading=true):Promise<void>{
    const id=this.enrollmentId(), key=this.key(),gen=++this.generation;
    if(!id||this.destroyed){this.rows.set([]);this.loading.set(false);return;}
    if(showLoading)this.loading.set(true);
    try{
      const data=await this.api.history(id);
      if(gen===this.generation&&key===this.key()&&!this.destroyed){this.rows.set(data.filter(x=>x.performance.enrollmentId===id));this.error.set(false);}
    }catch{if(gen===this.generation&&key===this.key()){this.rows.set([]);this.error.set(true);}}
    finally{if(gen===this.generation)this.loading.set(false);}
  }
  duration(p:SessionPerformance):string{
    const seconds=Math.max(0,Math.floor((Date.parse(p.endedAtUtc??p.startedAtUtc)-Date.parse(p.startedAtUtc))/1000));
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(x=>String(x).padStart(2,"0")).join(":");
  }
  competencyLabel(p:SessionPerformance,id:string):string{return p.competencies.find(x=>x.id===id)?.title??id;}
}
