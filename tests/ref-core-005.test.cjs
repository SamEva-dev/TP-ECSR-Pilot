const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const ts = require('typescript'); const path = require('node:path');
const file = path.join(__dirname,'../src/app/core/navigation/context-module-policy.ts');
const mod = {exports:{}}; new Function('module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(mod,mod.exports);
const visible=mod.exports.contextModuleVisible;
test('organization and administrative navigation preserved',()=>{assert.equal(visible('skills',null,null,false),true);assert.equal(visible(undefined,[],[],true),true)});
test('program controls modules',()=>{assert.equal(visible('skills',['skills'],null,false),true);assert.equal(visible('driving',['skills'],null,false),false)});
test('cohort snapshot takes precedence',()=>{assert.equal(visible('skills',['skills'],['planning'],true),false);assert.equal(visible('planning',[],['planning'],true),true)});
test('unknown version does not hide potentially authorized navigation',()=>assert.equal(visible('skills',[],null,true),true));
