// Actual TypeScript classes with isolated browser/router doubles; no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '../src/app');
function load(file, imports) {
  const out = ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
  assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  const mod={exports:{}};
  new Function('require','exports','module',out.outputText)(name=>imports[name] ?? {},mod.exports,mod);
  return mod.exports;
}
const storage=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),clear:()=>data.clear()};};
const signal=v=>{const f=()=>v;f.set=n=>v=n;f.asReadonly=()=>f;f.update=fn=>v=fn(v);return f;};
const registry=new Map();
const core={Injectable:()=>x=>x,Component:()=>x=>x,ChangeDetectionStrategy:{OnPush:1},signal,inject:k=>{assert.ok(registry.has(k),'Unexpected injection');return registry.get(k);}};
const env={environment:{authMode:'oidc',apiBaseUrl:'https://api.test'}};
const safe=load('core/auth-contract/auth-return-url.ts',{});
const hybrid=load('core/session/hybrid-mode.ts',{});
const storeModule=load('core/session/auth-token.store.ts',{'@angular/core':core,'../../environments/environment':env,'./hybrid-mode':hybrid});
const tokensKey=storeModule.AuthTokenStore, routerKey=Symbol(),sessionKey=Symbol(),httpKey=Symbol(),oidcKey=Symbol();
const guard=load('core/session/auth.guard.ts',{'@angular/core':core,'@angular/common/http':{HttpClient:httpKey},'../../environments/environment':env,'../oidc/oidc-application-session.service':{OidcApplicationSessionService:oidcKey},'@angular/router':{Router:routerKey},'rxjs':{firstValueFrom:async v=>v},'./auth-token.store':storeModule,'./session.service':{SessionService:sessionKey},'../auth-contract/auth-return-url':safe}).authGuard;
const auth=load('features/auth/auth.component.ts',{'@angular/core':core,'../../environments/environment':env,'rxjs':{firstValueFrom:async v=>v}}).AuthComponent.prototype;
const chooser=load('features/auth/context-selector.component.ts',{'@angular/core':core,'../../environments/environment':env,'rxjs':{firstValueFrom:async v=>v},'../../core/auth-contract/auth-return-url':safe}).ContextSelectorComponent.prototype;
function fixture(){
  global.sessionStorage=storage();global.localStorage=storage();global.window={};registry.clear();
  const tokens=new tokensKey();tokens.selectLegacy();tokens.setTokens('old-access','refresh');
  const calls=[];const router={createUrlTree:(path,extras)=>({path,extras}),navigateByUrl:async url=>calls.push(url)};
  const identity={userId:'qa',organizationId:'moto',roles:['Trainer'],permissions:['sessions.view']};
  const session={session:()=>identity,hasValidToken:()=>true,applyVerifiedLegacyContext:()=>true,connectAuthenticatedToken(){},disconnect(){calls.push('disconnect');}};
  registry.set(tokensKey,tokens);registry.set(routerKey,router);registry.set(sessionKey,session);registry.set(oidcKey,{ensureReady:async()=>true});registry.set(httpKey,{get:()=>{calls.push('me');return identity;}});
  return {tokens,session,router,calls,identity};
}
const target={url:'/seances?day=1'};
test('multi-organization login retains pending selection and guard redirects without calling business /me',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();
  assert.equal(await auth.postLoginDestination.call({tokens:f.tokens,signInRedirect:()=>'/seances',authGate:{listContexts:()=>({memberships:[{},{}]})}}),'/choisir-espace?returnUrl=%2Fseances');
  assert.equal(f.tokens.isWorkspaceSelectionPending(),true);
  assert.deepEqual(await guard({},target),{path:['/choisir-espace'],extras:{queryParams:{returnUrl:target.url}}});
  assert.deepEqual(f.calls,[]);
});
test('pending workspace selection survives reload and token refresh',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();f.tokens.setTokens('new-access','new-refresh');
  const restored=new tokensKey();registry.set(tokensKey,restored);
  assert.equal(restored.isWorkspaceSelectionPending(),true);assert.equal((await guard({},target)).path[0],'/choisir-espace');
});
test('single organization still verifies server context and opens business route',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();
  assert.equal(await auth.postLoginDestination.call({tokens:f.tokens,signInRedirect:()=>'/seances',authGate:{listContexts:()=>({memberships:[{}]})}}),'/seances');
  assert.equal(f.tokens.isWorkspaceSelectionPending(),false);assert.equal(await guard({},target),true);assert.deepEqual(f.calls,['me']);
});
test('existing discovery failure fallback is unchanged',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();
  assert.equal(await auth.postLoginDestination.call({tokens:f.tokens,signInRedirect:()=>'/accueil',authGate:{listContexts:()=>{throw Error('offline');}}}),'/accueil');
  assert.equal(f.tokens.isWorkspaceSelectionPending(),false);
});
function choice(f,authorized){return {tokens:f.tokens,loading:signal(false),contexts:signal([{organizationId:'moto'}]),error:signal(''),auth:{selectContext:async()=>({accessToken:'chosen'}),logout:()=>f.tokens.clear()},session:f.session,http:{get:()=>({organizations:authorized?[{organizationId:'moto',name:'Moto'}]:[]})},organizationNames:signal({}),route:{snapshot:{queryParamMap:{get:()=>'/seances'}}},router:f.router};}
test('successful verified explicit choice releases guard; /me still required',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();await chooser.open.call(choice(f,true),{organizationId:'moto'});
  assert.equal(f.tokens.isWorkspaceSelectionPending(),false);assert.equal(await guard({},target),true);assert.deepEqual(f.calls,['/seances','me']);
});
test('unauthorized selected organization never navigates to business route',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();await chooser.open.call(choice(f,false),{organizationId:'moto'});
  assert.equal(f.tokens.accessToken(),null);assert.deepEqual(f.calls,['disconnect']);
});
test('clear/logout and SSO switch remove pending state; SSO readiness unchanged',async()=>{
  const f=fixture();f.tokens.requireWorkspaceSelection();f.tokens.clear();assert.equal(f.tokens.isWorkspaceSelectionPending(),false);
  f.tokens.setTokens('again','refresh');f.tokens.requireWorkspaceSelection();f.tokens.selectOidc();assert.equal(f.tokens.isWorkspaceSelectionPending(),false);assert.equal(await guard({},target),true);
});
test('identity-only login keeps chooser required, no business session is connected',async()=>{
  const f=fixture();const calls=[];await auth.completeLogin.call({tokens:f.tokens,needsOrganizationSelection:()=>true,session:{disconnect:()=>calls.push('disconnect')},signInRedirect:()=>'/seances',router:{navigate:async route=>calls.push(route)}},'identity');
  assert.equal(f.tokens.isWorkspaceSelectionPending(),true);assert.deepEqual(calls,['disconnect',['/choisir-espace']]);
});
