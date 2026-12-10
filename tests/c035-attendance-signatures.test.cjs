const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const app = 'PedagoraPilotAPI/src/PedagoraPilot.Application/';
const sig = read(app+'Signatures/AttendanceSignatureHandlers.cs');
const content = sig.slice(sig.indexOf('public sealed class GetAttendanceSignatureContentQueryHandler'),sig.indexOf('public sealed class ListMyAttendanceSignaturesQueryHandler'));
const learners = read(app+'Training/Learners/LearnerHandlers.cs');
const roster = learners.slice(learners.indexOf('public sealed class GetCohortLearnersQueryHandler'),learners.indexOf('public sealed class GetLearnerQueryHandler'));
const competencies = read(app+'Learning/Progress/CohortCompetenciesHandler.cs');
const ui = 'TP-ECSR-Pilot/src/app/features/signatures/attendance-signature.component';
const template = read(ui+'.html');
const component = read(ui+'.ts');
test('C035 active cohort roster retains tenant and self scope and excludes inactive registrations',()=>{
 assert.match(roster,/x\.CohortId == request\.CohortId\s*&& x\.OrganizationId == cohort\.OrganizationId && x\.Status == EnrollmentStatus\.Active/);
 assert.match(roster,/TenantScope\.Ensure/); assert.match(roster,/EnsureCohortAsync/); assert.match(roster,/x\.LearnerProfileId == self\.Id/);
});
test('C035 competency roster filters inactive enrollments before building historical evaluation projections',()=>{
 assert.match(competencies,/x\.CohortId == cohort\.Id && x\.OrganizationId == cohort\.OrganizationId\s*&& x\.Status == EnrollmentStatus\.Active/);
 assert.match(competencies,/EnsureCanViewCohortAsync/); assert.match(competencies,/if \(members\.Count == 0\) return Array\.Empty/);
});
test('C035 historical attendance checks permission before looking up current sheet without tracking',()=>{
 assert.ok(content.indexOf('EnsureStaffAsync') < content.indexOf('sheets.GetBySessionIdAsync'));
 assert.match(content,/GetBySessionIdAsync\(new TrainingSessionId\(envelope\.SourceId\), false, ct\)/);
 assert.match(content,/sheet\.OrganizationId != envelope\.OrganizationId/);assert.match(content,/sheet\.CohortId\.Value != envelope\.CohortId/);
});
test('C035 superseded revision is indicated and cannot be answered while original status is preserved',()=>{
 assert.match(content,/sheet\.Version != envelope\.SourceVersion/);assert.match(content,/!isObsolete && self && current\.HasPermission/);
 assert.match(content,/IsObsolete: isObsolete/);assert.match(content,/envelope\.SnapshotJson/);assert.match(content,/envelope\.ResponseComment/);
 assert.match(template,/record\.isObsolete/);assert.match(template,/signatures\.attendance\.obsolete/);
});
test('C035 snapshot attendance states map to existing localized status keys with a safe fallback',()=>{
 const body=component.match(/attendanceStatusKey\(status: string \| undefined\): string \{([\s\S]*?)\n  \}\n/)[1];
 const statusKey=new Function('status',body);
 for(const val of ['Present','Late','Absent','Excused','Pending']) assert.equal(statusKey(val),'attendance.status.'+val.toLowerCase());
 assert.equal(statusKey(undefined),'signatures.attendance.unknownStatus');assert.equal(statusKey('Other'),'signatures.attendance.unknownStatus');
 assert.match(template,/attendanceStatusKey\(item\.Status\) \| t/);
});
for(const lang of ['fr','en']) test(`C035 ${lang} translations exist`,()=>{
 const d=JSON.parse(read(`TP-ECSR-Pilot/public/i18n/${lang}.json`));
 for(const s of ['present','late','absent','excused','pending']) assert.ok(d.attendance.status[s]);
 assert.ok(d.signatures.attendance.unknownStatus);assert.ok(d.signatures.attendance.obsolete);
});
