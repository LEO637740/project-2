import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const filename = 'field-access.json';

export function readFieldAccess(directory, env = process.env) {
  const hooks = {};
  for (const name of ['FIELD_NOTIFICATION_WEBHOOK_URL','FIELD_NOTIFICATION_WEBHOOKS_JSON']) {
    if (env[name] !== undefined) hooks[name]=env[name];
  }
  if (env.FIELD_READ_TOKEN !== undefined || env.FIELD_WRITE_TOKEN !== undefined) {
    return { FIELD_READ_TOKEN: env.FIELD_READ_TOKEN, FIELD_WRITE_TOKEN: env.FIELD_WRITE_TOKEN, FIELD_INGEST_TOKEN: env.FIELD_INGEST_TOKEN, ...hooks };
  }
  let access = {};
  try {
    access = JSON.parse(readFileSync(join(directory, filename), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('无法读取现场访问配置，请检查 field-access.json。');
  }
  if (env.FIELD_INGEST_TOKEN !== undefined) access.FIELD_INGEST_TOKEN=env.FIELD_INGEST_TOKEN;
  return {...access,...hooks};
}

export const collectionToken = access => access.FIELD_INGEST_TOKEN ?? access.FIELD_WRITE_TOKEN;

export function initializeFieldAccess(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, filename);
  const keys = { FIELD_READ_TOKEN: randomBytes(32).toString('hex'), FIELD_WRITE_TOKEN: randomBytes(32).toString('hex'),
    FIELD_INGEST_TOKEN: randomBytes(32).toString('hex') };
  writeFileSync(path, JSON.stringify(keys, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return path;
}
