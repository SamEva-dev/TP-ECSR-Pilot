const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = p => fs.readFileSync(path.join(root,p),"utf8");
const {hasStudentDirectoryMetrics, hasRecordedActivity} = require("../src/app/core/models/student-display-state.ts");
const zero = Object.fromEntries(["completedMinutes","catchupMinutes","averageCompetencyProgress","preparedTopics","presentedTopics","validatedTopics","attendanceExpectedMinutes","reworkTopics","presentCount","lateCount","absentCount","excusedCount"].map(k=>[k,0]));
test("finite complete zeroes are valid; missing, negative and nonnumeric data are not",()=>{
  assert.equal(hasStudentDirectoryMetrics(zero), true);
  assert.equal(hasRecordedActivity(zero), false);
  assert.equal(hasStudentDirectoryMetrics({...zero,completedMinutes:240,catchupMinutes:120}),true);
  assert.equal(hasStudentDirectoryMetrics(null),false);
  assert.equal(hasStudentDirectoryMetrics({}),false);
  for (const bad of [undefined,null,"0",-1,Infinity,NaN]) assert.equal(hasStudentDirectoryMetrics({...zero,completedMinutes:bad}),false);
  assert.equal(hasStudentDirectoryMetrics({...zero,averageCompetencyProgress:101}),false);
});
test("missing metrics suppress false good status and counters",()=>{
  const html=read("src/app/features/students/students.component.html");
  assert.match(html,/student.metricsAvailable === false/);
  assert.match(html,/@if \(student.metricsAvailable !== false\)/);
  assert.match(html,/students.card.metricsUnavailable/);
  assert.match(html,/access.can\("students.create"\)/);
  assert.match(html,/store.loadError\(\)/);
});
test("organization control accessible with standard and OIDC sessions",()=>{
  const s=read("src/app/layout/app-shell/app-shell.component.ts");
  assert.match(s,/this.isOidcSession\(\) \? "\/mes-organisations" : "\/choisir-espace"/);
  const html=read("src/app/layout/app-shell/app-shell.component.html");
  assert.ok((html.match(/\[routerLink\]="organizationsPath\(\)"/g)||[]).length >= 3);
  assert.match(read("src/app/shared/workspace/context-switcher.component.html"),/myOrganizations.switch/);
});
test("trainer assignments refresh the scoped bootstrap; secondary failures are separated",()=>{
  const s=read("src/app/core/workspace/workspace-context.service.ts");
  assert.match(s,/cohort-trainer-assignment/);
  assert.match(s,/remoteWorkspaceDataError.set\(true\)/);
  assert.match(s,/apiSelection.cohortId \? "cohort" : apiSelection.programId/);
});
test("all added text is translated in French and English",()=>{
  for(const lang of ["fr","en"]){
    const d=JSON.parse(read("public/i18n/"+lang+".json"));
    for(const k of ["switch","createViaSso","legacyCreateHint"]) assert.equal(typeof d.myOrganizations[k],"string");
    assert.equal(typeof d.students.status.metricsUnavailable,"string");
    assert.equal(typeof d.students.card.metricsUnavailable,"string");
    assert.equal(typeof d.contextGuidance.noSites,"string");
    assert.equal(typeof d.contextGuidance.partialData,"string");
  }
});
