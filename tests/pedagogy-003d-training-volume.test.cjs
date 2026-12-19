const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {activityCategories, performanceKinds, detailedVolume, remainingMinutes, secondsLabel} = require('../src/app/shared/ui/learner-training-volume-values.ts');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function summary() {
  const values = {classroom:[60,45,15],distance:[30,30,0],driving:[60,60,0],internship:[60,60,0],presentation:[20,20,0]};
  return {plannedMinutes:7200, completedMinutes:275, attendanceExpectedMinutes:230, attendancePresentMinutes:215, catchupMinutes:15,
    drivingMinutes:60, classroomMinutes:95, internshipMinutes:120, trainingVolume:{
      activities:activityCategories.map(category=>{const [expectedMinutes,presentMinutes,catchupMinutes]=values[category]||[0,0,0];return {category,expectedMinutes,presentMinutes,catchupMinutes};}),
      workplaceCompletedMinutes:120, individualPerformances:[{kind:'presentation',count:1,durationSeconds:90},{kind:'driving',count:1,durationSeconds:725}] }};
}
test('reconciles presence and workplace source without adding performance seconds',()=>{
  const row=summary(); assert.ok(detailedVolume(row)); assert.equal(remainingMinutes(row),6925);
  row.completedMinutes += 15; assert.equal(detailedVolume(row),null);
});
test('internship session fallback and zero are valid; missing or inconsistent data are not',()=>{
  const row=summary(); row.trainingVolume.workplaceCompletedMinutes=null; row.internshipMinutes=60; row.completedMinutes=215;
  assert.ok(detailedVolume(row)); row.trainingVolume.activities.pop(); assert.equal(detailedVolume(row),null);
  const empty=summary(); for(const r of empty.trainingVolume.activities) Object.assign(r,{expectedMinutes:0,presentMinutes:0,catchupMinutes:0});
  Object.assign(empty,{completedMinutes:0,attendanceExpectedMinutes:0,attendancePresentMinutes:0,catchupMinutes:0,drivingMinutes:0,classroomMinutes:0,internshipMinutes:0});
  Object.assign(empty.trainingVolume,{workplaceCompletedMinutes:null,individualPerformances:[]});
  assert.ok(detailedVolume(empty)); assert.equal(detailedVolume({...empty,trainingVolume:undefined}),null);
});
test('invalid and duplicate performance rows are rejected and exact seconds displayed',()=>{
  const row=summary(); assert.equal(secondsLabel(90),'0 h 01 min 30 s');
  assert.equal(secondsLabel(10800),'3 h 00 min 00 s'); assert.equal(secondsLabel(null),'—');
  row.trainingVolume.individualPerformances.push(row.trainingVolume.individualPerformances[0]);
  assert.equal(detailedVolume(row),null);
  assert.equal(remainingMinutes({plannedMinutes:60,completedMinutes:80}),0);
});
test('shared component is used in both dossier and dashboard, with translations',()=>{
  assert.match(read('src/app/features/students/student-detail/student-detail.component.html'),/<app-learner-training-volume \[summary\]="dashboardSummary\(\)" \[showTotals\]="true"/);
  assert.match(read('src/app/shared/ui/learner-dashboard-summary.component.html'),/<app-learner-training-volume \[summary\]="row"/);
  const template=read('src/app/shared/ui/learner-training-volume.component.html')+read('src/app/shared/ui/learner-dashboard-summary.component.html');
  for(const locale of ['fr','en']){
    const dict=JSON.parse(read('public/i18n/'+locale+'.json'));
    for(const category of activityCategories) assert.equal(typeof dict.trainingVolume.categories[category],'string');
    for(const kind of performanceKinds) assert.equal(typeof dict.trainingVolume.kinds[kind],'string');
    for(const [,key] of template.matchAll(/['"](trainingVolume\.\w+)['"]/g)) assert.equal(typeof key.split('.').reduce((x,k)=>x?.[k],dict),'string');
  }
});
