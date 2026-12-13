const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const api = '../PedagoraPilotAPI/src/';
test('regulatory fields mapped independently of internal dates', () => {
 const model = read(api+'PedagoraPilot.Domain/Catalog/ReferentialVersion.cs');
 const config = read(api+'PedagoraPilot.Infrastructure/Persistence/Configurations/CatalogConfigurations.cs');
 for (const k of ['Registry','QualificationLevel','Certifier','NsfCode','Formacode','PreviousCertificationCode','OfficialSource','RegulatoryFrom','RegulatoryTo']) { assert.ok(model.includes(k+' { get; private set; }')); assert.ok(config.includes('x => x.'+k)); }
 assert.ok(model.includes('Version++; UpdatedAtUtc'));
});
test('write path has permission, scoped authorization, draft and revision guards', () => {
 const handler = read(api+'PedagoraPilot.Application/Catalog/Referentials/RegulatoryIdentityHandlers.cs');
 const controller = read(api+'PedagoraPilot.Api/Controllers/RegulatoryIdentityController.cs');
 for(const x of ['EnsureReferentialVersionAsync','HasContextualScopeRestrictions','ReferentialVersionStatus.Draft','v.Version != r.ExpectedRevision']) assert.ok(handler.includes(x));
 assert.ok(controller.includes('Referentials.Manage')); assert.ok(controller.includes('RequireOrganizationOnboarding'));
});
test('all UI fields and messages translated', () => {
 const a=JSON.parse(read('public/i18n/fr.json')).regulatoryIdentity, b=JSON.parse(read('public/i18n/en.json')).regulatoryIdentity;
 assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort()); assert.ok(Object.values(a).every(Boolean)); assert.ok(Object.values(b).every(Boolean));
});
