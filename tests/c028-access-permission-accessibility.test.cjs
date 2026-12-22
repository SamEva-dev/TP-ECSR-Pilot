const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const template=fs.readFileSync(path.join(__dirname,'../src/app/features/access/access.component.html'),'utf8');
test('permission toggle announces the current persisted enabled state',()=>{
 const buttons=[...template.matchAll(/<button\b[^>]*>/g)].map(m=>m[0]);
 const toggles=buttons.filter(b=>b.includes('(click)="togglePermission(permission.key)"'));
 assert.equal(toggles.length,1);
 assert.ok(toggles[0].includes('[attr.aria-pressed]="permission.enabled"'));
 assert.ok(toggles[0].includes('type="button"'));
});
test('permission toggle retains account and invitation restrictions',()=>{
 const button=template.match(/<button\b[^>]*\(click\)="togglePermission\(permission.key\)"[^>]*>/)[0];
 assert.ok(button.includes(`[disabled]="!canManageAccount(selected) || selected.isInvitation || selected.access === 'invited' || selected.role === 'read_only' || selected.role === 'internship_tutor'"`));
});
