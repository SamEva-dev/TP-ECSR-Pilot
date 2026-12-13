const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const base='src/app/features/sites/';
function load(file,resolve=()=>({})){
 const js=ts.transpileModule(read(base+file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
 assert.deepEqual(js.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
 const m={exports:{}};new Function('require','exports','module',js.outputText)(resolve,m.exports,m);return m.exports;
}
const helper=load('site-list-filters.ts');
const {filterAndSortSites:filter,siteManagerOptions:options}=helper;
const site=(id,name,code,status='active',managerAuthGateUserId='owner',manager='Sam Test ECSR',organizationId='a')=>({id,name,code,status,managerAuthGateUserId,manager,organizationId,city:'Nice'});
const a=site('1','Gambetta','HOR-02'), b=site('2','Nord','HOR-10'), c=site('3','Azur','HOR-01','inactive','other','Sam Test ECSR'), d=site('4','Est','HOR-03','attention','third','Autre');
const rows=Object.freeze([b,d,c,a]);
const run=(q='',status='all',manager='',sort='nameAsc')=>filter(rows,q,status,manager,sort,'fr').map(x=>x.id);
test('name and numeric code sorting both directions without mutation',()=>{assert.deepEqual(run(),['3','4','1','2']);assert.deepEqual(run('','all','','nameDesc'),['2','1','4','3']);assert.deepEqual(run('','all','','codeAsc'),['3','1','4','2']);assert.deepEqual(run('','all','','codeDesc'),['2','4','1','3']);assert.deepEqual(rows.map(x=>x.id),['2','4','3','1']);});
test('search is trimmed, case insensitive and includes existing fields',()=>{assert.deepEqual(run('  GAMBETTA '),['1']);assert.deepEqual(run('hor-10'),['2']);assert.equal(run('nice').length,4);assert.deepEqual(run('absent'),[]);});
test('status and manager combine with query and sort',()=>{assert.deepEqual(run('','active','id:owner','nameDesc'),['2','1']);assert.deepEqual(run('nord','inactive','id:owner'),[]);assert.deepEqual(run('','attention'),['4']);assert.deepEqual(run('','inactive','id:other'),['3']);});
test('manager deduplication retains distinct identities with identical names',()=>{const opts=options(rows,'fr');assert.equal(opts.length,3);assert.equal(opts.filter(x=>x.key==='id:owner').length,1);assert.notEqual(opts.find(x=>x.key==='id:owner').label,opts.find(x=>x.key==='id:other').label);assert.deepEqual(run('','all','id:owner'),['1','2']);});
test('legacy manager and unassigned records remain filterable without merging authenticated homonyms',()=>{const legacy=site('5','Legacy','L','inactive',null,'Sam Test ECSR');const empty=site('6','Empty','E','inactive',null,'');const r=[a,legacy,empty];assert.equal(options(r,'fr').length,2);assert.deepEqual(filter(r,'','all','legacy:sam test ecsr','nameAsc','fr').map(x=>x.id),['5']);});
test('component scopes options and results to organization, resets all controls and keeps KPIs independent',()=>{let org='a';const signal=v=>{const s=()=>v;s.set=n=>v=n;return s;};const deps={TranslateService:{locale:()=> 'fr'},WorkspaceContextService:{organization:()=>({id:org})},SiteApiStoreService:{sites:()=>[...rows,site('5','Other org','Z','active','foreign','Foreign','b')]}};const core={Component:()=>x=>x,ChangeDetectionStrategy:{OnPush:0},inject:x=>x,signal,computed:f=>f,effect:()=>{}};const {SitesComponent}=load('sites.component.ts',n=>n==='@angular/core'?core:n==='./site-list-filters'?helper:deps);const component=new SitesComponent();assert.equal(component.organizationSites().length,4);assert.equal(component.managerOptions().some(x=>x.key==='id:foreign'),false);component.query.set('Nord');component.status.set('active');component.managerFilter.set('id:owner');component.setSort('nameDesc');assert.deepEqual(component.filteredSites().map(x=>x.id),['2']);component.resetFilters();assert.equal(component.filteredSites().length,4);assert.equal(component.sort(),'nameAsc');component.managerFilter.set('id:owner');org='b';assert.equal(component.selectedManager(),'');assert.deepEqual(component.filteredSites().map(x=>x.id),['5']);});
test('template exposes status, manager, sorting, reset, result count and retains card actions',()=>{const html=read(base+'sites.component.html');for(const token of ['setStatus(','managerFilter.set(','setSort(','resetFilters()','filteredSites().length','organizationSites().length','openSite(site)','editSite(site)'])assert.ok(html.includes(token),token);for(const lang of ['fr','en']){const d=JSON.parse(read(`public/i18n/${lang}.json`));for(const key of ['searchLabel','statusLabel','managerLabel','allManagers','sortLabel','nameAsc','nameDesc','codeAsc','codeDesc','results','reset'])assert.equal(typeof d.sites.filters[key],'string');}});
