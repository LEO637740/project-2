import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectionToken, readFieldAccess } from './field-access.mjs';

const hour = 3_600_000;
const model = 'ecmwf_ifs025';
const utcMinute = time => new Date(time).toISOString().slice(0, 16);

function coordinate(input, limit) {
  if ((typeof input !== 'number' && typeof input !== 'string') || !String(input).trim() ||
      !Number.isFinite(Number(input)) || Math.abs(Number(input)) > limit) throw new Error('经纬度须为有效的十进制度数。');
  return Number(input);
}
function fieldEndpoint(origin) {
  const url = new URL(origin);
  const loopback = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if ((!loopback && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/' || /(^|\.)open-meteo\.com$/i.test(url.hostname.replace(/\.$/, ''))) {
    throw new Error('FIELD_SERVER_URL 须为园方 HTTPS 服务或本机回环地址。');
  }
  return new URL('/api/field/samples', url);
}
async function getJson(fetcher, url, label) {
  // Never include upstream URLs or provider error bodies in logs: a commercial URL carries a key.
  const response = await fetcher(url, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(20_000)});
  if (!response.ok) throw new Error(label + '读取失败（HTTP ' + response.status + '）。');
  return response.json();
}
function checkRun(metadata, now) {
  const issued = metadata.last_run_initialisation_time;
  const available = metadata.last_run_availability_time;
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(available) || issued <= 0 || issued > available ||
      now < available * 1000 + 600_000 || now - issued * 1000 >= 24 * hour) {
    throw new Error('天气模式起报时间无效、已过24小时，或新一轮预报仍在同步。');
  }
  return issued;
}
function precipitationTotal(product, start) {
  const times = product.hourly?.time, rain = product.hourly?.precipitation;
  if (product.utc_offset_seconds !== 0 || product.hourly_units?.precipitation !== 'mm' ||
      !Array.isArray(times) || !Array.isArray(rain) || times.length !== 24 || rain.length !== 24) {
    throw new Error('缺少完整的 UTC 24 小时逐时毫米降水预报。');
  }
  let total = 0;
  for (let i = 0; i < 24; i++) {
    // Open-Meteo timestamps a precipitation sum at the END of its preceding hour.
    if (times[i] !== (start + (i + 1) * hour) / 1000 || !Number.isFinite(rain[i]) || rain[i] < 0) {
      throw new Error('预报小时不连续、缺测或降水量无效。');
    }
    total += rain[i];
  }
  return Math.round(total * 1000) / 1000;
}

// Open-Meteo's WMO weather interpretation codes (including heavy thunderstorm, 97).
const phenomena = {
  0:'晴', 1:'大部晴朗', 2:'局部多云', 3:'阴', 45:'雾', 48:'雾凇雾',
  51:'小毛毛雨', 53:'中等毛毛雨', 55:'强毛毛雨', 56:'小冻毛毛雨', 57:'强冻毛毛雨',
  61:'小雨', 63:'中雨', 65:'大雨', 66:'小冻雨', 67:'强冻雨',
  71:'小雪', 73:'中雪', 75:'大雪', 77:'雪粒', 80:'小阵雨', 81:'中等阵雨', 82:'强阵雨',
  85:'小阵雪', 86:'强阵雪', 95:'雷暴', 96:'雷暴伴轻冰雹', 97:'强雷暴', 99:'雷暴伴强冰雹',
};

function currentConditions(product, now) {
  const current = product.current, units = product.current_units;
  if (product.utc_offset_seconds !== 0 || units?.time !== 'unixtime' || units.temperature_2m !== '°C' ||
      units.relative_humidity_2m !== '%' || units.weather_code?.toLowerCase() !== 'wmo code' ||
      !Number.isSafeInteger(current?.time) || current.time * 1000 > now || now - current.time * 1000 >= 2 * hour ||
      !Number.isFinite(current.temperature_2m) || current.temperature_2m < -100 || current.temperature_2m > 100 ||
      !Number.isFinite(current.relative_humidity_2m) || current.relative_humidity_2m < 0 || current.relative_humidity_2m > 100 ||
      !Number.isInteger(current.weather_code) || !Object.hasOwn(phenomena, current.weather_code)) {
    throw new Error('当地当前天气缺测、已过期或单位、天气代码无效。');
  }
  return {sampledAt:new Date(current.time * 1000).toISOString(), weather:{current:{
    kind:'model', airTemp:current.temperature_2m, humidity:current.relative_humidity_2m,
    weatherCode:current.weather_code, condition:phenomena[current.weather_code],
  }}};
}

export async function importFieldWeather({farmId, plotId, latitude, longitude, writeToken, apiKey,
  serverUrl = 'http://127.0.0.1:4328'}, {fetcher = fetch, clock = Date.now} = {}) {
  const target = fieldEndpoint(serverUrl);
  if (![farmId, plotId].every(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id))) throw new Error('请提供实际基地和地块编号。');
  if (typeof writeToken !== 'string' || writeToken.length < 16 || /\s/.test(writeToken)) throw new Error('缺少有效的现场写入口令。');
  if (apiKey && (typeof apiKey !== 'string' || /\s/.test(apiKey) || apiKey === writeToken)) throw new Error('请使用天气商独立签发的 API key。');
  const lat = coordinate(latitude, 90), lon = coordinate(longitude, 180);
  const provider = apiKey ? 'https://customer-api.open-meteo.com' : 'https://api.open-meteo.com';
  const metadataUrl = new URL('/data/' + model + '/static/meta.json', provider);
  const now = +clock();
  const warnings = [];
  let initial, issued;
  try {
    initial = await getJson(fetcher, metadataUrl, '天气模式元数据');
    issued = checkRun(initial, now);
  } catch (error) { warnings.push(error.message); }
  const start = Math.ceil(now / hour) * hour;
  const end = start + 24 * hour;
  const forecast = new URL('/v1/forecast', provider);
  forecast.search = new URLSearchParams({latitude:String(lat), longitude:String(lon), models:model,
    current:'temperature_2m,relative_humidity_2m,weather_code', temperature_unit:'celsius',
    hourly:'precipitation', precipitation_unit:'mm', timezone:'GMT', timeformat:'unixtime',
    start_hour:utcMinute(start + hour), end_hour:utcMinute(end),
    ...(apiKey ? {apikey:apiKey} : {})}).toString();
  const product = await getJson(fetcher, forecast, '天气预报');
  const source = 'Open-Meteo/ECMWF IFS 0.25° (' + lat + ',' + lon + ')';
  async function submit(sample) {
    const response = await fetcher(target, {method:'POST', redirect:'error', signal:AbortSignal.timeout(15_000),
      headers:{'content-type':'application/json', authorization:'Bearer ' + writeToken},
      body:JSON.stringify({farmId, plotId, source, ...sample})});
    if (!response.ok) throw new Error('园区天气写入失败（HTTP ' + response.status + '）。');
    const receipt = await response.json();
    if (!receipt.accepted || receipt.sampledAt !== sample.sampledAt) throw new Error('园区未返回对应时间的天气写入回执。');
  }
  const result = {warnings};
  if (issued !== undefined) {
    try {
      const rain = precipitationTotal(product, start);
      const verified = await getJson(fetcher, metadataUrl, '天气模式元数据');
      if (checkRun(verified, +clock()) !== issued ||
          verified.last_run_availability_time !== initial.last_run_availability_time) throw new Error('模式数据正在更新，请重试。');
      const sampledAt = new Date(issued * 1000).toISOString();
      await submit({sampledAt, weather:{forecastRain:rain, validFrom:new Date(start).toISOString(), validTo:new Date(end).toISOString()}});
      Object.assign(result, {sampledAt, period:utcMinute(start) + 'Z/' + utcMinute(end) + 'Z', forecastRain:rain});
    } catch (error) { warnings.push(error.message); }
  }
  try {
    const current = currentConditions(product, +clock());
    await submit(current);
    result.currentSampledAt = current.sampledAt;
  } catch (error) { warnings.push(error.message); }
  if (!result.sampledAt && !result.currentSampledAt) throw new Error(warnings.join(' '));
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 4) {
    console.error('用法：node lan/field-weather.mjs 基地ID 地块ID 纬度 经度。非商用可用公共接口；商用配置 OPEN_METEO_API_KEY。');
    process.exitCode = 1;
  } else {
    try {
      const dir = process.env.DEMO_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '.data');
      const [farmId, plotId, latitude, longitude] = args;
      const result = await importFieldWeather({farmId, plotId, latitude, longitude,
        writeToken:collectionToken(readFieldAccess(dir)), apiKey:process.env.OPEN_METEO_API_KEY, serverUrl:process.env.FIELD_SERVER_URL});
      if (result.currentSampledAt) console.log('已保存 Open-Meteo 当前天气（模式估算），有效时刻', result.currentSampledAt);
      if (result.sampledAt) console.log('已保存降水预报，起报', result.sampledAt, '时段', result.period, '总降水', result.forecastRain, 'mm。');
      for (const warning of result.warnings) console.warn(warning);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
