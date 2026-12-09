import { FieldError, object, requireValue, text } from './field-validation.js';

export function cameraAddress(input) {
  const raw = text(input, '摄像地址', 4096);
  let url;
  try { url = new URL(raw); } catch { throw new FieldError(400, '摄像地址格式无效。'); }
  requireValue(url.protocol === 'https:' && !url.username && !url.password, '摄像地址须为不含用户名和密码的 HTTPS URL。');
  return raw;
}

export function cameraDocument(input, previous) {
  object(input, ['url', 'mode', 'deviceSerial', 'channelNo', 'name', 'disabled', 'bindingVersion', 'expiresAt', 'updatedAt']);
  const camera = {};
  if (input.url !== undefined) camera.url = cameraAddress(input.url);
  // An expired direct link is intentionally hidden from viewers. A round-trip
  // of that same generation must not erase its registered gateway or expiry.
  else if (previous?.url && !previous.deviceSerial && !input.deviceSerial &&
      input.bindingVersion === (previous.bindingVersion ?? 1) && input.expiresAt != null) camera.url = previous.url;
  if (input.mode !== undefined) {
    requireValue(['hls', 'ezviz'].includes(input.mode), '摄像头模式应为 hls 或 ezviz。');
    camera.mode = input.mode;
  }
  if (input.deviceSerial !== undefined) camera.deviceSerial = text(input.deviceSerial, '摄像头序列号', 128);
  if (input.channelNo !== undefined) {
    const channel = input.channelNo;
    requireValue((typeof channel === 'number' || (typeof channel === 'string' && /^[1-9]\d*$/.test(channel))) &&
      Number.isSafeInteger(Number(channel)) && Number(channel) >= 1, '摄像头通道号应为正整数。');
    camera.channelNo = Number(channel);
  }
  if (camera.mode === 'ezviz' || camera.deviceSerial !== undefined || camera.channelNo !== undefined) {
    requireValue(camera.mode !== 'hls' && camera.deviceSerial && camera.channelNo, '请完整填写萤石设备序列号及通道号。');
    requireValue(/^[A-Za-z0-9_-]{1,50}$/.test(camera.deviceSerial), '萤石设备序列号须为 1–50 个字母、数字、下划线或连字符。');
    camera.mode = 'ezviz';
  } else requireValue(camera.url, '请填写 HTTPS 播放地址，或登记萤石设备及通道。');
  if (input.name !== undefined) camera.name = text(input.name, '摄像头名称');
  requireValue(input.disabled === undefined || typeof input.disabled === 'boolean', '监控点停用标记应为布尔值。');
  if (input.disabled) camera.disabled = true;
  // Version and timing metadata in imported responses are server-owned.
  return camera;
}

export function validEzviz(camera) {
  return camera && camera.mode !== 'hls' && typeof camera.deviceSerial === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(camera.deviceSerial) &&
    Number.isSafeInteger(camera.channelNo) && camera.channelNo > 0;
}

function sameBinding(old, current) {
  if (old.deviceSerial || current.deviceSerial || old.mode === 'ezviz' || current.mode === 'ezviz') {
    return old.deviceSerial === current.deviceSerial && old.channelNo === current.channelNo && old.mode !== 'hls' && current.mode !== 'hls';
  }
  return old.url === current.url;
}

// A removed slot retains only its last generation. Re-creating the same camera ID,
// even with the same serial/channel, can never authorize an earlier worker.
export function reconcilePlotCameras(previous, next) {
  const removed = {...previous?.removedCameraVersions};
  function reconcile(slot, old, current) {
    const version = old?.bindingVersion ?? (old ? 1 : removed[slot] ?? 0);
    if (!current) {
      if (old) removed[slot] = version + 1;
      return;
    }
    const sameDevice = old && sameBinding(old, current);
    const unchanged = sameDevice && Boolean(old.disabled) === Boolean(current.disabled);
    const result = {...current, bindingVersion:unchanged ? version : version + 1};
    delete removed[slot];
    delete result.updatedAt;
    delete result.expiresAt;
    if (unchanged) {
      // Form/import snapshots may be older than a signed-address renewal.
      if (old.mode === 'ezviz' || old.deviceSerial) {
        if (old.url) result.url = old.url;
        else delete result.url;
      }
      if (old.updatedAt) result.updatedAt = old.updatedAt;
      if (Object.hasOwn(old, 'expiresAt')) result.expiresAt = old.expiresAt;
    } else {
      if (sameDevice && old.updatedAt) result.updatedAt = old.updatedAt;
      if (result.mode === 'ezviz' && (version > 0 || result.disabled)) delete result.url;
      else if (sameDevice && Object.hasOwn(old, 'expiresAt')) result.expiresAt = old.expiresAt;
    }
    return result;
  }
  const main = reconcile('main', previous?.camera, next.camera);
  if (main) next.camera = main;
  const oldExtras = new Map(previous?.additionalCameras?.map(camera => [camera.id, camera]));
  if (next.additionalCameras) next.additionalCameras = next.additionalCameras.map(camera => {
    const old = oldExtras.get(camera.id);
    oldExtras.delete(camera.id);
    return reconcile('extra:' + camera.id, old, camera);
  });
  for (const [id, old] of oldExtras) reconcile('extra:' + id, old);
  if (Object.keys(removed).length) next.removedCameraVersions = removed;
  else delete next.removedCameraVersions;
  return next;
}

export function projectedCamera(camera, now, admin) {
  const result = {...camera, bindingVersion:camera.bindingVersion ?? 1};
  if (!admin && Date.parse(result.expiresAt) <= now) delete result.url;
  return result;
}

export function applyCameraRenewal(camera, input, now) {
  requireValue(camera && !camera.disabled, '镜头未登记、已解绑或已停用，请刷新绑定清单。', 409);
  const version = camera.bindingVersion ?? 1;
  requireValue((input.bindingVersion ?? 1) === version, '镜头绑定版本已变更，请刷新绑定清单。', 409);
  if (camera.mode === 'ezviz' || camera.deviceSerial !== undefined || camera.channelNo !== undefined ||
      input.deviceSerial !== undefined || input.channelNo !== undefined) {
    requireValue(validEzviz(camera) && input.deviceSerial === camera.deviceSerial && Number(input.channelNo) === camera.channelNo &&
      (typeof input.channelNo === 'number' || (typeof input.channelNo === 'string' && /^[1-9]\d*$/.test(input.channelNo))),
      '设备或通道与当前登记不一致。', 409);
  } else requireValue(camera.url, '镜头尚未登记播放地址。', 409);
  const {url} = input;
  let expiresAt = null;
  if (input.expiresAt != null) {
    const match = typeof input.expiresAt === 'string' && /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(input.expiresAt);
    requireValue(match && +match[1] >= 1000 && +match[2] >= 1 && +match[2] <= 12 && +match[3] >= 1 &&
      +match[3] <= new Date(Date.UTC(+match[1],+match[2],0)).getUTCDate() && Number.isFinite(Date.parse(input.expiresAt)),
      '播放地址有效期须为合法且含时区的 ISO 时间。');
    requireValue(Date.parse(input.expiresAt) > now, '播放地址已经到期，请重新取流。', 409);
    expiresAt = new Date(input.expiresAt).toISOString();
  } else if (url === camera.url) {
    expiresAt = camera.expiresAt ?? null;
    requireValue(expiresAt === null || Date.parse(expiresAt) > now, '原播放地址已经到期，请重新取流。', 409);
  }
  Object.assign(camera, {url, bindingVersion:version, expiresAt, updatedAt:new Date(now).toISOString()});
}
