const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
const root=path.join(__dirname,'../src/app');
function load(file,modules,exportsList){
  const source=fs.readFileSync(path.join(root,file),'utf8');
  // Only named imports in these functional files; mock framework dependencies,
  // but execute the actual interceptor/guard logic, not a copied implementation.
  const converted=source.replace(/import type[^;]+;/g,'').replace(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["'];/g,
    (_,names,name)=>'const {'+names+'}=require('+JSON.stringify(name)+');').replace(/export const /g,'const ');
  const code=stripTypeScriptTypes(converted,{mode:'strip'});
  return new Function('require',code+'\nreturn {'+exportsList.join(',')+'};')(name=>{
    assert.ok(Object.hasOwn(modules,name),name);return modules[name];
  });
}
const binding=require('../src/app/core/oidc/shared-workspace-binding.ts');
function fixture(shared=true){
  let state={status:'ready',workspaceId:'a'}, token='token-a', context={selectedWorkspaceId:'a'};
  let getToken=async()=>token;
  let sent=[], resolve, reject;
  const response=new Promise((yes,no)=>{resolve=yes;reject=no;});
  // Minimal one-emission observable transport: asynchronous responses, error
  // propagation and operators used by this interceptor, not Angular integration.
  const obs=p=>({promise:Promise.resolve(p),pipe(...ops){return ops.reduce((v,op)=>op(v),this);}});
  const rx={from:obs,switchMap:f=>x=>obs(x.promise.then(v=>f(v).promise)),
    map:f=>x=>obs(x.promise.then(f)),catchError:f=>x=>obs(x.promise.catch(e=>f(e).promise)),
    throwError:f=>obs(Promise.reject(f()))};
  const headers=(values={})=>({has:k=>Object.hasOwn(values,k),get:k=>values[k]??null,
    delete:k=>headers(Object.fromEntries(Object.entries(values).filter(([key])=>key!==k))),
    values});
  const req=(url='https://api.test/api/v1/me',h={})=>({url,headers:headers(h),clone(opts){return req(url,opts.headers?.values??{...h,...opts.setHeaders});}});
  const sdk={AUTHGATE_CONFIG:{},AuthGateAccess:{state:()=>state,allows:()=>true},
    AuthGateSession:{getAccessToken:()=>token},resolveAuthGateApiUrl:url=>url.startsWith('https://api.test/')?url:null,
    authGateHttpInterceptor:(r,next)=>next(r.clone({setHeaders:{Authorization:'Bearer '+token}}))};
  const session={bootstrapResult:()=>context,ready:()=>!!context,accessTokenForApi:()=>getToken()};
  global.document={baseURI:'https://app.test/'};
  const {oidcApiInterceptor}=load('core/oidc/oidc-api.interceptor.ts',{
    '@angular/common/http':{},'@angular/core':{inject:x=>x},'@itech-core/authgate':sdk,
    './shared-workspace-binding':binding,'../../environments/environment':{environment:{useSharedAuthGate:shared,apiBaseUrl:'https://api.test'}},
    rxjs:rx,'./oidc-application-session.service':{OidcApplicationSessionService:session}},['oidcApiInterceptor']);
  const run=(url,h)=>oidcApiInterceptor(req(url,h),r=>{sent.push(r);return obs(response);}).promise;
  return {run,sent,resolve,reject,change:()=>{state={status:'ready',workspaceId:'b'};context={selectedWorkspaceId:'b'};token='token-b';},
    rotate:()=>{token='token-rotated';},sameWorkspace:()=>{state={...state};context={...context};},getToken:f=>{getToken=f;}};
}
for(const shared of [true,false]){
  test(`${shared?'shared':'non-shared'}: current response passes`,async()=>{const f=fixture(shared);const p=f.run();await Promise.resolve();f.resolve({data:'a'});assert.deepEqual(await p,{data:'a'});assert.equal(f.sent[0].headers.get('X-Workspace-Id'),'a');});
  test(`${shared?'shared':'non-shared'}: old workspace response rejected`,async()=>{const f=fixture(shared);const p=f.run();await Promise.resolve();f.change();f.resolve({data:'a'});await assert.rejects(p,e=>e.code==='OIDC_CONTEXT_UNAVAILABLE');});
  test(`${shared?'shared':'non-shared'}: old workspace 403 is not attributed to current workspace`,async()=>{const f=fixture(shared);const p=f.run();await Promise.resolve();f.change();f.reject({status:403});await assert.rejects(p,e=>e.status===0);});
  test(`${shared?'shared':'non-shared'}: same workspace, different generation rejected`,async()=>{const f=fixture(shared);const p=f.run();await Promise.resolve();f.sameWorkspace();f.resolve({});await assert.rejects(p,e=>e.status===0);});
  test(`${shared?'shared':'non-shared'}: public invitation strips credentials`,async()=>{const f=fixture(shared);const p=f.run('https://api.test/api/v1/access/invitations/prepare',{Authorization:'Bearer stale','X-Workspace-Id':'a'});f.resolve({});await p;assert.equal(f.sent[0].headers.has('Authorization'),false);assert.equal(f.sent[0].headers.has('X-Workspace-Id'),false);});
}
test('non-shared: switch while token lookup pending does not dispatch',async()=>{const f=fixture(false);let finish;f.getToken(()=>new Promise(r=>finish=r));const p=f.run();f.change();finish('token-a');await assert.rejects(p,e=>e.status===0);assert.equal(f.sent.length,0);});
test('shared: rotated token prevents late response installation',async()=>{const f=fixture();const p=f.run();f.rotate();f.resolve({});await assert.rejects(p,e=>e.status===0);});
test('current server denial retains 403',async()=>{const f=fixture();const p=f.run();f.reject({status:403});await assert.rejects(p,e=>e.status===403);});
function legacyGuard({permission=true,membership=true,role='stagiaire',fallback='/accueil'}={}){
  return load('core/session/role.guard.ts',{
    './auth-token.store':{AuthTokenStore:{isOidc:()=>false}},'@angular/core':{inject:x=>x},
    '../oidc/oidc-application-session.service':{OidcApplicationSessionService:{}},
    '@angular/router':{Router:{createUrlTree:parts=>parts[0]}},
    '../access/access-policy.service':{AccessPolicyService:{can:()=>permission,hasAnyRole:()=>membership,defaultPath:()=>fallback}},
    './session.service':{SessionService:{role:()=>role}},
  },['roleGuard']).roleGuard;
}
test('legacy guard: permission AND explicit UI role required',()=>assert.equal(legacyGuard()({data:{permission:'students.view',roles:['direction']}},{url:'/stagiaires'}),'/accueil'));
test('legacy guard: explicit membership required',()=>assert.equal(legacyGuard({membership:false})({data:{permission:'students.view',membershipRoles:['jury']}},{url:'/jury'}),'/accueil'));
test('legacy guard: permission alone allowed',()=>assert.equal(legacyGuard({membership:false})({data:{permission:'students.view'}},{url:'/stagiaires'}),true));
test('legacy guard: permission denial cannot loop through same URL',()=>assert.equal(legacyGuard({permission:false,fallback:'/stagiaires'})({data:{permission:'students.view'}},{url:'/stagiaires?x=1'}),'/connexion'));
