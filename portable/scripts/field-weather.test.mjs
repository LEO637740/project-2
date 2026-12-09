import test from 'node:test';
import assert from 'node:assert/strict';
import { importFieldWeather } from '../lan/field-weather.mjs';

const hour = 3_600_000;
const initialTime = Date.parse('2026-11-22T23:37:10Z');
const init = Date.parse('2026-11-22T18:00:00Z') / 1000;
const config = {
  farmId:'fixture-farm', plotId:'fixture-plot', latitude:0, longitude:0,
  writeToken:'local-test-write-token', serverUrl:'http://127.0.0.1:4328',
};

// Every host, including the provider, is intercepted by this in-memory transport.
function transport({now = initialTime, changeForecast = () => {}, changeMeta = () => {}} = {}) {
  let count = 0;
  const requests = [], saved = [];
  const fetcher = async (url, options) => {
    requests.push({url, options});
    assert.equal(options.redirect, 'error');
    if (url.pathname.endsWith('meta.json')) {
      const metadata = {last_run_initialisation_time:init, last_run_availability_time:init+4*3600};
      changeMeta(metadata, ++count);
      return Response.json(metadata);
    }
    if (url.pathname === '/v1/forecast') {
      const hourEnds = Array.from({length:24}, (_,n) => Math.ceil(now / hour) * hour / 1000 + (n+1)*3600);
      const product = {utc_offset_seconds:0, hourly_units:{precipitation:'mm'},
        current_units:{time:'unixtime',temperature_2m:'°C',relative_humidity_2m:'%',weather_code:'wmo code'},
        current:{time:Math.floor(now / 900_000)*900,temperature_2m:23,relative_humidity_2m:68,weather_code:63},
        hourly:{time:hourEnds, precipitation:hourEnds.map((_,i)=>i/10)}};
      changeForecast(product);
      return Response.json(product);
    }
    assert.equal(url.pathname, '/api/field/samples');
    saved.push(JSON.parse(options.body));
    return Response.json({accepted:true, sampledAt:saved.at(-1).sampledAt});
  };
  return {requests, saved, fetcher, clock:() => now};
}

test('aggregates the 24 UTC hour-ending totals across midnight with a verifiable model issue and window', async () => {
  const mock = transport();
  const result = await importFieldWeather(config, mock);
  const forecast = mock.requests[1].url;
  assert.equal(forecast.searchParams.get('start_hour'),'2026-11-23T01:00');
  assert.equal(forecast.searchParams.get('end_hour'),'2026-11-24T00:00');
  assert.equal(forecast.searchParams.get('models'),'ecmwf_ifs025');
  assert.equal(forecast.searchParams.get('timeformat'),'unixtime');
  assert.equal(result.period,'2026-11-23T00:00Z/2026-11-24T00:00Z');
  assert.equal(result.forecastRain,27.6);
  assert.equal(result.sampledAt,'2026-11-22T18:00:00.000Z');
  assert.deepEqual(Object.keys(mock.saved[0]).sort(), ['farmId','plotId','sampledAt','source','weather']);
  assert.match(mock.saved[0].source, /Open-Meteo\/ECMWF IFS/);
  assert.ok(!('condition' in mock.saved[0].weather));
  assert.equal(forecast.searchParams.get('current'),'temperature_2m,relative_humidity_2m,weather_code');
  assert.equal(result.currentSampledAt,'2026-11-22T23:30:00.000Z');
  assert.deepEqual(mock.saved[1],{farmId:config.farmId,plotId:config.plotId,source:mock.saved[0].source,
    sampledAt:result.currentSampledAt,weather:{current:{kind:'model',airTemp:23,humidity:68,weatherCode:63,condition:'中雨'}}});
  assert.deepEqual(result.warnings,[]);
});

test('repeated downloads of one run preserve issue time as hourly windows advance; exact hour starts immediately', async () => {
  const first = transport({now:Date.parse('2026-11-22T23:00:00Z')});
  const second = transport({now:Date.parse('2026-11-23T01:00:00Z')});
  const old = await importFieldWeather(config, first);
  const newer = await importFieldWeather(config, second);
  assert.equal(first.requests[1].url.searchParams.get('start_hour'), '2026-11-23T00:00');
  assert.equal(old.sampledAt, newer.sampledAt);
  assert.notEqual(old.period, newer.period);
  assert.equal(second.saved[0].source, first.saved[0].source);
  assert.ok(second.saved[0].weather.validFrom > first.saved[0].weather.validFrom);
  assert.equal(Date.parse(second.saved[0].weather.validTo)-Date.parse(second.saved[0].weather.validFrom),24*hour);
});

test('customer mode sends only weather apikey to the provider and only field credential to the farm', async () => {
  const mock = transport(), key = 'weather-provider-test-key';
  await importFieldWeather({...config,apiKey:key}, mock);
  for (const {url,options} of mock.requests.filter(req=>req.options.method !== 'POST')) {
    assert.equal(url.hostname,'customer-api.open-meteo.com');
    assert.equal(options.headers,undefined);
    assert.ok(!url.href.includes(config.writeToken));
    assert.equal(url.searchParams.get('apikey'),url.pathname === '/v1/forecast' ? key : null);
  }
  for (const {url,options} of mock.requests.filter(req=>req.options.method === 'POST')) {
    assert.equal(url.origin,config.serverUrl);
    assert.equal(options.headers.authorization,'Bearer ' + config.writeToken);
    assert.ok(!options.body.includes(key));
  }
  for (const input of [{apiKey:config.writeToken},{serverUrl:'https://api.open-meteo.com'}, {serverUrl:'http://10.0.0.8'},
    {serverUrl:'https://user:pass@field.example'}, {latitude:' '},{longitude:181}, {farmId:''}]) {
    const blocked = transport();
    await assert.rejects(importFieldWeather({...config,...input},blocked));
    assert.equal(blocked.requests.length,0);
  }
});

test('missing, shifted, duplicated, negative, wrong-unit and non-UTC forecasts never reach farm records', async () => {
  for (const changeForecast of [
    f => {f.hourly.time.pop();}, f => {f.hourly.time[12] = f.hourly.time[11];},
    f => {f.hourly.time = f.hourly.time.map(t=>t-3600);}, f => {f.hourly.precipitation[4] = null;},
    f => {f.hourly.precipitation[3] = -1;}, f => {f.hourly_units.precipitation = 'inch';},
  ]) {
    const mock = transport({changeForecast});
    const result = await importFieldWeather(config, mock);
    assert.equal(result.forecastRain,undefined);
    assert.ok(result.currentSampledAt && result.warnings.length);
    assert.equal(mock.saved.length,1);
    assert.ok(mock.saved[0].weather.current);
  }
});

test('missing, stale, just-synchronized or changing run metadata never refreshes the forecast', async () => {
  for (const changeMeta of [
    m => {delete m.last_run_initialisation_time;},
    m => {m.last_run_initialisation_time -= 24*3600;},
    m => {m.last_run_availability_time = Math.floor(initialTime/1000)-500;},
    (m,i) => {if (i===2) m.last_run_initialisation_time += 3600;},
  ]) {
    const mock = transport({changeMeta});
    const result = await importFieldWeather(config, mock);
    assert.equal(result.sampledAt,undefined);
    assert.ok(result.currentSampledAt && result.warnings.length);
    assert.equal(mock.saved.length,1);
    assert.ok(mock.saved[0].weather.current);
  }
});

test('missing, expired, future, invalid-unit or unknown-code current data leaves the independent rain forecast available', async () => {
  for (const changeForecast of [f=>{delete f.current;}, f=>{f.current.time -= 7200;}, f=>{f.current.time += 900;},
    f=>{f.current.temperature_2m = null;}, f=>{f.current_units.relative_humidity_2m = 'fraction';},
    f=>{f.current.weather_code = 17;}]) {
    const mock = transport({changeForecast});
    const result = await importFieldWeather(config,mock);
    assert.equal(result.forecastRain,27.6);
    assert.equal(result.currentSampledAt,undefined);
    assert.ok(result.warnings.length);
    assert.equal(mock.saved.length,1);
  }
  const nonUtc = transport({changeForecast:f=>{f.utc_offset_seconds = 28800;}});
  await assert.rejects(importFieldWeather(config,nonUtc));
  assert.equal(nonUtc.saved.length,0);
});

test('weather phenomena distinguish rain, showers, fog and thunderstorms and preserve numeric zero', async () => {
  for (const [code,meaning] of [[0,'晴'],[2,'局部多云'],[3,'阴'],[48,'雾凇雾'],[61,'小雨'],[81,'中等阵雨'],
    [95,'雷暴'],[96,'雷暴伴轻冰雹'],[97,'强雷暴'],[99,'雷暴伴强冰雹']]) {
    const mock = transport({changeForecast:f=>Object.assign(f.current,{weather_code:code,temperature_2m:0,relative_humidity_2m:0})});
    await importFieldWeather(config,mock);
    assert.deepEqual(mock.saved[1].weather.current,{kind:'model',weatherCode:code,condition:meaning,airTemp:0,humidity:0});
  }
});
