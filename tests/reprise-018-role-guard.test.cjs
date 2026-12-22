const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const source=fs.readFileSync(path.join(__dirname,'../src/app/core/session/role.guard.ts'),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function make({oidc=true,ready=true,allowed=false,role='stagiaire',member=false,fallback='/accueil'}={}) {
 const modules={ './auth-token.store':{AuthTokenStore:{isOidc:()=>oidc}}, '@angular/core':{inject:x=>x}, '../oidc/oidc-application-session.service':{OidcApplicationSessionService:{ready:()=>ready,hasRole:()=>member}}, '@angular/router':{Router:{createUrlTree:x=>({url:x[0]})}}, '../access/access-policy.service':{AccessPolicyService:{can:()=>allowed,hasAnyRole:()=>member,defaultPath:()=>fallback}}, './session.service':{SessionService:{role:()=>role}}};
 const m={exports:{}};new Function('exports','module','require',code)(m.exports,m,n=>{assert.ok(Object.hasOwn(modules,n),n);return modules[n]});return m.exports.roleGuard;
}
const state={url:'/stagiaires'};
const data={permission:'students.view'};
test('OIDC denied route redirects to permitted landing',()=>assert.deepEqual(make()({data},state),{url:'/accueil'}));
test('OIDC authorized route remains accessible',()=>assert.equal(make({allowed:true})({data},state),true));
test('OIDC not ready remains fail closed',()=>assert.equal(make({ready:false,allowed:true})({data},state),false));
test('OIDC role mismatch redirects',()=>assert.deepEqual(make({allowed:true})({data:{roles:['direction']}},state),{url:'/accueil'}));
test('OIDC membership mismatch redirects',()=>assert.deepEqual(make({allowed:true})({data:{membershipRoles:['organization_admin']}},state),{url:'/accueil'}));
test('OIDC avoids denied fallback loop',()=>assert.deepEqual(make({fallback:'/stagiaires'})({data},{url:'/stagiaires?x=1'}),{url:'/connexion'}));
test('Legacy denied route remains redirected',()=>assert.deepEqual(make({oidc:false})({data},state),{url:'/accueil'}));
test('Legacy allowed route remains accessible',()=>assert.equal(make({oidc:false,allowed:true,member:true})({data},state),true));

test('Legacy permission cannot bypass route role requirement',()=>assert.deepEqual(make({oidc:false,allowed:true,member:true})({data:{...data,roles:['direction']}},state),{url:'/accueil'}));
test('Legacy permission alone does not require membership roles',()=>assert.equal(make({oidc:false,allowed:true})({data},state),true));
test('Legacy denied route cannot redirect to itself',()=>assert.deepEqual(make({oidc:false,fallback:'/stagiaires'})({data},{url:'/stagiaires?x=1'}),{url:'/connexion'}));
