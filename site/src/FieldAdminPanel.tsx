import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Pencil,
  Plus,
  Radio,
  Settings2,
  Trash2,
  Video,
} from 'lucide-react';
import type { CropKey } from './model';
import { FieldCamera } from './FieldCamera';
import { FieldExtraCameras } from './FieldExtraCameras';
import './field-admin.css';
import {
  cropNames,
  cameraStatus,
  cropOrder,
  effectiveFarmArea,
  nextPlotId,
  registeredPlantingTotals,
  showDate,
  withUnit,
} from './fieldTypes';
import type { FieldFarm, FieldPlot, PlotSensor } from './fieldTypes';
import { registeredSensors } from './fieldTypes';
import { SensorEditor, normalizeSensor, sensorSummary } from './FieldSensorEditor';

type CameraFormMode = 'none' | 'ezviz' | 'hls';

function suggestFarmId(crop: CropKey, farms: FieldFarm[]) {
  const existing = new Set(farms.map(f => f.id));
  for (let n = 1; n <= 99; n++) {
    const candidate = `${crop}-base-${n}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${crop}-base-${Date.now()}`;
}

async function adminPost<T>(path: string, adminToken: string, payload?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + adminToken,
      'Content-Type': 'application/json',
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    cache: 'no-store',
    redirect: 'error',
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(body?.error?.message || `操作失败（HTTP ${response.status}）`);
  }
  return body as T;
}

export function FieldAdminPanel({
  farms,
  selectedCrop,
  initialFarmId,
  adminToken,
  onUnlock,
  onLock,
  onChanged,
}: {
  farms: FieldFarm[];
  selectedCrop: CropKey;
  initialFarmId?: string;
  adminToken: string;
  onUnlock: (token: string) => void;
  onLock: () => void;
  onChanged: (message: string, focus?: { crop?: CropKey; farmId?: string; plotId?: string }) => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeFarmId, setActiveFarmId] = useState(initialFarmId ?? '');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeletePlotId, setConfirmDeletePlotId] = useState<string | null>(null);
  const [confirmForceCancelPlotId, setConfirmForceCancelPlotId] = useState<string | null>(null);

  // Farm editor state
  const [farmEditorOpen, setFarmEditorOpen] = useState(false);
  const [farmEditingExisting, setFarmEditingExisting] = useState(false);
  const [farmIdInput, setFarmIdInput] = useState('');
  const [farmNameInput, setFarmNameInput] = useState('');
  const [farmCropInput, setFarmCropInput] = useState<CropKey>(selectedCrop);
  const [farmLocationInput, setFarmLocationInput] = useState('云南临沧耿马孟定');
  const [farmElevationInput, setFarmElevationInput] = useState('');

  // Plot editor state
  const [plotEditorOpen, setPlotEditorOpen] = useState(false);
  const [plotEditingExisting, setPlotEditingExisting] = useState(false);
  const [plotIdInput, setPlotIdInput] = useState('');
  const [plotNameInput, setPlotNameInput] = useState('');
  const [plotLocationInput, setPlotLocationInput] = useState('');
  const [plotAreaInput, setPlotAreaInput] = useState('');
  const [plotElevationInput, setPlotElevationInput] = useState('');
  const [plantCount, setPlantCount] = useState('');
  const [plantUnit, setPlantUnit] = useState('');
  const [soilNote, setSoilNote] = useState('');
  const [moistureThresholdInput, setMoistureThresholdInput] = useState('');
  const [recoveryThresholdInput, setRecoveryThresholdInput] = useState('');
  const [rainHoldInput, setRainHoldInput] = useState('');

  // Sensor & camera fields
  const [primarySensor, setPrimarySensor] = useState<PlotSensor>({});
  const [extraSensors, setExtraSensors] = useState<{key:string; sensor:PlotSensor}[]>([]);
  const [cameraMode, setCameraMode] = useState<CameraFormMode>('none');
  const [cameraName, setCameraName] = useState('');
  const [cameraSerial, setCameraSerial] = useState('');
  const [cameraChannel, setCameraChannel] = useState('1');
  const [cameraUrl, setCameraUrl] = useState('');
  const [previewCamera, setPreviewCamera] = useState(false);

  const cropFarms = useMemo(() => farms.filter(f => f.crop === selectedCrop), [farms, selectedCrop]);
  const selectedFarm = activeFarmId ? cropFarms.find(f => f.id === activeFarmId) : cropFarms[0];
  const editingPlot = plotEditorOpen && plotEditingExisting
    ? selectedFarm?.plots.find(plot => plot.id === plotIdInput)
    : undefined;

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const key = String(new FormData(form).get('writeKey') ?? '').trim();
    if (!key) {
      setAuthError('请输入管理员口令（写入口令）。');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      const result = await adminPost<{ ok: boolean } | null>('/api/field/admin/verify', key);
      if (!result?.ok) throw new Error('无法校验口令，请检查现场服务后重试。');
      form.reset();
      setShowKey(false);
      onUnlock(key);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '管理员口令校验失败。');
    } finally {
      setAuthBusy(false);
    }
  }

  function openNewFarm() {
    setFeedback(null);
    setFarmEditingExisting(false);
    setFarmCropInput(selectedCrop);
    setFarmIdInput(suggestFarmId(selectedCrop, farms));
    setFarmNameInput('');
    setFarmLocationInput('云南临沧耿马孟定');
    setFarmElevationInput('');
    setFarmEditorOpen(true);
    setPlotEditorOpen(false);
  }

  function openEditFarm(farm: FieldFarm) {
    setFeedback(null);
    setFarmEditingExisting(true);
    setFarmIdInput(farm.id);
    setFarmNameInput(farm.name);
    setFarmCropInput(farm.crop);
    setFarmLocationInput(farm.location);
    setFarmElevationInput(String(farm.elevation));
    setFarmEditorOpen(true);
    setPlotEditorOpen(false);
  }

  async function submitFarm(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const elevation = Number(farmElevationInput);
      const res = await adminPost<{ accepted: boolean; farm: FieldFarm }>('/api/field/admin/farms', adminToken, {
        intent: farmEditingExisting ? 'update' : 'create',
        id: farmIdInput.trim(),
        name: farmNameInput.trim(),
        crop: farmCropInput,
        location: farmLocationInput.trim(),
        elevation,
      });
      setActiveFarmId(res.farm.id);
      setFarmEditorOpen(false);
      const msg = farmEditingExisting
        ? `已更新基地「${res.farm.name}」。`
        : `已新增基地「${res.farm.name}」，接下来可以直接添加地块。`;
      setFeedback({ kind: 'ok', text: msg });
      onChanged(msg, { crop: res.farm.crop, farmId: res.farm.id });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : '保存基地失败。' });
    } finally {
      setSaving(false);
    }
  }

  function openNewPlot(farm: FieldFarm) {
    setFeedback(null);
    setActiveFarmId(farm.id);
    const nextId = nextPlotId(farm);
    setPlotEditingExisting(false);
    setPlotIdInput(nextId);
    setPlotNameInput(`${nextId}区地块`);
    setPlotLocationInput(farm.location);
    setPlotAreaInput('');
    setPlotElevationInput(String(farm.elevation));
    setPlantCount('');
    setPlantUnit('');
    setSoilNote('');
    setMoistureThresholdInput('');
    setRecoveryThresholdInput('');
    setRainHoldInput('');
    setPrimarySensor({});
    setExtraSensors([]);
    setCameraMode('none');
    setCameraName('');
    setCameraSerial('');
    setCameraChannel('1');
    setCameraUrl('');
    setPreviewCamera(false);
    setPlotEditorOpen(true);
    setFarmEditorOpen(false);
  }

  function openEditPlot(farm: FieldFarm, plot: FieldPlot) {
    setFeedback(null);
    setActiveFarmId(farm.id);
    setPlotEditingExisting(true);
    setPlotIdInput(plot.id);
    setPlotNameInput(plot.name);
    setPlotLocationInput(plot.location);
    setPlotAreaInput(String(plot.area));
    setPlotElevationInput(String(plot.elevation));
    setPlantCount(plot.plantCount == null ? '' : String(plot.plantCount));
    setPlantUnit(plot.plantUnit ?? '');
    setSoilNote(plot.soilNote ?? '');
    setMoistureThresholdInput(plot.moistureThreshold !== undefined ? String(plot.moistureThreshold) : '');
    setRecoveryThresholdInput(
      plot.recoveryMoistureThreshold !== undefined ? String(plot.recoveryMoistureThreshold) : '',
    );
    setRainHoldInput(plot.rainHoldMm !== undefined ? String(plot.rainHoldMm) : '');

    setPrimarySensor(plot.sensor ?? {});
    setExtraSensors((plot.additionalSensors ?? []).map(sensor => ({key:crypto.randomUUID(), sensor})));

    const ezviz = plot.camera?.mode === 'ezviz' || Boolean(plot.camera?.deviceSerial);
    if (ezviz) {
      setCameraMode('ezviz');
    } else if (plot.camera?.url) {
      setCameraMode('hls');
    } else {
      setCameraMode('none');
    }
    setCameraName(plot.camera?.name ?? '');
    setCameraSerial(plot.camera?.deviceSerial ?? '');
    setCameraChannel(plot.camera?.channelNo ? String(plot.camera.channelNo) : '1');
    setCameraUrl(ezviz ? '' : plot.camera?.url ?? '');
    setPreviewCamera(false);
    setPlotEditorOpen(true);
    setFarmEditorOpen(false);
  }

  async function submitPlot(event: FormEvent) {
    event.preventDefault();
    if (!selectedFarm) return;
    setSaving(true);
    setFeedback(null);
    try {
      const plot: Record<string, unknown> = {
        id: plotIdInput.trim(),
        name: plotNameInput.trim(),
        location: plotLocationInput.trim(),
        area: Number(plotAreaInput),
        elevation: Number(plotElevationInput),
        plantCount: plantCount === '' ? null : Number(plantCount),
        plantUnit: plantUnit.trim() || null,
        soilNote: soilNote.trim() || null,
      };
      if (moistureThresholdInput.trim() !== '') plot.moistureThreshold = Number(moistureThresholdInput);
      if (recoveryThresholdInput.trim() !== '') plot.recoveryMoistureThreshold = Number(recoveryThresholdInput);
      if (rainHoldInput.trim() !== '') plot.rainHoldMm = Number(rainHoldInput);

      const sensor = normalizeSensor(primarySensor);
      if (Object.keys(sensor).length) plot.sensor = sensor;
      else if (editingPlot?.sensor) plot.sensor = null;
      const additional = extraSensors.map(item => normalizeSensor(item.sensor));
      if (additional.some(item => !item.deviceId)) throw new Error('请填写每支附加探头的设备编号。');
      const boundIds = [sensor, ...additional].map(item => item.deviceId).filter(Boolean);
      if (new Set(boundIds).size !== boundIds.length) throw new Error('同一地块的探头设备编号不能重复。');
      if (additional.length || editingPlot?.additionalSensors?.length) plot.additionalSensors = additional;

      if (cameraMode === 'ezviz') {
        const cam: Record<string, unknown> = {
          mode: 'ezviz',
          deviceSerial: cameraSerial.trim(),
          channelNo: Number(cameraChannel),
        };
        if (cameraName.trim()) cam.name = cameraName.trim();
        plot.camera = cam;
      } else if (cameraMode === 'hls') {
        const cam: Record<string, unknown> = {
          mode: 'hls',
          url: cameraUrl.trim(),
        };
        if (cameraName.trim()) cam.name = cameraName.trim();
        plot.camera = cam;
      }

      const res = await adminPost<{ accepted: boolean; farm: FieldFarm; plot: FieldPlot; created: boolean }>(
        '/api/field/admin/plots',
        adminToken,
        { farmId: selectedFarm.id, intent: plotEditingExisting ? 'update' : 'create', plot },
      );
      setPlotEditorOpen(false);
      const totalArea = effectiveFarmArea(res.farm);
      const msg = res.created
        ? `已新增地块「${res.plot.name}」（${res.plot.area} 亩），基地「${res.farm.name}」总面积已自动汇总为 ${totalArea} 亩。`
        : `已更新地块「${res.plot.name}」，基地「${res.farm.name}」总面积为 ${totalArea} 亩。`;
      setFeedback({ kind: 'ok', text: msg });
      onChanged(msg, { crop: res.farm.crop, farmId: res.farm.id, plotId: res.plot.id });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : '保存地块失败。' });
    } finally {
      setSaving(false);
    }
  }

  async function removePlot(farm: FieldFarm, plot: FieldPlot, allowCancelOpenTasks = false) {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await adminPost<{ accepted: boolean; cancelledOpenTaskCount?: number; farm: FieldFarm }>(
        '/api/field/admin/plots/delete',
        adminToken,
        allowCancelOpenTasks
          ? { farmId: farm.id, plotId: plot.id, allowCancelOpenTasks: true }
          : { farmId: farm.id, plotId: plot.id },
      );
      setConfirmDeletePlotId(null);
      setConfirmForceCancelPlotId(null);
      const cancelSuffix = res.cancelledOpenTaskCount
        ? `，已同步取消 ${res.cancelledOpenTaskCount} 项未结待办并写入系统留档记录`
        : '';
      const msg = `已移除地块「${plot.name}」${cancelSuffix}，基地「${res.farm.name}」当前总面积 ${effectiveFarmArea(res.farm)} 亩。`;
      setFeedback({ kind: 'ok', text: msg });
      onChanged(msg, { crop: res.farm.crop, farmId: res.farm.id });
    } catch (err) {
      const message = err instanceof Error ? err.message : '移除地块失败。';
      if (!allowCancelOpenTasks && message.includes('未结待办任务')) {
        setConfirmForceCancelPlotId(plot.id);
      }
      setFeedback({ kind: 'err', text: message });
    } finally {
      setSaving(false);
    }
  }

  if (!adminToken) {
    return (
      <section className="fm-panel fm-gate">
        <form onSubmit={handleVerify}>
          <h2>
            <Lock size={18} />
            后台配置管理（基地 / 地块 / 设备）
          </h2>
          <p className="fm-note">
            登记基地、地块或设备需要写入口令。解锁仅在本次页面访问期间有效。
          </p>
          <label htmlFor="field-write-key">管理员口令（写入口令）</label>
          <div className="fm-key-field">
            <input
              id="field-write-key"
              name="writeKey"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              placeholder="请输入现场管理/写入口令"
              required
            />
            <button
              type="button"
              className="fm-key-toggle"
              aria-label={showKey ? '隐藏口令' : '显示口令'}
              onClick={() => setShowKey(v => !v)}
            >
              {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          {authError && (
            <p role="alert" className="fm-auth-msg">
              {authError}
            </p>
          )}
          <button type="submit" className="fm-primary" disabled={authBusy}>
            {authBusy ? '正在校验…' : '解锁后台管理'}
          </button>
        </form>
      </section>
    );
  }

  return (
    <fieldset className="fm-admin" disabled={saving}>
      <section className="fm-panel fm-admin-bar">
        <div className="fm-heading">
          <div>
            <h2>
              <Settings2 size={19} />
              基地与设备配置后台
            </h2>
            <p className="fm-note">新增或修改地块后，所属基地总面积自动汇总，各基地独立统计。</p>
          </div>
          <div className="fm-actions">
            <button type="button" className="fm-primary" onClick={openNewFarm}>
              <Plus size={16} />
              新增基地
            </button>
            <button type="button" className="fm-secondary" onClick={() => {
              setPlotEditorOpen(false);
              setFarmEditorOpen(false);
              setConfirmDeletePlotId(null);
              setFeedback(null);
              onLock();
            }}>
              锁定退出
            </button>
          </div>
        </div>
        {feedback && (feedback.kind === 'ok' || (!farmEditorOpen && !plotEditorOpen)) && (
          <p role={feedback.kind === 'ok' ? 'status' : 'alert'} className={feedback.kind === 'ok' ? 'fm-ok-msg' : 'fm-alert'}>
            {feedback.kind === 'ok' && <CheckCircle2 size={15} />}
            {feedback.text}
          </p>
        )}
      </section>

      {farmEditorOpen && (
        <section className="fm-panel fm-form-panel">
          <h3>{farmEditingExisting ? '编辑基地信息' : '新增种植基地'}</h3>
          <form className="fm-form-grid" onSubmit={submitFarm}>
            <label>
              作物类别 *
              <select
                value={farmCropInput}
                onChange={e => {
                  const nextCrop = e.target.value as CropKey;
                  setFarmCropInput(nextCrop);
                  if (!farmEditingExisting) setFarmIdInput(suggestFarmId(nextCrop, farms));
                }}
              >
                {cropOrder.map(c => (
                  <option key={c} value={c}>
                    {cropNames[c]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              基地名称 *
              <input
                type="text"
                value={farmNameInput}
                onChange={e => setFarmNameInput(e.target.value)}
                placeholder="例如：孟定咖啡一基地"
                required
              />
            </label>
            <label>
              基地编号 *
              <input
                type="text"
                value={farmIdInput}
                onChange={e => setFarmIdInput(e.target.value)}
                disabled={farmEditingExisting}
                maxLength={64}
                title="以字母或数字开头，可包含点、下划线和短横线"
                placeholder="已自动建议，可按台账修改"
                required
              />
            </label>
            <label>
              所在地 *
              <input
                type="text"
                value={farmLocationInput}
                onChange={e => setFarmLocationInput(e.target.value)}
                placeholder="云南临沧耿马孟定"
                required
              />
            </label>
            <label>
              平均海拔 (m) *
              <input
                type="number"
                min="-500"
                max="9000"
                step="any"
                value={farmElevationInput}
                placeholder="请输入基地实测海拔"
                onChange={e => setFarmElevationInput(e.target.value)}
                required
              />
            </label>
            {feedback?.kind === 'err' && <p role="alert" className="fm-alert fm-span-2">{feedback.text}</p>}
            <div className="fm-form-actions">
              <button type="submit" className="fm-primary" disabled={saving}>
                {saving ? '保存中…' : '保存基地'}
              </button>
              <button type="button" className="fm-secondary" onClick={() => setFarmEditorOpen(false)}>
                取消
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="fm-panel">
        <div className="fm-heading">
          <h2>{cropNames[selectedCrop]}基地</h2>
          <span className="fm-count">共 {cropFarms.length} 个基地</span>
        </div>
        {cropFarms.length === 0 ? (
          <p className="fm-note">该作物还没有基地，可在上方新增。</p>
        ) : (
          <div className="fm-farm-strip">
            {cropFarms.map(farm => {
              const active = selectedFarm?.id === farm.id;
              return (
                <button
                  key={farm.id}
                  type="button"
                  aria-pressed={active}
                  className={`fm-farm-pill${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setActiveFarmId(farm.id);
                    setPlotEditorOpen(false);
                    setFarmEditorOpen(false);
                    setConfirmDeletePlotId(null);
                    setFeedback(null);
                  }}
                >
                  <span className="fm-farm-pill-crop">{cropNames[farm.crop]}</span>
                  <strong>{farm.name}</strong>
                  <span>
                    {farm.plots.length} 块地 · 总面积 {effectiveFarmArea(farm)} 亩
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedFarm && (
        <section className="fm-panel">
          <div className="fm-heading">
            <div>
              <h2>
                {selectedFarm.name}（{cropNames[selectedFarm.crop]}）
              </h2>
              <p className="fm-note">
                所在地：{selectedFarm.location} · 海拔 {selectedFarm.elevation} m · 基地总面积{' '}
                <b>{effectiveFarmArea(selectedFarm)} 亩</b>（由 {selectedFarm.plots.length} 个地块自动汇总）
              </p>
              <p className="fm-note">已登记种植数量：{registeredPlantingTotals(selectedFarm.plots)}</p>
            </div>
            <div className="fm-actions">
              <button type="button" className="fm-secondary" onClick={() => openEditFarm(selectedFarm)}>
                <Pencil size={15} />
                编辑基地
              </button>
              <button type="button" className="fm-primary" onClick={() => openNewPlot(selectedFarm)}>
                <Plus size={16} />
                新增地块
              </button>
            </div>
          </div>

          {plotEditorOpen && (
            <div className="fm-subform">
              <div className="fm-heading">
                <h3>{plotEditingExisting ? `编辑地块 · ${plotIdInput}` : `向「${selectedFarm.name}」新增地块`}</h3>
              </div>
              <form
                className="fm-form-grid"
                onSubmit={submitPlot}
                onInvalid={event => {
                  const group = event.target instanceof Element ? event.target.closest('details') : null;
                  if (group) group.open = true;
                }}
              >
                <label>
                  地块编号 *
                  <input
                    type="text"
                    value={plotIdInput}
                    onChange={e => setPlotIdInput(e.target.value)}
                    disabled={plotEditingExisting}
                    maxLength={64}
                    title="以字母或数字开头，可包含点、下划线和短横线"
                    placeholder="如 E"
                    required
                  />
                </label>
                <label>
                  地块名称 *
                  <input
                    type="text"
                    value={plotNameInput}
                    onChange={e => setPlotNameInput(e.target.value)}
                    placeholder="如 E区新扩咖啡地"
                    required
                  />
                </label>
                <label>
                  本地块面积 (亩) *
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={plotAreaInput}
                    onChange={e => setPlotAreaInput(e.target.value)}
                    placeholder="例如：45"
                    required
                  />
                </label>
                <label>
                  地块海拔 (m) *
                  <input
                    type="number"
                    step="any"
                    min="-500"
                    max="9000"
                    value={plotElevationInput}
                    onChange={e => setPlotElevationInput(e.target.value)}
                    required
                  />
                </label>
                <label className="fm-span-2">
                  地块位置 *
                  <input
                    type="text"
                    value={plotLocationInput}
                    onChange={e => setPlotLocationInput(e.target.value)}
                    placeholder="例如：孟定南坡东侧"
                    required
                  />
                </label>

                <label>
                  种植数量
                  <input type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1"
                    value={plantCount} onChange={e => setPlantCount(e.target.value)} placeholder="未登记可留空" />
                </label>
                <label>
                  数量单位
                  <input type="text" maxLength={12} value={plantUnit} onChange={e => setPlantUnit(e.target.value)}
                    placeholder="例如：株、棵、丛" />
                </label>
                <label className="fm-span-2">
                  土壤基本情况
                  <input type="text" maxLength={200} value={soilNote} onChange={e => setSoilNote(e.target.value)}
                    placeholder="可填写土质、坡向或土层情况" />
                </label>
                <details className="fm-config-group fm-span-2">
                  <summary>养护阈值（选填）</summary>
                  <div className="fm-form-grid">
                    <p className="fm-note fm-span-2">填写该地块已确认的阈值。尚未确定时可留空，待确认后再启用相应判断。</p>
                    <label>
                      缺水告警含水率 (%)
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={moistureThresholdInput}
                        onChange={e => setMoistureThresholdInput(e.target.value)}
                        placeholder="低于此值自动生成补水任务"
                      />
                    </label>
                    <label>
                      恢复达标含水率 (%)
                      <input
                        type="number"
                        step="0.1"
                        min={moistureThresholdInput || '0'}
                        max="100"
                        value={recoveryThresholdInput}
                        onChange={e => setRecoveryThresholdInput(e.target.value)}
                        placeholder="回升至此值自动生成处理记录"
                      />
                    </label>
                    <label>
                      暂缓浇水预报雨量 (mm/24h)
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={rainHoldInput}
                        onChange={e => setRainHoldInput(e.target.value)}
                        placeholder="达到此雨量暂缓浇水"
                      />
                    </label>
                  </div>
                </details>
                <details className="fm-config-group fm-span-2">
                  <summary><Radio size={15} /> 传感器{primarySensor.deviceId ? ' · ' + primarySensor.deviceId : '（选填）'}</summary>
                  <SensorEditor label="主探头" sensor={primarySensor} onChange={setPrimarySensor} onRemove={() => setPrimarySensor({})}
                    status={editingPlot?.sensorStatuses?.find(s => s.deviceId === primarySensor.deviceId)?.status} />
                  {extraSensors.map((item, index) => <SensorEditor key={item.key} label={`附加探头 ${index + 1}`} required
                    sensor={item.sensor} status={editingPlot?.sensorStatuses?.find(s => s.deviceId === item.sensor.deviceId)?.status}
                    onChange={sensor => setExtraSensors(all => all.map(row => row.key === item.key ? {...row,sensor} : row))}
                    onRemove={() => setExtraSensors(all => all.filter(row => row.key !== item.key))} />)}
                  <button type="button" className="fm-secondary" disabled={extraSensors.length >= 64}
                    onClick={() => setExtraSensors(all => [...all,{key:crypto.randomUUID(), sensor:{}}])}>添加附加探头</button>
                </details>
                <details className="fm-config-group fm-span-2">
                  <summary><Video size={15} /> 主摄像头{cameraMode === 'none' ? '（选填）' : ' · 已填写'}</summary>
                  <div className="fm-form-grid">
                    <label>
                      摄像头接入方式
                      <select
                        value={cameraMode}
                        onChange={e => {
                          setCameraMode(e.target.value as CameraFormMode);
                          setPreviewCamera(false);
                        }}
                      >
                        <option value="none">暂不配置摄像头</option>
                        <option value="ezviz">海康萤石云（设备序列号 + 通道号）</option>
                        <option value="hls">NVR / 流媒体 HTTPS HLS 地址</option>
                      </select>
                    </label>
                    {cameraMode !== 'none' && (
                      <label>
                        镜头名称（选填）
                        <input
                          type="text"
                          value={cameraName}
                          onChange={e => setCameraName(e.target.value)}
                          placeholder="如：E区入口南向枪机"
                        />
                      </label>
                    )}
                    {cameraMode === 'ezviz' && (
                      <>
                        <label>
                          海康设备序列号 *
                          <input
                            type="text"
                            value={cameraSerial}
                            onChange={e => setCameraSerial(e.target.value)}
                            placeholder="机身标签 9 位序列号，如 D12345678"
                          maxLength={50}
                          pattern="[A-Za-z0-9_\-]{1,50}"
                          title="1 至 50 位字母、数字、下划线或短横线"
                            required
                          />
                        </label>
                        <label>
                          通道号 *
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={cameraChannel}
                            onChange={e => setCameraChannel(e.target.value)}
                            required
                          />
                        </label>
                      </>
                    )}
                    {cameraMode === 'ezviz' && (
                      <p className="fm-note fm-span-2">登记后由服务端同步该通道的播放地址。在“实时监控”中查看画面。</p>
                    )}
                    {cameraMode === 'hls' && (
                      <label className="fm-span-2">
                        HTTPS HLS 直播地址 *
                        <input
                          type="url"
                          value={cameraUrl}
                          onChange={e => setCameraUrl(e.target.value)}
                          placeholder="https://.../live.m3u8"
                          pattern="https://.+"
                          required
                        />
                      </label>
                    )}

                    {cameraMode === 'hls' && cameraUrl.trim() && cameraUrl.trim() !== editingPlot?.camera?.url && (
                      <div className="fm-span-2">
                        <button
                          type="button"
                          className="fm-secondary"
                          onClick={() => setPreviewCamera(v => !v)}
                        >
                          <Video size={14} />
                          {previewCamera ? '收起测试画面' : '测试播放画面'}
                        </button>
                        {previewCamera && (
                          <div className="fm-camera-preview">
                            <FieldCamera url={cameraUrl.trim()} plotName={plotNameInput || plotIdInput} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </details>
                {feedback?.kind === 'err' && <p role="alert" className="fm-alert fm-span-2">{feedback.text}</p>}
                <div className="fm-form-actions fm-span-2">
                  <button type="submit" className="fm-primary" disabled={saving}>
                    {saving ? '正在保存…' : plotEditingExisting ? '保存地块修改' : '确认新增地块'}
                  </button>
                  <button type="button" className="fm-secondary" onClick={() => setPlotEditorOpen(false)}>
                    取消
                  </button>
                </div>
              </form>
              {editingPlot && (
                <FieldExtraCameras
                  key={`${selectedFarm.id}/${editingPlot.id}`}
                  farmId={selectedFarm.id}
                  plot={editingPlot}
                  adminToken={adminToken}
                  onChanged={() => onChanged('已更新地块摄像头。', {
                    crop: selectedFarm.crop, farmId: selectedFarm.id, plotId: editingPlot.id,
                  })}
                />
              )}
            </div>
          )}

          {selectedFarm.plots.length === 0 ? (
            <p className="fm-note">该基地暂无地块，点击右上角“新增地块”即可快速建档。</p>
          ) : (
            <div className="fm-admin-plot-list">
              {selectedFarm.plots.map(plot => (
                <div key={plot.id} className="fm-admin-plot-row">
                  <div className="fm-admin-plot-main">
                    <div className="fm-admin-plot-title">
                      <strong>{plot.name}</strong>
                      <span className="fm-code-tag">{plot.id}</span>
                      <span>{plot.area} 亩</span>
                      <span>海拔 {plot.elevation} m</span>
                    </div>
                    <div className="fm-admin-plot-sub">
                      <span>位置：{plot.location}</span>
                      <span>
                        阈值：补水 {withUnit(plot.moistureThreshold, '%')} / 恢复{' '}
                        {withUnit(plot.recoveryMoistureThreshold ?? plot.moistureThreshold, '%')} / 降雨暂缓{' '}
                        {withUnit(plot.rainHoldMm, 'mm')}
                      </span>
                      <span>
                        传感器：{registeredSensors(plot).length === 0 ? '未登记' : registeredSensors(plot).map((sensor,index) =>
                          <span className="fm-sensor-summary" key={sensor.deviceId ?? index}>{sensorSummary(sensor, plot.sensorStatuses?.find(s => s.deviceId === sensor.deviceId)?.status)}</span>)}
                      </span>
                      <span>
                        监控：
                        {plot.camera ? `${plot.camera.name || '主镜头'} · ${cameraStatus(plot.camera)}` : '主镜头未登记'}
                        {plot.additionalCameras?.length ? ` · 附加 ${plot.additionalCameras.length} 路` : ''}
                      </span>
                    </div>
                  </div>
                  <div className="fm-actions">
                    <button type="button" className="fm-secondary" onClick={() => openEditPlot(selectedFarm, plot)}>
                      <Pencil size={14} />
                      编辑地块与设备
                    </button>
                    {confirmDeletePlotId === plot.id ? (
                      <>
                        <span role="status">
                          {confirmForceCancelPlotId === plot.id
                            ? `该地块存在未结待办；确认后将一并取消待办并留档，编号 ${plot.id} 不可复用。`
                            : `退役后保留历史记录，此基地不能再次使用编号 ${plot.id}。`}
                        </span>
                        <button
                          type="button"
                          className="fm-danger-btn"
                          disabled={saving}
                          onClick={() => void removePlot(selectedFarm, plot, confirmForceCancelPlotId === plot.id)}
                        >
                          {saving ? '退役中…' : (confirmForceCancelPlotId === plot.id ? '确认退役并取消待办' : '确认退役')}
                        </button>
                        <button
                          type="button"
                          className="fm-secondary"
                          disabled={saving}
                          onClick={() => {
                            setConfirmDeletePlotId(null);
                            setConfirmForceCancelPlotId(null);
                          }}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="fm-danger-btn"
                        disabled={saving}
                        onClick={() => {
                          setConfirmDeletePlotId(plot.id);
                          setConfirmForceCancelPlotId(null);
                        }}
                      >
                        <Trash2 size={14} />
                        退役地块
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </fieldset>
  );
}
