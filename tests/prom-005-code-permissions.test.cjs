const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const api=p=>read('../PedagoraPilotAPI/src/'+p);
function policy(roles,permissions,oidc=true){
 const core={Injectable:()=>x=>x,inject:x=>x,computed:f=>f};
 const deps={AuthTokenStore:{isOidc:()=>oidc},SessionService:{session:()=>({roles,permissions,authMode:'authgate'})},WorkspaceContextService:{},environment:{authMode:oidc?'oidc':'legacy'}};
 const source=read('src/app/core/access/access-policy.service.ts');
 const out=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}}).outputText;
 const m={exports:{}};new Function('require','exports','module',out)(n=>n==='@angular/core'?core:deps,m.exports,m);return new m.exports.AccessPolicyService();
}
for (const oidc of [true,false]) {
  for (const role of ['OrganizationAdministrator','OrganizationDirection','SiteDirection','PlatformAdministrator','PedagogicalManager','Trainer','Secretariat','Student','ReadOnly']) {
    test(`creation role ${role} ${oidc?'SSO':'Legacy'}`,()=>{
      const p=policy(['PedagoraPilot.'+role],['pedagora.promotions.manage'],oidc);
      assert.equal(p.can('promotions.create'),['OrganizationAdministrator','OrganizationDirection','SiteDirection','PlatformAdministrator'].includes(role));
    });
  }
  test(`manager retains existing manage grant ${oidc?'SSO':'Legacy'}`,()=>{
    const p=policy(['PedagoraPilot.PedagogicalManager'],['pedagora.promotions.manage'],oidc);
    assert.equal(p.can('promotions.manage'),true);assert.equal(p.can('promotions.create'),false);
  });
}
test('role alone without management permission does not grant OIDC creation',()=>assert.equal(policy(['PedagoraPilot.OrganizationAdministrator'],[]).can('promotions.create'),false));
test('foreign role namespace is not accepted',()=>assert.equal(policy(['Other.OrganizationAdministrator'],['pedagora.promotions.manage']).can('promotions.create'),false));
test('both forms use the existing generator and manually supplied code',()=>{
 const p=read('src/app/features/promotions/promotions.component.ts');const d=read('src/app/features/promotions/create-promotion-drawer/create-promotion-drawer.component.ts');const s=read('src/app/core/api-data/cohort-api-store.service.ts');
 assert.match(p,/copyAutoCode = true/);assert.match(p,/this.copyAutoCode \? this.store.createCode/);assert.match(p,/code: payload.code/);assert.match(d,/autoCode: new FormControl\(true/);assert.match(d,/raw.autoCode \? undefined : raw.code.trim/);assert.match(s,/payload.code\?\.trim\(\) \|\| this.createCode/);
});
test('backend creation gate executes before access to repositories and keeps tenant/scope checks',()=>{
 const s=api('PedagoraPilot.Application/Training/Cohorts/CohortHandlers.cs');assert.ok(s.indexOf('CohortCreationPolicy.Allows(current)')<s.indexOf('await offerings.GetByIdAsync'));assert.match(s,/TenantScope.Ensure\(current, site.OrganizationId\)/);assert.match(s,/ContextualScope.EnsureCanManageProgram/);assert.match(s,/cohorts.CodeExistsAsync/);
});
