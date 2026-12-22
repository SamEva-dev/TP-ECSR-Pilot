const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const src=fs.readFileSync(path.join(__dirname,'../src/app/core/workspace/workspace-context.service.ts'),'utf8');
const compiled=ts.transpileModule(src,{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
const scopeModule={exports:{}};
new Function('module','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/app/core/workspace/context-scope.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(scopeModule,scopeModule.exports);
function signal(initial){let v=initial;const f=()=>v;f.set=x=>{v=x};f.update=fn=>f.set(fn(v));f.asReadonly=()=>f;return f;}
const root={organizationId:'org',siteId:'',programId:'',cohortId:'',level:'organization'};
const site={...root,siteId:'site',level:'site'};
const cohort={...site,programId:'program',cohortId:'cohort',level:'cohort'};
function make({role='stagiaire',restored=root,cohorts=1,broken=false,oidc=false,foreign=false,missingProgram=false,extraSite=false,extraOffer=false,managerId=null,inactive=false,attention=false}={}){
 const effects=[],promotions=[],hydrated=[];
 const map=new Map();const key='tp-ecsr-pilot.workspace-context:user:org-api';if(restored)map.set(key,JSON.stringify(restored));
 global.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const dto={organizations:[{id:'org-api',key:'org',name:'Org'}],sites:[{id:'site-api',key:'site',organizationId:'org-api',organizationKey:'org',manager:'Sam Test ECSR',managerAuthGateUserId:managerId}],programs:[{id:'program-api',key:'program',status:'active'}],offerings:[{id:'offer-api',key:'offer',siteId:'site-api',siteKey:'site',programId:'program-api',programKey:'program',active:true}],cohorts:Array.from({length:cohorts},(_,i)=>({id:i?'cohort-api-2':'cohort-api',key:i?'cohort-2':'cohort',programOfferingId:broken?'missing':'offer-api',status:'planned'})),defaultSelection:{organizationId:'org-api',siteId:'site-api',programId:'program-api',cohortId:'cohort-api'}};
 if(attention)dto.sites.push({id:"attention-api",key:"attention",organizationId:"org-api",organizationKey:"org",status:"attention",active:true});
 if(inactive)dto.inactiveSites=[{id:"inactive-api",key:"inactive",organizationId:"org-api",organizationKey:"org",status:"inactive",active:false,managerAuthGateUserId:"owner-guid"},{id:"foreign-api",key:"foreign",organizationId:"other-api",organizationKey:"other",status:"inactive",active:false}];
 if(extraSite)dto.sites.push({id:'site-api-2',key:'site-2',organizationId:'org-api',organizationKey:'org'});
 if(extraOffer)dto.offerings.push({id:'offer-api-2',key:'offer-2',siteId:'site-api',siteKey:'site',programId:'program-api',programKey:'program',active:true});
 if(missingProgram)dto.programs=[];
 if(foreign){dto.sites[0].organizationId='foreign-api';dto.sites[0].organizationKey='foreign';}
 const user={userId:'user',organizationId:'org-api'};
 const mods={
 './context-scope':scopeModule.exports,
 '../session/auth-token.store':{AuthTokenStore:{isOidc:()=>oidc}},
 '@angular/core':{Injectable:()=>c=>c,inject:x=>x,signal,computed:f=>f,effect:f=>effects.push(f),untracked:f=>f()},
 '../realtime/realtime.service':{RealtimeService:{lastEvent:()=>null}},
 './workspace-api.service':{WorkspaceApiService:{load:async()=>dto}},
 '../session/session.service':{SessionService:{session:()=>user,role:()=>role,setPromotion:id=>promotions.push(id)}},
 '../oidc/oidc-application-session.service':{OidcApplicationSessionService:{ready:()=>true,bootstrapResult:()=>({selectedWorkspaceId:'org-api'})}},
 '../api-data/runtime-data-loader.service':{RuntimeDataLoaderService:{invalidate:()=>{},hydrateWorkspace:async(_d,s)=>hydrated.push(s),hydrateContext:async s=>hydrated.push(s)}},
 '../api-data/runtime-data.store':{clearRuntimeData:()=>{}},
 '../notifications/application-notification.service':{ApplicationNotificationService:{error:()=>{}}}
 };
 const m={exports:{}};new Function('exports','module','require',compiled.outputText)(m.exports,m,n=>{assert.ok(Object.hasOwn(mods,n),n);return mods[n]});
 const svc=new m.exports.WorkspaceContextService();effects[1]();
 return {svc,promotions,hydrated,map,key,dto};
}
async function loaded(opts){const f=make(opts);await f.svc.reload();return f;}
for(const oidc of [false,true])for(const restored of [root,site,null])test(`one authorized cohort ${oidc?'OIDC':'STD'} restored ${restored?.level??'none'}`,async()=>{const {svc,promotions,hydrated,map,key}=await loaded({oidc,restored});assert.deepEqual(svc.selection(),cohort);assert.equal(promotions.at(-1),'cohort');assert.deepEqual(hydrated.at(-1),cohort);assert.deepEqual(JSON.parse(map.get(key)),cohort);});
test('parent navigation keeps the only authorized learner cohort',async()=>{const {svc}=await loaded();svc.selectOrganization('org');svc.selectSite('site');svc.selectProgram('program');assert.deepEqual(svc.selection(),cohort);});
test('multiple cohorts preserve a deliberate valid selection',async()=>{const second={...cohort,cohortId:'cohort-2'};const {svc}=await loaded({cohorts:2,restored:second});assert.deepEqual(svc.selection(),second);});
test('admin retains valid organization selection',async()=>{const {svc}=await loaded({role:'admin'});assert.deepEqual(svc.selection(),root);});
test('no cohort means no invented selection',async()=>{const {svc}=await loaded({cohorts:0});assert.equal(svc.selection().cohortId,'');});
test('broken offering never supplies a fallback cohort',async()=>{const {svc}=await loaded({broken:true});assert.equal(svc.selection().cohortId,'');});
test('foreign site cannot create an authorized cohort',async()=>{const {svc}=await loaded({foreign:true});assert.equal(svc.selection().cohortId,'');});

test("missing program cannot be restored or invented",async()=>{const {svc}=await loaded({missingProgram:true,restored:null});assert.equal(svc.selection().cohortId,'');});

for(const oidc of [false,true])for(const restored of [root,site,null])test(`trainer unique hierarchy ${oidc?'OIDC':'STD'} restored ${restored?.level??'none'}`,async()=>{const {svc,promotions,hydrated}=await loaded({role:'formateur',oidc,restored});assert.deepEqual(svc.selection(),cohort);assert.equal(promotions.at(-1),'cohort');assert.deepEqual(hydrated.at(-1),cohort);assert.equal(svc.cohorts().length,1);});
for(const opts of [{cohorts:2},{extraSite:true},{extraOffer:true}])test(`trainer preserves broader workspace ${JSON.stringify(opts)}`,async()=>{const {svc}=await loaded({role:'formateur',...opts});assert.deepEqual(svc.selection(),root);});
for(const opts of [{cohorts:0},{broken:true},{foreign:true},{missingProgram:true}])test(`trainer cannot invent cohort ${JSON.stringify(opts)}`,async()=>{const {svc}=await loaded({role:'formateur',...opts});assert.equal(svc.selection().cohortId,'');});
test('trainer retains its single hierarchy through parent selection',async()=>{const {svc}=await loaded({role:'formateur'});svc.selectOrganization('org');svc.selectSite('site');svc.selectProgram('program');assert.deepEqual(svc.selection(),cohort);});

for (const oidc of [false,true]) test(`site responsible identity survives workspace hydration ${oidc?'OIDC':'STD'}`,async()=>{const {svc}=await loaded({role:'admin',oidc,managerId:'owner-guid'});assert.equal(svc.sites()[0].managerAuthGateUserId,'owner-guid');assert.equal(svc.sites()[0].manager,'Sam Test ECSR');});
test('legacy site keeps a null manager identity without guessing from display name',async()=>{const {svc}=await loaded({role:'admin'});assert.equal(svc.sites()[0].managerAuthGateUserId,null);});

for(const oidc of [false,true]) test(`administrative inactive inventory stays outside operational selection (${oidc?'OIDC':'STD'})`,async()=>{const {svc,dto}=await loaded({role:'admin',oidc,inactive:true,attention:true});assert.deepEqual(svc.administrativeSites().map(x=>x.id),['site','attention','inactive']);assert.deepEqual(svc.sites().map(x=>x.id),['site','attention']);assert.equal(svc.administrativeSites().find(x=>x.id==='inactive').managerAuthGateUserId,'owner-guid');svc.selectSite('inactive');assert.equal(svc.selection().level,'organization');svc.selectSite('attention');assert.equal(svc.selection().siteId,'attention');dto.sites=dto.sites.filter(x=>x.key!=='attention');dto.inactiveSites.push({id:'attention-api',key:'attention',organizationId:'org-api',organizationKey:'org',status:'inactive',active:false});await svc.reload();assert.notEqual(svc.selection().siteId,'attention');assert.ok(svc.administrativeSites().some(x=>x.id==='attention'));assert.ok(!svc.sites().some(x=>x.id==='attention'));dto.inactiveSites=dto.inactiveSites.filter(x=>x.key!=='attention');dto.sites.push({id:'attention-api',key:'attention',organizationId:'org-api',organizationKey:'org',status:'active',active:true});await svc.reload();assert.equal(svc.administrativeSites().filter(x=>x.id==='attention').length,1);assert.ok(svc.sites().some(x=>x.id==='attention'));svc.discardAccessSnapshot();assert.equal(svc.administrativeSites().length,0);});
