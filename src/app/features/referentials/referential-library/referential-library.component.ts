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
type Doc = { periodTypeCode: string; code: string; title: string; mandatory: boolean; sortOrder: number };
interface Result { versionId: string; revision: number; topics: PedagogicalTopicDto[]; documents: Doc[]; }
@Component({selector:"app-referential-library",imports:[FormsModule,TranslatePipe],templateUrl:"./referential-library.component.html",changeDetection:ChangeDetectionStrategy.OnPush})
export class ReferentialLibraryComponent {
 readonly versionId=input.required<string>(); readonly editable=input(false); readonly topicEditable=input(false); readonly ecsr=input(false); readonly changed=output<void>();
 private readonly http=inject(HttpClient); private readonly learning=inject(LearningApiService); private readonly session=inject(SessionService); private readonly workspace=inject(WorkspaceContextService);
 readonly data=signal<Result|null>(null); readonly draft=signal<Doc[]|null>(null); readonly topic=signal<PedagogicalTopicDto|null>(null); readonly busy=signal(false); readonly error=signal("");
 readonly scope=computed(()=>{const s=this.session.session();return s?.userId && this.session.hasValidToken() && this.versionId()?JSON.stringify([s.userId,s.organizationId,this.workspace.selection(),this.versionId(),this.editable(),this.topicEditable()]):"";});
 private readonly injector=inject(Injector);
 private readonly topicEditor=viewChild<ElementRef<HTMLElement>>("topicEditor");
 private request=0;
 constructor(){inject(DestroyRef).onDestroy(()=>++this.request); effect(()=>{const scope=this.scope();untracked(()=>{++this.request;this.data.set(null);this.draft.set(null);this.topic.set(null);this.busy.set(false);this.error.set("");if(scope)void this.load();});});}
 private url(){return `${environment.apiBaseUrl}/api/v1/referential-versions/${encodeURIComponent(this.versionId())}/library`;}
 private async run(action:()=>Promise<unknown>,write=false){const scope=this.scope();if(!scope||this.busy())return;const n=++this.request;this.busy.set(true);this.error.set("");try{await action();if(n!==this.request||scope!==this.scope())return;const r=await firstValueFrom(this.http.get<Result>(this.url()));if(n===this.request&&scope===this.scope()){this.data.set(r);this.draft.set(null);this.topic.set(null);if(write)this.changed.emit();}}catch(e){if(n===this.request&&scope===this.scope())this.error.set((e as {status?:number})?.status===409?"conflict":"saveError");}finally{if(n===this.request&&scope===this.scope())this.busy.set(false);}}
 load(){return this.run(async()=>{});}
 beginDocs(){if(this.editable()&&!this.busy()&&this.data())this.draft.set(structuredClone(this.data()!.documents));}
 addDoc(){if(!this.busy()&&this.editable())this.draft.update(d=>d?[...d,{periodTypeCode:"STAGE",code:"",title:"",mandatory:true,sortOrder:d.length+1}]:null);}
 patchDoc(i:number,p:Partial<Doc>){if(!this.busy())this.draft.update(d=>d?.map((x,j)=>i===j?{...x,...p}:x)??null);}
 removeDoc(i:number){if(!this.busy())this.draft.update(d=>d?.filter((_,j)=>i!==j)??null);}
 saveDocs(){const d=this.draft(),r=this.data();if(!d||!r||!this.editable())return;return this.run(()=>firstValueFrom(this.http.put(this.url()+"/documents",{expectedRevision:r.revision,documents:d})),true);}
 editTopic(t?:PedagogicalTopicDto){if(!this.topicEditable()||this.busy())return;this.topic.set(t?{...t}:{id:"",referentialVersionId:this.versionId(),code:"",number:Math.max(0,...(this.data()?.topics.map(x=>x.number??0)??[]))+1,title:"",category:"general",durationMinutes:20,active:true});afterNextRender(()=>{const el=this.topicEditor()?.nativeElement;if(el){el.scrollIntoView({block:"start"});el.focus({preventScroll:true});}},{injector:this.injector});}
 patchTopic(p:Partial<PedagogicalTopicDto>){if(!this.busy())this.topic.update(t=>t?{...t,...p}:null);}
 saveTopic(){const t=this.topic();if(!t||!this.topicEditable()||!t.title.trim()||!t.category.trim()||!Number.isInteger(t.number)||!t.number||t.number<1||!Number.isInteger(t.durationMinutes)||t.durationMinutes<1||t.durationMinutes>1440)return;const id=this.versionId();return this.run(()=>firstValueFrom(t.id?this.learning.updateTopicCatalog(id,t.id,t):this.learning.createTopic(id,t)),true);}
 importEcsr(){if(!this.ecsr()||!this.topicEditable())return;return this.run(()=>firstValueFrom(this.learning.importTpEcsr58Topics(this.versionId())),true);}
}
