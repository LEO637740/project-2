import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectionToken, readFieldAccess } from '../lan/field-access.mjs';

const credentials = {FIELD_READ_TOKEN:'fixture-view-role-value', FIELD_WRITE_TOKEN:'fixture-admin-role-value',
  FIELD_INGEST_TOKEN:'fixture-collector-role-value'};
const roleNames = {FIELD_READ_TOKEN:'viewer',FIELD_WRITE_TOKEN:'admin',FIELD_INGEST_TOKEN:'collector'};
const root = fileURLToPath(new URL('../', import.meta.url));

function storage(t) {
  const directory = mkdtempSync(join(tmpdir(),'field-cli-access-'));
  const filename = join(directory,'field-access.json');
  t.after(() => {
    if (existsSync(filename)) unlinkSync(filename);
    rmdirSync(directory);
  });
  return {directory,filename};
}

// The child runs the actual CLI. Intercept every fetch before loading it; the trace
// records the role actually sent, never the token, request payload or raw headers.
function installTransport(keys, roles) {
  globalThis.fetch = async (address, options = {}) => {
    const url = new URL(address);
    const authorization = new Headers(options.headers).get('authorization');
    const roleKey = Object.keys(keys).find(key => authorization === 'Bearer ' + keys[key]);
    if (url.origin === 'https://field.example') {
      if (!roleKey) throw new Error('Unknown fixture role');
      const method = options.method ?? 'GET';
      console.log('TRACE ' + method + ' ' + url.pathname + ' ' + roles[roleKey]);
      if (url.pathname === '/api/field/farms' && method === 'GET') {
        return Response.json({farms:[{id:'farm',name:'基地',plots:[{id:'P',name:'地块'}]}]});
      }
      if (url.pathname === '/api/field/ingest/cameras' && method === 'GET') return Response.json({cameras:[]});
      if (method === 'POST' && ['/api/field/samples','/api/field/farms'].includes(url.pathname)) {
        return Response.json({accepted:true, sampledAt:JSON.parse(options.body).sampledAt});
      }
    }
    if (url.origin === 'https://api.open-meteo.com' && !authorization) {
      if (url.pathname.endsWith('/meta.json')) {
        const hour = Math.floor(Date.now()/3_600_000)*3600;
        return Response.json({last_run_initialisation_time:hour-7200,last_run_availability_time:hour-3600});
      }
      if (url.pathname === '/v1/forecast') {
        const first = Date.parse(url.searchParams.get('start_hour')+'Z')/1000;
        return Response.json({utc_offset_seconds:0,hourly_units:{precipitation:'mm'},
          current_units:{time:'unixtime',temperature_2m:'°C',relative_humidity_2m:'%',weather_code:'wmo code'},
          current:{time:Math.floor(Date.now()/900000)*900,temperature_2m:22,relative_humidity_2m:75,weather_code:2},hourly:{
          time:Array.from({length:24},(_,i)=>first+i*3600),precipitation:Array(24).fill(0)}});
      }
    }
    throw new Error('Unexpected fixture request');
  };
}

function cli(directory, name, args, env = {}, input = '') {
  const mock = '(' + installTransport.toString() + ')(' + JSON.stringify(credentials) + ',' + JSON.stringify(roleNames) + ')';
  const entry = join(root,'lan',name+'.mjs');
  const child = spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(mock),entry,...args],{
    env:{...(process.env.SystemRoot && {SystemRoot:process.env.SystemRoot}), DEMO_DATA_DIR:directory,
      FIELD_SERVER_URL:'https://field.example', ...env}, encoding:'utf8', input, timeout:10_000,
  });
  assert.ifError(child.error);
  const output = child.stdout + child.stderr;
  assert.ok(Object.values(credentials).every(token => !output.includes(token)),'CLI disclosed a fixture credential');
  return {status:child.status, trace:child.stdout.split(/\r?\n/).flatMap(line => {
    const marker = line.indexOf('TRACE ');
    return marker < 0 ? [] : [line.slice(marker+6)];
  }),output};
}

test('现场 init 生成三个独立口令，重复初始化保留原配置且控制台不显示口令', t => {
  const {directory,filename} = storage(t);
  const first = cli(directory,'field-admin',['init']);
  assert.equal(first.status,0);
  const access = readFieldAccess(directory,{});
  assert.deepEqual(Object.keys(access).sort(),Object.keys(credentials).sort());
  assert.ok(Object.values(access).every(value=>/^[0-9a-f]{64}$/.test(value)));
  assert.equal(new Set(Object.values(access)).size,3);
  assert.ok(Object.values(access).every(token=>!first.output.includes(token)));
  const before = readFileSync(filename);
  const second = cli(directory,'field-admin',['init']);
  assert.equal(second.status,1);
  assert.ok(before.equals(readFileSync(filename)));
  assert.ok(Object.values(access).every(token=>!second.output.includes(token)));
});

test('双口令旧配置回退；纯采集环境可独立运行，显式空采集口令不回退到管理权限', t => {
  const {directory,filename} = storage(t);
  const collector = {FIELD_INGEST_TOKEN:credentials.FIELD_INGEST_TOKEN};
  assert.ok(collectionToken(readFieldAccess(directory,collector)) === collector.FIELD_INGEST_TOKEN);
  assert.ok(!readFieldAccess(directory,collector).FIELD_WRITE_TOKEN);
  const legacy = {FIELD_READ_TOKEN:credentials.FIELD_READ_TOKEN, FIELD_WRITE_TOKEN:credentials.FIELD_WRITE_TOKEN};
  writeFileSync(filename,JSON.stringify(legacy),{mode:0o600});
  assert.ok(collectionToken(readFieldAccess(directory,{})) === legacy.FIELD_WRITE_TOKEN);
  const overlaid = readFieldAccess(directory,collector);
  assert.ok(overlaid.FIELD_WRITE_TOKEN === legacy.FIELD_WRITE_TOKEN && collectionToken(overlaid) === collector.FIELD_INGEST_TOKEN);
  assert.ok(collectionToken(readFieldAccess(directory,{FIELD_INGEST_TOKEN:''})) === '');
});

test('farm 管理建档用写口令；sample 优先采集口令，支持旧文件，纯采集进程不能建档', t => {
  const {directory,filename} = storage(t);
  const farm = join(root,'现场接入','基地模板.json'), sample = join(root,'现场接入','采样模板.json');
  const cases = [
    [['farm',farm],credentials,'POST /api/field/farms admin'],
    [['farm',farm,'--allow-retire'],credentials,'POST /api/field/farms admin'],
    [['sample',sample],credentials,'POST /api/field/samples collector'],
    [['sample',sample],{FIELD_INGEST_TOKEN:credentials.FIELD_INGEST_TOKEN},'POST /api/field/samples collector'],
  ];
  for (const [args,env,expected] of cases) {
    const result = cli(directory,'field-admin',args,env);
    assert.equal(result.status,0);
    assert.deepEqual(result.trace,[expected]);
  }
  const badFlag = cli(directory,'field-admin',['sample',sample,'--allow-retire'],credentials);
  assert.equal(badFlag.status,1);
  assert.deepEqual(badFlag.trace,[]);
  const refused = cli(directory,'field-admin',['farm',farm],{FIELD_INGEST_TOKEN:credentials.FIELD_INGEST_TOKEN});
  assert.equal(refused.status,1);
  assert.deepEqual(refused.trace,[]);
  writeFileSync(filename,JSON.stringify({FIELD_READ_TOKEN:credentials.FIELD_READ_TOKEN,FIELD_WRITE_TOKEN:credentials.FIELD_WRITE_TOKEN}),{mode:0o600});
  const fallback = cli(directory,'field-admin',['sample',sample]);
  assert.equal(fallback.status,0);
  assert.deepEqual(fallback.trace,['POST /api/field/samples admin']);
});

test('巡查以查看口令读取基地、采集口令提交；气象上报与镜头清单也选择采集身份', t => {
  const {directory} = storage(t);
  const inspection = cli(directory,'field-inspection',[],credentials,'1\n1\n巡查员\n\n1\n巡查记录\n提交\n');
  assert.equal(inspection.status,0);
  assert.deepEqual(inspection.trace,['GET /api/field/farms viewer','POST /api/field/samples collector']);
  const weather = cli(directory,'field-weather',['farm','P','22','99'],credentials);
  assert.equal(weather.status,0);
  assert.deepEqual(weather.trace,['POST /api/field/samples collector','POST /api/field/samples collector']);
  const camera = cli(directory,'field-hikvision',['--all-enabled'],{...credentials,EZVIZ_APP_KEY:'sample-key',EZVIZ_APP_SECRET:'sample-secret'});
  assert.equal(camera.status,0);
  assert.deepEqual(camera.trace,['GET /api/field/ingest/cameras collector']);
});

test('通知目标仅从私有文件或显式运行环境读取，空变量可覆盖已保存的全局目标', t => {
  const {directory,filename} = storage(t);
  const globalHook='https://relay.example/global', routes='{"farm":"https://relay.example/farm"}';
  writeFileSync(filename,JSON.stringify({...credentials,FIELD_NOTIFICATION_WEBHOOK_URL:globalHook}),{mode:0o600});
  assert.equal(readFieldAccess(directory,{}).FIELD_NOTIFICATION_WEBHOOK_URL,globalHook);
  const limited=readFieldAccess(directory,{FIELD_NOTIFICATION_WEBHOOK_URL:'',FIELD_NOTIFICATION_WEBHOOKS_JSON:routes});
  assert.equal(limited.FIELD_NOTIFICATION_WEBHOOK_URL,'');
  assert.equal(limited.FIELD_NOTIFICATION_WEBHOOKS_JSON,routes);
  const explicit=readFieldAccess(directory,{...credentials,FIELD_NOTIFICATION_WEBHOOKS_JSON:routes});
  assert.equal(explicit.FIELD_NOTIFICATION_WEBHOOK_URL,undefined);
  assert.equal(explicit.FIELD_NOTIFICATION_WEBHOOKS_JSON,routes);
});
