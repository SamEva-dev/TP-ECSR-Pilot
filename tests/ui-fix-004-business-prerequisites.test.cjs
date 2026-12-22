// Run with: node --test tests/ui-fix-004-business-prerequisites.test.cjs
// Exercise the real TypeScript component methods with deterministic signal,
// dependency-injection and navigation doubles. These are not browser E2E tests.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const feature='src/app/features/referentials/referential-version-drawer/referential-version-drawer.component';
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const signal=v=>{const s=()=>v;s.set=x=>{v=x;};s.update=f=>{v=f(v);};s.asReadonly=()=>s;return s;};
function load(rel,deps,effects){
  const js=ts.transpileModule(read(rel),{fileName:rel,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
  assert.deepEqual(js.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
  const map=new Map(),tokens=new Map();
  for(const [moduleName,values] of Object.entries(deps)){
    const exports={};for(const [name,value] of Object.entries(values)){const token=Symbol(name);exports[name]=token;tokens.set(token,value);}map.set(moduleName,exports);
  }
  map.set('@angular/core',{Injectable:()=>c=>c,Component:()=>c=>c,ChangeDetectionStrategy:{OnPush:0},computed:f=>f,signal,input:signal,
    effect:f=>effects.push(f),untracked:f=>f(),inject:t=>tokens.get(t),output:()=>{const values=[];return{values,emit:v=>values.push(v)};}});
  const m={exports:{}};new Function('require','exports','module',js.outputText)(name=>{assert.ok(map.has(name),`Unexpected dependency ${name}`);return map.get(name);},m.exports,m);return m.exports;
}
const program=(apiId,grant=false,familyCode='ROAD_EDUCATION')=>({apiId,id:'reused-local-key',name:apiId,canViewWithoutOffering:grant,familyCode});
const reference=(programApiId,apiId,familyCode='ROAD_EDUCATION')=>({id:'reused-local-version-key',apiId,programId:'reused-local-key',programApiId,familyCode,version:'V1',code:'CODE'});
const event=value=>({target:{value}});
function fixture(opts={}){
  const state={org:{id:'org-key',apiId:'org-a'},user:{userId:'user-a',organizationId:'org-a',roles:['Owner'],permissions:['referentials.manage','programs.view','programs.manage']},
    ready:true,error:false,locked:false,programReady:true,programLoading:false,programError:false,refReady:true,refLoading:false,refError:false,
    view:true,managePrograms:true,manageRefs:true,level:'organization',site:null,program:null,cohort:null,sites:[{id:'a',apiId:'site-a'},{id:'b',apiId:'site-b'}],
    offered:{a:[program('linked-a')],b:[program('linked-b')]},programs:[program('linked-a'),program('linked-b'),program('unlinked',true),program('restricted',false)],...opts};
  const effects=[],calls={retryPrograms:0,retryRefs:0,reloadWorkspace:0,select:[],routes:[]};
  const workspace={organization:()=>state.org,selection:()=>({organizationId:state.org?.id??'',siteId:state.site?.id??'',programId:state.program?.apiId??'',cohortId:state.cohort?.id??'',level:state.level}),
    activeLevel:()=>state.level,site:()=>state.site,sites:()=>state.sites,program:()=>state.program,cohort:()=>state.cohort,cohorts:()=>[],siteCohorts:()=>[],sitePrograms:id=>state.offered[id]??[],
    isLocked:()=>state.locked,remoteWorkspaceLoaded:()=>state.ready,remoteWorkspaceError:()=>state.error,
    reload:async()=>{calls.reloadWorkspace++;},selectOrganization:id=>{calls.select.push(['organization',id]);state.level='organization';state.site=null;},
    selectSite:id=>{calls.select.push(['site',id]);state.level='site';state.site=state.sites.find(s=>s.id===id);},
    selectProgram:id=>{calls.select.push(['program',id]);},selectCohort:id=>calls.select.push(['cohort',id])};
  const programs={programs:()=>state.programs,loading:()=>state.programLoading,loadError:()=>state.programError,remoteLoaded:()=>state.programReady,retry:()=>calls.retryPrograms++};
  const refs={items:()=>[],loading:()=>state.refLoading,loadError:()=>state.refError,remoteLoaded:()=>state.refReady,retry:()=>calls.retryRefs++};
  const access={can:k=>({'programs.view':state.view,'programs.manage':state.managePrograms,'referentials.manage':state.manageRefs})[k]??false};
  const {ReferentialVersionDrawerComponent}=load(feature+'.ts',{
    '@angular/router':{RouterLink:{}},'../../../core/access/access-policy.service':{AccessPolicyService:access},
    '../../../core/api-data/program-api-store.service':{ProgramApiStoreService:programs},'../../../core/api-data/referential-api-store.service':{ReferentialApiStoreService:refs},
    '../../../core/session/session.service':{SessionService:{session:()=>state.user}},'../../../core/workspace/workspace-context.service':{WorkspaceContextService:workspace},'../../../core/i18n/translate.pipe':{TranslatePipe:{}}
  },effects);
  const drawer=new ReferentialVersionDrawerComponent();
  drawer.referentials.set([reference('linked-a','ref-a'),reference('linked-b','ref-b'),reference('unlinked','ref-unlinked'),reference('restricted','ref-restricted')]);
  const flush=()=>effects.forEach(f=>f());
  const open=(defaultId='')=>{drawer.defaultSourceId.set(defaultId);drawer.open.set(true);flush();};
  const choose=(p,r)=>{drawer.setProgram(event(p));drawer.setSource(event(r));drawer.setVersion(event(' V2 '));drawer.setEffectiveFrom(event('2027-01-01'));};
  return {state,drawer,calls,workspace,refs,flush,open,choose};
}
const ids=items=>items.map(x=>x.apiId);
test('organization shows authorized unlinked programme, not an unlinked row without grant',()=>{const f=fixture();f.open();assert.deepEqual(ids(f.drawer.programs()),['linked-a','linked-b','unlinked']);});
test('empty catalogue is ready, not loading; creation is blocked',()=>{const f=fixture({programs:[],sites:[]});f.open();assert.equal(f.drawer.catalogueState(),'ready');assert.deepEqual(f.drawer.programs(),[]);assert.equal(f.drawer.canCreate(),false);f.drawer.submit();assert.deepEqual(f.drawer.saved.values,[]);});
test('loading is not treated as an empty catalogue; initialize once when ready',()=>{const f=fixture({programReady:false,programLoading:true});f.open('ref-unlinked');assert.equal(f.drawer.catalogueState(),'loading');assert.equal(f.drawer.canCreate(),false);f.state.programReady=true;f.state.programLoading=false;f.flush();assert.equal(f.drawer.effectiveProgramId(),'unlinked');assert.equal(f.drawer.selectedSource().apiId,'ref-unlinked');});
test('catalogue and referential API errors block submission and retry only failing stores',()=>{const f=fixture();f.open();f.choose('linked-a','ref-a');assert.equal(f.drawer.canCreate(),true);f.state.programError=true;f.state.refError=true;assert.equal(f.drawer.catalogueState(),'error');f.drawer.submit();assert.equal(f.drawer.saved.values.length,0);f.drawer.retryCatalogue();assert.equal(f.calls.retryPrograms,1);assert.equal(f.calls.retryRefs,1);assert.equal(f.calls.reloadWorkspace,0);});
test('workspace error retries workspace, not a healthy catalogue',()=>{const f=fixture({error:true});f.open();assert.equal(f.drawer.catalogueState(),'error');f.drawer.retryCatalogue();assert.equal(f.calls.reloadWorkspace,1);assert.equal(f.calls.retryPrograms,0);});
test('site scope excludes another site and unlinked programmes',()=>{const f=fixture({level:'site',site:{id:'a',apiId:'site-a'}});f.open();assert.deepEqual(ids(f.drawer.programs()),['linked-a']);assert.equal(f.drawer.effectiveProgramId(),'linked-a');});
for(const level of ['program','cohort'])test(`${level} scope permits only selected programme UUID`,()=>{const f=fixture({level,site:{id:'a',apiId:'site-a'},program:{apiId:'linked-b'}});f.open();assert.deepEqual(ids(f.drawer.programs()),[]);f.state.program={apiId:'linked-a'};assert.deepEqual(ids(f.drawer.programs()),['linked-a']);});
test('missing programs.view preserves offered programme choices only, without exposing unlinked rows',()=>{const f=fixture({view:false,managePrograms:false,programError:true});f.open();assert.equal(f.drawer.catalogueState(),'ready');assert.deepEqual(ids(f.drawer.programs()),['linked-a','linked-b']);assert.equal(f.drawer.canViewPrograms(),false);});
test('a reused local version or programme key never selects a different source',()=>{const f=fixture();f.open();f.choose('linked-a','ref-b');assert.deepEqual(ids(f.drawer.sources()),['ref-a']);assert.equal(f.drawer.selectedSource(),undefined);assert.equal(f.drawer.canCreate(),false);f.drawer.submit();assert.deepEqual(f.drawer.saved.values,[]);});
test('valid submission emits matching server UUIDs, not external keys',()=>{const f=fixture();f.open();f.choose('unlinked','ref-unlinked');assert.equal(f.drawer.canCreate(),true);f.drawer.submit();assert.deepEqual(f.drawer.saved.values,[{programId:'unlinked',sourceReferentialId:'ref-unlinked',version:'V2',code:'CODE',effectiveFrom:'2027-01-01',status:'draft'}]);});
test('source and date are mandatory; clearing source does not restore detail default',()=>{const f=fixture();f.open('ref-a');assert.equal(f.drawer.selectedSource().apiId,'ref-a');assert.equal(f.drawer.canCreate(),false);f.drawer.setEffectiveFrom(event('2027-01-01'));assert.equal(f.drawer.canCreate(),true);f.drawer.setSource(event(''));assert.equal(f.drawer.selectedSource(),undefined);assert.equal(f.drawer.canCreate(),false);});
test('detail cannot preselect out-of-scope source',()=>{const f=fixture({level:'site',site:{id:'a',apiId:'site-a'}});f.open('ref-b');assert.equal(f.drawer.effectiveProgramId(),'linked-a');assert.equal(f.drawer.selectedSource(),undefined);});
test('changing context prevents submission before the effect and then clears/closes the form',()=>{const f=fixture();f.open();f.choose('linked-a','ref-a');assert.equal(f.drawer.canCreate(),true);f.state.level='site';f.state.site={id:'a',apiId:'site-a'};assert.equal(f.drawer.canCreate(),false);f.drawer.submit();assert.deepEqual(f.drawer.saved.values,[]);f.flush();assert.equal(f.drawer.closed.values.length,1);assert.equal(f.drawer.programId(),'');assert.equal(f.drawer.sourceId(),'');});
test('workspace and authenticated organization must match; identity changes invalidate form',()=>{const f=fixture();f.open();f.choose('linked-a','ref-a');f.state.user={...f.state.user,organizationId:'org-b'};assert.equal(f.drawer.catalogueState(),'unavailable');assert.deepEqual(f.drawer.programs(),[]);assert.equal(f.drawer.canCreate(),false);f.state.user={...f.state.user,userId:'new-user',organizationId:'org-a'};assert.equal(f.drawer.canCreate(),false);});
test('permission downgrade and lock disable save',()=>{const f=fixture();f.open();f.choose('linked-a','ref-a');f.state.manageRefs=false;assert.equal(f.drawer.catalogueState(),'unavailable');assert.equal(f.drawer.canCreate(),false);f.state.manageRefs=true;f.state.locked=true;assert.equal(f.drawer.canCreate(),false);});
test('DEA version can be saved as draft but immediate publication is blocked even if status signal is forced',()=>{const f=fixture({programs:[program('dea',true,'EMERGENCY_MEDICAL')],sites:[]});f.drawer.referentials.set([reference('dea','ref-dea','EMERGENCY_MEDICAL')]);f.open();f.choose('dea','ref-dea');assert.equal(f.drawer.requiresDraft(),true);f.drawer.setStatus(event('active'));assert.equal(f.drawer.status(),'draft');assert.equal(f.drawer.canCreate(),true);f.drawer.status.set('active');assert.equal(f.drawer.canCreate(),false);f.drawer.submit();assert.equal(f.drawer.saved.values.length,0);});
test('all cloned versions are drafts, even if active is requested',()=>{const f=fixture();f.open();f.choose('linked-a','ref-a');f.drawer.setStatus(event('active'));assert.equal(f.drawer.canCreate(),true);f.drawer.submit();assert.equal(f.drawer.saved.values[0].status,'draft');f.drawer.status.set('active');assert.equal(f.drawer.canCreate(),false);});
test('assistant preserves organization catalogue context, without breaking one-site cohort navigation',()=>{const f=fixture({sites:[{id:'a',apiId:'site-a'}]});const effects=[];const {OrganizationSetupComponent}=load('src/app/features/organization-dashboard/organization-setup.component.ts',{
  '@angular/router':{Router:{navigateByUrl:async url=>f.calls.routes.push(url)}},'../../core/workspace/workspace-context.service':{WorkspaceContextService:f.workspace},
  '../../core/workspace/workspace-context-overlay.service':{WorkspaceContextOverlayService:{}},'../../core/api-data/referential-api-store.service':{ReferentialApiStoreService:f.refs},'../../core/i18n/translate.pipe':{TranslatePipe:{}},'../../core/administration/organization-administration-api.service':{OrganizationAdministrationApiService:{onboardingStatus:id=>({subscribe:observer=>{observer.next({organizationId:id,ready:true});return {unsubscribe(){}};}})}}},effects);
  const wizard=new OrganizationSetupComponent();wizard.go('programs','/formations');assert.deepEqual(f.calls.routes,[]);effects.forEach(fn=>fn(()=>{}));wizard.go('programs','/formations');wizard.go('referentials','/referentiels');assert.deepEqual(f.calls.select,[]);assert.deepEqual(f.calls.routes,['/formations','/referentiels']);wizard.go('cohorts','/promotions');assert.deepEqual(f.calls.select,[['site','a'],['program','reused-local-key']]);});
test('template displays explicit loading/error/empty states, guarded navigation, source UUIDs and DEA hint',()=>{const html=read(feature+'.html');for(const key of ['catalogueError','catalogueLoading','catalogueUnavailable','noPrograms','noSource','deaDraftHint'])assert.ok(html.includes('referentials.versionDrawer.'+key));assert.match(html,/\[disabled\]="!canCreate\(\)"/);assert.match(html,/canViewPrograms\(\)[\s\S]*routerLink="\/formations"/);assert.match(html,/\[value\]="item\.apiId"/);assert.match(html,/\[disabled\]="requiresDraft\(\)"/);assert.doesNotMatch(html,/sourceId\(\) \|\| defaultSourceId/);assert.match(read('src/app/features/referentials/referentials.component.html'),/\[referentials\]="scopedItems\(\)"/);assert.match(read('src/app/features/referentials/referential-detail/referential-detail.component.html'),/\[defaultSourceId\]="current.apiId"/);});
for(const lang of ['fr','en'])test(`translated guidance and previous corrections preserved — ${lang}`,()=>{const d=JSON.parse(read(`public/i18n/${lang}.json`));const keys=['referentials.versionDrawer.catalogueError','referentials.versionDrawer.catalogueLoading','referentials.versionDrawer.catalogueUnavailable','referentials.versionDrawer.noPrograms','referentials.versionDrawer.managePrograms','referentials.versionDrawer.viewPrograms','referentials.versionDrawer.noSource','referentials.versionDrawer.deaDraftHint','referentials.versionDrawer.info','referentials.api.retry','programs.drawer.catalogueHint','programs.drawer.initialReferentialHint','s03.programDraftHint','organizationSetup.help.programs','organizationSetup.help.referentials','organizationSetup.help.access','organizationSetup.help.sites','auth.signInSso','organizationDashboard.state.retry'];for(const key of keys)assert.ok(typeof key.split('.').reduce((x,k)=>x?.[k],d)==='string',key);});


test('store resolves exact persisted version/program UUIDs even if an external key collides',async()=>{
  const calls=[],errors=[];const rows=[
    {id:'different-version',key:'target-version',programId:'program-a',programKey:'other-program',referentialId:'wrong-ref',totalHours:1},
    {id:'target-version',key:'version-key',programId:'program-a',programKey:'program-key',referentialId:'correct-ref',totalHours:120},
  ];
  const api={list:async()=>rows,details:async()=>({}),createVersion:async(id,body)=>{calls.push({id,body});return {...rows[1],id:'created-version',version:body.version};}};
  const {ReferentialApiStoreService}=load('src/app/core/api-data/referential-api-store.service.ts',{
    '../errors/api-error-code':{apiErrorCode:()=>''},'../catalog/referential-api.service':{ReferentialApiService:api},
    '../notifications/application-notification.service':{ApplicationNotificationService:{error:(...a)=>errors.push(a)}},
    '../realtime/realtime.service':{RealtimeService:{start:async()=>{},lastEvent:()=>null}},'../session/session.service':{SessionService:{session:()=>({userId:'user-a',organizationId:'org-a',permissions:['referentials.view']}),hasValidToken:()=>true}}
  },[]);
  const store=new ReferentialApiStoreService();await store.reload();
  const form={sourceReferentialId:'target-version',programId:'program-a',version:'V2',code:'CODE',effectiveFrom:'2027-01-01',status:'draft'};
  assert.ok(await store.createVersion(form));assert.equal(calls.length,1);assert.equal(calls[0].id,'correct-ref');assert.equal(calls[0].body.totalHours,120);assert.equal(calls[0].body.sourceVersionId,'target-version');assert.equal(calls[0].body.publish,false);assert.equal(await store.createVersion({...form,status:'active'}),null);assert.equal(calls.length,1);
  assert.equal(await store.createVersion({...form,programId:'program-key'}),null);
  assert.equal(await store.createVersion({...form,sourceReferentialId:'version-key'}),null);
  assert.equal(calls.length,1);
  // Active cloning is rejected with a dedicated error; two invalid UUIDs also report errors.
  assert.deepEqual(errors.map(args=>args[0]),[
    "errors.REFERENTIAL_CLONE_DRAFT_REQUIRED",
    "referentials.api.saveError",
    "referentials.api.saveError",
  ]);
});


test('ECSR initialization is explicit, retains authorized metadata UUID and emits a draft',()=>{
  const f=fixture();f.open();f.choose('linked-a','ref-a');
  f.drawer.setInitializeEcsr({target:{checked:true}});
  assert.equal(f.drawer.code(),'RNCP41862');assert.equal(f.drawer.canCreate(),true);
  f.drawer.submit();assert.deepEqual(f.drawer.saved.values[0],{programId:'linked-a',sourceReferentialId:'ref-a',initializeEcsr:true,version:'V2',code:'RNCP41862',effectiveFrom:'2027-01-01',status:'draft'});
  f.drawer.setCode(event('OTHER'));assert.equal(f.drawer.canCreate(),false);
  f.drawer.setSource(event('ref-a'));assert.equal(f.drawer.initializeEcsr(),false);assert.equal(f.drawer.canCreate(),true);
});
test('ECSR seed mode cannot be enabled in a site context or for DEA',()=>{
  const f=fixture({level:'site',site:{id:'a',apiId:'site-a'}});f.open();f.choose('linked-a','ref-a');f.drawer.setInitializeEcsr({target:{checked:true}});assert.equal(f.drawer.initializeEcsr(),false);
  const d=fixture({programs:[program('dea',true,'EMERGENCY_MEDICAL')],sites:[]});d.drawer.referentials.set([reference('dea','ref-dea','EMERGENCY_MEDICAL')]);d.open();d.choose('dea','ref-dea');d.drawer.setInitializeEcsr({target:{checked:true}});assert.equal(d.drawer.initializeEcsr(),false);
});
test('ECSR seed mode requires the exact source even after context changes',()=>{
  const f=fixture();f.open();f.choose('linked-a','ref-a');f.drawer.setInitializeEcsr({target:{checked:true}});f.state.level='site';f.state.site={id:'a',apiId:'site-a'};assert.equal(f.drawer.canCreate(),false);f.drawer.submit();assert.equal(f.drawer.saved.values.length,0);
});
test('store seeds ECSR with null sourceVersionId, never publishes, rejects other family or code',async()=>{
  const calls=[],errors=[];const rows=[
    {id:'ecsr-version',key:'ecsr',programId:'ecsr-program',referentialId:'ecsr-ref',familyCode:'ROAD_EDUCATION',totalHours:120,sheetCount:58,requiredDocumentCount:2,enabledModules:[]},
    {id:'dea-version',key:'dea',programId:'dea-program',referentialId:'dea-ref',familyCode:'EMERGENCY_MEDICAL'}];
  const api={list:async()=>rows,details:async()=>({}),createVersion:async(id,body)=>{calls.push({id,body});return {...rows[0],id:'created-version',version:body.version};}};
  const {ReferentialApiStoreService}=load('src/app/core/api-data/referential-api-store.service.ts',{
    '../errors/api-error-code':{apiErrorCode:()=>''},'../catalog/referential-api.service':{ReferentialApiService:api},
    '../notifications/application-notification.service':{ApplicationNotificationService:{error:(...a)=>errors.push(a)}},
    '../realtime/realtime.service':{RealtimeService:{start:async()=>{},lastEvent:()=>null}},'../session/session.service':{SessionService:{session:()=>({userId:'user-a',organizationId:'org-a',permissions:['referentials.view']}),hasValidToken:()=>true}}
  },[]);
  const store=new ReferentialApiStoreService();await store.reload();
  const form={sourceReferentialId:'ecsr-version',programId:'ecsr-program',initializeEcsr:true,version:'QA-C027',code:'RNCP41862',effectiveFrom:'2027-01-01',status:'draft'};
  assert.ok(await store.createVersion(form));assert.equal(calls[0].id,'ecsr-ref');assert.equal(calls[0].body.sourceVersionId,null);assert.equal(calls[0].body.publish,false);assert.equal(calls[0].body.totalHours,120);assert.equal(calls[0].body.sheetCount,58);
  assert.equal(await store.createVersion({...form,code:'OTHER'}),null);assert.equal(await store.createVersion({...form,sourceReferentialId:'dea-version',programId:'dea-program'}),null);assert.equal(await store.createVersion({...form,status:'active'}),null);assert.equal(calls.length,1);
  assert.ok(await store.createVersion({...form,initializeEcsr:false}));assert.equal(calls[1].body.sourceVersionId,'ecsr-version');
});
