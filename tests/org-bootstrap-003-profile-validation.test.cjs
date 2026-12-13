const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=p=>fs.readFileSync(path.join(__dirname,'../',p),'utf8');
const src=read('src/app/core/administration/organization-profile-validation.ts');
const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const m={exports:{}};new Function('exports','module',compiled)(m.exports,m);
const {identityFields,completeIdentity,missingIdentityFields,requiredForSave,identityErrorKeys}=m.exports;
const complete=Object.fromEntries(identityFields.map(f=>[f,'valid']));
for(const field of identityFields) test(`complete profile cannot clear ${field}`,()=>{
  assert.deepEqual(missingIdentityFields({...complete,[field]:'  '},complete,true),[field]);
});
test('initial profile permits partial contacts, not core fields',()=>{
  const initial={legalName:'Legal',shortName:'Short',country:'FR'};
  assert.equal(completeIdentity(initial),false);
  assert.deepEqual(missingIdentityFields(initial,initial,true),[]);
  assert.deepEqual(missingIdentityFields({...initial,shortName:''},initial,true),['shortName']);
  assert.deepEqual(missingIdentityFields({...initial,country:''},initial,true),['country']);
});
test('disabled policy preserves optional fields and legal invariant',()=>{
  assert.deepEqual(missingIdentityFields({},complete,false),['legalName']);
  assert.equal(requiredForSave('address',complete,false),false);
});
test('optional fields and identifiers remain separate from identity completeness',()=>{
  assert.equal(completeIdentity({...complete,siret:'',website:'',trainingDeclarationNumber:''}),true);
  assert.deepEqual(missingIdentityFields(complete,complete,true),[]);
});
test('every field has inline validation and translated error in both languages',()=>{
  const html=read('src/app/features/administration/administration.component.html');
  for(const field of identityFields){
    assert.ok(html.includes(`identityError('${field}')`),field);
    assert.ok(html.includes(`identityRequired('${field}')`),field);
    for(const lang of ['fr','en']){const d=JSON.parse(read(`public/i18n/${lang}.json`));assert.ok(d.backendErrors[identityErrorKeys[field]]);}
  }
  assert.ok(html.includes('[disabled]="missingIdentity().length > 0 || hasFormatErrors()"'));
});
test('all queued PUTs validate against latest committed snapshot before HTTP',()=>{
  const s=read('src/app/features/administration/administration.component.ts');
  const p=s.slice(s.indexOf('private persist('));
  assert.ok(p.indexOf('missingIdentityFields(draft, this.lastDto, this.profileRequired())')>p.indexOf('this.saveQueue.enqueue'));
  assert.ok(p.indexOf('missingIdentityFields(draft, this.lastDto, this.profileRequired())')<p.indexOf('this.api.update'));
  assert.ok(p.includes('this.persistedIdentity.set(dto)'));
});
