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
test('edit field errors are precise and disappear after correction',()=>{const {p}=fixture();p.editName='';p.editStart='';p.editEnd='';p.editCapacity=null;assert.equal(p.visibleEditError('name'),'');p.editSubmitted.set(true);for(const [field,key] of [['name','nameRequired'],['start','startRequired'],['end','endRequired'],['capacity','capacityRequired']])assert.equal(p.visibleEditError(field),'promotions.edit.validation.'+key);p.editName='   ';assert.match(p.editFieldError('name'),/nameBlank$/);p.editName='Valid';p.editStart='2027-01-18';p.editEnd='2027-01-17';assert.match(p.editFieldError('end'),/dateOrder$/);p.editEnd='2027-09-17';for(const val of [-5,0,501]){p.editCapacity=val;assert.match(p.editFieldError('capacity'),/capacityRange$/);}p.editCapacity=2.5;assert.match(p.editFieldError('capacity'),/capacityInteger$/);p.editCapacity=25;for(const field of ['name','start','end','capacity'])assert.equal(p.visibleEditError(field),'');});
test('success message matches translation interpolation syntax in both languages',()=>{for(const lang of ['fr','en']){const d=JSON.parse(read('public/i18n/'+lang+'.json'));const message=d.promotions.edit.saved;assert.ok(message.includes('{{name}}'));assert.ok(message.replaceAll('{{name}}','Session 01').includes('Session 01'));assert.equal(Object.keys(d.promotions.edit.validation).length,9);}});
test('edit template shows field-specific accessible messages and business name',()=>{const h=read(app+'features/promotions/promotions.component.html');for(const field of ['name','start','end','capacity'])assert.ok(h.includes('id="edit-'+field+'-error"'));assert.match(h,/promotions.edit.title" \| t }} — {{ source.name }}/);});
