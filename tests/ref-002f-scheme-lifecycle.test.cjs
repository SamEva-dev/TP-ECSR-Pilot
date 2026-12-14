const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const app=path.resolve(root,'../PedagoraPilotAPI/src');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const cs=p=>fs.readFileSync(path.join(app,p),'utf8');
const component='src/app/features/referentials/referential-detail/referential-detail.component';
const src=read(component+'.ts');
const html=read(component+'.html');
const methods=src.slice(src.indexOf('  canShowSchemeActions('),src.indexOf('  readonly certSubmitted'));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cert-lifecycle-'));
const models=read('src/app/core/certification/certification.models.ts');
fs.writeFileSync(path.join(dir,'lifecycle.ts'),models+`
function signal<T>(initial:T){let value=initial;const fn=()=>value;return Object.assign(fn,{set:(v:T)=>{value=v},update:(f:(v:T)=>T)=>{value=f(value)}})}
function firstValueFrom<T>(p:Promise<T>){return p;}
export class Editor {
  parent:{apiId:string;status:string}|null={apiId:'v',status:'draft'};
  scope='owner:org:v'; permission=true;
  certificationBusy=signal(false); certificationLoading=signal(false); certLifecyclePending=signal(false); certMenuId=signal('');
  rows:CertificationScheme[]=[]; confirmationCalls:unknown[]=[]; apiCalls:unknown[]=[];
  accepted=true; confirmHook:()=>void=()=>{};
  selected=''; editor=''; schemeEditorMode:'create'|'edit'|'duplicate'='create'; editingSchemeId=''; editingSchemeVersion=0; newSchemeCode=''; newSchemeName='';
  referential(){return this.parent;} certScope(){return this.scope;} canManageCertification(){return this.permission;}
  certificationSchemes(){return this.rows;}
  selectCertification(id:string){this.selected=id;}
  openCertEditor(kind:string){this.editor=kind;this.schemeEditorMode='create';this.editingSchemeId='';}
  translate={instant:(key:string,params?:Record<string,string|number>)=>key};
  confirmation={ask:async(options:unknown)=>{this.confirmationCalls.push(options);this.confirmHook();return this.accepted;}};
  certificationApi={deleteScheme:async(id:string,version:number)=>{this.apiCalls.push(['delete',id,version]);return true;},archiveScheme:async(id:string,version:number)=>{this.apiCalls.push(['archive',id,version]);return {};}};
  async performCertificationMutation(action:()=>Promise<unknown>,allowActiveArchive=false){if(this.parent?.status==='draft'||(allowActiveArchive&&this.parent?.status==='active'))await action();}
${methods}
}`);
cp.execFileSync('tsc',['--strict','--target','ES2022','--module','commonjs','--outDir',dir,path.join(dir,'lifecycle.ts')]);
const {Editor}=require(path.join(dir,'lifecycle.js'));
process.on('exit',()=>fs.rmSync(dir,{recursive:true,force:true}));
function fixture(status='Draft'){const e=new Editor();const s={id:'a',referentialVersionId:'v',code:'TEST',name:'Test',status,version:3,units:[{id:'u',code:'U',title:'Unit',sortOrder:1}],steps:[]};e.rows=[s];return [e,s];}
test('cancel delete never invokes API',async()=>{const[e,s]=fixture();e.accepted=false;await e.changeSchemeLifecycle('delete',s);assert.equal(e.confirmationCalls.length,1);assert.deepEqual(e.apiCalls,[]);assert.equal(e.certLifecyclePending(),false);});
test('confirmed draft deletion passes scheme id and expected version',async()=>{const[e,s]=fixture();await e.changeSchemeLifecycle('delete',s);assert.deepEqual(e.apiCalls,[['delete','a',3]]);assert.equal(e.certLifecyclePending(),false);assert.equal(e.confirmationCalls[0].tone,'danger');});
test('published and archived schemes cannot be deleted even from a draft framework',async()=>{for(const state of ['Published','Archived']){const[e,s]=fixture(state);await e.changeSchemeLifecycle('delete',s);assert.equal(e.confirmationCalls.length,0);assert.deepEqual(e.apiCalls,[]);}});
test('published scheme archive is routed to API in active framework',async()=>{const[e,s]=fixture('Published');e.parent.status='active';await e.changeSchemeLifecycle('archive',s);assert.deepEqual(e.apiCalls,[['archive','a',3]]);assert.equal(e.confirmationCalls[0].tone,'warning');});
test('archive forbidden for draft and archived schemes',async()=>{for(const state of ['Draft','Archived']){const[e,s]=fixture(state);await e.changeSchemeLifecycle('archive',s);assert.deepEqual(e.apiCalls,[]);}});
test('draft structure cannot be deleted or duplicated in active framework',async()=>{const[e,s]=fixture();e.parent.status='active';await e.changeSchemeLifecycle('delete',s);e.openSchemeAction('duplicate',s);assert.deepEqual(e.apiCalls,[]);assert.equal(e.editor,'');});
test('permission prevents all lifecycle actions',async()=>{const[e,s]=fixture();e.permission=false;assert.equal(e.canShowSchemeActions(s),false);await e.changeSchemeLifecycle('delete',s);e.openSchemeAction('edit',s);assert.deepEqual(e.apiCalls,[]);assert.equal(e.editor,'');});
test('changed tenant, parent or stale version after confirmation prevents write',async()=>{for(const mutate of [(e)=>e.scope='other',(e)=>e.parent.apiId='other',(e,s)=>e.rows=[{...s,version:4}]]){const[e,s]=fixture();e.confirmHook=()=>mutate(e,s);await e.changeSchemeLifecycle('delete',s);assert.deepEqual(e.apiCalls,[]);}});
test('pending or busy operation prevents second confirmation',async()=>{for(const flag of ['certLifecyclePending','certificationBusy','certificationLoading']){const[e,s]=fixture();e[flag].set(true);await e.changeSchemeLifecycle('delete',s);assert.equal(e.confirmationCalls.length,0);}});
test('edit preserves own code while duplicate requires new code and captures source version',()=>{const[e,s]=fixture();e.openSchemeAction('edit',s);assert.equal(e.newSchemeCode,'TEST');assert.equal(e.editingSchemeId,'a');assert.equal(e.editingSchemeVersion,3);e.openSchemeAction('duplicate',s);assert.equal(e.newSchemeCode,'');assert.equal(e.newSchemeName,'Test');assert.equal(e.schemeEditorMode,'duplicate');});
test('published or archived definitions cannot be renamed but can be copied into a draft framework',()=>{for(const state of ['Published','Archived']){const[e,s]=fixture(state);e.openSchemeAction('edit',s);assert.equal(e.editor,'');e.openSchemeAction('duplicate',s);assert.equal(e.editor,'scheme');}});
test('all lifecycle menu actions wired to UI and authenticated API routes',()=>{const api=read('src/app/core/certification/certification-api.service.ts');const controller=cs('PedagoraPilot.Api/Controllers/CertificationController.cs');for(const action of ['edit','duplicate'])assert.ok(html.includes(`openSchemeAction('${action}', scheme)`));for(const action of ['delete','archive'])assert.ok(html.includes(`changeSchemeLifecycle('${action}', scheme)`));for(const method of ['updateScheme','duplicateScheme','deleteScheme','archiveScheme'])assert.ok(api.includes(`${method}(`));for(const method of ['UpdateScheme','DuplicateScheme','DeleteScheme','ArchiveScheme'])assert.match(controller,new RegExp('HasPermission\\(PedagoraPilotPermissionCodes.Certification.Manage\\)\\][\\s\\S]{0,100}'+method+'\\('));});
test('backend lifecycle uses parent scope, ownership and optimistic version checks',()=>{const h=cs('PedagoraPilot.Application/Certification/CertificationSchemeLifecycleHandlers.cs');for(const fragment of ['TenantCatalogAccess.EnsureReferentialVersionAsync','manage: true','TenantScope.Ensure(current, program.OrganizationId.Value)','TenantScope.RequirePlatform(current)','scheme.Version != expectedVersion','version.RegisterCertificationChange()','version.RegisterCertificationArchive(replacement)'])assert.ok(h.includes(fragment),fragment);});
test('backend deletion checks session and assessment dependencies before cascade',()=>{const h=cs('PedagoraPilot.Application/Certification/CertificationSchemeLifecycleHandlers.cs');const domain=cs('PedagoraPilot.Domain/Certification/CertificationScheme.cs');const config=cs('PedagoraPilot.Infrastructure/Persistence/Configurations/CertificationConfigurations.cs');assert.ok(h.indexOf('sessions.Query(false).AnyAsync')<h.indexOf('schemes.Remove(scheme)'));assert.ok(h.includes('x.Assessments.Any(a => stepIds.Contains(a.StepDefinitionId))'));assert.match(domain,/MarkDeleted\([^)]*\)[\s\S]*?EnsureDraft\(\)[\s\S]*?CERTIFICATION_SCHEME_IN_USE/);assert.match(config,/HasMany\(x => x.Units\).*DeleteBehavior.Cascade/);assert.match(config,/HasMany\(x => x.Steps\).*DeleteBehavior.Cascade/);});
test('backend archive preserves structure and active framework requires another complete published scheme',()=>{const h=cs('PedagoraPilot.Application/Certification/CertificationSchemeLifecycleHandlers.cs');const parent=cs('PedagoraPilot.Domain/Catalog/ReferentialVersion.cs');const session=cs('PedagoraPilot.Application/Certification/CertificationHandlers.cs');assert.match(h,/x.Id != scheme.Id && x.Status == CertificationSchemeStatus.Published[\s\S]*?x.Units.Any\(\) && x.Steps.Any\(\)/);assert.match(parent,/Status == ReferentialVersionStatus.Active && !hasReplacement/);assert.match(session,/s.Status != CertificationSchemeStatus.Published/);const store=read('src/app/core/api-data/certification-api-store.service.ts');assert.match(store,/if \(session\) return this.schemesSignal\(\).find\(item => item.id === session.schemeId\)/);});
test('duplicate creates fresh unit and step ids and remaps associations',()=>{const d=cs('PedagoraPilot.Domain/Certification/CertificationScheme.cs');assert.match(d,/var copy = Create\(ReferentialVersionId, code, name, organizationId\)/);assert.match(d,/_units.ToDictionary\(x => x.Id, x => copy.AddUnit/);assert.match(d,/copy.AddStep\(step.UnitId.HasValue \? ids\[step.UnitId.Value\] : null/);});
test('transaction and tenant-scoped outbox events wired for lifecycle',()=>{const m=cs('PedagoraPilot.Application/Certification/CertificationMessages.cs');const ev=cs('PedagoraPilot.Domain/Certification/Events/CertificationDomainEvents.cs');const di=cs('PedagoraPilot.Infrastructure/DependencyInjection.cs');for(const action of ['DeleteCertificationSchemeCommand','ArchiveCertificationSchemeCommand','CreateCertificationExamSessionCommand'])assert.match(m,new RegExp(action+'[^;]+ISerializableTransactionalRequest'));for(const action of ['Updated','Deleted','Created','Archived']){assert.match(ev,new RegExp('CertificationScheme'+action+'DomainEvent[^;]+Guid\\? OrganizationId'));assert.ok(di.includes('CertificationScheme'+action+'DomainEvent'));}assert.match(src,/certRemoteChange.set\(true\)/);});
test('new error and action translations present in FR/EN',()=>{for(const lang of ['fr','en']){const d=JSON.parse(read(`public/i18n/${lang}.json`));for(const key of ['editScheme','duplicateScheme','deleteScheme','archiveScheme','confirmDeleteScheme','confirmArchiveScheme','confirmDeleteAction','schemeContentCount','remoteChange','reloadSchemes'])assert.ok(d.certification.schemeSetup[key],key);for(const key of ['CERTIFICATION_SCHEME_IN_USE','CERTIFICATION_LAST_PUBLISHED_SCHEME','CERTIFICATION_PARENT_ARCHIVED','CERTIFICATION_SCHEME_LOCKED'])assert.ok(d.errors[key],key);}});
