import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { collectionToken, readFieldAccess } from './field-access.mjs';

// Mainland EZVIZ API. Operator-supplied device/channel only.
// Token: https://open.ys7.com/help/81   Playback: https://help.eziot.com/help/635
const tokenUrl = 'https://open.ys7.com/api/lapp/token/get';
const previewUrl = 'https://open.ys7.com/api/lapp/v2/live/address/get';
const validitySeconds = 86400;
const minute = 60_000;
const usage = '用法：node lan/field-hikvision.mjs --all-enabled [--watch]，或指定 基地ID 地块ID 设备序列号 通道号 [--camera-id 附加镜头ID] [--watch]。需先在后台登记镜头，并设置 EZVIZ_APP_KEY、EZVIZ_APP_SECRET 与现场采集口令。Ctrl+C 停止。';
const fieldId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function cameraEndpoint(origin) {
  let url;
  try { url = new URL(origin); } catch { /* Use a fixed message to keep credentials out of diagnostics. */ }
  const loopback = url?.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (!url || (!loopback && url.protocol !== 'https:') || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/' || /(^|\.)(ys7\.com|eziot\.com|ezvizlife\.com|ezviz\.com)$/i.test(url.hostname.replace(/\.$/, ''))) {
    throw new Error('FIELD_SERVER_URL 须为园方授权的 HTTPS 服务根地址或本机回环地址。');
  }
  return new URL('/api/field/camera', url);
}

async function post(url, headers, body, stage, fetcher) {
  let response;
  try {
    response = await fetcher(url, {method:'POST', redirect:'error', cache:'no-store',
      signal:AbortSignal.timeout(15_000), headers, body});
  } catch { throw new Error(stage + '连接失败。'); }
  if (!response.ok) {
    if (stage === '园区摄像头更新' && [404, 409].includes(response.status)) {
      const error = new Error('园区未更新摄像头。请核对基地、地块、镜头编号及当前绑定的设备和通道。');
      error.code = 'BINDING_CONFLICT';
      throw error;
    }
    throw new Error(stage + '请求失败。');
  }
  try { return await response.json(); }
  catch { throw new Error(stage + '返回了无效响应。'); }
}

function parseExpiry(raw) {
  if (raw == null || raw === '') return null;
  const value = String(raw);
  let ms = NaN;
  if (/^\d{10}$|^\d{13}$/.test(value)) ms = Number(value) * (value.length === 10 ? 1000 : 1);
  // The mainland API can return a clock time without an offset. Interpret it in UTC+8.
  else if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) ms = Date.parse(value.replace(' ', 'T') + '+08:00');
  else if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error('萤石返回的直播到期时间格式无效。');
  return ms;
}

function checkCredentials({appKey, appSecret, writeToken}) {
  if (![appKey, appSecret, writeToken].every(value => typeof value === 'string' && value.length > 0 && !/\s/.test(value)) ||
      writeToken.length < 16 || new Set([appKey, appSecret, writeToken]).size !== 3) {
    throw new Error('请配置相互独立的萤石应用凭据和现场采集口令。');
  }
}

function validBinding({farmId, plotId, cameraId, deviceSerial, channelNo}) {
  return [farmId, plotId].every(id => typeof id === 'string' && fieldId.test(id)) &&
    (cameraId === undefined || (typeof cameraId === 'string' && fieldId.test(cameraId))) &&
    typeof deviceSerial === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(deviceSerial) &&
    /^[1-9]\d*$/.test(String(channelNo)) && Number.isSafeInteger(Number(channelNo));
}

function createPlatform({appKey, appSecret}, fetcher, clock) {
  const formHeaders = {'content-type':'application/x-www-form-urlencoded'};
  let token, authorization;
  async function authorize() {
    const result = await post(tokenUrl, formHeaders, new URLSearchParams({appKey, appSecret}), '萤石授权', fetcher);
    const data = result?.data;
    if (String(result?.code) !== '200' || typeof data?.accessToken !== 'string' || !data.accessToken ||
        !Number.isSafeInteger(Number(data.expireTime)) || Number(data.expireTime) <= clock()) {
      throw new Error('萤石授权失败，请核对应用凭据及有效期。');
    }
    token = {value:data.accessToken, expiresAt:Number(data.expireTime)};
    return token;
  }
  function getToken(rejected) {
    if (token && token !== rejected && token.expiresAt - clock() >= minute) return token;
    // Simultaneous channels share one authorization, including a platform revocation.
    if (!authorization) authorization = authorize().finally(() => { authorization = undefined; });
    return authorization;
  }
  return async function obtainAddress(deviceSerial, channelNo) {
    const requestPreview = auth => post(previewUrl, formHeaders, new URLSearchParams({accessToken:auth.value,
      deviceSerial, channelNo:String(channelNo), protocol:'2', type:'1', expireTime:String(validitySeconds)}), '萤石取流', fetcher);
    const used = await getToken();
    let result = await requestPreview(used);
    if (String(result?.code) === '10002') result = await requestPreview(await getToken(used));
    if (String(result?.code) !== '200') throw new Error('萤石取流失败，请检查设备授权、通道号和云直播开通情况。');
    let url;
    try { url = new URL(result.data.url); } catch { /* Never include a signed URL in diagnostics. */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password) throw new Error('萤石未返回有效的 HTTPS 播放地址。');
    const expiry = parseExpiry(result.data.expireTime);
    if (expiry !== null && expiry <= clock()) throw new Error('萤石返回的播放地址已经到期。');
    return {url:url.href, expiry, renewBy:Math.min(expiry ?? Infinity, clock() + validitySeconds * 1000)};
  };
}

function nextRenewal(remaining) {
  return Math.max(1000, remaining - Math.min(10 * minute, Math.ceil(remaining / 3)));
}

export function createCameraSync(options, {fetcher = fetch, clock = Date.now, platform} = {}) {
  const {farmId, plotId, cameraId, deviceSerial, channelNo, bindingVersion, writeToken, serverUrl = 'http://127.0.0.1:4328'} = options;
  const target = cameraEndpoint(serverUrl);
  checkCredentials(options);
  if (!validBinding(options) || (bindingVersion !== undefined && (!Number.isSafeInteger(bindingVersion) || bindingVersion < 1))) {
    throw new Error('请核对基地、地块、镜头编号、绑定版本、设备序列号及通道号。');
  }
  const obtainAddress = platform ?? createPlatform(options, fetcher, clock);
  let pendingAddress;
  // Keep a newly issued address in memory across a temporary write failure.
  return async function sync() {
    if (!pendingAddress || pendingAddress.renewBy <= clock()) pendingAddress = await obtainAddress(deviceSerial, channelNo);
    const {url, expiry, renewBy} = pendingAddress;
    const expiresAt = expiry === null ? null : new Date(expiry).toISOString();
    const receipt = await post(target, {'content-type':'application/json', authorization:'Bearer ' + writeToken},
      JSON.stringify({farmId, plotId, cameraId, deviceSerial, channelNo:Number(channelNo), bindingVersion, url, expiresAt}), '园区摄像头更新', fetcher);
    if (receipt?.accepted !== true) throw new Error('园区未确认摄像头更新。');
    pendingAddress = undefined;
    const remaining = Math.max(0, renewBy - clock());
    return {expiresAt, renewAfterMs:nextRenewal(remaining)};
  };
}

export function parseCameraArguments(args) {
  if (args[0] === '--all-enabled') {
    if (args.length === 1 || (args.length === 2 && args[1] === '--watch')) return {allEnabled:true, watch:args.length === 2};
    throw new Error(usage);
  }
  if (args.length < 4) throw new Error(usage);
  const [farmId, plotId, deviceSerial, channelNo] = args;
  let cameraId;
  let watch = false;
  for (let i = 4; i < args.length; i++) {
    if (args[i] === '--watch' && !watch) watch = true;
    else if (args[i] === '--camera-id' && cameraId === undefined && i + 1 < args.length && fieldId.test(args[i + 1])) {
      cameraId = args[++i];
    } else throw new Error(usage);
  }
  return {farmId, plotId, deviceSerial, channelNo, cameraId, watch};
}

async function readCameraList(origin, token, fetcher) {
  const target = new URL('/api/field/ingest/cameras', cameraEndpoint(origin));
  let response;
  try {
    response = await fetcher(target, {method:'GET', redirect:'error', cache:'no-store',
      headers:{authorization:'Bearer ' + token}, signal:AbortSignal.timeout(15_000)});
  } catch { throw new Error('无法连接园区镜头清单。'); }
  if (!response.ok) throw new Error('读取园区镜头清单失败，请核对地址、采集权限和服务版本。');
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data?.cameras)) throw new Error('园区镜头清单格式无效。');
  return data.cameras;
}

const bindingKey = b => [b.farmId,b.plotId,b.cameraId ?? ''].join('/');
const sameChannel = (a,b) => a.deviceSerial === b.deviceSerial && Number(a.channelNo) === Number(b.channelNo);

function firstAttempt(binding, watch, now) {
  const expires = Date.parse(binding.expiresAt), updated = Date.parse(binding.updatedAt);
  if (!watch || !Number.isFinite(expires)) return now;
  const lead = updated < expires ? Math.max(1000,(expires - updated) / 3) : 10 * minute;
  return Math.max(now,Math.floor(expires - Math.min(10 * minute,lead)));
}

export function createCameraScheduler(options, {fetcher = fetch, clock = Date.now} = {}) {
  const {watch = false, selection, serverUrl = 'http://127.0.0.1:4328', writeToken} = options;
  cameraEndpoint(serverUrl);
  checkCredentials(options);
  if (selection && !validBinding(selection)) throw new Error('请核对指定镜头的基地、地块、设备序列号和通道。');
  const platform = createPlatform(options,fetcher,clock);
  let jobs = new Map(), nextCatalog = 0, pinnedVersion;
  let rejected = [];
  function reconcile(rows) {
    const groups = new Map();
    rejected = [];
    for (const [index, raw] of rows.entries()) {
      if (!raw || !validBinding(raw) || !Number.isSafeInteger(raw.bindingVersion) || raw.bindingVersion < 1 || raw.disabled) {
        rejected.push({position:index+1, status:'invalid_binding'});
        continue;
      }
      const key = bindingKey(raw);
      if (!selection || key === bindingKey(selection)) {
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(raw);
      }
    }
    const current = new Map();
    for (const [key,group] of groups) {
      const b = group[0];
      const identity = {farmId:b.farmId, plotId:b.plotId, cameraId:b.cameraId, channelNo:Number(b.channelNo), bindingVersion:b.bindingVersion};
      if (group.length !== 1) { rejected.push({...identity,status:'duplicate_binding'}); continue; }
      if (selection && (!sameChannel(selection,b) || (pinnedVersion !== undefined && b.bindingVersion !== pinnedVersion))) continue;
      if (selection) pinnedVersion = b.bindingVersion;
      const previous = jobs.get(key);
      const expiryTime = Date.parse(b.expiresAt);
      const expiresAt = Number.isFinite(expiryTime) ? new Date(expiryTime).toISOString() : null;
      const revisionChanged = previous && (b.updatedAt !== previous.binding.updatedAt || b.expiresAt !== previous.binding.expiresAt);
      const rescheduled = revisionChanged && (expiresAt !== previous.expiresAt || previous.status === 'failed');
      if (previous && previous.identity.bindingVersion === b.bindingVersion && sameChannel(previous.binding,b) &&
          previous.status !== 'binding_conflict' && !rescheduled) {
        previous.binding = b;
        current.set(key,previous);
        continue;
      }
      const sync = createCameraSync({...options,...identity,deviceSerial:b.deviceSerial}, {fetcher,clock,platform});
      // A manually requested single channel still performs its first sync immediately.
      const due = firstAttempt(b,watch && !(selection && !previous),clock());
      current.set(key,{identity,binding:b,sync,due,retry:30_000,status:'scheduled',expiresAt});
    }
    jobs = current;
  }

  async function attempt(job) {
    try {
      const result = await job.sync();
      Object.assign(job,{status:'updated', expiresAt:result.expiresAt, retry:30_000, due:clock() + result.renewAfterMs});
      delete job.message;
    } catch (error) {
      job.message = error.message;
      if (error.code === 'BINDING_CONFLICT') {
        job.status = 'binding_conflict';
        // No further write with this cached address; require a fresh catalog decision.
        job.due = Infinity;
      } else {
        job.status = 'failed';
        job.due = clock() + job.retry;
        job.retry = Math.min(5 * minute,job.retry * 2);
      }
    }
  }

  return async function tick() {
    if (clock() >= nextCatalog) {
      try {
        reconcile(await readCameraList(serverUrl,writeToken,fetcher));
      } catch (error) {
        nextCatalog = clock() + 30_000;
        return {status:'catalog_error',message:error.message,channels:[],nextAfterMs:30_000};
      }
      nextCatalog = clock() + minute;
    }
    if (selection && !jobs.size) return {status:'binding_unavailable',channels:rejected,nextAfterMs:null};
    const due = [...jobs.values()].filter(job => job.due <= clock());
    let cursor = 0;
    async function next() {
      while (cursor < due.length) await attempt(due[cursor++]);
    }
    // Bound platform and field-service load while independent slow channels catch up.
    await Promise.all(Array.from({length:Math.min(due.length,4)},next));
    const channels = Array.from(jobs.values(), job => ({...job.identity,status:job.status,expiresAt:job.expiresAt,
      nextAttemptAt:Number.isFinite(job.due) ? new Date(job.due).toISOString() : null,
      ...(job.message ? {message:job.message} : {})})).concat(rejected);
    const failed = channels.some(channel => !['updated','scheduled'].includes(channel.status));
    const nextDue = [...jobs.values()].reduce((deadline,job) => Math.min(deadline,job.due),nextCatalog);
    const stop = selection && channels.some(channel => channel.status === 'binding_conflict');
    return {status:failed ? 'partial_failure' : 'ok', attempted:due.length, channels,
      nextAfterMs:stop ? null : Math.max(1,nextDue-clock())};
  };
}

async function run(args) {
  if (args.length === 1 && ['--help','-h'].includes(args[0])) { console.log(usage); return; }
  const {watch, allEnabled, ...binding} = parseCameraArguments(args);
  const dir = process.env.DEMO_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '.data');
  const tick = createCameraScheduler({watch, selection:allEnabled ? undefined : binding, appKey:process.env.EZVIZ_APP_KEY,
    appSecret:process.env.EZVIZ_APP_SECRET, serverUrl:process.env.FIELD_SERVER_URL, writeToken:collectionToken(readFieldAccess(dir))});
  do {
    const summary = await tick();
    console.log(JSON.stringify(summary));
    if (!watch || summary.nextAfterMs === null) {
      if (summary.status !== 'ok') process.exitCode = 1;
      return;
    }
    await sleep(summary.nextAfterMs);
  } while (watch);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
