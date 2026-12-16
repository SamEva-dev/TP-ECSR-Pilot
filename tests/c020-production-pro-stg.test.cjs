const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const app='src/app/';
function signal(initial){let v=initial;const f=()=>v;f.set=x=>{v=x};f.update=fn=>f.set(fn(v));f.asReadonly=()=>f;return f;}
const angular={Component:()=>c=>c,Injectable:()=>c=>c,ChangeDetectionStrategy:{OnPush:0},inject:x=>x,signal,computed:f=>f,effect:()=>{},untracked:f=>f()};
function load(file,mods){const result=ts.transpileModule(read(file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});assert.deepEqual(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);const m={exports:{}};new Function('exports','module','require',result.outputText)(m.exports,m,n=>{if(n==='@angular/core')return angular;if(n==='rxjs')return {firstValueFrom:x=>Promise.resolve(x)};if(mods[n])return mods[n];return new Proxy({}, {get:(_,key)=>String(key)});});return m.exports;}
const source={id:'cohort-key',organizationId:'org',siteId:'site',siteName:'Nice',programId:'program',referentialVersionId:'ref-key',name:'Original',shortName:'ORIG',start:'2027-01-01',end:'2027-04-01',capacity:8,status:'planned'};
function makePromo({allow=true,save=true}={}){
 const selection={organizationId:'org',siteId:'site',programId:'program',cohortId:'cohort-key'};
 const sites=[{id:'site',apiId:'site-api',organizationId:'org'},{id:'other-site',apiId:'other-site-api',organizationId:'org'},{id:'foreign',organizationId:'foreign'}];
 const calls=[];const workspace={selection:()=>selection,organization:()=>({apiId:'org-api'}),site:()=>sites[0],sites:()=>sites,cohort:()=>selection.cohortId?source:null,program:()=>({id:selection.programId}),isLocked:()=>false,selectProgram:id=>{selection.programId=id;selection.cohortId='';},cohorts:()=>[source,{id:'copy-key'}],offeringForSiteProgram:(site)=>({apiId:`offer-${site}`}),applySavedCohort:()=> 'copy-key',reload:async()=>{},remoteWorkspaceError:()=>false,selectCohort:id=>calls.push(['select',id])};
 const {PromotionsComponent}=load(app+'features/promotions/promotions.component.ts',{
 '../../core/session/session.service':{SessionService:{session:()=>({userId:'owner'})}},
 '../../core/workspace/workspace-context.service':{WorkspaceContextService:workspace},
 '../../core/access/access-policy.service':{AccessPolicyService:{can:p=>allow&&['promotions.manage','promotions.create'].includes(p)}},
 '../../core/training/training-catalog-api.service':{TrainingCatalogApiService:{createCohort:async p=>{calls.push(['create',p]);return {id:'copy-api',key:'copy-key',organizationId:'org-api',siteId:'site-api',programOfferingId:'offer-site',referentialVersionId:p.referentialVersionId,name:p.name};}}},
 '../../core/access/pedagora-access-api.service':{PedagoraAccessApiService:{membersWithRole:async()=>[{id:'manager',status:'Active',firstName:'RP'}]}},
 '../../core/i18n/translate.service':{TranslateService:{instant:k=>k}},
 '../../core/api-data/cohort-api-store.service':{CohortApiStoreService:{promotions:()=>[],acceptSavedCopy:r=>r.key,update:async(id,p)=>{calls.push(['update',id,p]);return save?{name:p.name}:null},reload:async()=>true}},
 '../../core/api-data/referential-api-store.service':{ReferentialApiStoreService:{items:()=>[{id:'ref-key',apiId:'ref-api',status:'active'}]}}
 });
 return {p:new PromotionsComponent(),calls,selection};
}
test('edit submits only permitted cohort fields and keeps identity/status',async()=>{const {p,calls}=makePromo();p.openEdit(source);p.editName='Changed';p.editCapacity=10;await p.submitEdit();assert.deepEqual(calls,[['update','cohort-key',{name:'Changed',startDate:source.start,endDate:source.end,capacity:10,status:'planned'}]]);assert.equal(p.editSource(),null);assert.equal(p.editedPromotionName(),'Changed');});
test('edit failure keeps form open',async()=>{const {p}=makePromo({save:false});p.openEdit(source);await p.submitEdit();assert.equal(p.editSource(),source);assert.equal(p.editError(),'promotions.edit.failed');});
test('edit rejects invalid date and invalid capacity',async()=>{const {p,calls}=makePromo();p.openEdit(source);p.editEnd='2026-01-01';await p.submitEdit();p.editEnd=source.end;p.editCapacity=501;await p.submitEdit();assert.equal(calls.length,0);});
test('edit rejects changed context and closed cohorts',async()=>{const {p,calls,selection}=makePromo();p.openEdit({...source,status:'completed'});assert.equal(p.editSource(),null);p.openEdit(source);selection.siteId='other-site';await p.submitEdit();assert.equal(calls.length,0);});
test('manage permission required for edit and copy',async()=>{const {p,calls}=makePromo({allow:false});p.openEdit(source);await p.openCopy(source);assert.equal(p.editSource(),null);assert.equal(p.copySource(),null);assert.equal(calls.length,0);});
test('copy allows original site, excludes foreign site and creates a new draft only',async()=>{const {p,calls}=makePromo();await p.openCopy(source);p.copyAutoCode=false;assert.deepEqual(p.copyDestinations().map(x=>x.id),['site','other-site']);assert.equal(p.copySiteId,'site');p.copyCode='COPY-01';p.copyManagerId='manager';await p.submitCopy();assert.equal(calls.length,1);const [op,payload]=calls[0];assert.equal(op,'create');assert.equal(payload.initialStatus,'draft');assert.equal(payload.externalKey,null);assert.equal(payload.programOfferingId,'offer-site');assert.equal(payload.referentialVersionId,'ref-api');assert.ok(!('students' in payload)&&!('sessions' in payload)&&!('enrollments' in payload));assert.equal(p.copiedPromotionKey(),'copy-key');assert.equal(p.workspace.selection().cohortId,'');assert.equal(p.statusFilter(),'all');p.openCopiedPromotion();assert.deepEqual(calls.at(-1),['select','copy-key']);});
test('copy does not send write after context changes',async()=>{const {p,calls,selection}=makePromo();await p.openCopy(source);p.copyAutoCode=false;p.copyCode='COPY-01';p.copyManagerId='manager';selection.cohortId='changed';await p.submitCopy();assert.equal(calls.length,0);});
function makeContact({allow=true,role='admin',fail=false}={}){
 const session={userId:'owner'};const selection={organizationId:'org',cohortId:'cohort'};const calls=[];const record={enrollmentId:'enrollment',learnerProfileId:'learner',phone:'123',birthDate:'2000-01-01',email:'qa@example.test'};
 const {StudentDetailComponent}=load(app+'features/students/student-detail/student-detail.component.ts',{
 '@angular/router':{ActivatedRoute:{snapshot:{paramMap:{get:()=> 'learner'}}}},
 '../../../core/session/session.service':{SessionService:{session:()=>session,role:()=>role}},
 '../../../core/workspace/workspace-context.service':{WorkspaceContextService:{organization:()=>({apiId:'org-api'}),selection:()=>selection}},
 '../../../core/access/access-policy.service':{AccessPolicyService:{can:p=>allow&&p==='students.update'}},
 '../../../core/realtime/realtime.service':{RealtimeService:{start:async()=>{}}},
 '../../../core/students/student-profile-api.service':{StudentProfileApiService:{enrollment:async id=>{calls.push(['read',id]);return record;},updateContact:async(id,phone,birth)=>{calls.push(['update',id,phone,birth]);if(fail)throw Error('refused');return {...record,phone,birthDate:birth};}}},
 '../../../core/errors/api-error-code':{apiErrorCode:()=>''},
 });
 const p=new StudentDetailComponent();p.detail.set({enrollmentId:'enrollment',learnerProfileId:'learner'});p.load=async()=>{calls.push(['reload']);};return {p,calls,selection};
}
test('contact editor reloads actual enrollment then submits phone and birthdate only',async()=>{const {p,calls}=makeContact();await p.openContact();assert.equal(p.editPhone,'123');p.editPhone=' 456 ';p.editBirthDate='';await p.saveContact();assert.deepEqual(calls,[['read','enrollment'],['update','enrollment','456',null],['reload']]);assert.equal(p.contactSaved(),true);assert.equal(p.contactEditor(),false);});
test('contact editor rejects learner self and missing permission',async()=>{for(const opts of [{role:'stagiaire'},{allow:false}]){const {p,calls}=makeContact(opts);await p.openContact();assert.equal(calls.length,0);}});
test('contact editor rejects changed workspace and invalid phone length',async()=>{const {p,calls,selection}=makeContact();await p.openContact();p.editPhone='1'.repeat(41);await p.saveContact();selection.cohortId='another';p.editPhone='456';await p.saveContact();assert.deepEqual(calls,[['read','enrollment']]);});
test('contact write refusal retains form and no false success',async()=>{const {p}=makeContact({fail:true});await p.openContact();await p.saveContact();assert.equal(p.contactEditor(),true);assert.equal(p.contactSaved(),false);});
test('both dictionaries cover every copy and edit key in new templates',()=>{for(const l of ['fr','en']){const d=JSON.parse(read(`public/i18n/${l}.json`));for(const file of ['features/promotions/promotions.component.ts','features/promotions/promotions.component.html','features/students/student-detail/student-detail.component.ts','features/students/student-detail/student-detail.component.html']){for(const key of read(app+file).match(/(?:promotions\.(?:copy|edit)|studentDetail\.contact)(?:\.[A-Za-z]+)+/g)||[]){const value=key.split('.').reduce((v,k)=>v?.[k],d);if(key.endsWith('.validation') && typeof value==='object') continue;assert.equal(typeof value,'string',`${l}: ${key}`);}}}});
test('contact API uses exact enrollment route; receipt remains distinct from learner',()=>{const s=read(app+'core/students/student-profile-api.service.ts');assert.match(s,/http\.put<LearnerProfileApi>\([\s\S]*?enrollments\/\$\{encodeURIComponent\(enrollmentId\)\}\/contact/);const store=read(app+'core/api-data/student-api-store.service.ts');assert.match(store,/receipt\.status !== "Invited"/);assert.match(store,/kind: "invitation"/);assert.match(store,/pedagora\.learning\.person\.contact-updated\.v1/);});
function makeStore({reject=false,foreign=false}={}){
 const calls=[]; const original={id:'cohort-api',key:'cohort-key',organizationId:'org-api',siteId:'site-api',programOfferingId:'offer-site',referentialVersionId:'ref-api',name:'Original',code:'ORIG',startDate:'2027-01-01',endDate:'2027-04-01',capacity:8,learnerCount:0,status:'planned'};
 const {CohortApiStoreService}=load(app+'core/api-data/cohort-api-store.service.ts',{
 '../workspace/workspace-context.service':{WorkspaceContextService:{organization:()=>({apiId:'org-api'}),site:()=>({apiId:'site-api'}),program:()=>({apiId:'program-api'}),applySavedCohort:()=>original.key,reload:async()=>{},remoteWorkspaceError:()=>false}},
 '../training/training-catalog-api.service':{TrainingCatalogApiService:{updateCohort:async(id,p)=>{calls.push(['update',id,p]);if(reject)throw Error('refused');return {...original,...p,organizationId:foreign?'foreign':original.organizationId};}}},
 '../notifications/application-notification.service':{ApplicationNotificationService:{error:k=>calls.push(['error',k])}},
 '../errors/api-error-code':{apiErrorCode:()=>''},
 });
 const s=new CohortApiStoreService();s.rowsSignal.set([original]);s.reload=async()=>true;return {s,calls,original};
}
const editPayload={name:'Updated',startDate:'2027-01-01',endDate:'2027-04-01',capacity:12,status:'planned'};
test('store translates external cohort key into real API UUID and applies committed DTO',async()=>{const {s,calls}=makeStore();const result=await s.update('cohort-key',editPayload);assert.equal(calls[0][1],'cohort-api');assert.equal(result.name,'Updated');assert.equal(s.rowsSignal()[0].name,'Updated');});
test('store does not mutate the existing row after failed update',async()=>{const {s}=makeStore({reject:true});assert.equal(await s.update('cohort-key',editPayload),null);assert.equal(s.rowsSignal()[0].name,'Original');});
test('store rejects a mismatched tenant in server response',async()=>{const {s}=makeStore({foreign:true});assert.equal(await s.update('cohort-key',editPayload),null);assert.equal(s.rowsSignal()[0].organizationId,'org-api');});
