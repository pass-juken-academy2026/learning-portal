'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const repoRoot = path.resolve(__dirname, '..');
const { normalize, auditHtml, auditSecurityPrivacy, auditJavaScriptSource, parseDbQuestions } = require('../scripts/free-audit.cjs');

const automationSource = fs.readFileSync(path.join(repoRoot, 'scripts/automation-audit.py'), 'utf8');
const repoBlock = automationSource.match(/REPOS = \[([\s\S]*?)\n\]/);
assert.ok(repoBlock, 'scheduled audit repository list must exist');
const scheduledRepos = [...repoBlock[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
const freeWorkflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/free-api-less-audit.yml'), 'utf8');
const matrixBlock = freeWorkflow.match(/repository:\n([\s\S]*?)\n    steps:/);
assert.ok(matrixBlock, 'free audit repository matrix must exist');
const freeAuditRepos = [...matrixBlock[1].matchAll(/- (pass-juken-academy2026\/[a-z0-9-]+)/g)].map(match => match[1]);
assert.equal(scheduledRepos.length, 11, 'scheduled audit must cover exactly 11 repositories');
assert.equal(freeAuditRepos.length, 11, 'free audit must cover exactly 11 repositories');
assert.deepEqual([...scheduledRepos].sort(), [...freeAuditRepos].sort(), 'all read-only audit workflows must use the same repository set');
assert.ok(scheduledRepos.includes('pass-juken-academy2026/junior-and-highschool-english'));
assert.ok(scheduledRepos.includes('pass-juken-academy2026/junior-math'));
assert.ok(!scheduledRepos.includes('pass-juken-academy2026/english-study'));
assert.ok(!scheduledRepos.includes('pass-juken-academy2026/math-juken-saitama'));

assert.equal(normalize('  Ａ   B  '), 'a b');
const html = '<div id="x"></div><div id="x"></div><script>const a = 1;</script><a href="missing.html">x</a>';
const audited = auditHtml(html);
assert.deepEqual(audited.duplicateIds, ['x']);
assert.deepEqual(audited.localLinks, ['missing.html']);
assert.equal(audited.inlineScripts.length, 1);

const templated = '<main id="app"></main><script>const html = `<div id="dynamic"></div><input id="dynamic">`;</script>';
const templateAudit = auditHtml(templated);
assert.deepEqual(templateAudit.duplicateIds, []);
assert.equal(templateAudit.inlineScripts.length, 1);

const localOnlyFeedback = '<form id="form"><select id="site"></select><textarea id="detail"></textarea></form><script>out.textContent = detail.value;</script>';
const localOnlyAudit = auditSecurityPrivacy(localOnlyFeedback, 'feedback.html');
assert.deepEqual(localOnlyAudit.errors, []);
assert.equal(localOnlyAudit.formCount, 1);

const riskyPage = '<form action="https://example.test/collect" method="post"><input type="email" name="email"></form><script>fetch("/submit"); target.innerHTML = userInput; eval(code);</script><script src="https://cdn.example.test/app.js"></script><a href="https://example.test" target="_blank">open</a>';
const riskyAudit = auditSecurityPrivacy(riskyPage, 'risky.html');
assert.ok(riskyAudit.errors.some(message => message.includes('personal-information input')));
assert.ok(riskyAudit.errors.some(message => message.includes('submission action')));
assert.ok(riskyAudit.errors.some(message => message.includes('POST')));
assert.ok(riskyAudit.errors.some(message => message.includes('network-request API')));
assert.ok(riskyAudit.errors.some(message => message.includes('eval or new Function')));
assert.ok(riskyAudit.warnings.some(message => message.includes('innerHTML')));
assert.ok(riskyAudit.warnings.some(message => message.includes('Subresource Integrity')));
assert.ok(riskyAudit.warnings.some(message => message.includes('rel=noopener')));
const externalScriptAudit = auditJavaScriptSource('node.innerHTML = savedValue; fetch("/local.json");', 'external.js');
assert.deepEqual(externalScriptAudit.errors, []);
assert.ok(externalScriptAudit.warnings.some(message => message.includes('network-request API')));
assert.ok(externalScriptAudit.warnings.some(message => message.includes('innerHTML')));
const dynamicCodeAudit = auditJavaScriptSource('const run = new Function("return 1");', 'unsafe.js');
assert.ok(dynamicCodeAudit.errors.some(message => message.includes('eval or new Function')));

const printWindowAudit = auditSecurityPrivacy('<script>win.document.write(escapedHtml);</script>', 'print.html');
assert.deepEqual(printWindowAudit.errors, []);
assert.ok(printWindowAudit.warnings.some(message => message.includes('document.write')));

const validDb = 'const DB={"topics":[{"name":"基礎"}],"questions":[{"topic":"基礎","q":"問題A","options":["A","B","C","D"],"a":0,"ex":"理由"}]},key=1;';
const parsed = parseDbQuestions(validDb);
assert.equal(parsed.found, true);
assert.equal(parsed.questionCount, 1);
assert.deepEqual(parsed.malformed, []);
const fillDb = 'const DB={"topics":[],"questions":[{"type":"fill","q":"空欄問題","answer":"対比","answers":["対比","比較"],"ex":"前後の関係を確認する。"}]},key=1;';
const fillParsed = parseDbQuestions(fillDb);
assert.deepEqual(fillParsed.malformed, []);

const invalidFillDb = 'const DB={"topics":[],"questions":[{"type":"fill","q":"空欄問題","answers":[],"ex":"説明"}]},key=1;';
assert.ok(parseDbQuestions(invalidFillDb).malformed.some(message => message.includes('fill-in answer')));

const invalidTypeDb = 'const DB={"topics":[],"questions":[{"type":"essay","q":"記述問題","answer":"答え","ex":"説明"}]},key=1;';
assert.ok(parseDbQuestions(invalidTypeDb).malformed.some(message => message.includes('unsupported type')));


const duplicateDb = 'const DB={"topics":[],"questions":[{"q":"同じ問題","options":["A","B"],"a":0,"ex":"説明"},{"q":" 同じ問題 ","options":["A","B"],"a":9,"ex":""}]},key=1;';
const duplicateParsed = parseDbQuestions(duplicateDb);
assert.equal(duplicateParsed.duplicateQuestions.length, 1);
assert.ok(duplicateParsed.malformed.length >= 2);
console.log('Free API-less audit tests passed.');
