// Exercise the exact LAN Worker and schema shipped by the portable distribution.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Readable,Writable} from 'node:stream';
import {test} from 'node:test';
import {recordInspection} from '../lan/field-inspection.mjs';
import worker from '../lan/site-worker.mjs';

test('portable inspection CLI, notification list and CSV share the LAN schema and retain all 201 reports', async t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(readFileSync(new URL('../lan/field-schema.sql',import.meta.url),'utf8'));
  function statement(sql,params=[]) {
    return {bind:(...p)=>statement(sql,p),first:()=>db.prepare(sql).get(...params)??null,
      all:()=>({results:db.prepare(sql).all(...params)}),run:()=>({meta:{changes:db.prepare(sql).run(...params).changes}})};
  }
  const access = {FIELD_READ_TOKEN:randomUUID(),FIELD_WRITE_TOKEN:randomUUID(),FIELD_INGEST_TOKEN:randomUUID()};
  const env = {DB:{prepare:statement},...access};
  const fetchSpy = t.mock.method(globalThis,'fetch',async ()=>{throw Error('unexpected outbound request');});
  const origin='http://127.0.0.1:4328';
  const local = (url,opts)=>worker.fetch(new Request(url,opts),env);
  const field=(path,token,data)=>local(origin+'/api/field/'+path,{method:data?'POST':'GET',headers:{authorization:'Bearer '+token,
    'content-type':'application/json'},body:data&&JSON.stringify(data)});
  const plot={id:'A',name:'东坡',location:'孟定',area:2,elevation:800};
  assert.equal((await field('farms',access.FIELD_WRITE_TOKEN,{id:'farm',name:'试点基地',crop:'tea',plots:[plot],
    location:plot.location,area:2,elevation:800})).status,200);
  await recordInspection({endpoint:origin,access,request:local,input:Readable.from(['1\n1\n巡查员甲\n\n2\n发现待核实斑点\n提交\n']),
    output:new Writable({write(_chunk,_encoding,done){done();}})});
  const [notice]=(await (await field('notifications',access.FIELD_READ_TOKEN)).json()).notifications;
  assert.equal(notice.type,'task_created');
  assert.match(notice.title,/疑似/);
  const target='farmId=farm&plotId=A';
  t.mock.timers.enable({apis:['Date'],now:Date.now()+8*86400_000});
  const page=await (await field('pest-history?'+target,access.FIELD_READ_TOKEN)).json();
  assert.deepEqual([page.items[0].source,page.items[0].status,page.items[0].stale],['巡查员甲','suspected',true]);
  const stale=(await (await field('notifications',access.FIELD_READ_TOKEN)).json()).notifications[0];
  assert.match(stale.title,/上次异常（已过 7 天，需复查）/);
  for(let i=1;i<=201;i++) {
    const response=await field('records',access.FIELD_WRITE_TOKEN,{farmId:'farm',plotId:'A',kind:'inspect',summary:'记录 '+i});
    assert.equal(response.status,200);
  }
  const csv=await field('records?format=csv&'+target,access.FIELD_READ_TOKEN);
  assert.equal(csv.headers.get('X-Export-Count'),'201');
  assert.equal(csv.headers.get('X-Export-Truncated'),'false');
  assert.deepEqual([...new Uint8Array(await csv.arrayBuffer()).slice(0,3)],[239,187,191]);
  assert.equal(fetchSpy.mock.callCount(),0);
});
