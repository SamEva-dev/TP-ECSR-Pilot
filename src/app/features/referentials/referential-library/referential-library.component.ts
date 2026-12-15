import { Component, ChangeDetectionStrategy, DestroyRef, output, effect, inject, input, signal, computed, untracked, afterNextRender, Injector, ElementRef, viewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { apiErrorCode } from "../../../core/errors/api-error-code";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { environment } from "../../../environments/environment";

import { LearningApiService } from "../../../core/learning/learning-api.service";
import type { PedagogicalTopicDto } from "../../../core/learning/learning.models";
import { DocumentaryTopicMapComponent } from "../../../shared/documentary/documentary-topic-map.component";
import { DocumentaryTopicBadgeComponent } from "../../../shared/documentary/documentary-topic-badge.component";
import { defaultDocumentaryFilters, filterAndSortDocumentaryTopics } from "../../../shared/documentary/documentary-topic-filters";
import type { DocumentaryTopicRow } from "../../../core/models/documentary-classification.models";
type Doc = { periodTypeCode: string; code: string; title: string; mandatory: boolean; sortOrder: number };
interface Result { versionId: string; revision: number; topics: PedagogicalTopicDto[]; documents: Doc[]; }
@Component({selector:"app-referential-library",imports:[FormsModule,TranslatePipe,DocumentaryTopicMapComponent,DocumentaryTopicBadgeComponent],templateUrl:"./referential-library.component.html",changeDetection:ChangeDetectionStrategy.OnPush})
export class ReferentialLibraryComponent {
 readonly versionId=input.required<string>(); readonly editable=input(false); readonly topicEditable=input(false); readonly ecsr=input(false); readonly changed=output<void>();
 private readonly http=inject(HttpClient); private readonly learning=inject(LearningApiService); private readonly session=inject(SessionService); private readonly workspace=inject(WorkspaceContextService);
 readonly data=signal<Result|null>(null); readonly draft=signal<Doc[]|null>(null); readonly topic=signal<PedagogicalTopicDto|null>(null); readonly busy=signal(false); readonly error=signal("");
 readonly documentaryFilters=signal(defaultDocumentaryFilters());
 readonly filteredTopics=computed(()=>filterAndSortDocumentaryTopics(this.data()?.topics??[],this.documentaryFilters()));
 readonly documentaryRows=computed<DocumentaryTopicRow[]>(()=> (this.data()?.topics??[]).map(item=>({id:item.id,number:item.number,title:item.title,documentaryClassification:item.documentaryClassification})));
 readonly documentaryMatchingIds=computed(()=>new Set(this.filteredTopics().map(item=>item.id)));
 readonly docsSubmitted=signal(false);
 readonly docErrors=computed(()=>{
  const rows=this.draft()??[];
  const normalize=(value:string)=> (value??"").trim().toUpperCase();
  return rows.map((row,i)=>{
   const errors: Partial<Record<keyof Doc,string>>={};
   const period=normalize(row.periodTypeCode), code=normalize(row.code);
   if(!period)errors.periodTypeCode="docPeriodRequired";
   else if(period.length>64||!/^[A-Z0-9_-]+$/.test(period))errors.periodTypeCode="docPeriodInvalid";
   if(!code)errors.code="docCodeRequired";
   else if(code.length>100||!/^[A-Z0-9_-]+$/.test(code))errors.code="docCodeInvalid";
   else if(period&&rows.some((other,j)=>j!==i&&normalize(other.periodTypeCode)===period&&normalize(other.code)===code))errors.code="docCodeDuplicate";
   if(!row.title?.trim())errors.title="titleRequired";
   else if(row.title.trim().length>300)errors.title="titleLength";
   if(row.sortOrder==null||!Number.isInteger(row.sortOrder)||row.sortOrder<0||row.sortOrder>2147483647)errors.sortOrder="docOrderInvalid";
   return errors;
  });
 });
 docFieldError(i:number,field:keyof Doc,touched:boolean|null=false):string {return this.docsSubmitted()||touched===true?this.docErrors()[i]?.[field]??"":"";}
 readonly docsInvalid=computed(()=>this.docErrors().some(e=>Object.keys(e).length>0));
 cancelDocs(){this.draft.set(null);this.docsSubmitted.set(false);this.error.set("");}
 readonly topicSubmitted=signal(false);
 readonly topicErrors=computed(()=>{
  const t=this.topic();
  const errors: Partial<Record<"number"|"title"|"category"|"durationMinutes",string>>={};
  if(!t)return errors;
  if(t.number==null)errors.number="numberRequired";
  else if(!Number.isInteger(t.number)||t.number<1)errors.number="numberInvalid";
  else if(this.data()?.topics.some(x=>x.id!==t.id&&x.number===t.number))errors.number="numberDuplicate";
  if(!t.title?.trim())errors.title="titleRequired";
  else if(t.title.trim().length>300)errors.title="titleLength";
  if(!t.category?.trim())errors.category="categoryRequired";
  else if(t.category.trim().length>80)errors.category="categoryLength";
  if(t.durationMinutes==null)errors.durationMinutes="durationRequired";
  else if(!Number.isInteger(t.durationMinutes)||t.durationMinutes<1||t.durationMinutes>1440)errors.durationMinutes="durationInvalid";
  return errors;
 });
 topicFieldError(field: "number"|"title"|"category"|"durationMinutes", touched: boolean|null = false): string {return this.topicSubmitted()||touched===true?this.topicErrors()[field]??"":"";}
 cancelTopic(){this.topic.set(null);this.topicSubmitted.set(false);this.error.set("");}
 readonly scope=computed(()=>{const s=this.session.session();return s?.userId && this.session.hasValidToken() && this.versionId()?JSON.stringify([s.userId,s.organizationId,this.workspace.selection(),this.versionId(),this.editable(),this.topicEditable()]):"";});
 private readonly injector=inject(Injector);
 private readonly topicEditor=viewChild<ElementRef<HTMLElement>>("topicEditor");
 private request=0;
 constructor(){inject(DestroyRef).onDestroy(()=>++this.request); effect(()=>{const scope=this.scope();untracked(()=>{++this.request;this.data.set(null);this.documentaryFilters.set(defaultDocumentaryFilters());this.docsSubmitted.set(false);this.draft.set(null);this.topic.set(null);this.busy.set(false);this.error.set("");if(scope)void this.load();});});}
 private url(){return `${environment.apiBaseUrl}/api/v1/referential-versions/${encodeURIComponent(this.versionId())}/library`;}
 private async run(action:()=>Promise<unknown>,write=false){const scope=this.scope();if(!scope||this.busy())return;const n=++this.request;this.busy.set(true);this.error.set("");try{await action();if(n!==this.request||scope!==this.scope())return;const r=await firstValueFrom(this.http.get<Result>(this.url()));if(n===this.request&&scope===this.scope()){this.data.set(r);this.docsSubmitted.set(false);this.draft.set(null);this.topic.set(null);if(write)this.changed.emit();}}catch(e){if(n===this.request&&scope===this.scope())this.error.set(apiErrorCode(e)==="REFERENTIAL_LIBRARY_DOCUMENT_INVALID"?"libraryDocumentInvalid":(e as {status?:number})?.status===409?"conflict":"saveError");}finally{if(n===this.request&&scope===this.scope())this.busy.set(false);}}
 load(){return this.run(async()=>{});}
 beginDocs(){if(this.editable()&&!this.busy()&&this.data()){this.docsSubmitted.set(false);this.error.set("");this.draft.set(structuredClone(this.data()!.documents));}}
 addDoc(){if(!this.busy()&&this.editable())this.draft.update(d=>d?[...d,{periodTypeCode:"STAGE",code:"",title:"",mandatory:true,sortOrder:d.length+1}]:null);}
 patchDoc(i:number,p:Partial<Doc>){if(!this.busy())this.draft.update(d=>d?.map((x,j)=>i===j?{...x,...p}:x)??null);}
 removeDoc(i:number){if(!this.busy())this.draft.update(d=>d?.filter((_,j)=>i!==j)??null);}
 saveDocs(){const d=this.draft(),r=this.data();if(!d||!r||!this.editable()||this.busy())return;this.docsSubmitted.set(true);this.error.set("");if(this.docsInvalid())return;return this.run(()=>firstValueFrom(this.http.put(this.url()+"/documents",{expectedRevision:r.revision,documents:d})),true);}
 editTopic(t?:PedagogicalTopicDto){if(!this.topicEditable()||this.busy())return;this.topicSubmitted.set(false);this.error.set("");this.topic.set(t?{...t}:{id:"",referentialVersionId:this.versionId(),code:"",number:Math.max(0,...(this.data()?.topics.map(x=>x.number??0)??[]))+1,title:"",category:"general",durationMinutes:20,active:true});afterNextRender(()=>{const el=this.topicEditor()?.nativeElement;if(el){el.scrollIntoView({block:"start"});el.focus({preventScroll:true});}},{injector:this.injector});}
 patchTopic(p:Partial<PedagogicalTopicDto>){if(!this.busy())this.topic.update(t=>t?{...t,...p}:null);}
 saveTopic(){const t=this.topic();if(!t||!this.topicEditable()||this.busy())return;this.topicSubmitted.set(true);this.error.set("");if(Object.keys(this.topicErrors()).length)return;const id=this.versionId();return this.run(()=>firstValueFrom(t.id?this.learning.updateTopicCatalog(id,t.id,t):this.learning.createTopic(id,t)),true);}
 importEcsr(){if(!this.ecsr()||!this.topicEditable())return;return this.run(()=>firstValueFrom(this.learning.importTpEcsr58Topics(this.versionId())),true);}
}
