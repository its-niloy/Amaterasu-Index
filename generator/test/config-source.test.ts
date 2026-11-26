import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { configSource } from '../src/config-source';

const evaluate = (source: string) => JSON.parse(JSON.stringify(runInNewContext('const config = ' + source + '; config;')));

test('editable settings preserve exact values and leave optional examples disabled', () => {
  const config = {
    SITE_NAME: 'My "Drive"\n// still a value $& $` ${1} \\ end',
    DRIVE_SCOPE: 'readonly',
    GOOGLE_REFRESH_TOKEN: 'token-"\\\n',
    DRIVES: JSON.stringify([{ id: 'root', name: 'Personal' }, { id: 'shared', name: 'Work' }]),
    INDEX_USERS: JSON.stringify([{ username: 'viewer', password: 'quotes" and \\slashes' }]),
    GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'test@example.test', private_key: 'BEGIN\nkey\nEND\n' }),
    FUTURE_OPTION: 'preserved'
  };
  const source = configSource(config);
  assert.deepEqual(evaluate(source), config);
  assert.match(source, /\/\/ Google Drive connection/);
  assert.match(source, /\/\/ Appearance/);
  assert.match(source, /DRIVES: JSON.stringify\(\[\n/);
  assert.match(source, /\/\/ INDEX_PUBLIC: "true",/);
});

test('excluding credentials does not enable secret placeholders or optional defaults', () => {
  const config = { SITE_NAME: 'Public settings only', DRIVE_ID: 'root' };
  assert.deepEqual(evaluate(configSource(config)), config);
  assert.deepEqual(evaluate(configSource({})), {});
});
