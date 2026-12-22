const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=p=>fs.readFileSync(path.join(__dirname,'../src/app',p),'utf8');
const src=read('core/access/statistics-module-availability.service.ts');
function loadService({session={userId:'user-a',organizationId:'org-a'}, workspace=null, permission=true, response=Promise.resolve({enabled:true})}={}) {
  const state={session,workspace,permission,response,requests:[]};
  const signal=value=>{let v=value;const fn=()=>v;fn.set=x=>v=x;fn.asReadonly=()=>fn;return fn;};
  const instances={HttpClient:{get(url){state.requests.push(url);return state.response;}},WorkspaceContextService:{organization:()=>state.workspace},SessionService:{session:()=>state.session},AccessPolicyService:{can:()=>state.permission}};
  const modules={ '@angular/core':{Injectable:()=>x=>x,effect:()=>{},signal,inject:token=>instances[token]},'@angular/common/http':{HttpClient:'HttpClient'},'rxjs':{firstValueFrom:x=>x},'../../environments/environment':{environment:{apiBaseUrl:'https://test.invalid'}},'./access-policy.service':{AccessPolicyService:'AccessPolicyService'},'../workspace/workspace-context.service':{WorkspaceContextService:'WorkspaceContextService'},'../session/session.service':{SessionService:'SessionService'}};
  const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}}).outputText;
  const m={exports:{}};new Function('require','exports','module',compiled)(name=>modules[name],m.exports,m);
  return {state,service:new m.exports.StatisticsModuleAvailabilityService()};
}
test('statistics guard is registered on direct route in addition to roleGuard',()=>assert.match(read('app.routes.ts'),/path: "statistiques",\s*canActivate: \[roleGuard, statisticsModuleGuard\]/));
test('direct F5 checks verified session tenant before workspace hydration',async()=>{const {state,service}=loadService();assert.equal(await service.check(),true);assert.match(state.requests[0],/organizations\/org-a\/modules\/statistics\/status$/);});
test('disabled status and HTTP failure fail closed',async()=>{const {state,service}=loadService({response:Promise.resolve({enabled:false})});assert.equal(await service.check(),false);state.response=Promise.reject(new Error('403'));assert.equal(await service.check(),false);});
test('no permission or foreign requested tenant means no HTTP request',async()=>{const {state,service}=loadService();assert.equal(await service.check('org-b'),false);state.permission=false;assert.equal(await service.check(),false);assert.equal(state.requests.length,0);});
test('late response after identity switch is rejected',async()=>{let resolve;const {state,service}=loadService({response:new Promise(r=>resolve=r)});const result=service.check();state.session={userId:'user-b',organizationId:'org-a'};resolve({enabled:true});assert.equal(await result,false);});
test('late response after tenant switch is rejected',async()=>{let resolve;const {state,service}=loadService({response:new Promise(r=>resolve=r)});const result=service.check();state.session={userId:'user-a',organizationId:'org-b'};resolve({enabled:true});assert.equal(await result,false);});
test('menu availability cannot be reused by another user in same organization',async()=>{const {state,service}=loadService({workspace:{apiId:'org-a'}});await service.refresh();assert.equal(service.isEnabledForCurrentOrganization(),true);state.session={userId:'user-b',organizationId:'org-a'};assert.equal(service.isEnabledForCurrentOrganization(),false);});
test('routed administration refreshes module availability after accepted PUT',()=>{const s=read('features/administration/administration.component.ts');assert.ok(s.indexOf('await this.statisticsAvailability.refresh(organizationId)')>s.indexOf('this.lastDto = dto;',s.indexOf('private persist(')));});
test('studio seeds only missing revision from matching organization administration',()=>{const s=read('features/administration/branding/branding-studio.component.ts');const h=read('core/branding/branding-initialization.ts');assert.match(s,/resolveBrandingConfiguration\(id,state,\(\)=>firstValueFrom\(this.administration.get\(id\)\)\)/);assert.match(s,/if\(!current\(\)\)return;\s*this.state.set\(state\);\s*this.config.set\(withValidColors\(saved\)\)/);assert.match(h,/const saved = state.draft\?\.configuration \?\? state.published\?\.configuration;\s*if \(saved\) return saved/);assert.match(h,/state.hasStoredState !== false/);assert.match(h,/if \(admin.organizationId !== organizationId\) throw/);for(const field of ['name: admin.logoLabel','tagline: admin.loginTagline','primaryColor: admin.primaryColor','secondaryColor: admin.secondaryColor'])assert.ok(h.includes(field));});
test('contact validation translated in both dictionaries',()=>{for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(__dirname,`../public/i18n/${lang}.json`),'utf8'));for(const k of ['postalCodeInvalid','websiteInvalid'])assert.ok(d.organizationAdmin.api[k]);}});
