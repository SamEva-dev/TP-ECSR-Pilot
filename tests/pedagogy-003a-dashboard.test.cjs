const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const {minuteLabel,countLabel,attendanceLabel,percentLabel}=require('../src/app/shared/ui/learner-dashboard-values.ts');
test('minutes are accurate and zero is not missing',()=>{
  assert.equal(minuteLabel(0),'0 h 00');
  assert.equal(minuteLabel(89),'1 h 29');
  assert.equal(minuteLabel(54000),'900 h 00');
  for(const unavailable of [null,undefined,-1,NaN,Infinity,'0',10.2]) assert.equal(minuteLabel(unavailable),'—');
});
test('counts distinguish missing from confirmed zero',()=>{
  assert.equal(countLabel(0),'0');
  assert.equal(countLabel(4),'4');
  for(const invalid of [null,undefined,-1,3.2,'3',NaN]) assert.equal(countLabel(invalid),'—');
});
test('attendance without expected minutes cannot imply zero attendance',()=>{
  assert.equal(attendanceLabel(0,0),'—');
  assert.equal(attendanceLabel(undefined,100),'—');
  assert.equal(attendanceLabel(100,0),'0 %');
  assert.equal(attendanceLabel(120,87.5),'87.5 %');
  assert.equal(attendanceLabel(60,NaN),'—');
  assert.equal(percentLabel(102),'—');
});
test('both screens use one shared reporting summary, not rounded local hour estimates',()=>{
  const home=read('src/app/features/home/home.component.html');
  const dossier=read('src/app/features/students/student-detail/student-detail.component.html');
  const component=read('src/app/shared/ui/learner-dashboard-summary.component.html');
  assert.match(home,/<app-learner-dashboard-summary \[summary\]="studentSummary\(\)"/);
  assert.match(dossier,/<app-learner-dashboard-summary \[summary\]="dashboardSummary\(\)"/);
  for(const key of ['plannedMinutes','completedMinutes','catchupMinutes','classroomMinutes','drivingMinutes','internshipMinutes','attendanceRate','presentCount','lateCount','absentCount','excusedCount','totalTopics','preparedTopics','presentedTopics','validatedTopics','reworkTopics']) assert.ok(component.includes('row.'+key),key);
});
test('self summary is authenticated, scoped to selected cohort, reset and guarded against stale responses',()=>{
  const store=read('src/app/core/api-data/home-dashboard-api-store.service.ts');
  const self=store.slice(store.indexOf('private async loadSelf('),store.indexOf('private staffMetrics('));
  assert.match(self,/myLearnerDashboard\(cohortApiId\)/);
  assert.ok(self.indexOf('if (!this.isCurrent(generation, request, contextKey)) return;')<self.indexOf('this.selfSummarySignal.set(summary)'));
  assert.match(store,/this.selfSummarySignal.set\(null\)/);
  assert.match(self,/canViewSessions \? this.delivery.list\(cohortApiId\)/);
});
test('upcoming list excludes terminal sessions and no longer renders placeholders',()=>{
  const store=read('src/app/core/api-data/home-dashboard-api-store.service.ts');
  const home=read('src/app/features/home/home.component.html');
  assert.match(store,/row.status !== "planned" \|\| !Number.isFinite\(start\) \|\| start < now/);
  assert.match(home,/@for \(session of nextSessions\(\); track session.id/);
  assert.match(home,/!nextSessionsAvailable\(\)/);
  assert.doesNotMatch(home,/nextSession\([01]\)/);
});
test('new UI and feedback labels are translated in both languages',()=>{
  const sources=['src/app/shared/ui/learner-dashboard-summary.component.html','src/app/features/home/home.component.html'];
  const keys=new Set(sources.flatMap(file=>[...read(file).matchAll(/["'](learnerDashboard\.[\w.]+|studentDetail\.(?:hours\.categories|overview)\.[\w.]+)["']/g)].map(m=>m[1])));
  for(const locale of ['fr','en']){
    const dict=JSON.parse(read('public/i18n/'+locale+'.json'));
    for(const key of keys) assert.equal(typeof key.split('.').reduce((x,k)=>x?.[k],dict),'string',locale+': '+key);
  }
});
