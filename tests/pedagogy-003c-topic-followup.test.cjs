const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const {topicFollowup, validTopicRows, resolveTopic}=require('../src/app/core/models/topic-followup.ts');
const rows=(...statuses)=>statuses.map((status,i)=>({topicId:'id-'+i,status,number:i+1}));
test('reporting counts and current status counts have distinct, compatible meaning',()=>{
  const s=topicFollowup(rows('not_started','in_progress','ready','presented','validated','rework'));
  assert.equal(s.total,6);assert.equal(s.started,5);assert.equal(s.presented,3);assert.equal(s.validated,1);assert.equal(s.rework,1);
  assert.equal(s.startedRate,83.33);assert.equal(s.validatedRate,16.67);
  assert.equal(Object.values(s.counts).reduce((a,b)=>a+b,0),6);
});
test('new learner has confirmed zero progress, empty catalog has no rate',()=>{
  assert.equal(topicFollowup(rows('not_started')).startedRate,0);
  assert.equal(topicFollowup(rows()).validatedRate,null);
  assert.equal(topicFollowup(rows('unknown')),null);
});
test('missing, malformed and duplicate API topic results are not confirmed empty',()=>{
  assert.equal(validTopicRows([]),true);assert.equal(validTopicRows(null),false);
  assert.equal(validTopicRows(rows('not_started','ready')),true);
  assert.equal(validTopicRows([{topicId:'a',status:'unknown'}]),false);
  assert.equal(validTopicRows([{topicId:'a',status:'ready'},{topicId:'a',status:'ready'}]),false);
});
test('topic identity wins over number, ambiguous number cannot silently select another topic',()=>{
  const data=[{topicId:'a',number:0},{topicId:'b',number:0},{topicId:'c',number:42}];
  assert.equal(resolveTopic(data,'b',0).topicId,'b');
  assert.equal(resolveTopic(data,undefined,0),undefined);
  assert.equal(resolveTopic(data,'wrong',42),undefined);
  assert.equal(resolveTopic(data,undefined,42).topicId,'c');
});
test('sheets and dossier share status summary and history filters by exact topic identity',()=>{
  const shared=read('src/app/features/sheets/sheets.component.html');
  assert.match(shared,/app-topic-followup-summary/);
  assert.match(shared,/\[topicId\]="selected.topicId"/);
  const dossier=read('src/app/features/students/student-detail/student-detail.component.html');
  assert.match(dossier,/<app-sheets[^>]*\[lockedEnrollmentId\]="target.enrollmentId"/);
  assert.match(read('src/app/features/session-execution/learner-performance-history.component.ts'),/row.performance.topicId===this.topicId\(\)/);
});
test('self topic enrollment scoped to selected cohort, stale responses guarded including writes',()=>{
  const s=read('src/app/core/api-data/sheets-api-store.service.ts');
  assert.match(s,/reporting.myLearnerDashboard\(cohortId\)/);
  assert.match(s,/confirmedTopicsContext\(\) === this.contextKey\(\)/);
  assert.match(s,/context !== this.contextKey\(\)/);
  assert.match(s,/resolveTopic\(this.topicsSignal\(\), value.topicId, value.sheetNumber\)/);
  assert.match(s,/updated\?\.topicId !== current.topicId/);
  assert.match(read('src/app/features/sheets/evaluate-sheet-drawer/evaluate-sheet-drawer.component.html'),/\[value\]="sheet.topicId"/);
});
test('new strings translated in FR and EN',()=>{
  for(const lang of ['fr','en']){
    const d=JSON.parse(read('public/i18n/'+lang+'.json'));
    for(const key of ['started','validationRate','feedback','positive','improvements']) assert.equal(typeof d.topicFollowup[key],'string');
  }
});
