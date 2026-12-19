const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const {canEvaluateLearnerTopic}=require('../src/app/core/models/topic-followup.ts');
const {filterPerformanceHistory}=require('../src/app/features/session-execution/performance-history-filter.ts');
test('trainer can evaluate only with both view and evaluation rights; students never evaluate',()=>{
  assert.equal(canEvaluateLearnerTopic('formateur',['pedagora.sheets.view','pedagora.skills.evaluate']),true);
  assert.equal(canEvaluateLearnerTopic('formateur',['pedagora.sheets.view']),false);
  assert.equal(canEvaluateLearnerTopic('formateur',['pedagora.skills.evaluate']),false);
  assert.equal(canEvaluateLearnerTopic('stagiaire',['pedagora.sheets.manage','pedagora.skills.evaluate','pedagora.sheets.view']),false);
  assert.equal(canEvaluateLearnerTopic('direction',['pedagora.sheets.manage']),true);
});
const row=(id,kind,theme,start,end)=>({session:{title:'Séance '+id},performance:{id,kind,theme,startedAtUtc:start,endedAtUtc:end,startedByName:'Élodie',competencies:[]}});
const a=row('a','presentation','Intersections','2026-12-17T10:00:00Z','2026-12-17T10:30:00Z');
const b=row('b','driving','Conduite','2026-12-18T10:00:00Z',null);
const c=row('c','lecture','Vitesse','2026-12-16T10:00:00Z','2026-12-16T11:00:00Z');
test('history filters by accent-insensitive text, activity and status; sort does not mutate input',()=>{
  const all=[a,b,c];
  assert.deepEqual(filterPerformanceHistory(all,'elodie','presentation','stopped','recent'),[a]);
  assert.deepEqual(filterPerformanceHistory(all,'','','','recent'),[b,a,c]);
  assert.deepEqual(filterPerformanceHistory(all,'','','','oldest'),[c,a,b]);
  assert.deepEqual(filterPerformanceHistory(all,'','','','duration'),[c,a,b]);
  assert.deepEqual(filterPerformanceHistory(all,'','','running','recent'),[b]);
  assert.deepEqual(all,[a,b,c]);
});
test('both evaluation UI and save guard share permission helper',()=>{
 for(const file of ['src/app/features/sheets/sheets.component.ts','src/app/core/api-data/sheets-api-store.service.ts'])
   assert.match(read(file),/canEvaluateLearnerTopic\(/);
});
test('backend preserves scoped topic evaluation, separate from catalog and student preparation',()=>{
 const api=read('../PedagoraPilotAPI/src/PedagoraPilot.Api/Controllers/LearningProgressController.cs');
 const handler=read('../PedagoraPilotAPI/src/PedagoraPilot.Application/Learning/Progress/LearningProgressHandlers.cs').split('class UpdateTopicProgressCommandHandler')[1].split('public sealed class')[0];
 assert.match(handler,/current.IsAuthenticated/);
 assert.match(handler,/LearnerSelfAccess.Applies\(current\)/);
 assert.match(handler,/Sheets.View\)[\s\S]*Skills.Evaluate\)/);
 assert.match(handler,/EnsureCanManageCohortAsync/);
 assert.match(handler,/TenantScope.Ensure/);
 assert.match(handler,/TopicProgressStatus.Validated or TopicProgressStatus.Rework/);
 assert.match(api,/\[HasPermission\(PedagoraPilotPermissionCodes.Sheets.Manage\)\]\s*public Task<PedagogicalTopicDto> UpdateTopicCatalog/);
});
test('stopped timer uses actual API flag but leaves lifecycle and filters unchanged',()=>{
 const source=read('src/app/features/session-execution/session-execution.component.html');
 assert.match(source,/data.session.hasActivePerformance === false/);
 assert.match(source,/execution.betweenPerformances/);
 assert.match(source,/data.canEndLifecycle && data.session.status === "inprogress"/);
 const api=read('../PedagoraPilotAPI/src/PedagoraPilot.Application/Training/Delivery/SessionExecutionHandlers.cs');
 assert.match(api,/HasActivePerformance = s.EffectivePerformances\(DateTimeOffset.UtcNow\).Any\(p => p.EndedAtUtc is null\)/);
 assert.match(api,/HasActivePerformance = null/);
});
test('topic content opens in right drawer and direct evaluate action is available',()=>{
 const template=read('src/app/features/sheets/sheets.component.html');
 assert.match(template,/click\)="openPreparation\(sheet.topicId\)"/);
 assert.match(template,/fixed inset-0 z-50 flex justify-end/);
 assert.match(template,/openEvaluation\(selected.topicId\)/);
});
test('all new labels are present in FR and EN',()=>{
 for(const lang of ['fr','en']){
  const e=JSON.parse(read('public/i18n/'+lang+'.json')).execution;
  for(const key of ['betweenPerformances','betweenPerformancesHint','performanceStopped','historySearch','historySearchPlaceholder','historyType','historyState','historyAll','historySort','historyNoMatch']) assert.ok(e[key],lang+key);
  for(const order of ['recent','oldest','duration']) assert.ok(e.historyOrder[order]);
 }
});
