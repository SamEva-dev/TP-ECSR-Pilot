const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const source=read('src/app/features/access/access.component.ts');
const parse=(s)=>ts.createSourceFile('source.ts',s,ts.ScriptTarget.Latest,true);
const component=parse(source).statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='AccessComponent');
const methods=new Map(component.members.filter(n=>n.name&&ts.isIdentifier(n.name)).map(n=>[n.name.text,n]));
test('all reported template bindings exist on the real AccessComponent, not placeholder stubs',()=>{
 const html=read('src/app/features/access/access.component.html');
 for(const name of ['visibleOwnershipOperation','refreshOwnershipOperation','canPreviewOwnership','ownershipTransferEnabled','previewOwnershipTransfer','ownershipPreviewState','confirmOwnershipTransfer','canSubmitOwnership','assignmentDrawerAccount','canWriteDrawerAccount','assignmentBusy','assignmentNeedsRefresh','assignmentFeedback','closeAssignments','refreshAssignments','recoverQaInvitation']){
  assert.match(html,new RegExp('\\b'+name+'\\('));
  const member=methods.get(name); assert.ok(member,name); assert.ok(ts.isMethodDeclaration(member)?member.body.statements.length>0:member.initializer,name);
 }
 assert.match(source,/preview\?\.transferEnabled === true/);
 assert.match(source,/if \(!this\.canSubmitOwnership\(account\)/);
});
test('strict TypeScript accepts actual role guard and lifecycle normalization with real API/model declarations',()=>{
 const declarations=p=>parse(read(p)).statements.filter(n=>ts.isInterfaceDeclaration(n)||ts.isTypeAliasDeclaration(n)).map(n=>n.getText()).join('\n');
 const policy=parse(read('src/app/features/access/assignment-policy.ts'));
 const guard=policy.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name.text==='isBusinessAssignmentRole').getText();
 const role=policy.statements.find(n=>ts.isTypeAliasDeclaration(n)&&n.name.text==='BusinessAssignmentRole').getText();
 const add=methods.get('addAssignment').getText();
 const check=add.match(/if \(assignment\.userId !== selected\.id[^\n]+\{/)[0];
 const request=add.match(/this\.api\.addAssignment\(selected\.id, (\{ role: assignment\.role, cohortId: cohort\.apiId \})\)/)[1];
 const mapping=methods.get('mapAccount').getText().match(/accessLifecycleState: (.*?),\n/)[1];
 const content=[declarations('src/app/core/models/workspace.models.ts'),declarations('src/app/core/access/access.models.ts'),declarations('src/app/core/access/pedagora-access-api.service.ts'),role,guard,
 `function assignmentCheck(assignment:WorkspaceMembership,selected:AccessAccount,cohort:{apiId:string}): AddBusinessAssignmentRequest | undefined {${check} return; } return ${request}; }`,
 `function lifecycleCheck(item:ProductAccount):AccessAccount['accessLifecycleState'] {return ${mapping};}`].join('\n');
 const file=path.resolve('access-contract-virtual.ts'); const opts={strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ES2022,skipLibCheck:true};
 const host=ts.createCompilerHost(opts); const original=host.getSourceFile.bind(host); host.getSourceFile=(name,...args)=>name===file?ts.createSourceFile(name,content,args[0],true):original(name,...args);
 const diagnostics=ts.getPreEmitDiagnostics(ts.createProgram([file],opts,host)); assert.deepEqual(diagnostics.map(d=>ts.flattenDiagnosticMessageText(d.messageText,'\n')),[]);
});
function signal(v){const f=()=>v;f.set=n=>v=n;return f;}
function inviteFixture(outcome){
 const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}}).outputText;
 const m={exports:{}};new Function('require','exports','module',compiled)(n=>n==='@angular/core'?{Component:()=>c=>c,ChangeDetectionStrategy:{OnPush:0}}:n==='rxjs'?{firstValueFrom:x=>x}: {},m.exports,m);
 const c=Object.create(m.exports.AccessComponent.prototype);const events=[];
 const account={id:'qa-member',email:'qa@example.test',access:'active',isInvitation:false};
 Object.assign(c,{inviteFirstName:'QA',inviteLastName:'User',inviteEmail:account.email,inviteRole:'trainer',invitationPending:signal(false),inviteValidationError:signal(''),notifications:{scope:()=>{events.push('scope');return 'actor-org';},record:(...args)=>events.push(args),error:(...args)=>events.push(['error',...args])},api:{invite:async()=>{events.push('post');if(outcome==='reject')throw {error:{code:'ACCESS_INVITATION_ALREADY_EXISTS'}};return outcome==='empty'?{}:account;}},reload:async()=>{},accounts:()=>[account],selectedId:signal(''),canManageAccount:()=>true,openAssignments:()=>events.push('drawer')});return {c,events};
}
test('successful invitation keeps original drawer behavior and records a scoped notification only after POST',async()=>{const {c,events}=inviteFixture('ok');await c.invite();assert.deepEqual(events,['scope','post',['invitation','attention.invitationRegistered','/acces','actor-org'],'drawer']);assert.equal(c.selectedId(),'qa-member');assert.equal(c.invitationPending(),false);});
test('failed invitation preserves explicit error and never records success',async()=>{const {c,events}=inviteFixture('reject');await c.invite();assert.deepEqual(events,['scope','post',['error','access.api.invitationExistsError','/acces']]);assert.equal(c.inviteEmail,'qa@example.test');assert.equal(c.invitationPending(),false);});
