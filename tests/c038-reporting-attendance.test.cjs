const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const mod = {exports:{}};
new Function('module','exports',ts.transpileModule(read('src/app/core/reporting/attendance-totals.ts'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(mod,mod.exports);
const {sumHoursFromMinutes,sumAttendanceCounts}=mod.exports;
test('raw minutes rounded once (C038 1085 and 1745)',()=>{
  assert.equal(sumHoursFromMinutes([1085]),18.1);
  assert.equal(sumHoursFromMinutes([1745]),29.1);
  assert.equal(sumHoursFromMinutes([65,65,65]),3.3);
  assert.equal(sumHoursFromMinutes([]),0);
});
test('catch-up rounded once, not per learner',()=>{
  assert.equal(sumHoursFromMinutes([315,50,20,150,0]),8.9);
  assert.equal(sumHoursFromMinutes([565]),9.4);
  assert.equal(sumHoursFromMinutes([715]),11.9);
});
test('attendance statuses are independently summed, empty group is zero',()=>{
  const a={presentCount:2,lateCount:1,absentCount:0,excusedCount:1};
  const b={presentCount:0,lateCount:1,absentCount:1,excusedCount:0};
  assert.deepEqual(sumAttendanceCounts([a,b]),{presentCount:2,lateCount:2,absentCount:1,excusedCount:1});
  assert.deepEqual(sumAttendanceCounts([]),{presentCount:0,lateCount:0,absentCount:0,excusedCount:0});
  assert.deepEqual(a,{presentCount:2,lateCount:1,absentCount:0,excusedCount:1});
});
test('report uses raw API minutes for totals and all four attendance counters',()=>{
  const s=read('src/app/core/api-data/reports-api-store.service.ts');
  for(const key of ['completedMinutes','catchupMinutes']) assert.ok(s.includes(`sumHoursFromMinutes(this.studentsSignal().map(row => row.${key}))`));
  for(const key of ['presentCount','lateCount','absentCount','excusedCount']) assert.ok(s.includes(`${key}: this.number(row?.${key})`));
});
test('absences table and staff statistics display each distinct attendance count',()=>{
  const r=read('src/app/features/reports/reports.component.html');
  const s=read('src/app/features/statistics/statistics.component.html');
  assert.ok(r.includes('selectedReport() === "absences"'));
  assert.ok(s.includes('(isDirection() || isSecretariat()) && attendanceReady()'));
  for(const key of ['presentCount','lateCount','absentCount','excusedCount']) {
    assert.ok(r.includes('student.'+key));assert.ok(r.includes('attendanceCounts().'+key));assert.ok(s.includes('centerAttendanceCounts().'+key));
  }
});
test('pre-existing export guards retained and translations exist in FR/EN',()=>{
  const s=read('src/app/features/reports/reports.component.ts');
  assert.ok(s.includes('this.store.canExport()'));assert.ok(s.includes('if (!this.canExportReport()) return;'));
  for(const lang of ['fr','en']) {const d=JSON.parse(read(`public/i18n/${lang}.json`));for(const key of ['present','late','absent','excused']) assert.ok(d.statistics.student.attendance[key]);}
});
