import test from 'node:test';
import assert from 'node:assert/strict';
import { createCameraScheduler, createCameraSync, parseCameraArguments } from '../lan/field-hikvision.mjs';

const start = Date.parse('2026-12-01T00:00:00Z');
const hour = 3_600_000;
const opts = {farmId:'test-farm', plotId:'test-plot', deviceSerial:'TESTSERIAL', channelNo:'2',
  appKey:'test-app-key', appSecret:'test-app-secret', writeToken:'test-write-token-123456', serverUrl:'https://field.example'};
const stream = 'https://camera.example/play.m3u8?signature=test-signed-capability';
const tokenPath = '/api/lapp/token/get', previewPath = '/api/lapp/v2/live/address/get', fieldPath = '/api/field/camera';
function fixture(settings = {}) {
  const requests = [], state = {now:start, authorizations:0, ...settings};
  async function fetcher(destination, request) {
    const url = new URL(destination), path = url.pathname;
    requests.push({url, request});
    if (state.errorAt === path) throw new Error(stream + ' ' + opts.appSecret + ' ' + opts.writeToken);
    if (state.errorBodyAt === path) return Response.json({code:'404', msg:stream, data:opts.appSecret});
    if (state.invalidJsonAt === path) return new Response(opts.appSecret);
    if (path === tokenPath) {
      state.authorizations++;
      return Response.json({code:'200',data:{accessToken:'test-access-' + state.authorizations,expireTime:state.now + 7 * 24 * hour}});
    }
    if (path === previewPath) {
      if (state.rejectFirstToken && state.authorizations === 1) return Response.json({code:'10002',msg:stream});
      return Response.json({code:'200',data:{url:state.url ?? stream, expireTime:Object.hasOwn(state, 'expiry') ? state.expiry : state.now + 24 * hour}});
    }
    assert.equal(path, fieldPath);
    return Response.json({accepted:state.ack ?? true, msg:opts.writeToken}, {status:state.writeStatus ?? 200});
  }
  return {state, requests, fetcher, sync:createCameraSync(opts,{fetcher,clock:()=>state.now})};
}
test('官方表单、设备和通道绑定，现场接口只收到该地块和签发的地址', async () => {
  const {requests,sync} = fixture({expiry:'2026-12-02 08:00:00'});
  assert.equal(requests.length,0);
  const result=await sync();
  assert.deepEqual(result,{expiresAt:'2026-12-02T00:00:00.000Z',renewAfterMs:24 * hour - 600_000});
  assert.deepEqual(requests.map(call => call.url.href),[
    'https://open.ys7.com' + tokenPath, 'https://open.ys7.com' + previewPath, opts.serverUrl + fieldPath]);
  assert.deepEqual(Object.fromEntries(requests[0].request.body), {appKey:opts.appKey, appSecret:opts.appSecret});
  assert.deepEqual(Object.fromEntries(requests[1].request.body), {accessToken:'test-access-1', deviceSerial:opts.deviceSerial,
    channelNo:'2', protocol:'2', type:'1', expireTime:'86400'});
  for (const {request} of requests) { assert.equal(request.method,'POST'); assert.equal(request.redirect,'error'); }
  assert.equal(requests[0].request.headers.authorization,undefined);
  assert.equal(requests[1].request.headers.authorization,undefined);
  assert.equal(requests[2].request.headers.authorization,'Bearer ' + opts.writeToken);
  assert.deepEqual(JSON.parse(requests[2].request.body),{farmId:opts.farmId, plotId:opts.plotId, deviceSerial:opts.deviceSerial, channelNo:2, url:stream, expiresAt:'2026-12-02T00:00:00.000Z'});
});
test('同地块两个通道各自续签，附加镜头携带稳定编号与预期绑定', async () => {
  const {state, requests, fetcher, sync} = fixture();
  const extra = createCameraSync({...opts, cameraId:'east', channelNo:'3'}, {fetcher, clock:()=>state.now});
  let main = await sync();
  state.url = 'https://camera.example/east.m3u8';
  await extra();
  state.now += main.renewAfterMs;
  state.url = 'https://camera.example/main-renewed.m3u8';
  await sync();
  state.url = 'https://camera.example/east-renewed.m3u8';
  await extra();
  const writes = requests.filter(call => call.url.pathname===fieldPath).map(call=>JSON.parse(call.request.body));
  assert.deepEqual(writes.map(({cameraId,channelNo,url})=>[cameraId,channelNo,url]), [
    [undefined,2,stream],['east',3,'https://camera.example/east.m3u8'],
    [undefined,2,'https://camera.example/main-renewed.m3u8'],['east',3,'https://camera.example/east-renewed.m3u8'],
  ]);
  assert.ok(writes.every(row=>row.farmId===opts.farmId && row.plotId===opts.plotId && row.deviceSerial===opts.deviceSerial));
  state.writeStatus=409;
  await assert.rejects(extra(), /核对基地、地块、镜头编号及当前绑定/);
});
test('附加镜头可单次同步或持续续签，旧命令继续更新主镜头', () => {
  const args=[opts.farmId, opts.plotId, opts.deviceSerial, opts.channelNo];
  const base={farmId:opts.farmId, plotId:opts.plotId, deviceSerial:opts.deviceSerial, channelNo:opts.channelNo};
  assert.deepEqual(parseCameraArguments(args), {...base,cameraId:undefined,watch:false});
  assert.deepEqual(parseCameraArguments([...args,'--watch']), {...base,cameraId:undefined,watch:true});
  assert.deepEqual(parseCameraArguments([...args,'--camera-id','east']), {...base,cameraId:'east',watch:false});
  for (const flags of [['--watch','--camera-id','east'],['--camera-id','east','--watch']]) {
    assert.deepEqual(parseCameraArguments([...args,...flags]), {...base,cameraId:'east',watch:true});
  }
  for (const flags of [['--camera-id'],['--camera-id','--watch'],['--camera-id','two/id'],['--watch','--watch'],
    ['--camera-id','a','--camera-id','b'],['--typo']]) assert.throws(()=>parseCameraArguments([...args,...flags]));
});
test('续签复用有效 token，提前更新预览地址；临近授权过期后刷新 token', async () => {
  const {state, requests, sync} = fixture();
  const first = await sync();
  state.now += first.renewAfterMs;
  await sync();
  assert.equal(state.authorizations,1);
  state.now=start+7 * 24 * hour-30_000;
  await sync();
  assert.equal(state.authorizations,2);
  assert.equal(requests.filter(call=>call.url.pathname===previewPath).length,3);
});
test('收到平台 10002 时重新授权，平台未报告有效期时仍按请求的期限提前续签', async () => {
  const {sync,state,requests}=fixture({rejectFirstToken:true,expiry:null});
  const result=await sync();
  assert.equal(result.expiresAt,null); assert.ok(result.renewAfterMs>0 && result.renewAfterMs<24*hour);
  assert.equal(state.authorizations,2); assert.equal(requests.filter(c=>c.url.pathname===fieldPath).length,1);
});
test('无效取流响应不进入园区，所有故障文案均不包含签名地址或原始响应',async()=>{
  for(const settings of [{url:'http://cam.example/p.m3u8'}, {url:'https://user:pwd@cam.example/p.m3u8'},
      {url:'rtsp://cam.example/1'}, {expiry:'sensitive-garbage'}, {expiry:start-1000},
      {errorAt:tokenPath},{errorBodyAt:tokenPath},{invalidJsonAt:previewPath},{errorAt:previewPath},{errorBodyAt:previewPath},
      {errorAt:fieldPath},{invalidJsonAt:fieldPath},{writeStatus:403},{ack:false}]) {
    const {sync,requests}=fixture(settings);
    await assert.rejects(sync(),error=>{
      assert.doesNotMatch(error.message,/signature|write-token|test-app|sensitive-garbage|rtsp|https?:|user:pwd/);
      return true;
    });
    if(![settings.errorAt,settings.invalidJsonAt].includes(fieldPath) && !settings.writeStatus && settings.ack!==false) {
      assert.equal(requests.some(c=>c.url.pathname===fieldPath),false);
    }
  }
});
test('本地写入失败后重试复用刚签发的有效地址',async()=>{
  const {sync,state,requests}=fixture({writeStatus:503});
  await assert.rejects(sync());
  state.writeStatus=200;
  await sync();
  assert.deepEqual(requests.map(c=>c.url.pathname),[tokenPath,previewPath,fieldPath,fieldPath]);
});
test('错误配置在联网前停止，可信 HTTPS 和本机回环可使用',()=>{
  const noNetwork=()=>assert.fail('不得发起请求');
  for(const config of [{deviceSerial:''},{channelNo:0},{channelNo:'1.2'},{plotId:'one/two'},{cameraId:''},{cameraId:'two/id'},{writeToken:opts.appSecret},
    {serverUrl:'http://192.168.1.7:4328'},{serverUrl:'https://open.ys7.com.'},{serverUrl:'https://u:p@park.example'},
    {serverUrl:'https://park.example/path'},{serverUrl:'https://park.example/?key=secret'},{serverUrl:'rtsp://park.example'}]) {
    assert.throws(()=>createCameraSync({...opts,...config},{fetcher:noNetwork}));
  }
  for(const serverUrl of ['https://park.example', 'http://127.0.0.1:4328', 'http://[::1]:4328']) {
    assert.equal(typeof createCameraSync({...opts,serverUrl},{fetcher:noNetwork}),'function');
  }
});

const manifestPath = '/api/field/ingest/cameras';
const binding = (n, changes = {}) => ({farmId:'farm',plotId:'A',...(n > 1 ? {cameraId:'lens-'+n} : {}),
  deviceSerial:'NVR-PRIVATE',channelNo:n,bindingVersion:1,...changes});

function batchFixture(cameras, options = {}) {
  const state = {cameras,now:start,tokens:0,lists:0,errors:new Map(),ttl:new Map(),writes:[],previews:[],
    listError:false,rejectFirstToken:false};
  const fetcher = async (destination,req) => {
    const url = new URL(destination);
    assert.equal(req.redirect,'error');
    if (url.pathname === manifestPath) {
      state.lists++;
      assert.equal(url.origin,opts.serverUrl);
      assert.equal(req.method,'GET');
      assert.equal(req.headers.authorization,'Bearer '+opts.writeToken);
      return Response.json({cameras:state.cameras},{status:state.listError ? 503 : 200});
    }
    if (url.pathname === tokenPath) {
      assert.equal(req.headers.authorization,undefined);
      state.tokens++;
      return Response.json({code:'200',data:{accessToken:'api-token-'+state.tokens,expireTime:state.now+7*24*hour}});
    }
    if (url.pathname === previewPath) {
      assert.equal(req.headers.authorization,undefined);
      const channel = Number(req.body.get('channelNo'));
      state.previews.push(channel);
      if (state.rejectFirstToken && req.body.get('accessToken') === 'api-token-1') return Response.json({code:'10002'});
      if (state.errors.get(channel) === 'network') throw Error(stream+' '+opts.appKey+' '+opts.appSecret+' '+opts.writeToken);
      const ttl = state.ttl.get(channel);
      return Response.json({code:'200',data:{url:stream,expireTime:ttl === null ? null : state.now+(ttl ?? 24*hour)}});
    }
    assert.equal(url.origin,opts.serverUrl);
    assert.equal(url.pathname,fieldPath);
    assert.equal(req.headers.authorization,'Bearer '+opts.writeToken);
    const body = JSON.parse(req.body);
    state.writes.push(body);
    const status = state.errors.get(body.channelNo) || 200;
    return Response.json({accepted:status===200, msg:stream+' '+opts.appSecret},{status});
  };
  const tick = createCameraScheduler({...opts,watch:true,...options},{clock:()=>state.now,fetcher});
  return {state,tick};
}

test('运行一个批量进程处理30路及平台同时撤销的令牌；单路临时错误与独立到期均不阻塞其他路', async () => {
  const {state,tick} = batchFixture(Array.from({length:30},(_,i)=>binding(i+1)));
  state.rejectFirstToken=true;
  state.errors.set(2,'network'); state.ttl.set(3,3 * 60_000); state.ttl.set(4,null);
  let result=await tick();
  assert.equal(result.attempted,30);
  assert.equal(state.tokens,2);
  assert.equal(result.channels.filter(c=>c.status==='updated').length,29);
  assert.equal(result.channels.find(c=>c.channelNo===2).status,'failed');
  assert.equal(result.channels.find(c=>c.channelNo===3).nextAttemptAt,new Date(start+120_000).toISOString());
  assert.equal(state.writes.find(c=>c.channelNo===4).expiresAt,null);
  assert.equal(state.writes.find(c=>c.channelNo===3).expiresAt,new Date(start+180_000).toISOString());
  assert.ok(state.writes.every(c=>c.bindingVersion===1));
  assert.doesNotMatch(JSON.stringify(result),/api-token|NVR-PRIVATE|signature|https?:|test-write-token|test-app/);
  state.errors.clear();
  state.now+=result.nextAfterMs;
  result=await tick();
  assert.equal(result.attempted,1);
  assert.equal(state.writes.at(-1).channelNo,2);
  state.now=start+120_000;
  result=await tick();
  assert.equal(result.attempted,1);
  assert.equal(state.writes.at(-1).channelNo,3);
  assert.equal(state.tokens,2);
});

test('按分钟重读清单，停用、删除、变更版本的镜头不沿用旧签名；绑定冲突后等待重新核对', async () => {
  const {state,tick}=batchFixture([binding(1),binding(2)]);
  state.errors.set(1,409);
  let result=await tick();
  assert.equal(result.channels.find(c=>c.channelNo===1).status,'binding_conflict');
  assert.equal(result.channels.find(c=>c.channelNo===1).nextAttemptAt,null);
  state.now+=30_000;
  assert.equal((await tick()).attempted,0);
  state.now+=30_000;
  state.errors.clear();
  state.cameras=[binding(7,{cameraId:undefined,bindingVersion:3}),binding(8)];
  result=await tick();
  assert.equal(result.attempted,2);
  assert.deepEqual(result.channels.map(c=>c.channelNo),[7,8]);
  assert.deepEqual(state.writes.slice(-2).map(c=>[c.channelNo,c.bindingVersion]),[[7,3],[8,1]]);
  assert.equal(state.writes.filter(c=>c.channelNo===1).length,1);
  state.now+=60_000;
  state.cameras=[];
  result=await tick();
  assert.deepEqual(result.channels,[]); assert.equal(result.status,'ok');
  assert.equal(result.nextAfterMs,60_000);
});

test('空清单、重复与残缺绑定不会签发；有效单条CLI固定绑定版本并保留旧语法', async () => {
  assert.deepEqual(parseCameraArguments(['--all-enabled']),{allEnabled:true,watch:false});
  assert.deepEqual(parseCameraArguments(['--all-enabled','--watch']),{allEnabled:true,watch:true});
  assert.throws(()=>parseCameraArguments(['--all-enabled','--camera-id','secret']));
  const empty=batchFixture([]);
  assert.equal((await empty.tick()).attempted,0);
  assert.equal(empty.state.tokens,0);
  const fork=batchFixture([binding(1),binding(2,{cameraId:undefined}),binding(3),{farmId:stream}]);
  const rejected=await fork.tick();
  assert.deepEqual(rejected.channels.map(c=>c.status).sort(),['duplicate_binding','invalid_binding','updated']);
  assert.deepEqual(fork.state.previews,[3]);
  assert.doesNotMatch(JSON.stringify(rejected),/signature|NVR-PRIVATE/);
  const single=batchFixture([binding(1),binding(2)],{selection:binding(2)});
  assert.equal((await single.tick()).attempted,1);
  assert.deepEqual(single.state.previews,[2]);
  single.state.cameras=[binding(2,{bindingVersion:4})];
  single.state.now+=60_000;
  assert.deepEqual(await single.tick(),{status:'binding_unavailable',channels:[],nextAfterMs:null});
  assert.equal(single.state.writes.length,1);
});

test('重启时按已存有效期安排，单次批量模式立即校验全部；获取清单失败只报告固定错误',async()=>{
  const future=binding(1,{updatedAt:new Date(start).toISOString(),expiresAt:new Date(start+24*hour).toISOString()});
  const watcher=batchFixture([future]);
  const first=await watcher.tick();
  assert.equal(first.attempted,0);
  assert.equal(first.channels[0].nextAttemptAt,new Date(start+24*hour-600_000).toISOString());
  watcher.state.now=start+60_000;
  watcher.state.cameras=[{...future,updatedAt:new Date(start+50_000).toISOString(),expiresAt:new Date(start+60_001).toISOString()}];
  assert.equal((await watcher.tick()).attempted,1);
  assert.equal((await batchFixture([future],{selection:binding(1)}).tick()).attempted,1);
  const once=batchFixture([future],{watch:false});
  assert.equal((await once.tick()).attempted,1);
  const outage=batchFixture([future]); outage.state.listError=true;
  const result=await outage.tick();
  assert.equal(result.status,'catalog_error');
  assert.equal(outage.state.tokens,0);
  assert.doesNotMatch(JSON.stringify(result),/signature|https?:|test-write-token|test-app/);
  outage.state.now+=result.nextAfterMs;
  outage.state.listError=false;
  assert.equal((await outage.tick()).channels.length,1);
});
