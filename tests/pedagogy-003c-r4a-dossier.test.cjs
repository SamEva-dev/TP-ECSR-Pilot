const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const {matchesSheetDossierEnrollment}=require('../src/app/core/models/topic-followup.ts');
test('locked dossier accepts only exact enrollment and cohort; standalone remains unaffected',()=>{
 const locked={enrollmentId:'Thomas',cohortId:'C1'};
 assert.equal(matchesSheetDossierEnrollment({enrollmentId:'Thomas',cohortId:'C1'},locked),true);
 assert.equal(matchesSheetDossierEnrollment({enrollmentId:'Emma',cohortId:'C1'},locked),false);
 assert.equal(matchesSheetDossierEnrollment({enrollmentId:'Thomas',cohortId:'C2'},locked),false);
 assert.equal(matchesSheetDossierEnrollment({enrollmentId:'Thomas',cohortId:'C1'},{enrollmentId:'Thomas',cohortId:''}),false);
 assert.equal(matchesSheetDossierEnrollment({enrollmentId:'Emma',cohortId:'C1'},null),true);
});
test('student dossier uses the very same sheet screen and drawer with explicit enrollment',()=>{
 const html=read('src/app/features/students/student-detail/student-detail.component.html');
 assert.match(html,/<app-sheets[^>]*\[lockedEnrollmentId\]="target.enrollmentId"[^>]*\[lockedCohortId\]="target.cohortId"/);
 assert.match(html,/\(progressChanged\)="refreshAfterSheetProgress\(\)"/);
 const c=read('src/app/features/students/student-detail/student-detail.component.ts');
 assert.match(c,/!this.detailAvailable\(\) \|\| !this.access.can\("sheets.view"\)/);
 assert.match(c,/enrollmentId: detail.enrollmentId, cohortId: detail.cohortId/);
 assert.match(c,/SheetsComponent\]/);
});
test('instance-specific store and lock are configured before any roster request',()=>{
 const s=read('src/app/core/api-data/sheets-api-store.service.ts');
 assert.match(s,/!this.configuredScope\(\) \|\| !ready/);
 assert.match(s,/this.api.enrollment\(locked.enrollmentId\)/);
 assert.match(s,/!cohortApiIds.includes\(locked.cohortId\)/);
 assert.match(s,/if \(locked && normalized !== locked\) return/);
 assert.match(s,/matchesSheetDossierEnrollment\(learner, locked\)/);
 assert.match(s,/lockedUnavailable/);
 const c=read('src/app/features/sheets/sheets.component.ts');
 assert.match(c,/providers: \[SheetsApiStoreService\]/);
 assert.match(c,/this.store.configureScope\(enrollmentId, cohortId\)/);
 assert.match(c,/this.selectedStudentId\(\) === this.lockedEnrollmentId\(\)/);
});
test('embedded view hides selectors but retains consultation, evaluation and historical topic filters',()=>{
 const s=read('src/app/features/sheets/sheets.component.html');
 assert.match(s,/!isStudent\(\) && !embedded\(\)/);
 assert.match(s,/openPreparation\(sheet.topicId\)/);
 assert.match(s,/openEvaluation\(sheet.topicId\)/);
 assert.match(s,/\[topicId\]="selected.topicId"/);
 assert.match(s,/\(evaluationSaved\)="progressChanged.emit\(\)"/);
 assert.match(s,/data-ui-revision="PEDAGOGIE-003C-R4A"/);
});
