const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'../src/app');
function load(file, imports={}) {
 const out=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
 assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const m={exports:{}};new Function('require','exports','module',out.outputText)(n=>n==='@angular/core'?{Injectable:()=>x=>x}:imports[n]??{},m.exports,m);return m.exports;
}
const scope=load('core/workspace/context-scope.ts');
const W=load('core/workspace/workspace-context.service.ts',{'./context-scope':scope}).WorkspaceContextService.prototype;
const values=x=>[...x].sort();
const a='uuid-ecsr',b='uuid-moto',c='uuid-unlinked';
function fixture(level,site,program,ready=true,locked=false){return {activeLevel:()=>level,site:()=>site?{id:site}:null,sites:()=>[{id:'gambetta'},{id:'nord'}],program:()=>program?{apiId:program}:null,sitePrograms:id=>id==='gambetta'?[{apiId:a},{apiId:b}]:[],remoteWorkspaceLoaded:()=>ready,organization:()=>({id:'org'}),isLocked:()=>locked};}
test('organization includes authorized offerings and explicitly authorized unlinked catalog',()=>assert.deepEqual(values(W.contextProgramApiIds.call(fixture('organization',null,null),[c])),[a,b,c].sort()));
test('site without offering does not fall back to organization or unlinked catalogue',()=>assert.deepEqual(values(W.contextProgramApiIds.call(fixture('site','nord',null),[c])),[]));
test('site returns its own offered programs',()=>assert.deepEqual(values(W.contextProgramApiIds.call(fixture('site','gambetta',null))),[a,b].sort()));
test('selected program restricts catalogue to UUID',()=>assert.deepEqual(values(W.contextProgramApiIds.call(fixture('program','gambetta',a))),[a]));
test('incompatible selected program fails closed',()=>assert.deepEqual(values(W.contextProgramApiIds.call(fixture('program','nord',a))),[]));
test('cohort retains shared program',()=>assert.deepEqual(values(W.contextProgramApiIds.call(fixture('cohort','gambetta',b))),[b]));
test('locked and unloaded scopes expose no programs',()=>{for(const f of [fixture('organization',null,null,false),fixture('organization',null,null,true,true)])assert.equal(W.contextProgramApiIds.call(f,[c]).size,0);});
test('detail requires actual UUID, not external key or missing value',()=>{const rows=[{id:'key',apiId:'uuid-a'}];assert.equal(scope.inApiScope('uuid-a',rows),true);for(const id of ['key','uuid-b','',null,undefined])assert.equal(scope.inApiScope(id,rows),false);});
test('shared offering is valid in both sites when explicitly offered',()=>{const f=fixture('program','nord',a);f.sitePrograms=()=>[{apiId:a}];assert.deepEqual(values(W.contextProgramApiIds.call(f)),[a]);});
