const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const storeFile='src/app/core/api-data/home-dashboard-api-store.service.ts';
const mod={exports:{}};
const compiled=ts.transpileModule(read(storeFile),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
assert.equal(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
new Function('module','exports','require',compiled.outputText)(mod,mod.exports,n=>n==='@angular/core'?{Injectable:()=>c=>c}:{});
const store=Object.create(mod.exports.HomeDashboardApiStoreService.prototype);
const learners=[{catchupMinutes:65},{catchupMinutes:65},{catchupMinutes:65}];
const students=[{completedHours:10,plannedHours:20,catchupHours:1.1,progress:0,totalSheets:2}];
test('delivered hours and cumulative catchup are independent and raw minutes rounded once',()=>{
 const m=store.staffMetrics(students,[],{deliveredMinutes:660,plannedMinutes:1200,learners:3,attendanceRate:80,averageCompetencyProgress:50},learners);
 assert.equal(m.completedHours,11);assert.equal(m.totalPlannedHours,20);assert.equal(m.catchupHours,3.3);assert.equal(m.remainingHours,9);
});
test('missing cohort dashboard never substitutes learner completed hours for delivered hours',()=>{
 const m=store.staffMetrics(students,[],null,learners);assert.equal(m.completedHours,0);assert.equal(m.totalPlannedHours,0);assert.equal(m.catchupHours,3.3);
 const t=read('src/app/features/home/home.component.html');assert.match(t,/deliveredHoursAvailable\(\) \? metrics\(\)\.completedHours/);assert.match(t,/learnerHoursAvailable\(\) \? metrics\(\)\.catchupHours/);
});
test('attendance views bind the API-derived store signals, not hardcoded values',()=>{
 const r=read('src/app/features/reports/reports.component.ts');const s=read('src/app/features/statistics/statistics.component.ts');assert.match(r,/attendanceCounts = this.store.attendanceCounts/);assert.match(s,/centerAttendanceCounts = this.store.centerAttendanceCounts/);assert.match(s,/attendanceReady = this.store.attendanceReady/);
});
test('absence report distinguishes loading, error and empty states',()=>{
 const t=read('src/app/features/reports/reports.component.html').split('selectedReport() === "absences"')[1].split('selectedReport() === "internship"')[0];assert.match(t,/loading\(\)/);assert.match(t,/loadError\(\)/);assert.match(t,/@empty/);assert.match(t,/hasExportContext\(\)/);
});
test('new labels exist at the correct paths in both locales',()=>{
 for(const l of ['fr','en']){const d=JSON.parse(read(`public/i18n/${l}.json`));assert.ok(d.reports.attendanceLoading);assert.ok(d.reports.attendanceEmpty);assert.ok(d.statistics.attendanceSummary);assert.notEqual(d.home.direction.kpi.completedHours,d.statistics.kpi.completedHours);assert.notEqual(d.reports.summary.completedHours,d.home.direction.kpi.completedHours);}
});
