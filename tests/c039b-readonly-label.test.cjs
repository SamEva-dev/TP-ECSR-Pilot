const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
// Exercise the actual shell method in isolation; no Angular runtime or authorization mocks in production.
const source = read('src/app/layout/app-shell/app-shell.component.ts');
const ast = ts.createSourceFile('shell.ts', source, ts.ScriptTarget.Latest, true);
let method;
function visit(n) {
  if (ts.isMethodDeclaration(n) && n.name.getText(ast) === 'roleLabelKey') method = n;
  ts.forEachChild(n,visit);
}
visit(ast);
assert.ok(method);
const js = ts.transpileModule(`class Shell { ${method.getText(ast)} }`, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const Shell = new Function(js + '\nreturn Shell;')();
function label(roles,legacyRole) {
  const shell = new Shell();
  shell.access = {isDedicatedTutor:()=>false,isReadOnly:()=>roles.length>0&&roles.every(r=>r==='read_only'),hasAnyRole:(...r)=>r.some(x=>roles.includes(x))};
  shell.sessionService = {role:()=>legacyRole};
  return shell.roleLabelKey();
}
test('ReadOnly uses the effective role instead of legacy trainee fallback',()=>assert.equal(label(['read_only'],'stagiaire'),'access.roles.read_only'));
test('the same identity in another workspace displays trainer',()=>assert.equal(label(['trainer'],'formateur'),'common.roles.formateur'));
test('mixed trainer and read only does not override existing role label',()=>assert.equal(label(['trainer','read_only'],'formateur'),'common.roles.formateur'));
test('pedagogical manager and trainee retain their prior labels',()=>{
  assert.equal(label(['pedagogical_manager'],'formateur'),'common.roles.pedagogical_manager');
  assert.equal(label(['student'],'stagiaire'),'common.roles.stagiaire');
});
test('existing translated key is available in both dictionaries',()=>{
  for(const [lang,expected] of [['fr','Lecture seule'],['en','Read only']]) assert.equal(JSON.parse(read(`public/i18n/${lang}.json`)).access.roles.read_only,expected);
});
