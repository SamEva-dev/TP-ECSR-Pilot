const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const drawer='src/app/features/programs/program-drawer/program-drawer.component';
const cards='src/app/features/referentials/referentials.component.html';
test('description is required, including rejection of whitespace-only input',()=>{
 const s=read(drawer+'.ts');
 assert.ok(s.includes('description: new FormControl("", { nonNullable: true, validators: [Validators.required, Validators.pattern(/\\S/)] })'));
 assert.equal(/\S/.test('   \n\t'),false);assert.equal(/\S/.test('  Formation DEA  '),true);
 assert.match(s,/if \(this.form.invalid \|\| this.selectedModules\(\).length === 0\) \{\s*this.form.markAllAsTouched\(\);\s*this.submissionError.set\("required"\);\s*return;/);
});
test('description has an accessible explicit field error and label',()=>{
 const s=read(drawer+'.html');
 assert.match(s,/for="program-description"/);
 assert.match(s,/id="program-description" rows="4" formControlName="description" required/);
 assert.match(s,/\[attr.aria-invalid\]="form.controls.description.touched && form.controls.description.invalid/);
 assert.match(s,/\[attr.aria-describedby\]="[^\"]*program-description-error/);
 assert.match(s,/@if \(form.controls.description.touched && form.controls.description.invalid\) \{\s*<p id="program-description-error" role="alert"[^>]*>\{\{ 'programs.fields.descriptionRequired' \| t \}\}/);
});
test('DEA cards distinguish actual pedagogical structure from generic metadata',()=>{
 const s=read(cards);
 // The non-DEA branch can contain nested @if blocks (road competency blocks).
 const start=s.indexOf("@if ((item.familyCode || item.program?.familyCode || '').toUpperCase() === 'EMERGENCY_MEDICAL') {");
 assert.ok(start>=0);
 const split=s.indexOf('} @else {',start);
 const end=s.indexOf('referentials.card.sheets',split);
 assert.ok(split>start && end>split);
 const dea=s.slice(start,split),generic=s.slice(split,end);
 assert.match(dea,/referentials.card.deaDetailsHint/);
 for(const field of ['competencies','enabledModules','stageRequirements']){
   assert.ok(!dea.includes(`item.${field}.length`));
   assert.ok(generic.includes(`item.${field}.length`));
 }
 assert.doesNotMatch(dea,/competencyCount\(item\)|roadBlocks\(item\)/);
 assert.match(generic,/@if \(roadBlocks\(item\)\) \{[\s\S]*?item\.competencies\.length/);
 assert.match(generic,/competencyCount\(item\)/);
 const component=read('src/app/features/referentials/referentials.component.ts');
 assert.match(component,/competencyCount\(item:[\s\S]*?usesRoadBlocks\(item.familyCode, item.certificationCode\)[\s\S]*?item\.competencies\.reduce\(\(sum, block\) => sum \+ block\.subCompetencies\.length, 0\)[\s\S]*?: item\.competencies\.length/);
 assert.ok(s.includes('item.sheetCount'));assert.ok(s.includes('item.requiredDocumentCount'));
});
test('new messages exist in both locales',()=>{
 for(const lang of ['fr','en']) {const d=JSON.parse(read(`public/i18n/${lang}.json`));assert.ok(d.programs.fields.descriptionRequired);assert.ok(d.referentials.card.deaStructure);assert.ok(d.referentials.card.deaDetailsHint);}
});
