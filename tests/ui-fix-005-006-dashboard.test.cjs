const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const model=read('src/app/core/models/organization-dashboard.models.ts');
const store=read('src/app/core/api-data/organization-dashboard-api-store.service.ts');
const compiled=ts.transpileModule(model,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}};
new Function('exports','module',compiled)(mod.exports,mod);
const rate=mod.exports.aggregateCertificationRate;
const row=(count,obtained)=>({certificationDecisionCount:count,certificationObtained:obtained});
for(const [name,rows,expected,result] of [
 ['no cohorts',[],0,null],['no decisions',[row(0,0)],1,null],
 ['real zero',[row(2,0)],1,0],['weighted by decisions',[row(1,1),row(9,0)],2,10],
 ['missing cohort',[row(2,1)],2,null],['old API',[row(undefined,0)],1,null],
 ['invalid numerator',[row(1,2)],1,null],['decimal percentage',[row(3,1)],1,33.33]
])test(name,()=>assert.equal(rate(rows,expected),result));
test('dashboard uses API trainer count and distinguishes missing value',()=>{assert.match(store,/trainers: typeof org\?\.activeTrainers === "number" \? org.activeTrainers : null/); assert.doesNotMatch(store,/trainerNames/);});
test('dashboard uses cohort decision denominator',()=>assert.match(store,/aggregateCertificationRate\(dashboards, related.length\)/));
test('site trainers use identity rather than name and exclude cancelled sessions',()=>{assert.match(store,/row.trainerAuthGateUserId\)\.trim/); assert.match(store,/row.status !== "cancelled"/);});
test('sessions scoped to organization and completion translation is present in FR and EN',()=>{assert.match(store,/row.organizationId === organizationApiId/);for(const locale of ['fr','en']){const d=JSON.parse(read(`public/i18n/${locale}.json`));assert.ok(d.qaFix.completeSession);assert.ok(d.organizationDashboard.kpis.trainers);}});
