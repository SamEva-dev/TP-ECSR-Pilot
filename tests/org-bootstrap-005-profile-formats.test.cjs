const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=p=>fs.readFileSync(path.join(__dirname,'../',p),'utf8');
const compiled=ts.transpileModule(read('src/app/core/administration/organization-profile-validation.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const m={exports:{}};new Function('exports','module',compiled)(m.exports,m);
const {profileFormatErrors,formatErrorKeys,profileFieldForError,countryCodes}=m.exports;
for(const [field,value] of [['email','contactazur'],['email','contact@'],['country','FRA'],['country','123'],['country','ZZ'],['postalCode','ABCDEF'],['postalCode','060'],['phone','abcdefghij'],['phone','123'],['website','bonjour'],['siret','123456'],['trainingDeclarationNumber','ABC'],['siret','ABCDEFGHIJKLMN'],['siret','12345678901234'],['website','https://user@example.com']]) test(`invalid ${field}: ${value}`,()=>assert.equal(profileFormatErrors({country:'FR',[field]:value})[field],formatErrorKeys[field]));
test('valid FR, international telephone, partial profile and non-French postcode',()=>{
 for(const draft of [{country:'FR',email:'contact@azur-moto.example',postalCode:'06200',phone:'04 00 00 00 02',website:'https://azur-moto.example'},{country:'FR',phone:'+33 4 00 00 00 02'},{country:'GB',postalCode:'SW1A 1AA'},{country:'FR',email:'',phone:'',siret:'',trainingDeclarationNumber:'',website:''}]) assert.deepEqual(profileFormatErrors(draft),{});
});
test('all format keys map to inline errors and exist in FR/EN',()=>{
 const html=read('src/app/features/administration/administration.component.html');
 for(const [field,key] of Object.entries(formatErrorKeys)){
 assert.equal(profileFieldForError(key),field);assert.ok(html.includes(`identityErrorKey('${field}')`));
 for(const lang of ['fr','en']) assert.ok(JSON.parse(read(`public/i18n/${lang}.json`)).backendErrors[key]);
 }
 assert.ok(html.includes('countryOptions()'));assert.ok(html.includes('saveError() | t'));
});
test('ISO allowlists match server',()=>{
 const server=read('../PedagoraPilotAPI/src/PedagoraPilot.Application/Organizations/Administration/OrganizationContactValidation.cs');
 assert.ok(server.includes(countryCodes.join(' ')));assert.equal(countryCodes.length,249);
});
test('format guard precedes API write and errors are revision-scoped',()=>{
 const s=read('src/app/features/administration/administration.component.ts');const p=s.slice(s.indexOf('private persist('));
 assert.ok(p.indexOf('profileFormatErrors(draft)')<p.indexOf('this.api.update'));assert.ok(p.includes('profileFieldForError(code)'));assert.ok(p.includes('revisionAtEnqueue === this.editRevision'));
});
