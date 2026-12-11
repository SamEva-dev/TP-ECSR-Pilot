const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname,'../src/app/core/access/access-policy.service.ts'),'utf8');
const ast = ts.createSourceFile('policy.ts', source, ts.ScriptTarget.Latest, true);
const declarations = ast.statements.filter(s => ts.isVariableStatement(s)).map(s=>s.getText(ast));
const cls = ast.statements.find(s=>ts.isClassDeclaration(s));
const method = cls.members.find(m=>ts.isMethodDeclaration(m)&&m.name.getText(ast)==='can');
const js = ts.transpileModule(declarations.join('\n')+'\nclass Policy { '+method.getText(ast)+' }',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const Policy = new Function('environment',js+'\nreturn Policy;')({authMode:'oidc'});
function policy(roles,permissions,authMode='authgate') {
  const p=new Policy(); p.sessionService={session:()=>({roles,permissions,authMode})};
  p.effectiveRoles=()=>roles; p.isReadOnly=()=>roles.length===1&&roles[0]==='read_only';
  p.tokens={isOidc:()=>true}; p.hasAnyRole=(...r)=>r.some(x=>roles.includes(x)); return p;
}
test('viewer never gets session write from fallback or explicit claim',()=>{
  assert.equal(policy(['read_only'],[],'demo').can('sessions.manage'),false);
  assert.equal(policy(['read_only'],['pedagora.sessions.manage']).can('sessions.manage'),false);
});
test('viewer can consult granted referentials and reports',()=>{
  const p=policy(['read_only'],['pedagora.referentials.view','pedagora.reports.view']);
  assert.equal(p.can('referentials.view'),true); assert.equal(p.can('reports.view'),true);
  assert.equal(p.can('referentials.publish'),false);
});
test('viewer cannot manufacture an absent grant in AuthGate mode',()=>assert.equal(policy(['read_only'],[]).can('sessions.view'),false));
test('trainer retains session management',()=>assert.equal(policy(['trainer'],['pedagora.sessions.manage']).can('sessions.manage'),true));
