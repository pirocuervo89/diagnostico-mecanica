import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCodePath, readCodeFile, listCodeFiles,
  applyEditsToContent, checkCodeSyntax, codeStatus
} from '../src/lib/maya_code.js';

test('Maya Code solo acepta archivos de código permitidos', () => {
  assert.equal(normalizeCodePath('public/index.html'), 'public/index.html');
  assert.equal(normalizeCodePath('public/js/admin.js'), 'public/js/admin.js');
  assert.equal(normalizeCodePath('public/css/admin.css'), 'public/css/admin.css');
  assert.equal(normalizeCodePath('src/routes/admin.js'), 'src/routes/admin.js');
  assert.equal(normalizeCodePath('server.js'), 'server.js');
  assert.equal(normalizeCodePath('public/js/../css/admin.css'), 'public/css/admin.css');

  for (const blocked of [
    '../.env',
    '/etc/passwd',
    'data/products.json',
    'android/app/build.gradle',
    'public/img/logo.svg',
    'public/js/vendor/algo.js',
    'src/../.env'
  ]) {
    assert.throws(
      () => normalizeCodePath(blocked),
      error => error.status === 400 || error.status === 403,
      blocked
    );
  }
});

test('Maya Code lista y lee archivos reales sin exponer secretos', () => {
  const files = listCodeFiles();
  const paths = files.map(file => file.path);
  assert.ok(paths.includes('public/index.html'));
  assert.ok(paths.includes('src/routes/admin.js'));
  assert.ok(paths.includes('public/js/admin.js'));
  assert.ok(!paths.some(file => file.includes('.env') || file.startsWith('data/')));

  const file = readCodeFile('public/index.html');
  assert.equal(file.path, 'public/index.html');
  assert.ok(file.content.includes('</html>'));
  assert.match(file.sha256, /^[a-f0-9]{64}$/);
});

test('los parches exigen un fragmento único y modifican el contenido', () => {
  const before = 'const a = 1;\nconst b = 2;\n';
  const result = applyEditsToContent(before, [
    { find: 'const a = 1;', replace: 'const a = 3;' }
  ]);
  assert.equal(result.content, 'const a = 3;\nconst b = 2;\n');
  assert.equal(result.edits.length, 1);

  assert.throws(
    () => applyEditsToContent(before, [{ find: 'no existe', replace: 'x' }]),
    error => error.status === 422
  );
  assert.throws(
    () => applyEditsToContent('x x', [{ find: 'x', replace: 'y' }]),
    error => error.status === 422
  );
  assert.throws(
    () => applyEditsToContent(before, [{ find: 'const a = 1;', replace: 'const a = 1;' }]),
    error => error.status === 422
  );
});

test('la comprobación de sintaxis detecta JavaScript roto', () => {
  const admin = readCodeFile('public/js/admin.js');
  assert.doesNotThrow(() => checkCodeSyntax('public/js/admin.js', admin.content));
  assert.throws(
    () => checkCodeSyntax('public/js/admin.js', 'const = ;'),
    error => error.status === 422
  );
});

test('el estado de Maya Code no filtra el token y distingue producción', () => {
  const production = codeStatus({
    NODE_ENV: 'production',
    MAYA_CODE_ENABLED: '1',
    MAYA_CODE_REPO: 'usuario/repositorio',
    MAYA_CODE_BRANCH: 'master',
    MAYA_CODE_GITHUB_TOKEN: 'token-secreto',
    MAYA_CODE_PUBLISH_KEY: 'clave-de-publicacion'
  });
  assert.equal(production.enabled, true);
  assert.equal(production.canApplyLocal, false);
  assert.equal(production.canPublish, true);
  assert.equal(production.githubConfigured, true);
  assert.equal(production.publishKeyConfigured, true);
  assert.equal(production.repo, 'usuario/repositorio');
  assert.ok(!JSON.stringify(production).includes('token-secreto'));
  assert.ok(!JSON.stringify(production).includes('clave-de-publicacion'));

  const missingKey = codeStatus({
    NODE_ENV: 'production',
    MAYA_CODE_REPO: 'usuario/repositorio',
    MAYA_CODE_GITHUB_TOKEN: 'token-secreto'
  });
  assert.equal(missingKey.canPublish, false);
  assert.equal(missingKey.publishKeyConfigured, false);

  const disabled = codeStatus({ MAYA_CODE_ENABLED: '0' });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.canApplyLocal, false);
  assert.equal(disabled.canPublish, false);
});
