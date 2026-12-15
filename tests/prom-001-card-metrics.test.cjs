const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const app='src/app/';
function signal(initial){let v=initial;const f=()=>v;f.set=x=>{v=x};f.update=fn=>f.set(fn(v));f.asReadonly=()=>f;return f;}
const angular={Component:()=>c=>c,Injectable:()=>c=>c,ChangeDetectionStrategy:{OnPush:0},inject:x=>x,signal,computed:f=>f,effect:()=>{},untracked:f=>f()};
function load(file,mods){const result=ts.transpileModule(read(file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});assert.deepEqual(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);const m={exports:{}};new Function('exports','module','require',result.outputText)(m.exports,m,n=>{if(n==='@angular/core')return angular;if(n==='rxjs')return {firstValueFrom:x=>Promise.resolve(x)};if(mods[n])return mods[n];return new Proxy({}, {get:(_,key)=>String(key)});});return m.exports;}
function fixture(){
 const active={apiId:'v1-uuid',id:'v1-key',programApiId:'p-uuid',code:'RNCP41862',version:'V1',status:'active',totalHours:1190};
 const draft={...active,apiId:'v2-uuid',version:'V2',status:'draft',totalHours:1200};
 const foreign={...active,apiId:'foreign-uuid',programApiId:'other-program',version:'OTHER',totalHours:999};
 let rows=[active,draft,foreign],cohort=null,program={id:'p-key',apiId:'p-uuid'},loading=false,error=false;
 const {PromotionsComponent}=load(app+'features/promotions/promotions.component.ts',{
 '../../core/workspace/workspace-context.service':{WorkspaceContextService:{program:()=>program,cohort:()=>cohort,sites:()=>[{id:'site',organizationId:'org',code:'HOR-NICE-01'}]}},
 '../../core/api-data/referential-api-store.service':{ReferentialApiStoreService:{items:()=>rows,loading:()=>loading,loadError:()=>error}},
 '../../core/i18n/translate.service':{TranslateService:{instant:k=>k}}
 });
 return {p:new PromotionsComponent(),active,draft,foreign,select:v=>cohort=v,setRows:v=>rows=v,setProgram:v=>program=v,setLoading:v=>loading=v,setError:v=>error=v};
}
const promotion={programId:'p-key',referentialVersionId:'v1-uuid',plannedHours:0,capacity:20,studentCount:0,siteName:'Horizon ECSR — Nice Gambetta',siteId:'site',organizationId:'org'};
test('reference volume uses bound version with zero learners and no planned hours',()=>{const {p}=fixture();assert.equal(p.referenceVolumeLabel(promotion).replace(/\s/g,''),'1190h');assert.equal(p.referenceVolumeLabel({...promotion,capacity:50,studentCount:12,plannedHours:350}),p.referenceVolumeLabel(promotion));});
test('reference volume never falls back to another program or version',()=>{const {p}=fixture();assert.equal(p.referenceVolumeLabel({...promotion,referentialVersionId:'foreign-uuid'}),'—');assert.equal(p.referenceVolumeLabel({...promotion,referentialVersionId:'unknown'}),'—');assert.equal(p.referenceVolumeLabel({...promotion,programId:'other'}),'—');});
test('program-only KPI shows active version, excluding drafts and foreign programs',()=>{const {p}=fixture();assert.equal(p.referentialLabel(),'RNCP41862 — V1');assert.equal(p.referentialTitleKey(),'promotions.contextual.kpi.referential');});
test('selected cohort displays associated version, not a replacement active version',()=>{const f=fixture();f.setRows([{...f.active,status:'archived'},{...f.draft,status:'active'},f.foreign]);f.select({referentialVersionId:'v1-uuid'});assert.equal(f.p.referentialLabel(),'RNCP41862 — V1');assert.equal(f.p.referentialTitleKey(),'promotions.contextual.kpi.associatedReferential');});
test('multiple active versions shown explicitly',()=>{const f=fixture();f.setRows([f.active,{...f.draft,status:'active'}]);assert.equal(f.p.referentialLabel(),'RNCP41862 — V1 · RNCP41862 — V2');});
test('KPI distinguishes missing program, loading, read failure and no active version',()=>{const f=fixture(),k='promotions.contextual.kpi.';f.setProgram(null);assert.equal(f.p.referentialLabel(),k+'selectProgram');f.setProgram({id:'p-key',apiId:'p-uuid'});f.setRows([]);f.setLoading(true);assert.equal(f.p.referentialLabel(),k+'loading');f.setLoading(false);f.setError(true);assert.equal(f.p.referentialLabel(),k+'unavailable');f.setError(false);assert.equal(f.p.referentialLabel(),k+'noActiveReferential');});
test('site tooltip includes code and full name',()=>{const {p}=fixture();assert.equal(p.siteTooltip(promotion),'HOR-NICE-01 — Horizon ECSR — Nice Gambetta');});
test('template uses real volume, full site name, enrolled/planned and tooltip',()=>{const h=read(app+'features/promotions/promotions.component.html');assert.match(h,/referenceVolumeLabel\(promotion\)/);assert.doesNotMatch(h,/plannedHours \/ promotion.capacity/);assert.match(h,/promotion.studentCount }} \/ {{ promotion.capacity/);assert.match(h,/siteTooltip\(promotion\)/);assert.match(h,/\[attr.title\]="referentialLabel\(\)"/);});
test('FR and EN contain all new KPI labels',()=>{for(const lang of ['fr','en']){const d=JSON.parse(read('public/i18n/'+lang+'.json'));for(const key of ['associatedReferential','selectProgram','loading','unavailable','noActiveReferential'])assert.ok(d.promotions.contextual.kpi[key]);}});
