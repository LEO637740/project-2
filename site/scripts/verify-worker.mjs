import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mock } from 'node:test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const zipPath = process.argv[2];
const db = new DatabaseSync(':memory:');
let worker, archive;
if (zipPath) {
  // Import only bytes decompressed from the specified ZIP. The bundled Worker is self-contained.
  const unpack = `import base64,hashlib,json,sys,zipfile
from pathlib import Path
path=Path(sys.argv[1])
with zipfile.ZipFile(path) as z:
 assert z.testzip() is None
 assert len(z.namelist())==len(set(z.namelist()))
 print(json.dumps(dict(worker=base64.b64encode(z.read('lan/site-worker.mjs')).decode(),sql=[z.read(n).decode() for n in ['lan/schema.sql','lan/field-schema.sql']],sha256=hashlib.sha256(path.read_bytes()).hexdigest(),size=path.stat().st_size,entries=len(z.infolist()))))`;
  let extracted;
  const candidates = process.platform==='win32' ? [['py','-3'],['python'],['python3']] : [['python3']];
  for (const [interpreter,...args] of candidates) {
    try {
      extracted = execFileSync(interpreter,[...args,'-c',unpack,zipPath],{encoding:'utf8',maxBuffer:32*1024*1024});
      break;
    } catch (error) { if (error.code!=='ENOENT') throw error; }
  }
  assert.ok(extracted,'需要 Python 3 读取交付 ZIP。');
  const {worker:code,sql,...info} = JSON.parse(extracted);
  archive = info;
  for (const script of sql) db.exec(script);
  worker = (await import('data:text/javascript;base64,' + code)).default;
} else {
  worker = (await import('../dist/server/index.js')).default;
  const migrations = new URL('../dist/drizzle/', import.meta.url);
  const {entries} = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));
  for (const {tag} of entries) {
    for (const sql of readFileSync(new URL(tag + '.sql', migrations), 'utf8').split('--> statement-breakpoint')) {
      if (sql.trim()) db.exec(sql);
    }
  }
}
const env = { DB: { prepare(sql) { return { params: [], bind(...params) { this.params = params; return this; },
  async first() { return db.prepare(sql).get(...this.params) ?? null; },
  async all() { return {results:db.prepare(sql).all(...this.params)}; },
  async run() { const result = db.prepare(sql).run(...this.params); return { meta: {changes: Number(result.changes)} }; },
}; } } };
const origin = 'https://worker-test.example';
const session = randomUUID();
const fieldEnv = {...env, FIELD_READ_TOKEN:randomUUID(), FIELD_WRITE_TOKEN:randomUUID(), FIELD_INGEST_TOKEN:randomUUID()};
const {FIELD_READ_TOKEN:read, FIELD_WRITE_TOKEN:write, FIELD_INGEST_TOKEN:ingest} = fieldEnv;
async function field(path, token, body, status = 200) {
  const response = await worker.fetch(new Request(origin + '/api/field/' + path, {
    method:body ? 'POST' : 'GET', headers:{authorization:'Bearer ' + token, 'content-type':'application/json'},
    body:body ? JSON.stringify(body) : undefined,
  }), fieldEnv);
  const result = await response.json();
  assert.equal(response.status,status,JSON.stringify(result));
  return result;
}
async function verifyFieldArchive() {
  const plot = {id:'P01',name:'南坡一号',location:'孟定',area:2,elevation:800,plantCount:60,plantUnit:'棵',soilNote:'红壤',
    sensor:{deviceId:'probe1',metrics:['moisture']},camera:{mode:'ezviz',deviceSerial:'TESTCAM',channelNo:1}};
  const target = {farmId:'coffee1',plotId:plot.id};
  await field('admin/verify',read,{},401);
  await field('admin/verify',ingest,{},403);
  await field('farms',write,{id:target.farmId,crop:'coffee',name:'南坡基地',location:'孟定',area:2,elevation:800,plots:[plot]});
  const sample = {...target,source:'probe1',sampledAt:new Date().toISOString(),metrics:{moisture:40}};
  await field('samples',ingest,{...sample,source:'wrong-device'},403);
  await field('samples',ingest,sample);
  const [binding] = (await field('ingest/cameras',ingest)).cameras;
  const {deviceSerial,channelNo,bindingVersion} = binding;
  const renewal = {...target,deviceSerial,channelNo,bindingVersion,url:'https://example.test/live.m3u8',
    expiresAt:new Date(Date.now()+3600_000).toISOString()};
  await field('camera',ingest,renewal);
  await field('admin/cameras',write,{...target,intent:'disable'});
  await field('camera',ingest,renewal,409);
  await field('admin/plots/delete',write,target);
  const archive = await field('plot-history?farmId=coffee1&plotId=P01',read);
  assert.deepEqual([archive.plotName,archive.samples[0].value],[plot.name,40]);
  const rejected = await field('admin/plots',write,{farmId:target.farmId,plot,intent:'create'},409);
  assert.match(rejected.error.message,/P01 已退役/);
  await field('admin/plots',write,{farmId:target.farmId,plot:{...plot,id:'P02'},intent:'create'});
  const [farm] = (await field('overview',read)).farms;
  assert.deepEqual([farm.computedArea,farm.plotCount,farm.plots[0].plantCount,farm.plots[0].metrics],[2,1,60,{}]);
}
async function verifyFieldCareAndWeather() {
  const plot = {id:'A',name:'一号地',area:2,location:'孟定',elevation:810,moistureThreshold:28,rainHoldMm:10};
  const coffee = {farmId:'coffee-smoke',plotId:plot.id};
  const tea = {farmId:'tea-smoke',plotId:plot.id};
  for (const [target,crop,name] of [[coffee,'coffee','东坡咖啡基地'],[tea,'tea','茶园联调区']]) {
    await field('farms',write,{id:target.farmId,crop,name,location:plot.location,elevation:plot.elevation,area:2,plots:[plot]});
  }

  const manual = {...coffee,kind:'water',title:'核实补水',reason:'需负责人查看现场',requestId:randomUUID()};
  await field('tasks',read,manual,401);
  await field('tasks',ingest,manual,403);
  const created = await field('tasks',write,manual);
  assert.equal(created.task.manualCloseOnly,true);
  assert.deepEqual(await field('tasks',write,manual),created);
  await field('tasks',write,{...manual,reason:'另一次处理'},409);
  const taskId = created.task.id;
  // The observation must be later than the task, even on very fast local runners.
  const wait = Date.parse(created.task.triggeredAt) + 1 - Date.now();
  if (wait > 0) await new Promise(resolve => setTimeout(resolve,wait));
  await field('samples',ingest,{...coffee,source:'土壤探头',sampledAt:new Date().toISOString(),metrics:{moisture:40}});
  const historyUrl = 'task-history?taskId=' + taskId;
  await field(historyUrl,ingest,undefined,403);
  let history = await field(historyUrl,read);
  assert.equal(history.task.status,'open');
  assert.match(history.task.recoveryHint,/40%/);
  assert.deepEqual(history.records,[]);

  const now = Date.now();
  const stamp = minutes => new Date(now + minutes * 60_000).toISOString();
  await field('samples',ingest,{...tea,source:'巡查员',sampledAt:stamp(-15),pest:{status:'suspected',finding:'发现叶斑'}});
  const context = {...coffee,crop:'coffee'};
  for (const [question,kind,farmId] of [['哪需要浇水','water',coffee.farmId],['哪里要打药','spray',tea.farmId]]) {
    const reply = await field('assistant',read,{...context,question});
    assert.equal(reply.scope,'all_crops');
    assert.deepEqual(Object.values(reply.byCrop).flat().map(item => [item.kind,item.farmId]), [[kind,farmId]]);
  }
  const scoped = await field('assistant',read,{...context,question:'茶园联调区今天要做什么'});
  assert.equal(scoped.scope,'farm');
  assert.deepEqual(Object.keys(scoped.byCrop),['tea']);
  assert.equal(scoped.totals.openTasks,1);
  await field('assistant',ingest,{question:'今天有什么安排'},403);

  const report = {...coffee,taskId,kind:'water',summary:'已查看滴灌管线',requestId:randomUUID()};
  const {record} = await field('records',write,report);
  assert.equal((await field('records',write,report)).record.id,record.id);
  await field('records',write,{...report,...tea,requestId:randomUUID()},409);
  const completion = {taskId,operator:'验收员',note:'已到场核实',requestId:randomUUID()};
  const finished = await field('tasks/complete',write,completion);
  assert.deepEqual(await field('tasks/complete',write,completion),finished);
  assert.deepEqual(await field('tasks',write,manual),created);
  history = await field('task-history?recordId=' + record.id,read);
  assert.deepEqual(await field('admin/' + historyUrl,write),history);
  assert.equal(history.task.status,'resolved_manual');
  assert.deepEqual(history.records.map(item => [item.taskId,item.mode]).sort(), [[taskId,'manual_complete'],[taskId,'manual_report']]);
  const pestReport = {...tea,source:'巡查员',sampledAt:stamp(-10),pest:{status:'clear',finding:'复查叶片正常'}};
  await field('samples',ingest,pestReport);
  const teaRecords = (await field('records?farmId=' + tea.farmId,read)).records;
  assert.deepEqual(teaRecords.map(item => item.mode),['auto_recovery']);
  const late = {...pestReport,source:'另一区巡查员',pest:{status:'confirmed',finding:'补记虫体'}};
  await field('samples',ingest,{...late,sampledAt:stamp(-12)});
  const teaHistory = 'task-history?recordId=' + teaRecords[0].id;
  assert.equal((await field(teaHistory,read)).task.reviewPending,false);
  await field('samples',ingest,late);
  await field('samples',ingest,late);
  const delayed = await field(teaHistory,read);
  assert.equal(delayed.task.reviewPending,true);
  assert.equal(delayed.task.status,'resolved_auto');
  assert.equal(delayed.reviewEvents.length,1);
  assert.equal(delayed.reviewEvents[0].source,late.source);
  const review = {taskId:delayed.task.id,throughId:delayed.reviewEvents[0].id,operator:'复核人',note:'已核对补报时间'};
  await field('tasks/review',read,review,401);
  await field('tasks/review',ingest,review,403);
  await field('tasks/review',write,review);
  assert.equal((await field(teaHistory,read)).task.reviewStatus,'reviewed');

  const current = {kind:'model',airTemp:24,humidity:83,condition:'阴',weatherCode:3};
  await field('samples',ingest,{...tea,source:'模型当前天气',sampledAt:stamp(-5),weather:{current}});
  await field('samples',ingest,{...tea,source:'降水预报',sampledAt:stamp(-3),
    weather:{forecastRain:3,validFrom:stamp(0),validTo:stamp(1440)}});
  const overview = await field('overview',read);
  const weather = overview.farms.find(f => f.id === tea.farmId).weatherSummary;
  for (const [key,value] of Object.entries({...current,sampledAt:stamp(-5),source:'模型当前天气'})) assert.equal(weather.current[key],value,key);
  for (const [key,value] of Object.entries({value:3,sampledAt:stamp(-3),source:'降水预报',validFrom:stamp(0),validTo:stamp(1440)})) {
    assert.equal(weather.forecast[key],value,key);
  }
  for (const item of [weather.current,weather.forecast]) assert.ok(Date.parse(item.validUntil) > now);
  const other = overview.farms.find(f => f.id === coffee.farmId).weatherSummary;
  assert.deepEqual([other.current,other.forecast],[null,null]);
  assert.equal(overview.pendingReviews.some(task => task.id === delayed.task.id),false);
  return {manualClosure:history.task.status,linkedRecords:history.records.length,reviewedEvidence:delayed.reviewEvents.length,
    waterAndSprayScopesVerified:true,currentWeatherKind:weather.current.kind,forecastWindowHours:24};
}

async function verifyFinalFieldFeatures() {
  const target = {farmId:'nut-smoke',plotId:'A'};
  const plot = {id:'A',name:'坚果东坡',area:3,elevation:810,location:'孟定',moistureThreshold:28,rainHoldMm:10,
    sensor:{deviceId:'soil',metrics:['moisture']},additionalSensors:[{deviceId:'ph',metrics:['ph']}]};
  await field('farms',write,{id:target.farmId,crop:'macadamia',name:'坚果联调基地',area:8,elevation:810,location:'孟定',
    plots:[plot,{id:'B',name:'坚果西坡',area:5,elevation:820,location:'孟定'}]});
  const now = Date.now();
  const time = minutes => new Date(now - minutes*60_000).toISOString();
  const sample = data => ({...target,sampledAt:time(1),...data});
  await field('samples',ingest,sample({source:'ph',metrics:{ph:6.4}}));
  await field('samples',ingest,sample({source:'ph',metrics:{moisture:20}}),403);
  await field('samples',ingest,sample({source:'soil',sampledAt:time(4),metrics:{moisture:22}}));
  await field('samples',ingest,sample({source:'soil',metrics:{moisture:32}}));
  let detail = await field('plot?farmId=nut-smoke&plotId=A',read);
  assert.deepEqual([detail.metrics.ph.value,detail.metrics.moisture.value],[6.4,32]);
  const {records:[recovery]} = await field('records?farmId=nut-smoke&plotId=A',read);
  assert.deepEqual([recovery.mode,recovery.detail.value],['auto_recovery',32]);
  await field('samples',ingest,sample({source:'soil',metrics:{moisture:22}}),409);
  const evidence = await field('task-history?recordId='+recovery.id,read);
  assert.equal(evidence.task.reviewPending,true);
  assert.deepEqual([evidence.reviewEvents[0].value,evidence.reviewEvents[0].originalValue],[22,32]);

  const report = sample({source:'巡查组乙',pest:{status:'suspected',finding:'叶面有斑，待核实'}});
  await field('samples',ingest,report);
  const page = await field('notifications?farmId=nut-smoke',read);
  assert.ok(page.notifications.some(n=>n.type==='review_pending' && n.taskId===recovery.taskId));
  assert.ok(page.notifications.some(n=>n.type==='task_created' && n.farmId===target.farmId));
  assert.ok(page.notifications.every(n=>n.farmId===target.farmId));
  await field('notifications',ingest,undefined,403);
  mock.timers.enable({apis:['Date'],now:now+8*86400_000});
  try {
    detail = await field('plot?farmId=nut-smoke&plotId=A',read);
    assert.equal(detail.pest.stale,true);
    assert.ok(detail.openTasks.some(t=>t.kind==='spray' && t.status==='open'));
    const timeline = await field('pest-history?farmId=nut-smoke&plotId=A',read);
    assert.deepEqual([timeline.items[0].status,timeline.items[0].source,timeline.items[0].stale],['suspected','巡查组乙',true]);
    const reply = await field('assistant',read,{question:'坚果联调基地哪里需要打药'});
    assert.match(reply.answer,/上次异常（已过 7 天，需复查）/);
    assert.match(reply.answer,/巡查组乙/);
  } finally { mock.timers.reset(); }
  const {farms} = await field('overview',read);
  assert.deepEqual(['nut-smoke','coffee-smoke','tea-smoke'].map(id=>farms.find(f=>f.id===id).computedArea),[8,2,2]);
  for (let i=1;i<=201;i++) {
    await field('records',write,{...target,plotId:'B',kind:'inspect',operator:'验收员',summary:'验收巡检第'+i+'条'});
  }
  const csv = await worker.fetch(new Request(origin+'/api/field/records?format=csv&crop=macadamia&farmId=nut-smoke&plotId=B',
    {headers:{authorization:'Bearer '+read}}),fieldEnv);
  assert.equal(csv.status,200);
  const bytes = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0,3)],[239,187,191]);
  assert.deepEqual(['X-Export-Count','X-Total-Count','X-Export-Truncated'].map(h=>csv.headers.get(h)),['201','201','false']);
  const rows = bytes.subarray(3).toString('utf8').trimEnd().split('\r\n');
  assert.equal(rows.length,202);
  for (const label of ['任务编号','结案方式','测值来源','操作人','复核人','复核状态']) assert.ok(rows[0].includes(label));
  for (let i=1;i<=201;i++) assert.ok(rows.some(r=>r.includes('验收巡检第'+i+'条')));
  return {farmAreas:[8,2,2],boundProbeCount:2,originalRecoveryMarkedForReview:true,
    pendingNoticeTypes:['task_created','review_pending'],staleInspectionDays:8,csvRecords:201,csvBom:bytes.subarray(0,3).toString('hex')};
}

async function api(path, body, token = session) {
  const response = await worker.fetch(new Request(`${origin}/api/crops/${path}`, { method: body ? 'POST' : 'GET',
    headers: {'X-Crop-Session': token, ...(body ? {'content-type':'application/json', origin} : {})},
    ...(body ? {body:JSON.stringify(body)} : {}),
  }), env);
  return {status:response.status, body:await response.json()};
}
try {
  await verifyFieldArchive();
  const fieldChecks = {...await verifyFieldCareAndWeather(), ...await verifyFinalFieldFeatures()};
  const homepage = await worker.fetch(new Request(origin), env);
  assert.equal(homepage.status, 200);
  const html = await homepage.text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)].map(match => match[1]);
  assert.equal(assets.length, 2);
  for (const path of assets) assert.equal((await worker.fetch(new Request(origin + path), env)).status, 200);
  for (const path of ['/assets/old-version.js', '/harness/runtime.js', '/api/model/control', '/api/business', '/.env']) assert.equal((await worker.fetch(new Request(origin + path), env)).status, 404);
  const initial = await api('snapshot?crop=coffee&scenario=dry');
  assert.equal(initial.status, 200);
  assert.equal(initial.body.today.counts.pending, 2);
  const common={crop:'coffee',scenario:'dry'};
  const blocked=await api('care',{...common,plotId:'A',action:'water',expectedRevision:initial.body.revision,requestId:randomUUID()});
  assert.equal(blocked.status,409);
  let revision=initial.body.revision;
  async function mutate(path,input={}){const result=await api(path,{...common,...input,expectedRevision:revision,requestId:randomUUID()});assert.equal(result.status,200,JSON.stringify(result.body));revision=result.body.revision;return result;}
  const created=await mutate('tasks',{plotId:'A',kind:'water'});
  const taskPath=`tasks/${created.body.task.id}`;
  await mutate(`${taskPath}/assign`,{assigneeId:'demo-operator-lin'});
  await mutate(`${taskPath}/start`);
  const submitted=await mutate(`${taskPath}/submit`,{note:'模拟补水完成，现场无积水',conclusion:'watered',evidence:{type:'simulation',description:'模拟巡查记录对应A区测点'}});
  assert.equal(submitted.body.snapshot.plots[0].metrics.moisture,initial.body.snapshot.plots[0].metrics.moisture);
  const care=await mutate(`${taskPath}/review`,{decision:'approve',note:'已核对反馈与模拟证据，同意完成',reviewerId:'demo-reviewer-zhou'});
  assert.equal(care.body.task.status,'completed');
  assert.equal(care.body.task.events.length,5);
  assert.ok(care.body.snapshot.plots[0].metrics.moisture>initial.body.snapshot.plots[0].metrics.moisture);
  assert.equal(care.body.today.counts.pending,1);
  assert.equal(care.body.plotDetails.A.latestTaskId,care.body.task.id);
  const question = await api('assistant', {crop:'coffee',scenario:'dry',plotId:'A',question:'今天哪里需要浇水？',requestId:randomUUID()});
  assert.equal(question.status, 200);
  const trace = await api(`runs/${care.body.task.runId}`);
  assert.equal(trace.status, 200);
  assert.equal(trace.body.run.request.kind,'crop_care');
  assert.equal((await api(`runs/${care.body.task.runId}`, null, randomUUID())).status, 404);
  const evidence = { builtWorker: true, archive, fieldChecks, staticAssets: assets, dataMode:'demo', storageAdapter:'D1 API backed by in-memory SQLite for verification',
    snapshot: initial.body.harness, care: {taskId:care.body.task.id,runId:care.body.task.runId,status:care.body.task.status,eventCount:care.body.task.events.length,harness:care.body.harness, beforeMoisture:initial.body.snapshot.plots[0].metrics.moisture, afterMoisture:care.body.snapshot.plots[0].metrics.moisture, revision:care.body.revision, activityCount:care.body.activities.length},
    assistant: question.body, trace: {runId:trace.body.run.runId,status:trace.body.run.status,stages:trace.body.events.map(event => event.stage)}, isolationVerified:true };
  mkdirSync(new URL('../.sites-runtime/', import.meta.url), {recursive:true});
  const report = new URL(archive ? '../.sites-runtime/mobile-zip-smoke.json' : '../.sites-runtime/worker-smoke.json',import.meta.url);
  writeFileSync(report, JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify({ok:true,archive,fieldChecks,engine:care.body.harness.engine,runId:care.body.harness.runId,stages:care.body.harness.stages,beforeMoisture:evidence.care.beforeMoisture,afterMoisture:evidence.care.afterMoisture,evidence:fileURLToPath(report)},null,2));
} finally {db.close();}
