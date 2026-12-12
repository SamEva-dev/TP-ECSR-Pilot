import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, DestroyRef } from '@angular/core';
import { Subscription, timeout } from "rxjs";
import { HttpErrorResponse } from '@angular/common/http';
import type { PedagoraApiError } from '../../core/http/api-error.interceptor';
import { ReportingApiService } from '../../core/reporting/reporting-api.service';
import { AuditEntry, PagedAudit } from '../../core/reporting/reporting.models';
import { WorkspaceContextService } from '../../core/workspace/workspace-context.service';
import { SessionService } from '../../core/session/session.service';
import { RealtimeService } from '../../core/realtime/realtime.service';
import { TranslateService } from '../../core/i18n/translate.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { AUDIT_CATEGORIES, auditDateRange, auditActor, auditValue } from './audit-presentation';

@Component({selector:'app-audit-journal', imports:[TranslatePipe], templateUrl:'./audit-journal.component.html', changeDetection:ChangeDetectionStrategy.OnPush})
export class AuditJournalComponent {
  private readonly api = inject(ReportingApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly realtime = inject(RealtimeService);
  private readonly i18n = inject(TranslateService);
  readonly changesOnly = input(false);
  readonly categories = AUDIT_CATEGORIES;
  readonly org = computed(() => this.workspace.organization()?.apiId ?? '');
  readonly identity = computed(() => { const s = this.session.session(); return s ? `${s.userId}:${s.organizationId}` : ''; });
  readonly allowed = computed(() => { const s = this.session.session(); const p = (s?.permissions ?? []).map(x=>x.toLowerCase()); return !!s && !!this.org() && this.workspace.remoteWorkspaceLoaded() && (p.includes('pedagora.audit.view') || p.includes('audit.view')) && p.includes('pedagora.scope.organization'); });
  readonly canExport = computed(()=>{const p=(this.session.session()?.permissions??[]).map(x=>x.toLowerCase());return this.allowed() && (p.includes('pedagora.reports.export') || p.includes('reports.export'));});
  readonly exporting = signal(false); readonly exportError = signal(''); private exportSubscription?:Subscription; private exportRevision=0;
  readonly search = signal(''); readonly actionFilter = signal(''); readonly category = signal(''); readonly from = signal(''); readonly to = signal(''); readonly userId = signal('');
  readonly filters = signal<{search:string;category:string;action:string;from?:string;to?:string;userId:string}>({search:'',category:'',action:'',userId:''});
  readonly page = signal(1); readonly pageSize = 20;
  readonly result = signal<PagedAudit | null>(null);
  readonly busy = signal(false); readonly error = signal(''); readonly filterError = signal(false);
  readonly expanded = signal<string[]>([]); private readonly refreshRevision = signal(0);
  readonly pages = computed(()=>Math.max(1,Math.ceil((this.result()?.total ?? 0)/this.pageSize)));
  readonly visibleResult = computed(()=>this.allowed() && this.identity() === this.loadedIdentity() && this.org() === this.loadedOrg() ? this.result() : null);
  private lastQuery = "";
  readonly actions = computed(() => Object.keys((this.i18n.dictionary() as unknown as { audit?: { actions?: Record<string,string> } }).audit?.actions ?? {}).filter(x=>x!=="other").sort((x,y)=>this.actionLabel(x).localeCompare(this.actionLabel(y),this.i18n.locale())));
  private readonly loadedIdentity = signal(''); private readonly loadedOrg = signal('');
  constructor(){
    effect(onCleanup=>{
      const org=this.org(), identity=this.identity(), allowed=this.allowed(), changesOnly=this.changesOnly(), page=this.page(), filters=this.filters(); this.refreshRevision();
      const key=JSON.stringify([org,identity,allowed,changesOnly,page,filters]);
      if(key!==this.lastQuery){this.lastQuery=key;this.result.set(null);this.expanded.set([]);}
      this.error.set(''); this.busy.set(false);
      if(!allowed || !identity) return;
      this.busy.set(true);
      const sub=untracked(()=>this.api.audit({organizationId:org,changesOnly,page,pageSize:this.pageSize,...filters}).subscribe({
        next: value=>{ if(this.identity()!==identity || this.org()!==org || !this.allowed() || this.page()!==page || this.filters()!==filters || this.changesOnly()!==changesOnly) return; this.loadedIdentity.set(identity); this.loadedOrg.set(org); this.result.set(value); this.busy.set(false); if(page>1 && value.items.length===0) this.page.set(Math.max(1,Math.ceil(value.total/this.pageSize))); },
        error: (e:unknown)=>{ if(this.identity()!==identity || this.org()!==org || !this.allowed() || this.page()!==page || this.filters()!==filters || this.changesOnly()!==changesOnly) return; this.result.set(null); this.busy.set(false); this.error.set(e instanceof HttpErrorResponse && e.status===403 ? 'audit.ui.forbidden':'audit.ui.error'); }
      })); onCleanup(()=>sub.unsubscribe());
    });
    effect(onCleanup=>{ const identity=this.identity(),org=this.org(); if(!identity || !org || !this.allowed()) return; const timer=setInterval(()=>{if(!this.busy()) this.refresh();},30000); onCleanup(()=>clearInterval(timer)); });
    effect(onCleanup=>{const event=this.realtime.lastEvent(); const connected=this.realtime.connected(); if(!connected || !this.allowed()) return; if(event && !event.typeKey.startsWith('pedagora.')) return; const timer=setTimeout(()=>this.refresh(),800); onCleanup(()=>clearTimeout(timer));});
    effect(()=>{this.identity(); this.org(); untracked(()=>this.reset());});
    effect(()=>{this.identity();this.org();this.canExport();this.changesOnly();this.filters();this.i18n.locale();untracked(()=>this.cancelExport());});
    inject(DestroyRef).onDestroy(()=>this.cancelExport());
  }
  text(e:Event){return (e.target as HTMLInputElement).value;}
  apply(){const dates=auditDateRange(this.from(),this.to()); if(!dates){this.filterError.set(true);return;} this.filterError.set(false);this.page.set(1);this.filters.set({search:this.search().trim().slice(0,120),category:this.category(),action:this.actionFilter(),userId:this.userId(),...dates});}
  reset(){this.search.set('');this.category.set('');this.actionFilter.set('');this.from.set('');this.to.set('');this.userId.set('');this.apply();}
  refresh(){this.refreshRevision.update(n=>n+1);}
  private cancelExport(){this.exportRevision++;this.exportSubscription?.unsubscribe();this.exportSubscription=undefined;this.exporting.set(false);this.exportError.set('');}
  exportAll(format:'csv'|'pdf'){
    if(!this.canExport() || this.exporting() || this.busy() || !this.visibleResult()?.total)return;
    const identity=this.identity(),org=this.org(),filters=this.filters(),changesOnly=this.changesOnly(),language=this.i18n.locale(),revision=++this.exportRevision;
    const current=()=>revision===this.exportRevision && this.canExport() && this.identity()===identity && this.org()===org && this.filters()===filters && this.changesOnly()===changesOnly && this.i18n.locale()===language;
    this.exportError.set('');this.exporting.set(true);
    this.exportSubscription=this.api.exportAudit({organizationId:org,changesOnly,...filters},format,language).pipe(timeout(120000)).subscribe({
      next: blob=>{if(!current())return;this.exporting.set(false);const expected=format==='pdf'?'application/pdf':'text/csv';if(!blob.size || !blob.type.toLowerCase().startsWith(expected)){this.exportError.set('audit.ui.exportError');return;}
        const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`audit-${changesOnly?'changes':'activity'}-${new Date().toISOString().slice(0,10)}.${format}`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);},
      error: async(e:unknown)=>{if(!current())return;let key='audit.ui.exportError';
        const normalized=e && typeof e==='object' ? e as Partial<PedagoraApiError> : undefined;
        const response=e instanceof HttpErrorResponse ? e : normalized?.original;
        const status=response?.status ?? normalized?.status;
        if(status===403)key='audit.ui.forbidden';else if(status===400){
          if(normalized?.code==='AUDIT_EXPORT_LIMIT')key='audit.ui.exportLimit';
          else if(response?.error instanceof Blob){try{const body=JSON.parse(await response.error.text());if(body.errorKey==='AUDIT_EXPORT_LIMIT' || body.code==='AUDIT_EXPORT_LIMIT' || body.error==='AUDIT_EXPORT_LIMIT')key='audit.ui.exportLimit';}catch{ /* generic error */ }}
        }
        if(current()){this.exporting.set(false);this.exportError.set(key);}}
    });
  }
  navigate(delta:number){this.page.update(p=>Math.max(1,Math.min(this.pages(),p+delta)));}
  toggle(id:string){this.expanded.update(ids=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]);}
  filterAuthor(id:string){this.userId.set(id);this.apply();}
  label(key:string, fallback='audit.ui.unknown'){const value=this.i18n.instant(key);return value===key?this.i18n.instant(fallback):value;}
  actionLabel(code:string){return this.label('audit.actions.'+code,'audit.actions.other');}
  action(row:AuditEntry){return this.label(row.actionKey ?? `audit.actions.${row.action}`,'audit.actions.other');}
  actor(row:AuditEntry){return auditActor(row.userDisplayName) ?? this.i18n.instant('audit.ui.unknownAuthor');}
  role(role:string){const code=(role.split('.').pop() ?? '').replaceAll('_','').toLowerCase();return this.label('audit.roles.'+code,'audit.ui.unknownRole');}
  date(value:string){const d=new Date(value);return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat(this.i18n.locale(),{dateStyle:'short',timeStyle:'short'}).format(d);}
  value(field:string,value:string|null){return auditValue(field,value,this.i18n.locale(),key=>this.label(key,'audit.ui.unknownValue'));}
  subjects(row:AuditEntry){return [...new Set((row.changes??[]).map(c=>c.subjectId))];}
  subjectLabel(row:AuditEntry,subject:string){return row.changes?.find(c=>c.subjectId===subject && c.subjectLabel)?.subjectLabel ?? null;}
  fields(row:AuditEntry,subject:string){return (row.changes??[]).filter(c=>c.subjectId===subject);}
}
