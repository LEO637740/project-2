import { useState } from 'react';
import type { FormEvent } from 'react';
import { FieldCamera } from './FieldCamera';
import { cameraStatus, showDate } from './fieldTypes';
import type { FieldPlot, PlotCamera } from './fieldTypes';

export function PlotCameraViewer({ plot }: { plot: FieldPlot }) {
  const cameras = [
    ...(plot.camera && !plot.camera.disabled ? [{ ...plot.camera, id: '', label: plot.camera.name || '主监控点' }] : []),
    ...(plot.additionalCameras ?? []).filter(camera => !camera.disabled).map(camera => ({ ...camera, label: camera.name || camera.id })),
  ];
  const [selectedId, setSelectedId] = useState('');
  const selected = cameras.find(camera => camera.id === selectedId) ?? cameras[0];
  const status = selected && cameraStatus(selected);
  return (
    <>
      {cameras.length > 0 && <label className="fm-camera-select">
        监控点（{cameras.length} 路）
        <select value={selected.id} onChange={e => setSelectedId(e.target.value)}>
          {cameras.map(camera => <option key={camera.id} value={camera.id}>{camera.label}</option>)}
        </select>
      </label>}
      {status === '即将到期' && <p role="status">播放授权即将到期 · {showDate(selected.expiresAt)}</p>}
      {status === '已过期' ? <p role="status">播放授权已过期 · {showDate(selected.expiresAt)}，等待网关续签。</p>
        : selected?.deviceSerial && !selected.url
        ? <p role="status">已登记 {selected.label}，通道 {selected.channelNo}，等待授权播放地址同步。</p>
        : <FieldCamera url={selected?.url} plotName={selected ? plot.name + ' · ' + selected.label : plot.name} />}
    </>
  );
}

type ExtraCameraProps = {
  farmId: string;
  plot: FieldPlot;
  adminToken: string;
  onChanged: () => void;
};

function CameraControls({camera, cameraId, farmId, plot, adminToken, onChanged, preview, onPreview}: ExtraCameraProps & {
  camera: PlotCamera; cameraId?: string; preview: boolean; onPreview: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const status = cameraStatus(camera);
  const canPreview = Boolean(camera.url && (status === '正常' || status === '即将到期'));
  const name = camera.name || cameraId || '主镜头';
  const action = camera.disabled ? '启用' : '停用';

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/field/admin/cameras', {method:'POST', redirect:'error',
        headers:{Authorization:'Bearer ' + adminToken, 'Content-Type':'application/json'},
        body:JSON.stringify({farmId,plotId:plot.id,cameraId,intent:camera.disabled ? 'enable' : 'disable'})});
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error?.message || '更改镜头状态失败。');
      }
      setConfirm(false);
      if (preview) onPreview();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更改镜头状态失败。');
    } finally { setBusy(false); }
  }

  return <li className="fm-camera-row">
    <strong>{name} · {status}</strong>
    <span>{cameraId ? '附加镜头 ' + cameraId : '主镜头'} · {camera.deviceSerial
      ? `${camera.deviceSerial} / 通道 ${camera.channelNo}` : 'HTTPS 播放地址'} · 绑定版本 {camera.bindingVersion ?? 1}</span>
    <span>授权到期 · {camera.expiresAt ? showDate(camera.expiresAt) : '未提供'}　末次同步 · {camera.updatedAt ? showDate(camera.updatedAt) : '暂无上报'}</span>
    <div className="fm-form-actions">
      {canPreview && <button type="button" className="fm-secondary" onClick={onPreview}>{preview ? '收起试播' : '试播镜头'}</button>}
      {confirm ? <>
        <button type="button" className="fm-secondary" disabled={busy} onClick={() => void toggle()}>确认{action}「{name}」</button>
        <button type="button" className="fm-secondary" disabled={busy} onClick={() => setConfirm(false)}>取消</button>
      </> : <button type="button" className="fm-secondary" onClick={() => setConfirm(true)}>{action}镜头</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {preview && canPreview && <FieldCamera url={camera.url} plotName={plot.name + ' · ' + name} />}
  </li>;
}

export function FieldExtraCameras({ farmId, plot, adminToken, onChanged }: ExtraCameraProps) {
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const cameras = plot.additionalCameras ?? [];
  const editing = cameras.find(item => item.id === selected);
  const registered = [...(plot.camera ? [{id:'',camera:plot.camera}] : []),
    ...cameras.map(camera => ({id:camera.id,camera}))];
  return (
    <section className="fm-panel fm-form-panel">
      <h3>{plot.name} · 镜头台账（{registered.length} 路）</h3>
      {registered.length > 0 && <ul className="fm-camera-register">{registered.map(({id,camera}) =>
        <CameraControls key={id + '/' + (camera.bindingVersion ?? 1)} camera={camera} cameraId={id || undefined}
          farmId={farmId} plot={plot} adminToken={adminToken} onChanged={onChanged}
          preview={preview === id} onPreview={() => setPreview(preview === id ? null : id)} />)}</ul>}
      <label className="fm-camera-select">选择监控点
        <select value={editing?.id ?? ''} onChange={e => setSelected(e.target.value)}>
          <option value="">新增监控点</option>
          {cameras.map(camera => <option key={camera.id} value={camera.id}>{camera.name || camera.id}{camera.disabled ? '（已停用）' : ''}</option>)}
        </select>
      </label>
      <CameraForm key={farmId + '/' + plot.id + '/' + (editing?.id ?? '')}
        camera={editing} farmId={farmId} plotId={plot.id} adminToken={adminToken} onChanged={onChanged} />
    </section>
  );
}

function CameraForm({ camera, farmId, plotId, adminToken, onChanged }: {
  camera?: PlotCamera & { id: string };
  farmId: string;
  plotId: string;
  adminToken: string;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<'hls' | 'ezviz'>(camera?.mode ?? 'hls');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function saveChange(cameraId: string, change: Record<string, unknown>, success: string) {
    if (busy || !adminToken) return false;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/field/admin/cameras', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({ farmId, plotId, cameraId, ...change }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || '监控点操作失败。');
      setMessage(success);
      setConfirmDelete(false);
      onChanged();
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '请求失败，请重试。');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !adminToken) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const field = (name: string) => String(values.get(name) ?? '').trim();
    const cameraId = camera?.id ?? field('cameraId');
    const details = mode === 'ezviz'
      ? { deviceSerial: field('serial'), channelNo: Number(field('channel')) }
      : { url: field('address') };
    const saved = await saveChange(cameraId, {
      intent: camera ? 'update' : 'create', camera: { mode, name: field('name'), ...details },
    }, '已保存监控点 ' + cameraId + '。');
    if (saved && !camera) {
      form.reset();
      setMode('hls');
    }
  }

  return <form className="fm-form-grid" onSubmit={submit}>
    <label>监控点编号<input name="cameraId" defaultValue={camera?.id} readOnly={!!camera}
      required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}" title="字母或数字开头，可含短横线、下划线和点" /></label>
    <label>监控点名称<input name="name" defaultValue={camera?.name} required /></label>
    <label>取流方式<select value={mode} onChange={e => setMode(e.target.value === 'ezviz' ? 'ezviz' : 'hls')}>
      <option value="hls">HTTPS 播放地址</option><option value="ezviz">海康萤石通道</option>
    </select></label>
    {mode === 'ezviz' ? <>
      <label>设备序列号<input name="serial" defaultValue={camera?.deviceSerial} maxLength={50}
        pattern="[A-Za-z0-9_\-]{1,50}" required /></label>
      <label>通道号<input name="channel" type="number" min="1" step="1" defaultValue={camera?.channelNo ?? 1} required /></label>
    </> : <label>HTTPS 播放地址<input type="url" name="address" defaultValue={camera?.mode === 'ezviz' ? '' : camera?.url}
      placeholder="https://…" pattern="https://.+" required /></label>}
    <div className="fm-form-actions fm-span-2">
      <button type="submit" className="fm-primary" disabled={busy || !adminToken}>{busy ? '保存中…' : '保存监控点'}</button>
      {camera && !confirmDelete && <button type="button" className="fm-danger-btn" disabled={busy} onClick={() => setConfirmDelete(true)}>移除镜头</button>}
      {camera && confirmDelete && <>
        <span>移除后需重新登记该镜头。</span>
        <button type="button" className="fm-secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</button>
        <button type="button" className="fm-danger-btn" disabled={busy} onClick={() =>
          void saveChange(camera.id, { intent: 'delete' }, `已移除镜头「${camera.name || camera.id}」。`)}>确认移除「{camera.name || camera.id}」</button>
      </>}
      {message && <span role="status">{message}</span>}
    </div>
  </form>;
}
