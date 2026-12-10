// Static template/i18n regressions; no browser, API or Angular compilation.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=rel=>fs.readFileSync(path.join(__dirname,'..',rel),'utf8');
const html=read('src/app/features/certification/certification.component.html');
const ts=read('src/app/features/certification/certification.component.ts');
test('scheme badge and subtitle require real scheme identity',()=>{
 assert.match(html,/@if \(scheme\(\)\.id\) \{\s*<span[^>]*>\{\{ scheme\(\)\.code \}\}/);
 assert.match(html,/@if \(scheme\(\)\.id\) \{\s*\{\{ "certification\.multi\.subtitle"[^\n]*\n\s*\} @else \{\s*\{\{ "certification\.multi\.overviewSubtitle"/);
});
test('scheme card distinguishes failed reads, loading, actual scheme and missing prerequisites',()=>{
 assert.match(html,/@if \(workspace\.remoteWorkspaceError\(\) \|\| store\.loadError\(\)\)[\s\S]*?@else if \(!workspace\.remoteWorkspaceLoaded\(\) \|\| store\.loading\(\)\)[\s\S]*?@else if \(scheme\(\)\.id\)[\s\S]*?@else if \(!workspace\.cohort\(\)\?\.apiId\)[\s\S]*?certification\.schemeSetup\.noCohort[\s\S]*?@else \{[\s\S]*?certification\.schemeSetup\.noPublishedScheme/);
});
test('missing cohort explicitly explained before the form, existing submission guards retained',()=>{
 assert.match(html,/@if \(workspace\.remoteWorkspaceLoaded\(\) && !workspace\.cohort\(\)\?\.apiId\) \{[\s\S]*?role="status"[\s\S]*?certification\.schemeSetup\.cohortRequired[\s\S]*?<form/);
 assert.match(html,/\[disabled\]="createBusy\(\) \|\| !workspace\.cohort\(\)\?\.apiId \|\| !scheme\(\)\.id"/);
 assert.match(ts,/if \(!this\.canManage\(\) \|\| this\.createBusy\(\)\) return;/);
 assert.match(ts,/if \(!cohortId \|\| !schemeId \|\| !title/);
});
test('jury assignments remain sourced from actual selected session store',()=>{
 assert.match(ts,/readonly juryAssignments = this\.store\.sessionJuryAssignments;/);
 assert.match(html,/@if \(!hasExamSession\(\)\)[\s\S]*?@else if \(juryLoading\(\)\)[\s\S]*?@else if \(juryError\(\)\)[\s\S]*?@else if \(juryAssignments\(\)\.length === 0\)/);
});
for(const lang of ['fr','en'])test(`all literal certification template keys translated and no demo jury — ${lang}`,()=>{
 const d=JSON.parse(read(`public/i18n/${lang}.json`));
 for(const [,key] of html.matchAll(/"((?:certification|common|results)\.[A-Za-z0-9.]+)"/g)){
  if(key.endsWith('.'))continue;
  assert.equal(typeof key.split('.').reduce((o,k)=>o?.[k],d),'string',key);
 }
 assert.doesNotMatch(d.certification.multi.juryForProgram,/maquette|demo|habilité|authorized/i);
 assert.doesNotMatch(d.certification.multi.activeScheme,/actif|active/i);
});
