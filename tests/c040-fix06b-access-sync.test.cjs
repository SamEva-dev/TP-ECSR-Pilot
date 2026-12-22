const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'../src/app');
function load(file,modules={}) {
  const name=path.join(root,file);
  const compiled=ts.transpileModule(fs.readFileSync(name,'utf8'),{fileName:name,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
  assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
  const mod={exports:{}};
  new Function('require','exports','module',compiled.outputText)(key=>{assert.ok(Object.hasOwn(modules,key),key);return modules[key];},mod.exports,mod);
  return mod.exports;
}
const snapshot=load('core/session/effective-access-snapshot.ts');
const id={userId:'user-a',organizationId:'org-a'};
const grant='pedagora.learners.view';
const scopeA='pedagora.scope.cohort:site:program:a';
const scopeB='pedagora.scope.cohort:site:program:b';
const data=(roles=['ReadOnly'],permissions=[grant,scopeA],identity=id)=>({...identity,roles,permissions});
const storage=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k),map};};

test('normalizer accepts only same subject and tenant and valid arrays',()=>{
  assert.deepEqual(snapshot.readEffectiveAccess(data(),id),data());
  assert.equal(snapshot.readEffectiveAccess(data([],[],{...id,organizationId:'org-b'}),id),null);
  assert.equal(snapshot.readEffectiveAccess(data([],[],{...id,userId:'user-b'}),id),null);
  assert.equal(snapshot.readEffectiveAccess({...data(),permissions:[{}]},id),null);
  assert.equal(snapshot.readEffectiveAccess({...data(),roles:undefined},id),null);
  assert.equal(snapshot.readEffectiveAccess({...data(),permissions:['']},id),null);
});
test('fingerprint ignores order/duplicates but detects roles, grants and scope changes',()=>{
  assert.equal(snapshot.accessFingerprint(data()),snapshot.accessFingerprint(data(['ReadOnly'],[scopeA,grant,grant])));
  assert.notEqual(snapshot.accessFingerprint(data()),snapshot.accessFingerprint(data(['Trainer'])));
  assert.notEqual(snapshot.accessFingerprint(data()),snapshot.accessFingerprint(data(['ReadOnly'],[grant,scopeB])));
  assert.notEqual(snapshot.accessFingerprint(data()),snapshot.accessFingerprint(data(['ReadOnly'],[scopeA])));
});
test('OIDC product projection excludes scope codes, but Legacy projection includes them',()=>{
  assert.equal(snapshot.matchesUiGrants(data(),['ReadOnly'],[grant],true),true);
  assert.equal(snapshot.matchesUiGrants(data(),['ReadOnly'],[grant],false),false);
  assert.equal(snapshot.matchesUiGrants(data(),['Trainer'],[grant],true),false);
  assert.equal(snapshot.matchesUiGrants(data(),['ReadOnly'],[],true),false);
});
test('unresolved document reset is one-shot even across long delays, stores no grants or tokens',()=>{
  const store=storage();assert.equal(snapshot.reserveAccessReload(store,100),true);
  assert.equal(snapshot.reserveAccessReload(store,10000000),false);
  assert.deepEqual([...store.map.values()],['100']);
  snapshot.clearAccessReload(store);assert.equal(snapshot.reserveAccessReload(store,200),true);
  assert.equal(snapshot.reserveAccessReload({getItem(){throw Error('disabled');}},300),false);
});

// Exercise the actual coordinator with deterministic Angular/HTTP doubles.
// This is not a browser or a real authentication server.
function fixture(t,opts={}){
  const mode=opts.mode??'oidc';let oidc=mode==='oidc',token='token-1',generation={},context={},ready=true;
  let current={...id,roles:['ReadOnly'],permissions:oidc?[grant]:[grant,scopeA]};
  const effects=[],requests=[],destroys=[],calls=[],reloads=[],store=opts.storage??storage();
  let timerFn,visibilityFn;
  const original={setInterval:global.setInterval,clearInterval:global.clearInterval,document:global.document,location:global.location,sessionStorage:global.sessionStorage};
  global.setInterval=fn=>{timerFn=fn;return 1;};global.clearInterval=()=>{};
  global.document={visibilityState:'visible',addEventListener:(name,fn)=>{visibilityFn=fn;},removeEventListener:()=>{}};
  global.location={reload:()=>reloads.push('reload')};global.sessionStorage=store;
  t.after(()=>{for(const destroy of destroys)destroy();for(const e of effects)e.cleanup?.();Object.assign(global,original);});
  const signal=v=>{const f=()=>v;f.set=n=>v=n;f.update=fn=>v=fn(v);return f;};
  const realtime={accessValidationRevision:signal(0),connectionLossRevision:signal(0),connected:signal(true),start:async()=>{calls.push('start');},stop:async()=>{calls.push('stop');}};
  const session={session:()=>current,applyVerifiedLegacyContext:v=>{calls.push('applyLegacy');current={...current,roles:v.roles,permissions:v.permissions};return true;},disconnect:()=>{calls.push('disconnect');current=null;}};
  const tokens={isOidc:()=>oidc,accessToken:()=>token,clear:()=>{calls.push('clearLegacy');token=null;}};
  const oidcService={ready:()=>ready,sessionGeneration:()=>generation,bootstrapResult:()=>context,invalidateProductWorkspace:()=>{calls.push('clearProductOidc');ready=false;context=null;}};
  let refreshResult=true;
  const workspace={discardAccessSnapshot:()=>calls.push('discard'),refreshAfterAccessCheck:async()=>{calls.push('refreshWorkspace');return refreshResult;}};
  class Subject {next(){} complete(){}}
  const http={get:url=>{assert.equal(url,'https://api.test/api/v1/me');let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});requests.push({resolve,reject});return {pipe(){return promise;}};}};
  const core={Injectable:()=>x=>x,signal,computed:fn=>fn,inject:x=>x,effect:fn=>{const e={fn,cleanup:null};effects.push(e);e.fn(cleanup=>e.cleanup=cleanup);},untracked:fn=>fn(),DestroyRef:{onDestroy:fn=>destroys.push(fn)}};
  const router={navigateByUrl:async(url,options)=>{calls.push(['navigate',url,options.replaceUrl]);return true;}};
  const modules={'@angular/core':core,'@angular/common/http':{HttpClient:http},'@angular/router':{Router:router},'rxjs':{Subject,firstValueFrom:v=>v,takeUntil:()=>null,timeout:()=>null},'../../environments/environment':{environment:{apiBaseUrl:'https://api.test'}},'../oidc/oidc-application-session.service':{OidcApplicationSessionService:oidcService},'../realtime/realtime.service':{RealtimeService:realtime},'../workspace/workspace-context.service':{WorkspaceContextService:workspace},'./auth-token.store':{AuthTokenStore:tokens},'./session.service':{SessionService:session},'./effective-access-snapshot':snapshot};
  const {WorkspaceAccessSyncService}=load('core/session/workspace-access-sync.service.ts',modules);
  const svc=new WorkspaceAccessSyncService();
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const rerun=()=>{for(const e of effects){e.cleanup?.();e.fn(cleanup=>e.cleanup=cleanup);}};
  const close=()=>{realtime.connected.set(false);realtime.connectionLossRevision.update(x=>x+1);realtime.accessValidationRevision.update(x=>x+1);rerun();};
  const response=async(value=data(),request=requests.at(-1))=>{request.resolve(value);await flush();};
  const error=async(status,request=requests.at(-1))=>{request.reject({status});await flush();};
  return {svc,calls,requests,reloads,store,close,rerun,response,error,flush,timer:()=>timerFn(),visible:()=>visibilityFn(),
    setRefresh:v=>refreshResult=v,connect:v=>realtime.connected.set(v),invalidate:()=>{realtime.accessValidationRevision.update(x=>x+1);rerun();},change:(identity,credential)=>{current=identity;token=credential??'token-2';generation={};context={};rerun();},
    retry:()=>{svc.retry();rerun();}};
}
test('OIDC initial check ignores scope-only projection difference; starts hub even without a realtime page',async t=>{
  const f=fixture(t);assert.equal(f.svc.blocked(),true);await f.response();assert.equal(f.svc.state(),'ready');assert.deepEqual(f.calls,['start']);assert.equal(f.reloads.length,0);
});
test('same authority after network interruption refreshes caches without signing out or document reload',async t=>{
  const f=fixture(t);await f.response();f.close();assert.equal(f.svc.blocked(),true);await f.response();assert.equal(f.svc.state(),'ready');assert.deepEqual(f.calls,['start','refreshWorkspace']);assert.equal(f.reloads.length,0);
});
for(const mode of ['oidc','legacy'])test(`${mode} confirmed change of cohort scope clears snapshot and resets document once`,async t=>{
  const f=fixture(t,{mode});await f.response();f.close();await f.response(data(['ReadOnly'],[grant,scopeB]));assert.equal(f.svc.state(),'changed');assert.equal(f.reloads.length,1);assert.ok(f.calls.includes('discard'));assert.ok(!f.calls.includes('clearProductOidc'));assert.ok(!f.calls.includes('clearLegacy'));
  f.retry();await f.response(data(['ReadOnly'],[grant,scopeB]));assert.equal(f.reloads.length,1);assert.equal(f.svc.blocked(),true);
});
test('OIDC initial mismatch after one reset remains blocked, without automatic loop',async t=>{
  const store=storage();snapshot.reserveAccessReload(store,1);const f=fixture(t,{storage:store});await f.response(data(['Trainer'],[grant,scopeA]));assert.equal(f.svc.state(),'changed');assert.equal(f.reloads.length,0);assert.ok(f.calls.includes('discard'));
});
test('Legacy token rotation with identical authoritative grants reapplies verified UI projection without reload',async t=>{
  const f=fixture(t,{mode:'legacy'});await f.response();f.change({...id,roles:['ReadOnly'],permissions:[grant]},'rotated');await f.response();assert.ok(f.calls.includes('applyLegacy'));assert.equal(f.svc.state(),'ready');assert.equal(f.reloads.length,0);
});
for(const [mode,status,expected] of [['legacy',403,'clearLegacy'],['oidc',403,'clearProductOidc'],['oidc',401,'clearProductOidc']])test(`${mode} ${status} discards access and returns to sign-in without central logout`,async t=>{
  const f=fixture(t,{mode});await f.response();f.close();await f.error(status);assert.equal(f.svc.state(),'denied');assert.ok(f.calls.includes(expected));assert.ok(f.calls.includes('disconnect'));assert.ok(f.calls.some(x=>Array.isArray(x)&&x[1]==='/connexion?workspaceAccessDenied=1'&&x[2]));assert.equal(f.reloads.length,0);
});
test('authority outage preserves credentials, gates stale data, and retry recovers without forced reload',async t=>{
  const f=fixture(t);await f.error(503);assert.equal(f.svc.state(),'unavailable');assert.ok(f.calls.includes('discard'));assert.ok(!f.calls.includes('disconnect'));f.retry();await f.response();assert.equal(f.svc.state(),'ready');assert.ok(f.calls.includes('refreshWorkspace'));assert.equal(f.reloads.length,0);
});
test('workspace refresh failure after successful check remains blocked',async t=>{
  const f=fixture(t);await f.response();f.setRefresh(false);f.close();await f.response();assert.equal(f.svc.state(),'unavailable');assert.ok(!f.calls.includes('disconnect'));f.setRefresh(true);f.retry();await f.response();assert.equal(f.svc.state(),'ready');
});
test('malformed/cross-tenant response is never installed',async t=>{
  const f=fixture(t,{mode:'legacy'});await f.response(data([],[],{...id,organizationId:'org-b'}));assert.equal(f.svc.state(),'unavailable');assert.ok(!f.calls.includes('applyLegacy'));assert.equal(f.reloads.length,0);
});
test('late denial from prior credential/tenant cannot clear a new session',async t=>{
  const f=fixture(t,{mode:'legacy'});const old=f.requests[0],newId={...id,organizationId:'org-b'};f.change({...newId,roles:['ReadOnly'],permissions:[grant,scopeB]});await f.error(403,old);assert.ok(!f.calls.includes('clearLegacy'));await f.response(data(['ReadOnly'],[grant,scopeB],newId));assert.equal(f.svc.state(),'ready');
});
test('late response after explicit logout cannot reinstall grants or reload',async t=>{
  const f=fixture(t,{mode:'legacy'});const old=f.requests[0];f.svc.pause();await f.response(data(['Trainer'],['other']),old);assert.ok(!f.calls.includes('applyLegacy'));assert.equal(f.reloads.length,0);
});
test('lost connection before first baseline is conservatively reset; no manual F5 needed',async t=>{
  const f=fixture(t);const old=f.requests[0];f.close();await f.response();assert.equal(f.svc.state(),'changed');assert.equal(f.reloads.length,1);await f.response(data(),old);assert.equal(f.reloads.length,1);
});
test('API no-store, scope cache invalidation, shell gating and translations are wired',()=>{
  const read=file=>fs.readFileSync(path.join(root,file),'utf8');const shell=read('layout/app-shell/app-shell.component.html');
  assert.match(shell,/\[class\.hidden\]="accessSync\.blocked\(\)"/);assert.match(shell,/\[attr\.inert\]/);assert.match(shell,/\(click\)="accessSync\.retry\(\)"/);
  assert.match(read('layout/app-shell/app-shell.component.ts'),/providers: \[WorkspaceAccessSyncService\]/);
  assert.match(read('core/workspace/workspace-context.service.ts'),/discardAccessSnapshot\(\): void \{\s*\+\+this\.loadSequence;\s*this\.runtimeData\.invalidate\(\);\s*clearRuntimeData\(\)/);
  const oidc=read('core/oidc/oidc-application-session.service.ts').match(/invalidateProductWorkspace\(\): void \{([\s\S]*?)\n  \}/)[1];assert.match(oidc,/this\.sharedAccess!\.clear\(\)/);assert.doesNotMatch(oidc,/logout|closeCentralSession|signOutGlobally/);
  const me=fs.readFileSync(path.join(root,'../../../PedagoraPilotAPI/src/PedagoraPilot.Api/Controllers/MeController.cs'),'utf8');assert.match(me,/GetCurrentUser[\s\S]*?Response\.Headers\.CacheControl = "no-store"/);
  for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(root,`../../public/i18n/${lang}.json`),'utf8'));for(const key of ['title','checking','unavailable','changed','denied','retry'])assert.ok(d.workspaceAccessSync[key]);}
});

test('OIDC UI role projection is complete but never broadens the business principal',()=>{
  const api=path.join(root,'../../../PedagoraPilotAPI/src/PedagoraPilot.Api');
  const me=fs.readFileSync(path.join(api,'Controllers/MeController.cs'),'utf8');
  const middleware=fs.readFileSync(path.join(api,'Middleware/OidcBusinessContextMiddleware.cs'),'utf8');
  assert.match(middleware,/if \(BusinessCohortScopeResolver\.Applies\(roles\) \|\| EffectiveProductGrantPolicy\.IsReadOnlyOnly\(roles\)\s*\|\|\s*EffectiveProductGrantPolicy\.IsSiteDirectionOnly\(roles\)\)\s*claims\.AddRange\(roles/);
  assert.match(middleware,/context\.Items\[typeof\(VerifiedWorkspaceUiRoles\)\] = new VerifiedWorkspaceUiRoles\(subject, organizationId, roles\.ToArray\(\)\)/);
  assert.ok(middleware.indexOf('if (!authority.Resolved)')<middleware.indexOf('new VerifiedWorkspaceUiRoles'));
  assert.match(me,/User\.Identity\?\.AuthenticationType == "AuthGateOidcBusiness"/);
  assert.match(me,/ui\.Subject != currentUser\.UserId[\s\S]*?ui\.OrganizationId != currentUser\.OrganizationId/);
  assert.match(me,/roles = ui\.Roles;/);
});
test('OIDC direction with no contextual claims has the same UI grants and does not reload endlessly',async t=>{
  const f=fixture(t);f.change({...id,roles:['OrganizationAdministrator'],permissions:['pedagora.organization.manage']});
  await f.response(data(['OrganizationAdministrator'],['pedagora.organization.manage','pedagora.scope.organization']));
  assert.equal(f.svc.state(),'ready');assert.equal(f.reloads.length,0);
});

test('connected hub does not replace periodic authorization verification',async t=>{
  const f=fixture(t);await f.response();const n=f.requests.length;f.timer();f.rerun();
  assert.equal(f.requests.length,n+1);assert.equal(f.svc.state(),'ready');
  await f.response(data(['ReadOnly'],[grant,scopeB]));assert.equal(f.svc.state(),'changed');
});
test('authorization invalidation gates even without a connection loss',async t=>{
  const f=fixture(t);await f.response();f.invalidate();assert.equal(f.svc.blocked(),true);
  await f.response();assert.equal(f.svc.state(),'ready');
});
