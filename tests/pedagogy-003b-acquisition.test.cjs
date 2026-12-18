const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const {ccpLabel,acquisitionCounts,acquisitionProgress,validAcquisitionProgress}=require('../src/app/core/models/competency-acquisition.ts');
const levels=(...names)=>names.map(level=>({level}));
test('CCP labels follow explicit ECSR catalog block codes only',()=>{
  assert.equal(ccpLabel('RNCP41862BC01'),'CCP1');
  assert.equal(ccpLabel('RNCP41862BC02'),'CCP2');
  assert.equal(ccpLabel('RNCP35329BC01'),'CCP1');
  for(const code of ['C1','CCP2','RNCP41862BC03','RNCP41862BC04','RNCP99999BC01','BC01-C01']) assert.equal(ccpLabel(code),null);
});
test('all criteria, including unassessed, form the denominator',()=>{
  const criteria=levels('acquired','in_progress','rework','not_assessed');
  assert.deepEqual(acquisitionCounts(criteria),{acquired:1,in_progress:1,rework:1,not_assessed:1,total:4});
  assert.equal(acquisitionProgress(criteria),46.25);
  assert.equal(acquisitionProgress(levels('acquired','in_progress',...Array(5).fill('not_assessed'))),22.86);
  assert.equal(acquisitionProgress(levels('not_assessed')),0);
  assert.equal(acquisitionProgress([]),null);
  assert.equal(acquisitionProgress(levels('acquired','acquired')),100);
});
test('round to two decimals midpoint to even, as backend decimal rounding',()=>{
  assert.equal(acquisitionProgress(levels('rework',...Array(7).fill('not_assessed'))),3.12);
  assert.equal(acquisitionProgress(levels('rework','rework','rework',...Array(5).fill('not_assessed'))),9.38);
});
test('missing reporting progress never becomes zero',()=>{
  for(const value of [null,undefined,'0',-1,NaN,Infinity,101]) assert.equal(validAcquisitionProgress(value),null);
  assert.equal(validAcquisitionProgress(0),0);
});
test('Compétences uses reporting-compatible levels, self enrollment is resolved by cohort',()=>{
  const store=read('src/app/core/api-data/skills-api-store.service.ts');
  assert.match(store,/return acquisitionProgress\(definition.criteria\)/);
  assert.doesNotMatch(store,/rootRecord\?\.score/);
  assert.match(store,/reporting.myLearnerDashboard\(cohortApiId\)/);
  assert.match(store,/context === this.contextKey\(\)/);
  assert.match(store,/if \(!current\(\)\) return;/);
});
test('dossier and home retain reporting percentages, no certification assertion',()=>{
  const dossier=read('src/app/features/students/student-detail/student-detail.component.ts');
  const template=read('src/app/features/students/student-detail/student-detail.component.html');
  assert.match(dossier,/dashboardSummary\(\)\?\.competencies/);
  assert.match(dossier,/criteria.filter\(c => c.id !== skill.id\)/);
  assert.match(template,/app-acquisition-counts/);
  assert.match(template,/acquisition.pedagogicalOnly/);
  assert.match(read('src/app/features/home/home.component.html'),/ccpLabel\(e.key\) \?\? e.key/);
  for(const lang of ['fr','en']) assert.ok(JSON.parse(read('public/i18n/'+lang+'.json')).acquisition.pedagogicalOnly);
});
