const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveDeployment } = require('../src/app/environments/deployment-domains.ts');
for (const [host, api, auth, prod] of [
 ['staging.pedapilot.com','api.staging.pedapilot.com','auth.staging.locaguest.com',false],
 ['pedagora.staging.locaguest.com','pedagora.api.staging.locaguest.com','auth.staging.locaguest.com',false],
 ['preprod.pedapilot.com','api.preprod.pedapilot.com','auth.preprod.locaguest.com',false],
 ['pedapilot.com','api.pedapilot.com','auth.locaguest.com',true],
]) test(host, () => assert.deepEqual(resolveDeployment(`https://${host}`), {
 apiBaseUrl: `https://${api}`, authGateBaseUrl: `https://${auth}`, production: prod,
 redirectUri: `https://${host}/auth/callback`
}));
test('reject unknown or insecure origins', () => {
 for (const origin of ['http://pedapilot.com','https://evil.example','https://pedapilot.com.evil.example','toString','https://www.pedapilot.com'])
  assert.throws(() => resolveDeployment(origin), /PEDAPILOT_UNSUPPORTED_ORIGIN/);
});
