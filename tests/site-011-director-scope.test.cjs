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
for(const oidc of [true,false]) test(`director menu permissions, ${oidc?'SSO':'Standard'}`,()=>{
 const p=policy(['PedagoraPilot.SiteDirection'],['home.view','access.manage','sites.manage','sites.delete','organization.manage','access.privileged.manage','pedagora.sessions.manage'],oidc);
 assert.equal(p.can('sites.workspace.view'),true);assert.equal(p.can('access.siteDirectory.view'),true);
 for(const x of ['sites.manage','sites.delete','organization.dashboard','organization.commercial.read','organization.ownership.transfer','administration.manage','access.manage','access.privileged.manage'])assert.equal(p.can(x),false,x);
 assert.equal(p.can('sessions.manage'),true);
});
test('no directory or local workspace permission invented when authority grants are absent',()=>{
 const p=policy(['PedagoraPilot.SiteDirection'],[]);assert.equal(p.can('access.siteDirectory.view'),false);assert.equal(p.can('sites.workspace.view'),false);
});
test('owner retains admin routes and site writes; conflicting role fails closed',()=>{
 const perms=['pedagora.sites.view','pedagora.sites.manage','pedagora.access.manage'];
 const owner=policy(['PedagoraPilot.OrganizationAdministrator'],perms);for(const x of ['sites.workspace.view','sites.manage','access.manage'])assert.equal(owner.can(x),true,x);
 assert.equal(owner.can('access.siteDirectory.view'),false);
 const bad=policy(['PedagoraPilot.SiteDirection','PedagoraPilot.OrganizationAdministrator'],perms);for(const x of ['sites.workspace.view','sites.manage','access.manage','access.siteDirectory.view'])assert.equal(bad.can(x),false,x);
});
test('backend local scope source uses exact tenant, identity, live member, active responsibility and no cohorts',()=>{
 const source=api('PedagoraPilot.Application/Access/Assignments/BusinessCohortScopeReader.cs');
 const method=source.slice(source.indexOf('public async Task<Guid[]> ReadManagedSiteIdsAsync'),source.indexOf('public async Task<ContextualScopeAssignment[]> ReadAsync'));
 for(const x of ['member.IsActive','member.OrganizationId != organizationId','member.AuthGateUserId != subject','member.PendingRoleChangeTo','roles.Count != 1','PedagoraPilotRoleCodes.SiteDirection','x.OrganizationId == organizationId','x.ManagerAuthGateUserId == subject','TrainingSiteStatus.Active','TrainingSiteStatus.Attention'])assert.ok(method.includes(x),x);
 assert.doesNotMatch(method,/cohorts\.Query|trainerAssignments\.Query/);
});
test('directory is read-only and independently intersects live managed site ids and assignment tenant',()=>{
 const source=api('PedagoraPilot.Api/Controllers/SiteAccessDirectoryController.cs');
 for(const x of ['[HttpGet]','ReadManagedSiteIdsAsync(org, actor, ct)','local.Where(current.CanViewSite)','s.OrganizationId == org','s.ManagerAuthGateUserId == actor','a.Active && a.OrganizationId == org','visibleIds.Contains(a.SiteId)','m.IsActive','links[actor]','Response.Headers.CacheControl = "no-store"'])assert.ok(source.includes(x),x);
 assert.doesNotMatch(source,/\[Http(Post|Put|Delete|Patch)/);
});
test('workspace and directory route use separate view permissions and site mutations retain guards',()=>{
 const routes=read('src/app/app.routes.ts');for(const x of ['sites.workspace.view','access.siteDirectory.view'])assert.ok(routes.includes(x));
 const site=read('src/app/features/sites/sites.component.ts');assert.ok(site.includes('this.access.can("sites.manage")'));assert.ok(site.includes('if (!this.canManageSites()) return;'));
 const workspace=read('src/app/core/workspace/workspace-context.service.ts');assert.ok(workspace.includes('singleManagedSiteSelection()'));
});
test('directory response is bound to the current session and site list before rendering',()=>{
 const source=read('src/app/features/access/site-directory/site-directory.component.ts');for(const x of ['stillCurrent()','current !== null','current.userId === session.userId','current.organizationId === session.organizationId','allowed.has(site.id.toLowerCase())','subscription.unsubscribe()'])assert.ok(source.includes(x),x);
});
test('FR and EN contain new directory labels',()=>{for(const lang of ['fr','en']){const d=JSON.parse(read(`public/i18n/${lang}.json`));assert.ok(d.siteDirectory);assert.ok(d.access.roles.site_direction);}});
