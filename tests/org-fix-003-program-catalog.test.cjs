// Run with node --test tests/org-fix-003-program-catalog.test.cjs.
// Real TypeScript component/store logic executed with deterministic Angular
// and transport doubles. No database or live server is used by these tests.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '../src/app');
const deferred = () => { let resolve, reject; const promise = new Promise((r,j) => {resolve=r;reject=j;}); return {promise,resolve,reject}; };
const signal = value => {
  const get = () => value;
  get.set = next => { value = next; };
  get.update = change => { value = change(value); };
  get.asReadonly = () => get;
  return get;
};
function load(relative, deps, effects = []) {
  const file = path.join(root, relative);
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {fileName:file,reportDiagnostics:true,
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
  assert.deepEqual(output.diagnostics.filter(d => d.category===ts.DiagnosticCategory.Error), []);
  const injections = new Map();
  const modules = new Map();
  for (const [moduleName, values] of Object.entries(deps)) {
    const exports = {};
    for (const [name, value] of Object.entries(values)) {
      const token = Symbol(name);
      exports[name] = token;
      injections.set(token, value);
    }
    modules.set(moduleName, exports);
  }
  modules.set('@angular/core', { Injectable:()=>c=>c, Component:()=>c=>c, computed:fn=>fn, signal,
    effect:fn=>effects.push(fn), untracked:fn=>fn(), inject:token=>injections.get(token),
    ChangeDetectionStrategy:{OnPush:0} });
  modules.set('rxjs', { firstValueFrom: async x => x });
  const module={exports:{}};
  new Function('require','exports','module',output.outputText)(name=>{
    if (name === '../../core/models/referential-presentation') {
      // Execute the actual pure helper, rather than a mocked classification.
      return load('core/models/referential-presentation.ts', {});
    }
    assert.ok(modules.has(name), `Unexpected module ${name}`);
    return modules.get(name);
  },module.exports,module);
  return module.exports;
}
const dto = (key, siteKeys=[], canViewWithoutOffering=undefined) => ({
  id:`id-${key}`, key, code:key, name:key, familyCode:'ROAD_EDUCATION', category:'teacher',
  icon:'ph-book', descriptionKey:'description', durationHours:120, status:'draft',
  enabledModules:[], siteKeys, canViewWithoutOffering, referenceVersion:'1'
});
const form = {code:'new',name:'New course',category:'teacher',description:'description',referenceVersion:'1',durationHours:120,status:'draft',enabledModules:[],responsibleTrainerAuthGateUserId:'',responsibleTrainerDisplayName:''};
const user = (organizationId='org-a', roles=['Owner'], permissions=['programs.view']) => ({userId:'user-a',organizationId,roles,permissions});
function fixture(options = {}) {
  const state={session:user(),org:{apiId:'org-a'},ready:true,locked:false,level:'organization',site:null,program:null,
    sites:[{id:'a',apiId:'site-a'},{id:'b',apiId:'site-b'}],rows:[],referentials:[],...options};
  const calls={list:[],create:[],offering:[],responsible:[],reloads:0,referentialReloads:0,notifications:[],updates:[]};
  const effects=[];
  const workspace={organization:()=>state.org, remoteWorkspaceLoaded:()=>state.ready, isLocked:()=>state.locked,
    activeLevel:()=>state.level, site:()=>state.site, program:()=>state.program, sites:()=>state.sites,
    siteCohorts:()=>[], sitePrograms:id=>state.rows.filter(p=>p.siteKeys.includes(id)).map(p=>({id:p.key,apiId:p.id})),
    contextProgramApiIds: (unlinked=[]) => {
      if (!state.ready || !state.org || state.locked) return new Set();
      const sites=state.level==='organization'?state.sites:state.site?[state.site]:[];
      const ids=new Set(sites.flatMap(site=>workspace.sitePrograms(site.id).map(p=>p.apiId)));
      if(state.level==='organization') for(const id of unlinked) ids.add(id);
      if(['program','cohort'].includes(state.level)) return new Set([...ids].filter(id=>id===state.program?.apiId));
      return ids;
    }, remoteWorkspaceError:()=>false, reload:async()=>{calls.reloads++;}};
  const api={list:async org=>{calls.list.push(org); return state.rows;},
    create:async value=>{calls.create.push(value);const created=dto('new',[],true);state.rows=[...state.rows,created];return created;},
    assignResponsible:async(...args)=>{calls.responsible.push(args);},setOffering:async(...args)=>{calls.offering.push(args);},
    update:async(id, value)=>{calls.updates.push([id,value]); const row=state.rows.find(p=>p.id===id);return {...row,canViewWithoutOffering:undefined};},
    delete:async()=>{},changeStatus:async()=>{}};
  const realtime={start:async()=>{},lastEvent:()=>null};
  const notifications={error:(...args)=>calls.notifications.push(args)};
  const refStore={reload:async()=>{calls.referentialReloads++;return true;},items:()=>state.referentials};
  const {ProgramApiStoreService}=load('core/api-data/program-api-store.service.ts',{
    '../catalog/program-catalog-api.service':{ProgramCatalogApiService:api},'../workspace/workspace-context.service':{WorkspaceContextService:workspace},
    '../realtime/realtime.service':{RealtimeService:realtime},'../session/session.service':{SessionService:{session:()=>state.session}},
    '../notifications/application-notification.service':{ApplicationNotificationService:notifications},'./referential-api-store.service':{ReferentialApiStoreService:refStore}},effects);
  const store=new ProgramApiStoreService();
  const {ProgramsComponent}=load('features/programs/programs.component.ts',{
    '@angular/router':{Router:{navigate:async()=>true}},'../../core/access/pedagora-access-api.service':{PedagoraAccessApiService:{}},
    '../../core/realtime/realtime.service':{RealtimeService:realtime},'../../core/api-data/program-api-store.service':{ProgramApiStoreService:store},
    '../../core/access/access-policy.service':{AccessPolicyService:{can:()=>true}},'../../core/i18n/translate.pipe':{TranslatePipe:{}},
    '../../core/i18n/translate.service':{TranslateService:{}},'../../core/notifications/application-notification.service':{ApplicationNotificationService:notifications},
    '../../core/confirmation/confirmation.service':{ConfirmationService:{ask:async()=>false}},
    '../../core/workspace/workspace-context.service':{WorkspaceContextService:workspace},'./program-drawer/program-drawer.component':{ProgramDrawerComponent:{}}});
  const {ReferentialsComponent}=load('features/referentials/referentials.component.ts',{
    '../../core/workspace/workspace-context-overlay.service':{WorkspaceContextOverlayService:{requestOpen(){}}},'@angular/router':{RouterLink:{}},'../../core/api-data/referential-api-store.service':{ReferentialApiStoreService:refStore},
    '../../core/api-data/program-api-store.service':{ProgramApiStoreService:store},'../../core/access/access-policy.service':{AccessPolicyService:{can:()=>true}},
    '../../core/workspace/workspace-context.service':{WorkspaceContextService:workspace},'../../core/i18n/translate.pipe':{TranslatePipe:{}},
    './referential-version-drawer/referential-version-drawer.component':{ReferentialVersionDrawerComponent:{}}});
  return {state,api,workspace,calls,store,effects,page:new ProgramsComponent(),referentials:new ReferentialsComponent()};
}
const ids = items => items.map(p=>p.id);
const ref = programId => ({id:`ref-${programId}`,programId,programApiId:`id-${programId}`,name:'Reference',code:'R',version:'1',status:'active'});

test('organization with zero sites shows explicitly authorized draft',async()=>{
  const f=fixture({sites:[],rows:[dto('draft',[],true)]});await f.store.reload();
  assert.deepEqual(ids(f.page.programs()),['draft']);assert.equal(f.page.programs()[0].status,'draft');
  assert.equal(f.page.programs()[0].students,0);assert.equal(f.page.programs()[0].activeCohorts,0);
  assert.equal(f.page.organizationSiteCount(f.page.programs()[0]),0);
});
test('missing or false grant never shows an unlinked program in the catalogue',async()=>{
  const f=fixture({rows:[dto('legacy'),dto('restricted',[],false),dto('linked',['a'],false),dto('draft',[],true)]});await f.store.reload();
  assert.deepEqual(ids(f.page.programs()),['linked','draft']);
  assert.deepEqual(ids(f.store.programs()),['linked','draft']);assert.equal(f.store.programs()[0].canViewWithoutOffering,false);
});
test('organization catalogue grant never overrides site, program or cohort selection',async()=>{
  const f=fixture({rows:[dto('draft',[],true),dto('at-a',['a'],true),dto('at-b',['b'],true),dto('also-a',['a'],false)]});await f.store.reload();
  f.state.level='site';f.state.site=f.state.sites[0];assert.deepEqual(ids(f.page.programs()),['at-a','also-a']);
  f.state.level='program';f.state.program={id:'at-a'};assert.deepEqual(ids(f.page.programs()),['at-a']);
  f.state.level='cohort';assert.deepEqual(ids(f.page.programs()),['at-a']);
  f.state.program={id:'draft'};assert.deepEqual(ids(f.page.programs()),[]);
  f.state.site=null;assert.deepEqual(ids(f.page.programs()),[]);
});
test('unlinked draft can be offered from a site without being in that site catalogue',async()=>{
  const f=fixture({level:'site',site:{id:'a',apiId:'site-a'},rows:[dto('draft',[],true),dto('at-a',['a'],true)]});await f.store.reload();
  assert.deepEqual(ids(f.page.programs()),['at-a']);assert.deepEqual(ids(f.page.attachCandidates()),['draft']);
});
test('initial referential of unlinked authorized draft is visible only in organization context',async()=>{
  const f=fixture({rows:[dto('draft',[],true),dto('legacy'),dto('linked',['a'],false)],referentials:[ref('draft'),ref('legacy'),ref('linked'),{...ref('draft'),id:'foreign-ref',programApiId:'foreign-uuid'}]});await f.store.reload();
  assert.deepEqual(ids(f.referentials.scopedItems()),['ref-draft','ref-linked']);
  assert.deepEqual(ids(f.referentials.programs),['draft','linked']);
  f.state.level='site';f.state.site=f.state.sites[0];assert.deepEqual(ids(f.referentials.scopedItems()),['ref-linked']);
});
test('explicit tenant filter is sent even with a platform role',async()=>{
  const f=fixture({session:user('org-a',['SuperAdmin'])});await f.store.reload();assert.deepEqual(f.calls.list,['org-a']);
});
test('no GET is sent with missing, locked or mismatched workspace',async()=>{
  const f=fixture({org:null});await f.store.reload();f.state.org={apiId:'org-b'};await f.store.reload();
  f.state.org={apiId:'org-a'};f.state.locked=true;await f.store.reload();f.state.locked=false;f.state.ready=false;await f.store.reload();
  assert.deepEqual(f.calls.list,[]);assert.deepEqual(f.store.programs(),[]);
});
test('cached rows disappear immediately on tenant switch and late GET cannot replace new tenant',async()=>{
  const f=fixture({rows:[dto('old',[],true)]});await f.store.reload();assert.deepEqual(ids(f.page.programs()),['old']);
  const old=deferred();f.api.list=org=>org==='org-a'?old.promise:Promise.resolve([dto('new-tenant',[],true)]);
  const pending=f.store.reload();f.state.session=user('org-b');f.state.org={apiId:'org-b'};
  assert.deepEqual(f.store.programs(),[]);await f.store.reload();assert.deepEqual(ids(f.store.programs()),['new-tenant']);
  old.resolve([dto('late-old',[],true)]);await pending;assert.deepEqual(ids(f.store.programs()),['new-tenant']);
});
test('logout and changed permissions invalidate the snapshot before reactive effects run',async()=>{
  const f=fixture({rows:[dto('old',[],true)]});await f.store.reload();
  f.state.session=user('org-a',['Restricted'],['programs.view']);assert.deepEqual(f.store.programs(),[]);
  f.state.rows=[];await f.store.reload();assert.deepEqual(f.store.programs(),[]);
  f.state.session=null;assert.deepEqual(f.store.programs(),[]);await f.store.reload();assert.equal(f.calls.list.length,2);
});
test('late response after permission downgrade is ignored even without a new GET',async()=>{
  const f=fixture();const pending=deferred();f.api.list=()=>pending.promise;const load=f.store.reload();
  f.state.session=user('org-a',['Restricted'],[]);pending.resolve([dto('old',[],true)]);await load;assert.deepEqual(f.store.programs(),[]);
});
test('successful organization creation is visible from committed response and remains after reload',async()=>{
  const f=fixture({sites:[]});await f.store.reload();const gate=deferred();f.workspace.reload=()=>gate.promise;
  const saving=f.store.create(form);await Promise.resolve();assert.deepEqual(ids(f.page.programs()),['new']);
  gate.resolve();assert.equal(await saving,true);assert.deepEqual(ids(f.page.programs()),['new']);
  assert.deepEqual(f.calls.offering,[]);assert.equal(f.calls.referentialReloads,1);
  const reopened=fixture({sites:[],rows:f.state.rows});await reopened.store.reload();assert.deepEqual(ids(reopened.page.programs()),['new']);
});
test('committed create from previous tenant is not appended and triggers no follow-up mutations',async()=>{
  const f=fixture();await f.store.reload();const pending=deferred();f.api.create=()=>pending.promise;
  const saving=f.store.create({...form,responsibleTrainerAuthGateUserId:'old-manager'});
  f.state.session=user('org-b');f.state.org={apiId:'org-b'};f.state.site={id:'b',apiId:'other-tenant-site'};
  f.state.rows=[dto('org-b-program',[],true)];await f.store.reload();pending.resolve(dto('old-created',[],true));
  assert.equal(await saving,true);assert.deepEqual(ids(f.store.programs()),['org-b-program']);assert.deepEqual(f.calls.responsible,[]);assert.deepEqual(f.calls.offering,[]);
});
test('create retains original site when user changes site during POST in same organization',async()=>{
  const f=fixture({level:'site',site:{id:'a',apiId:'site-a'}});await f.store.reload();const pending=deferred();f.api.create=()=>pending.promise;
  const saving=f.store.create(form);f.state.site={id:'b',apiId:'site-b'};pending.resolve(dto('new',[],true));
  assert.equal(await saving,true);assert.deepEqual(f.calls.offering,[['id-new','site-a',true]]);
});
test('edit retains grant until scoped GET and does not lose an unlinked draft',async()=>{
  const f=fixture({rows:[dto('draft',[],true)]});await f.store.reload();const next=deferred();f.api.list=()=>next.promise;
  const saving=f.store.update('draft',form);await Promise.resolve();assert.deepEqual(ids(f.page.programs()),['draft']);
  next.resolve(f.state.rows);assert.equal(await saving,true);assert.deepEqual(ids(f.page.programs()),['draft']);
});
test('read failure does not display previous authorization snapshot as current data',async()=>{
  const f=fixture({rows:[dto('draft',[],true)]});await f.store.reload();f.api.list=async()=>{throw new Error('network');};await f.store.reload();
  assert.deepEqual(f.store.programs(),[]);assert.equal(f.store.loadError(),true);assert.equal(f.store.remoteLoaded(),false);
});
test('filtering by status and text remains functional with an unlinked draft',async()=>{
  const f=fixture({rows:[dto('draft',[],true),{...dto('active',['a'],true),status:'active'}]});await f.store.reload();
  f.page.setStatus('draft');assert.deepEqual(ids(f.page.filteredPrograms()),['draft']);
  f.page.query.set('unknown');assert.deepEqual(f.page.filteredPrograms(),[]);
});

test('removing the last offering hides restricted or shared entries but retains authorized tenant catalogue rows',async()=>{
  for(const grant of [false,true]){
    const f=fixture({rows:[dto('linked',['a'],grant)]});await f.store.reload();
    const gate=deferred();f.workspace.reload=()=>gate.promise;f.state.rows=grant?[dto('linked',[],true)]:[];
    const mutation=f.store.toggleSite('linked','a');await Promise.resolve();
    assert.deepEqual(ids(f.store.programs()),grant?['linked']:[]);
    gate.resolve();assert.equal(await mutation,true);assert.deepEqual(ids(f.page.programs()),grant?['linked']:[]);
  }
});
