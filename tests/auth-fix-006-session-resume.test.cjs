// Run from the Angular project: node --test tests/auth-fix-006-session-resume.test.cjs
// Exercise the real service/guard source with deterministic test doubles; no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '../src/app');
const epoch = 'a'.repeat(64);
const changedEpoch = 'b'.repeat(64);
const namespace = 'test-client';
const epochKey = namespace + ':logout-epoch';
const key = namespace + ':pedagora-resume';
const pending = key + ':pending';
const makeStorage = () => {
  const map = new Map();
  return {getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k,String(v)), removeItem:k=>map.delete(k), entries:()=>[...map]};
};
function loadTs(file, imports) {
  const input = fs.readFileSync(path.join(root,file),'utf8');
  const output = ts.transpileModule(input,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
  assert.equal(output.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  const mod={exports:{}};
  new Function('require','exports','module',output.outputText)(name=>{
    if (!(name in imports)) throw Error('Unexpected import '+name);
    return imports[name];
  },mod.exports,mod);
  return mod.exports;
}
const helper=loadTs('core/oidc/shared-session-resume.ts',{});
function fixture(options={}) {
  global.sessionStorage=options.tab ?? makeStorage();
  global.localStorage=options.local ?? makeStorage();
  if (!localStorage.getItem(epochKey)) localStorage.setItem(epochKey,epoch);
  global.location={href:'https://app.example/accueil',origin:'https://app.example',pathname:'/accueil',search:''};
  global.history={replaceState(){}};
  let token=null, identity={status:'anonymous'}, state={status:'idle'}, mode=options.mode ?? 'oidc';
  let calls=[], effects=[];
  const signal=value=>{let current=value;const fn=()=>current;fn.set=v=>{current=v};return fn;};
  const tokenStore={isOidc:()=>mode==='oidc',selectOidc:()=>{mode='oidc'},selectLegacy:()=>{mode='legacy'},clear(){}};
  const auth={state:()=>identity,getAccessToken:()=>token,start:async url=>{calls.push(['start',url]); if(options.fail) throw Error('unavailable');},
    complete:async()=>{token='secret-token';identity={status:'authenticated',identity:{subject:options.subject ?? 'owner'}};return '/accueil';},
    clearLocal:()=>{token=null;identity={status:'anonymous'};},renew:async()=>{}};
  const workspace={id:'org-a',label:'Org A'};
  const access={state:()=>state,allows:()=>state.status==='ready'&&!!token,clear:()=>{state={status:'idle'}},
    discover:async()=>{calls.push(['discover']);state=options.noAccess?{status:'no_access',workspaces:[],workspaceId:null}:{status:'select_workspace',workspaces:[workspace],workspaceId:null};return state;},
    selectWorkspace:async id=>{calls.push(['select',id]);state={status:'ready',workspaces:[workspace],workspaceId:id,permissions:['read'],roles:['owner']};return state;}};
  const logout={logout:async()=>{auth.clearLocal();localStorage.setItem(epochKey,changedEpoch);return {otherTabs:'signalled',pendingTransaction:'cleared',remote:'revoked'};},closeCentralSession(){}};
  const config={storageNamespace:namespace};
  const gate={AuthGateSession:Symbol(),AuthGateAccess:Symbol(),AuthGateLogout:Symbol(),AUTHGATE_CONFIG:Symbol(),safeAuthGateLandingUrl:(url,fallback)=>url.startsWith('/')&&!url.startsWith('//')?url:fallback};
  const tokens={AuthTokenStore:Symbol()};
  const registry=new Map([[gate.AuthGateSession,auth],[gate.AuthGateAccess,access],[gate.AuthGateLogout,logout],[gate.AUTHGATE_CONFIG,config],[tokens.AuthTokenStore,tokenStore]]);
  const angular={Injectable:()=>klass=>klass,computed:fn=>fn,signal,inject:key=>{assert.ok(registry.has(key),'missing injection');return registry.get(key);},effect:fn=>{effects.push(fn);fn();}};
  const env={authMode:'oidc',useSharedAuthGate:true,apiBaseUrl:'https://api.example',oidc:{authority:'https://auth.example',clientId:'client'}};
  const serviceModule=loadTs('core/oidc/oidc-application-session.service.ts',{'@angular/core':angular,'oidc-client-ts':{},'@itech-core/authgate':gate,'../session/auth-token.store':tokens,'../../environments/environment':{environment:env},'./shared-session-resume':helper});
  const service=new serviceModule.OidcApplicationSessionService();
  const router={createUrlTree:(path,extras)=>({path,extras})};
  const routerModule={Router:Symbol()};
  registry.set(serviceModule.OidcApplicationSessionService,service);registry.set(routerModule.Router,router);
  const guard=loadTs('core/session/auth.guard.ts',{'@angular/common/http':{},'../../environments/environment':{environment:env},'@angular/core':angular,'../oidc/oidc-application-session.service':serviceModule,'@angular/router':routerModule,'rxjs':{},'./auth-refresh.service':{},'./auth-token.store':tokens,'./session.service':{},'../auth-contract/auth-return-url':{safeReturnUrl:x=>x}}).authGuard;
  return {service,guard,auth,access,calls,tab:sessionStorage,local:localStorage,runEffects:()=>effects.forEach(fn=>fn())};
}
const hint=(subject='owner',e=epoch)=>JSON.stringify({subject,epoch:e});
function callback(){global.location.href='https://app.example/auth/callback?code=x&state=y';global.location.pathname='/auth/callback';}
test('new visitor does not auto redirect',async()=>{const f=fixture();assert.equal(await f.service.resumeAfterReload('/accueil'),false);assert.deepEqual(f.calls,[]);});
test('successful callback + workspace establishes nonsecret hint; refresh guard starts one new code flow',async()=>{
  const f=fixture();callback();const result=await f.service.complete();assert.equal(result.response.state,'ready');assert.equal(f.tab.getItem(key),hint());assert.ok(!JSON.stringify(f.tab.entries()).includes('secret-token'));
  const next=fixture({tab:f.tab,local:f.local});assert.equal(await next.guard({}, {url:'/accueil?view=1'}),false);assert.deepEqual(next.calls,[['start','/accueil?view=1']]);assert.equal(next.tab.getItem(key),null);assert.equal(next.tab.getItem(pending),hint());
  const returned=fixture({tab:next.tab,local:next.local});callback();const restored=await returned.service.complete();assert.equal(restored.response.state,'ready');assert.equal(returned.tab.getItem(pending),null);assert.equal(returned.tab.getItem(key),hint());assert.equal(await returned.guard({}, {url:'/accueil'}),true);
});
test('concurrent guard recovery does not initiate a second code flow',async()=>{const f=fixture();f.tab.setItem(key,hint());assert.deepEqual(await Promise.all([f.service.resumeAfterReload('/accueil'),f.service.resumeAfterReload('/accueil')]),[true,true]);assert.equal(f.calls.length,1);});
test('failed redirect consumes marker; guard falls back to login; next reload does not loop',async()=>{const f=fixture({fail:true});f.tab.setItem(key,hint());const value=await f.guard({}, {url:'/accueil'});assert.deepEqual(value.path,['/connexion']);assert.equal(f.tab.getItem(key),null);assert.equal(f.tab.getItem(pending),null);const next=fixture({tab:f.tab,local:f.local});assert.equal(await next.service.resumeAfterReload('/accueil'),false);});
test('different central identity is rejected before business discovery',async()=>{const f=fixture({subject:'other'});f.tab.setItem(pending,hint());callback();await assert.rejects(f.service.complete(),/OIDC_SUBJECT_CHANGED/);assert.equal(f.auth.getAccessToken(),null);assert.deepEqual(f.calls,[]);});
test('logout epoch changed in another tab prevents resume',async()=>{const f=fixture();f.tab.setItem(key,hint());f.local.setItem(epochKey,changedEpoch);assert.equal(await f.service.resumeAfterReload('/accueil'),false);assert.deepEqual(f.calls,[]);});
test('explicit local logout clears hint before next load',async()=>{const f=fixture();f.tab.setItem(key,hint());await f.service.clearLocal();const next=fixture({tab:f.tab,local:f.local});assert.equal(await next.service.resumeAfterReload('/accueil'),false);});
test('switch to Standard disables recovery',async()=>{const f=fixture();f.tab.setItem(key,hint());await f.service.prepareLegacyLogin();assert.equal(f.tab.getItem(key),null);assert.equal(await f.service.resumeAfterReload('/accueil'),false);});
test('interrupted callback cannot restart automatic flow',async()=>{const f=fixture();f.tab.setItem(key,hint());f.tab.setItem(pending,hint());assert.equal(await f.service.resumeAfterReload('/accueil'),false);assert.deepEqual(f.calls,[]);});
test('observed identity loss clears resume hint',async()=>{const f=fixture();callback();await f.service.complete();f.runEffects();assert.ok(f.tab.getItem(key));f.auth.clearLocal();f.runEffects();assert.equal(f.tab.getItem(key),null);});
test('malformed hint and epoch mismatch are denied',()=>{assert.equal(helper.readResumeHint('{',epoch),null);assert.equal(helper.readResumeHint(hint(),changedEpoch),null);assert.equal(helper.readResumeHint(hint(),null),null);assert.equal(helper.readResumeHint(hint(),epoch).subject,'owner');});

test('no authorized workspace after resume is not granted access',async()=>{const f=fixture({noAccess:true});f.tab.setItem(pending,hint());callback();const result=await f.service.complete();assert.equal(result.response.state,'no_access');assert.equal(f.tab.getItem(key),null);assert.equal(await f.service.ensureReady(),false);});
test('central logout clears the tab hint',async()=>{const f=fixture();f.tab.setItem(key,hint());await f.service.signOutGlobally();assert.equal(f.tab.getItem(key),null);assert.equal(f.tab.getItem(pending),null);});
test('explicit SSO start clears old recovery identity',async()=>{const f=fixture();f.tab.setItem(key,hint());f.tab.setItem(pending,hint());await f.service.begin('/accueil');assert.equal(f.tab.getItem(key),null);assert.equal(f.tab.getItem(pending),null);assert.deepEqual(f.calls,[['start','/accueil']]);});
