// Run with node --test tests/c040-terminal-reenrollment-message.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
function load(relative, resolve = require) {
  const file = path.join(root, relative);
  const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  });
  assert.deepEqual(result.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error), []);
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputText)(resolve, module, module.exports);
  return module.exports;
}
const errors = load('src/app/core/errors/api-error-code.ts');
const { assignmentErrorKey } = load('src/app/features/access/assignment-policy.ts', name => {
  assert.equal(name, '../../core/errors/api-error-code');
  return errors;
});
const terminalCode = 'ENROLLMENT_TERMINAL_REENROLLMENT_FORBIDDEN';
test('terminal re-enrollment uses its own translated API key', () => {
  assert.equal(assignmentErrorKey({ status: 409, error: { code: terminalCode } }), `errors.${terminalCode}`);
});
test('completed enrollment removal retains its distinct message', () => {
  assert.equal(assignmentErrorKey({ status: 409, error: { code: 'COMPLETED_ENROLLMENT_ASSIGNMENT_LOCKED' } }), 'access.assignments.enrollmentLocked');
});
test('the existing French and English keys describe re-enrollment rather than removal', () => {
  for (const [locale, expected] of [['fr', /réinscription/i], ['en', /re-enrollment/i]]) {
    const dictionary = JSON.parse(fs.readFileSync(path.join(root, 'public/i18n', `${locale}.json`), 'utf8').replace(/^\uFEFF/, ''));
    assert.match(dictionary.errors[terminalCode], expected);
    assert.notEqual(dictionary.errors[terminalCode], dictionary.access.assignments.enrollmentLocked);
  }
});
test('unrelated errors retain security and no-retry handling', () => {
  assert.equal(assignmentErrorKey({ status: 403 }), 'access.assignments.forbidden');
  assert.equal(assignmentErrorKey({ status: 500 }), 'access.assignments.unconfirmed');
  assert.equal(assignmentErrorKey({ status: 409, error: { code: 'COHORT_CAPACITY_REACHED' } }), 'access.assignments.cohortFull');
});
