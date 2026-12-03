// Run from the Angular project: node --test tests/auth-fix-007-oidc-errors.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const dictionaries=Object.fromEntries(['fr','en'].map(l=>[l,JSON.parse(read(`public/i18n/${l}.json`))]));
const translate=(lang,key)=>key.split('.').reduce((v,k)=>v?.[k],dictionaries[lang])??key;
function load(file,imports={}){
 const result=ts.transpileModule(read(file),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
 assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const module={exports:{}};
 new Function('require','exports','module',result.outputText)(name=>{assert.ok(name in imports,name);return imports[name]},module.exports,module);
 return module.exports;
}
const helper=load('src/app/core/oidc/oidc-error-message.ts');
const {oidcErrorKey}=helper;
for(const lang of ['fr','en']){
 const t=k=>translate(lang,k);
 test(`callback without selected mode has translated message (${lang})`,()=>{
  const key=oidcErrorKey('OIDC_MODE_NOT_SELECTED',t);
  assert.equal(key,'auth.errors.OIDC_MODE_NOT_SELECTED');
  assert.notEqual(t(key),key);
  assert.match(t(key),lang==='fr'?/Aucune session/:/No valid SSO/);
 });
 test(`shared SDK and local dictionary both supported (${lang})`,()=>{
  assert.equal(oidcErrorKey('AUTHGATE_OIDC_TRANSACTION_INVALID',t),'auth.errors.AUTHGATE_OIDC_TRANSACTION_INVALID');
  assert.equal(oidcErrorKey('OIDC_SUBJECT_CHANGED',t),'errors.OIDC_SUBJECT_CHANGED');
  assert.equal(oidcErrorKey('OIDC_CONTEXT_UNAVAILABLE',t),'auth.errors.OIDC_CONTEXT_UNAVAILABLE');
 });
 test(`HTTP status mappings (${lang})`,()=>{
  for(const [status,expected] of [[401,'AUTHGATE_SESSION_EXPIRED'],[403,'AUTHGATE_HTTP_FORBIDDEN'],[429,'AUTHGATE_HTTP_RATE_LIMITED'],[503,'AUTHGATE_HTTP_UNAVAILABLE'],[400,'AUTHGATE_HTTP_FAILURE']]){
   const key=oidcErrorKey('OIDC_BUSINESS_HTTP_'+status,t); assert.equal(key,'auth.errors.'+expected);assert.notEqual(t(key),key);
  }
  assert.equal(oidcErrorKey('PEDAGORA_INVITATION_HTTP_404',t),'auth.errors.AUTHGATE_HTTP_FAILURE');
 });
 test(`unknown and sensitive provider messages cannot leak (${lang})`,()=>{
  for(const code of ['OIDC_UNKNOWN','secret token abc','Error: https://example.test?code=secret','OIDC_X\nsecret','OIDC_.__proto__','']){
   const key=oidcErrorKey(code,t);assert.equal(key,'auth.errors.OIDC_AUTH_ERROR');assert.notEqual(t(key),key);
  }
 });
 test(`gate and existing logout labels are translated (${lang})`,()=>{
  for(const file of ['oidc-application-gate.component.ts','oidc-signout.component.ts']){
   for(const [,key] of read('src/app/core/oidc/'+file).matchAll(/'((?:oidcGate|oidcShared|oidcRegistration)\.[A-Za-z0-9_]+)'/g)) assert.notEqual(t(key),key,key);
  }
  assert.notEqual(t('oidcShared.legacyContextUnavailable'),'oidcShared.legacyContextUnavailable');
 });
}
test('real gate catches missing mode without allowing navigation or retry',async()=>{
 const sym=()=>Symbol();const Session=sym(),Router=sym(),Route=sym(),Translate=sym();
 let navigations=0,completeCalls=0;
 const signal=v=>{const f=()=>v;f.set=n=>v=n;return f};
 const registry=new Map([[Session,{complete:async()=>{completeCalls++;throw new Error('OIDC_MODE_NOT_SELECTED')},canResumeCallback:async()=>false}],[Router,{navigateByUrl:async()=>{navigations++}}],[Route,{}],[Translate,{instant:k=>translate('fr',k)}]]);
 const {OidcApplicationGateComponent:Gate}=load('src/app/core/oidc/oidc-application-gate.component.ts',{
 '@itech-core/authgate':{},'@angular/common':{},'../i18n/translate.pipe':{},'../i18n/translate.service':{TranslateService:Translate},'@angular/forms':{},'@angular/core':{Component:()=>c=>c,inject:k=>registry.get(k),signal},'@angular/router':{Router,ActivatedRoute:Route},'./oidc-application-session.service':{OidcApplicationSessionService:Session},'./oidc-error-message':helper});
 global.location={pathname:'/auth/callback'};
 try {const gate=new Gate();await gate.start();assert.equal(gate.status(),'auth.errors.OIDC_MODE_NOT_SELECTED');assert.equal(gate.retryable(),false);assert.equal(gate.busy(),false);assert.equal(gate.result(),null);assert.equal(completeCalls,1);assert.equal(navigations,0);}finally{delete global.location}
});
