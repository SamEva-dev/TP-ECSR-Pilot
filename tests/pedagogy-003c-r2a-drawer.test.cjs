const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const {sheetDrawerInScope,drawerTopicId}=require('../src/app/core/models/topic-followup.ts');
const scope=(org,cohort,learner,permission='evaluate')=>JSON.stringify([org,cohort,learner,permission]);
test('drawer survives same context, but not a change of enrollment, organization, cohort or permission',()=>{
 const opened=scope('org','cohort','learner');
 assert.equal(sheetDrawerInScope(opened,scope('org','cohort','learner')),true);
 for (const candidate of [scope('other','cohort','learner'),scope('org','other','learner'),scope('org','cohort','other'),scope('org','cohort','learner','view'), '']) assert.equal(sheetDrawerInScope(opened,candidate),false);
 assert.equal(sheetDrawerInScope('', ''),false);
});
test('row-specific evaluation remains locked when refreshed list is temporarily missing that topic',()=>{
 const rows=[{topicId:'a'},{topicId:'b'}];
 assert.equal(drawerTopicId(rows,'b','a'),'b');
 assert.equal(drawerTopicId([{topicId:'a'}],'b','b'),'b');
 assert.equal(drawerTopicId([],'b','a'),'b');
 assert.equal(drawerTopicId(rows,'','b'),'b');
 assert.equal(drawerTopicId(rows,'','missing'),'a');
 assert.equal(drawerTopicId([],'',''), '');
});
test('one learner selection source, scoped modal open independent of loading flag',()=>{
 const c=read('src/app/features/sheets/sheets.component.ts');
 assert.match(c,/selectedStudentId = this.store.selectedEnrollmentId/);
 assert.doesNotMatch(c,/selectedStudentId\.set/);
 assert.match(c,/preparationDrawerOpen = computed\(\(\) => this.drawerMode\(\) === "preparation" && this.drawerInScope\(\)/);
 assert.match(c,/if \(this.drawerVisible\(\) && this.drawerScope\(\) && this.drawerScope\(\) !== scope\)/);
 const s=read('src/app/core/api-data/sheets-api-store.service.ts');
 const snapshot=s.split('readonly confirmedTopicSnapshot =')[1].split('readonly drawerContext')[0];
 assert.match(snapshot,/confirmedTopicsContext\(\) === this.contextKey\(\)/);
 assert.match(snapshot,/!this.topicsError\(\)/);
 assert.doesNotMatch(snapshot,/topicsLoading\(\)/);
 assert.match(s,/rosterFingerprint/);
 assert.match(s,/user\?\.permissions/);
});
test('one mounted native modal serves both views with explicit cancel and sync open',()=>{
 const s=read('src/app/features/sheets/sheets.component.html');
 const child=read('src/app/features/sheets/evaluate-sheet-drawer/evaluate-sheet-drawer.component.html');
 assert.match(s,/<dialog #sheetDrawer/);
 assert.match(s,/\(cancel\)="\$event.preventDefault\(\);/);
 assert.doesNotMatch(child,/<dialog/);
 const parent=read('src/app/features/sheets/sheets.component.ts');
 assert.match(parent,/openSheetNativeDialog\(this.sheetDrawer\?\.nativeElement\)/);
 const helper=read('src/app/shared/ui/sheet-native-dialog.ts');
 assert.match(helper,/dialog.showModal\(\)/);
});
test('map tiles and table open the same exact topic, without changing admin map behavior',()=>{
 const c=read('src/app/features/sheets/sheets.component.html');
 assert.match(c,/\[openTopics\]="true" \(topicOpened\)="openPreparation\(\$event\)"/);
 assert.match(c,/openPreparation\(sheet.topicId\)/);
 const map=read('src/app/shared/documentary/documentary-topic-map.component.ts');
 assert.match(map,/openTopics = input\(false\)/);
 assert.match(map,/this.topicOpened.emit\(row.id\)/);
});
test('submission still verifies exact topic, enrollment and available confirmed data',()=>{
 const c=read('src/app/features/sheets/evaluate-sheet-drawer/evaluate-sheet-drawer.component.ts');
 assert.match(c,/this.store.selectedEnrollmentId\(\) !== this.studentId\(\)/);
 assert.match(c,/this.initialTopicId\(\) !== this.selectedTopicId\(\)/);
 assert.match(c,/if \(!this.store.dataAvailable\(\)\)/);
 const s=read('src/app/core/api-data/sheets-api-store.service.ts');
 assert.match(s,/canEvaluateLearnerTopic\(this.session.role\(\)/);
 assert.match(s,/enrollmentId !== this.selectedEnrollmentSignal\(\)/);
});
test('new drawer states localized in both languages',()=>{
 for(const lang of ['fr','en']){
  const d=JSON.parse(read('public/i18n/'+lang+'.json')).sheets.drawer;
  assert.ok(d.emptyPreparation);assert.ok(d.unavailable);
 }
});
