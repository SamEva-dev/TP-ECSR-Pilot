// Real TypeScript source with deterministic transport/router doubles (not Angular E2E).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '../src/app');
function load(file, imports) {
  const output = ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
  assert.deepEqual(output.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
  const mod={exports:{}};
  new Function('require','exports','module',output.outputText)(key=>{assert.ok(Object.hasOwn(imports,key),key);return imports[key];},mod.exports,mod);
  return mod.exports;
}
const env={environment:{apiBaseUrl:'https://api.example',authGateBaseUrl:'https://auth.example'}};
const key={tokens:Symbol(),session:Symbol(),refresh:Symbol(),http:Symbol(),router:Symbol(),oidc:Symbol(),backend:Symbol()};
// Minimal asynchronous observable double to exercise the service's map/catch/finalize paths.
// This does not claim to verify RxJS implementation, browser networking or server rotation.
function observable(run){return {run,pipe(...ops){return ops.reduce((current,op)=>op(current),this);}};}
const rx={map:fn=>src=>observable(async()=>fn(await src.run())),catchError:fn=>src=>observable(async()=>{try{return await src.run();}catch(e){return fn(e).run();}}),finalize:fn=>src=>observable(async()=>{try{return await src.run();}finally{fn();}}),shareReplay:()=>src=>{let p;return observable(()=>p??=src.run());},throwError:fn=>observable(async()=>{throw fn();}),firstValueFrom:async x=>typeof x?.run==='function'?x.run():x};
function fixture(opts={}) {
  let access='old-token', refresh='old-refresh', oidc=false, valid=opts.valid??true, pending=false;
  let identity={userId:'user-a',organizationId:'org-a',roles:['owner'],permissions:['read']};
  let httpCalls=0,refreshCalls=0,cleared=0,disconnected=0,applied=0;
  const tokens={isOidc:()=>oidc,accessToken:()=>access,getRefreshToken:()=>refresh,rememberMe:()=>false,isWorkspaceSelectionPending:()=>pending,
    setTokens:(a,r)=>{access=a;refresh=r;},clear:()=>{access=null;refresh=null;cleared++;}};
  const session={session:()=>identity,hasValidToken:()=>valid&&!!access,disconnect:()=>{identity=null;disconnected++;},
    updateAuthenticatedToken:()=>{valid=true;},applyVerifiedLegacyContext:v=>{applied++;return !!identity&&v.userId===identity.userId&&v.organizationId===identity.organizationId;}};
  const router={navigated:opts.navigated??true,createUrlTree:(path,extras)=>({path,extras})};
  const oidcService={ensureReady:async()=>false,resumeAfterReload:async()=>false,sessionExpired:()=>!!opts.expired};
  const registry=new Map([[key.tokens,tokens],[key.session,session],[key.router,router],[key.oidc,oidcService],[key.backend,{}]]);
  const core={Injectable:()=>x=>x,inject:k=>{assert.ok(registry.has(k));return registry.get(k);}};
  const shared={'@angular/core':core,'../../environments/environment':env,'./auth-token.store':{AuthTokenStore:key.tokens},'./session.service':{SessionService:key.session},rxjs:rx};
  class HttpClient {post(url,body){assert.equal(url,'https://auth.example/api/Auth/refresh');assert.equal(body.refreshToken,'old-refresh');refreshCalls++;return observable(async()=>opts.refresh?opts.refresh():({accessToken:'new-token',refreshToken:'new-refresh'}));}}
  const serviceModule=load('core/session/auth-refresh.service.ts',{...shared,'@angular/common/http':{HttpBackend:key.backend,HttpClient}});
  const service=new serviceModule.AuthRefreshService();registry.set(serviceModule.AuthRefreshService,service);
  registry.set(key.http,{get:()=>{httpCalls++;return Promise.resolve().then(()=>opts.get?opts.get(httpCalls,api):identity);}});
  const guard=load('core/session/auth.guard.ts',{...shared,'@angular/common/http':{HttpClient:key.http},'@angular/router':{Router:key.router},'../oidc/oidc-application-session.service':{OidcApplicationSessionService:key.oidc},'./auth-refresh.service':serviceModule,'../auth-contract/auth-return-url':{safeReturnUrl:x=>x}}).authGuard;
  const api={tokens,session,service,guard:()=>guard({}, {url:'/promotions'}),rotate:()=>tokens.setTokens('new-token','new-refresh'),switchOrg:()=>{identity={...identity,organizationId:'org-b'};tokens.setTokens('other-token','other-refresh');},switchOidc:()=>{oidc=true;},stats:()=>({httpCalls,refreshCalls,cleared,disconnected,applied}),isTemporary:serviceModule.isTemporarySessionFailure};
  return api;
}
for(const status of [0,408,429,500,502,503,599]) test(`Legacy temporary refresh HTTP ${status} preserves credentials without retry`,async()=>{
  const f=fixture({refresh:()=>{throw {status};}});
  await assert.rejects(f.service.refreshAccessToken().run(),e=>e.status===status);
  assert.equal(f.tokens.accessToken(),'old-token');assert.equal(f.tokens.getRefreshToken(),'old-refresh');assert.equal(f.stats().cleared,0);assert.equal(f.stats().refreshCalls,1);
});
for(const status of [400,401,403]) test(`Legacy definitive refresh HTTP ${status} clears credentials`,async()=>{
  const f=fixture({refresh:()=>{throw {status};}});await assert.rejects(f.service.refreshAccessToken().run(),e=>e.status===status);
  assert.equal(f.tokens.accessToken(),null);assert.equal(f.stats().disconnected,1);
});
test('concurrent refresh callers use the same in-flight observable; rotation is applied once',async()=>{const f=fixture();const a=f.service.refreshAccessToken(),b=f.service.refreshAccessToken();assert.equal(a,b);assert.deepEqual(await Promise.all([a.run(),b.run()]),['new-token','new-token']);assert.equal(f.stats().refreshCalls,1);assert.equal(f.tokens.getRefreshToken(),'new-refresh');});
test('late refresh cannot overwrite a newly selected workspace',async()=>{let resolve;const f=fixture({refresh:()=>new Promise(r=>resolve=r)});const p=f.service.refreshAccessToken().run();await Promise.resolve();f.switchOrg();resolve({accessToken:'new-token',refreshToken:'new-refresh'});await assert.rejects(p,/AUTH_SESSION_CHANGED/);assert.equal(f.tokens.accessToken(),'other-token');assert.equal(f.stats().cleared,0);});
test('guard reverifies once when the same identity receives a replacement token during /me',async()=>{const f=fixture({get:(n,api)=>{if(n===1)api.rotate();return api.session.session();}});assert.equal(await f.guard(),true);assert.equal(f.stats().httpCalls,2);assert.equal(f.stats().applied,1);assert.equal(f.stats().cleared,0);});
test('guard refuses stale workspace response and preserves newly selected credentials',async()=>{const f=fixture({get:(_n,api)=>{const old=api.session.session();api.switchOrg();return old;}});assert.equal(await f.guard(),false);assert.equal(f.stats().applied,0);assert.equal(f.tokens.accessToken(),'other-token');});
test('guard aborts navigation on temporary /me outage without clearing credentials',async()=>{const f=fixture({get:()=>{throw {status:503};}});assert.equal(await f.guard(),false);assert.equal(f.stats().cleared,0);assert.equal(f.stats().applied,0);});
test('guard rejects authoritative denial on /me and clears credentials',async()=>{const f=fixture({get:()=>{throw {status:403};}});assert.deepEqual((await f.guard()).path,['/connexion']);assert.equal(f.stats().cleared,1);});
test('expired Legacy token + temporary refresh failure retains credentials and cancels navigation',async()=>{const f=fixture({valid:false,refresh:()=>{throw {status:0};}});assert.equal(await f.guard(),false);assert.equal(f.tokens.getRefreshToken(),'old-refresh');assert.equal(f.stats().cleared,0);assert.equal(f.stats().httpCalls,0);});
test('first navigation with unavailable authority fails closed, without clearing credentials',async()=>{const f=fixture({navigated:false,get:()=>{throw {status:503};}});const result=await f.guard();assert.deepEqual(result.path,['/connexion']);assert.equal(result.extras.queryParams.legacyContextUnavailable,'1');assert.equal(f.stats().cleared,0);});
test('OIDC confirmed expiry is distinguished from workspace denial in navigation',async()=>{const f=fixture({expired:true});f.switchOidc();assert.equal((await f.guard()).extras.queryParams.sessionExpired,'1');assert.equal(f.stats().refreshCalls,0);});
// Run the actual UI-only expiry methods on a service prototype, without Angular instantiation.
const oidcModule=load('core/oidc/oidc-application-session.service.ts',{'@angular/core':{Injectable:()=>x=>x},'oidc-client-ts':{},'@itech-core/authgate':{},'../session/auth-token.store':{},'./shared-session-resume':{},'../../environments/environment':{}});
const proto=oidcModule.OidcApplicationSessionService.prototype;
const jwt=exp=>'a.'+Buffer.from(JSON.stringify({exp})).toString('base64url')+'.b';
function expiryFixture(token,status='authenticated',mode=true,ready=true){return {tokens:{isOidc:()=>mode},sharedSession:{getAccessToken:()=>token,state:()=>({status})},ready:()=>ready};}
test('expiry advisory activates only near expiry and never modifies authorization',()=>{const now=Math.floor(Date.now()/1000);assert.equal(proto.expiryWarning.call(expiryFixture(jwt(now+300))),false);assert.equal(proto.expiryWarning.call(expiryFixture(jwt(now+60))),true);assert.equal(proto.expiryWarning.call(expiryFixture(jwt(now-1))),false);});
test('expiry advisory ignores malformed tokens and non-OIDC modes or unavailable context',()=>{const now=Math.floor(Date.now()/1000);for(const f of [expiryFixture('bad'),expiryFixture(null),expiryFixture(jwt(now+60),'authenticated',false),expiryFixture(jwt(now+60),'authenticated',true,false)])assert.equal(proto.expiryWarning.call(f),false);});
test('only confirmed expired SDK state yields expiry-specific message',()=>{assert.equal(proto.sessionExpired.call(expiryFixture(null,'expired')),true);assert.equal(proto.sessionExpired.call(expiryFixture(null,'anonymous')),false);assert.equal(proto.sessionExpired.call(expiryFixture(null,'unavailable')),false);});
