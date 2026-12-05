const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const ts=require('typescript');
const app=path.join(__dirname,'../src/app');
const model=path.join(app,'core/models/organization-dashboard.models.ts');
const reporting=path.join(app,'core/reporting/reporting.models.ts');
const read=p=>fs.readFileSync(path.join(app,p),'utf8');
const store=read('core/api-data/organization-dashboard-api-store.service.ts');
const component=read('features/organization-dashboard/organization-dashboard.component.ts');
const html=read('features/organization-dashboard/organization-dashboard.component.html');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ui003-'));
let measuredCertificationRate;
try {
  const program=ts.createProgram([model,reporting],{strict:true,noImplicitReturns:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,outDir:tmp,skipLibCheck:true,types:[]});
  const diagnostics=ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length,0,ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCanonicalFileName:x=>x,getCurrentDirectory:()=>process.cwd(),getNewLine:()=>"\n"}));
  assert.equal(program.emit().emitSkipped,false);
  ({measuredCertificationRate}=require(path.join(tmp,'models/organization-dashboard.models.js')));
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
for(const [name,rate,count,expected] of [
 ['no decisions',0,0,null],['old API missing count',0,undefined,null],['unknown count',50,null,null],['all failed',0,10,0],['half obtained',50,10,50],['all obtained',100,10,100],['decimal rate',33.33,3,33.33],['invalid negative denominator',0,-1,null],['invalid fractional denominator',10,1.5,null],['invalid string denominator',50,'10',null],['invalid rate',NaN,10,null],['missing rate',null,10,null],['out of range rate',101,10,null]
])test(name,()=>assert.equal(measuredCertificationRate(rate,count),expected));
test('store consumes actual API decision count without learner-weight fallback',()=>{assert.match(store,/measuredCertificationRate\(org\?\.certificationSuccessRate, org\?\.certificationDecisionCount\)/);assert.doesNotMatch(store,/fallbackSuccess/);assert.match(store,/successRate: null/);});
test('both organization-level rate displays distinguish zero and null',()=>assert.equal((html.match(/kpis\(\)\.successRate === null \? "—" : kpis\(\)\.successRate \+ " %"/g)||[]).length,2));
test('dashboard states precede actual KPI rendering and retry calls store',()=>{const before=html.slice(0,html.indexOf('organizationDashboard.kpis.sites'));assert.match(before,/@if \(loading\(\)\)/);assert.match(before,/@else if \(loadError\(\)\)/);assert.match(before,/@else if \(!dashboardReady\(\)\)/);assert.match(component,/this\.kpis\(\)\.organizationId === this\.workspace\.organization\(\)\?\.id/);assert.match(component,/void this\.dashboard\.reload\(\)/);assert.match(store,/this\.loadError\.set\(\s*!org \|\|/);});
test('four empty blocks and all localized state keys exist',()=>{assert.equal((html.match(/@empty\s*\{/g)||[]).length,4);for(const locale of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(__dirname,'../public/i18n',locale+'.json'),'utf8'));for(const key of ['loading','error','retry','waiting','sites','programs','alerts','activity']){assert.ok(d.organizationDashboard.state[key]);assert.ok(html.includes('organizationDashboard.state.'+key));}assert.ok(d.auth.signInSso);}});
test('modified Angular TypeScript files parse (not a full Angular build)',()=>{for(const source of [store,component]){const result=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);}});
