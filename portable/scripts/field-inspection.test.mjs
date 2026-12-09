import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { recordInspection } from '../lan/field-inspection.mjs';

const access = { FIELD_READ_TOKEN: 'viewer-test-fixture', FIELD_WRITE_TOKEN: 'writer-test-fixture' };
const now = () => new Date('2026-11-22T06:00:00Z');
const farms = [{ id: 'f1', name: '测试园', plots: [{ id: 'p1', name: '东地块' }, { id: 'p2', name: '西地块' }] }];

function fixture(lines, { endpoint = 'http://127.0.0.1:4328', api } = {}) {
  let log = '';
  const calls = [];
  const run = recordInspection({
    endpoint, access, now, input: Readable.from([lines.join('\n') + '\n']),
    output: new Writable({ write(chunk, encoding, done) { log += chunk.toString(); done(); } }),
    request: async (address, options) => {
      const body = options.body && JSON.parse(options.body);
      calls.push({ address, options, body });
      if (api) return api(calls.length);
      return Response.json(options.method === 'GET' ? { farms } : { accepted: true });
    },
  });
  return { run, calls, log: () => log };
}

test('confirmed manual result targets the selected plot and uses separate credentials', async () => {
  const { run, calls, log } = fixture(['2', '1', '2', '巡查单 384', '2026-02-30 10:03', '2026-11-22 20:00', '2026-11-21 14:03', '2', '叶片有待核查斑点', '提交']);
  await run;
  assert.equal(calls.length, 2);
  assert(calls.every(call => call.options.redirect === 'error'));
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + access.FIELD_READ_TOKEN);
  assert.equal(calls[1].options.headers.authorization, 'Bearer ' + access.FIELD_WRITE_TOKEN);
  assert.deepEqual(calls.map(call => call.address.pathname), ['/api/field/farms', '/api/field/samples']);
  assert.deepEqual(calls[1].body, { farmId: 'f1', plotId: 'p2', source: '巡查单 384', sampledAt: '2026-11-21T06:03:00.000Z', pest: { status: 'suspected', finding: '叶片有待核查斑点' } });
  assert.match(log(), /待提交记录/);
  assert.match(log(), /不能晚于当前时间/);
  assert.match(log(), /已接收/);
});

test('blank observation time means the inspection just finished, while blank confirmation cancels', async () => {
  const entries = ['1', '1', '检测报告 79', '', '3', '检测确认的现场记录'];
  const approved = fixture([...entries, '提交']);
  await approved.run;
  assert.equal(approved.calls[1].body.sampledAt, now().toISOString());
  assert.equal(approved.calls[1].body.pest.status, 'confirmed');
  const cancelled = fixture([...entries, '']);
  await cancelled.run;
  assert.equal(cancelled.calls.length, 1);
  const truncated = fixture(entries);
  await assert.rejects(truncated.run, /未确认提交/);
  assert.equal(truncated.calls.length, 1);
});

test('rejects credential forwarding to nonlocal plaintext or URL credentials; hides service error details', async () => {
  for (const endpoint of ['http://192.168.1.3', 'https://person:secret@field.example', 'https://field.example/?key=secret', 'https://field.example/#token']) {
    const unsafe = fixture([], { endpoint });
    await assert.rejects(unsafe.run, /地址无效/);
    assert.equal(unsafe.calls.length, 0);
  }
  const failure = fixture([], { endpoint: 'https://field.example', api: () => { throw new Error('https://secret.example/token'); } });
  await assert.rejects(failure.run, error => error.message.includes('未能连接') && !error.message.includes('secret'));
  const refused = fixture([], { api: () => Response.json({ error: { message: access.FIELD_WRITE_TOKEN } }, { status: 401 }) });
  await assert.rejects(refused.run, error => error.message.includes('没有权限') && !error.message.includes(access.FIELD_WRITE_TOKEN));
});
