import { useState } from 'react';
import type { FormEvent } from 'react';
import { createCareWriter } from './fieldCareWrite';
import type { FieldFarm, FieldTask, FieldTaskHistory } from './fieldTypes';
import { pestLabels, recordModeLabels, showDate, taskKindLabels, taskStatusLabels } from './fieldTypes';

type CareTarget = {farmId: string; plotId: string};
type WriterProps = {token: string; onChanged: () => void};

export function ManualRecordForm({farms, target, task, token, onChanged, onCancel}: WriterProps & {
  farms: FieldFarm[]; target: CareTarget | null; task?: FieldTask; onCancel: () => void;
}) {
  const [writer] = useState(createCareWriter);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const activePlots = farms.flatMap(f => f.plots.map(p => ({id:f.id + '/' + p.id, name:f.name + ' · ' + p.name})));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writer.busy) return;
    const values = new FormData(event.currentTarget);
    const [farmId,plotId] = task ? [task.farmId,task.plotId] : String(values.get('plot')).split('/');
    const payload = {farmId,plotId,kind:task?.kind ?? values.get('kind'),
      summary:String(values.get('summary') ?? '').trim(), operator:String(values.get('operator') ?? '').trim() || undefined,
      taskId:task?.id};
    setBusy(true);
    setError('');
    try {
      if (await writer.submit('records',token,payload)) onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交未确认，可重试。');
    } finally { setBusy(false); }
  }
  return <form className="fm-subform fm-form-grid" onSubmit={submit}>
    {task ? <p className="fm-span-2">关联任务 · {task.title}（{taskStatusLabels[task.status]}）</p> : <>
      <label>基地 / 地块<select name="plot" required defaultValue={target ? target.farmId + '/' + target.plotId : activePlots[0]?.id}>
        {activePlots.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>记录类型<select name="kind" defaultValue="inspect">{Object.entries(taskKindLabels).map(([key,label]) =>
        <option key={key} value={key}>{label}</option>)}</select></label>
    </>}
    <label>操作人<input name="operator" maxLength={200} autoComplete="name" /></label>
    <label>处理结果<input name="summary" maxLength={2000} required /></label>
    {error && <p role="alert" className="fm-alert fm-span-2">{error}</p>}
    <div className="fm-form-actions fm-span-2"><button type="submit" className="fm-primary" disabled={busy}>
      {busy ? '提交中…' : '保存处理记录'}</button>
      <button type="button" className="fm-secondary" disabled={busy} onClick={onCancel}>取消</button></div>
  </form>;
}

function observation(field: string, value: unknown) {
  if (value === null || value === undefined) return '未留存';
  if (field === 'moisture' && typeof value === 'number') return value + '%';
  const report = typeof value === 'object' ? value as {status?:string; finding?:string} : null;
  const status = report?.status ?? value;
  if (field === 'pest' && typeof status === 'string' && Object.hasOwn(pestLabels,status)) {
    return [pestLabels[status as keyof typeof pestLabels], report?.finding].filter(Boolean).join(' · ');
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function CareHistoryContent({data,admin,token,onChanged}: WriterProps & {data:FieldTaskHistory;admin:boolean}) {
  const {task,records,reviewEvents} = data;
  const [addRecord,setAddRecord] = useState(false);
  const [reviewThrough,setReviewThrough] = useState<number | null>(null);
  const [busy,setBusy] = useState(false);
  const [feedback,setFeedback] = useState('');
  const pending = reviewEvents.filter(event => !event.reviewedAt);
  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !admin || !task || reviewThrough === null) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setFeedback('');
    try {
      const response = await fetch('/api/field/tasks/review', {method:'POST',redirect:'error',cache:'no-store',
        headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
        body:JSON.stringify({taskId:task.id,throughId:reviewThrough,operator:String(values.get('operator')).trim(),
          note:String(values.get('note')).trim()})});
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.accepted) throw new Error(body?.error?.message || '复核未确认，请重试。');
      setReviewThrough(null);
      setFeedback('已保存复核意见。');
      onChanged();
    } catch (err) { setFeedback(err instanceof Error ? err.message : '复核提交失败。'); }
    finally { setBusy(false); }
  }
  return <div className="fm-care-history">
    {task && <>
      <strong>{task.title} · {taskStatusLabels[task.status]}</strong>
      <p>{task.farmName ?? task.farmId} · {task.plotName ?? task.plotId} · {showDate(task.triggeredAt)}</p>
      <p>建单依据 · {task.reason}{task.triggerMetric && task.triggerValue != null && ' · ' + observation(task.triggerMetric,task.triggerValue)}
        {task.triggerSource && ' · 来源 ' + task.triggerSource}</p>
      {task.manualCloseOnly && <p>结案方式 · 人工复核</p>}
      {task.recoveryHint && <p>{task.recoveryHint}</p>}
    </>}
    {!records.length && <p>该任务暂无关联处理记录。</p>}
    {records.map(record => {
      const {source,value,threshold,finding} = record.detail;
      return <div key={record.id} className="fm-care-entry">
        <b>{recordModeLabels[record.mode]} · {showDate(record.recordedAt)}</b>
        <p>{record.summary}</p>
        {record.mode === 'auto_recovery' && <p>结案依据 · {value != null ? observation('moisture',value) : String(finding ?? record.summary)}
          {typeof threshold === 'number' && ' · 恢复阈值 ' + threshold + '%'}{source && typeof source === 'string' ? ' · 来源 ' + source : ''}</p>}
        {record.reviewStatus && <b className="fm-warn">{record.reviewStatus === 'pending' ? '依据存在读数冲突，待人工复核' : '冲突依据已人工复核'}</b>}
        {reviewEvents.filter(event => event.recordId === record.id).map(event =>
          <div className="fm-care-evidence" key={event.id}>
            <p>{event.reason} · {event.originalValue != null && '同源原值 ' + observation(event.field,event.originalValue) + '，补报值 '}{observation(event.field,event.value)} · 来源 {event.source}</p>
            <p>采样 {showDate(event.sampledAt)} · 补证登记 {showDate(event.reportedAt)}</p>
            {event.reviewedAt && <p>复核 {showDate(event.reviewedAt)} · {event.operator} · {event.note}</p>}
          </div>)}
      </div>;
    })}
    {admin && task && pending.length > 0 && (reviewThrough === null ?
      <button className="fm-secondary" type="button" onClick={() => setReviewThrough(pending.reduce((latest,e) => Math.max(latest,e.id), 0))}>复核冲突依据</button>
      : <form className="fm-form-grid fm-subform" onSubmit={review}>
        {pending.some(e => e.id > reviewThrough) && <p className="fm-span-2">已收到新补证，将留待下一次复核。</p>}
        <label>复核人<input name="operator" required maxLength={200} autoComplete="name" /></label>
        <label>核实结果<input name="note" required maxLength={2000} placeholder="填写核对的证据和结论" /></label>
        <div className="fm-form-actions"><button type="submit" className="fm-primary" disabled={busy}>确认复核</button>
          <button className="fm-secondary" type="button" disabled={busy} onClick={() => setReviewThrough(null)}>取消</button></div>
      </form>)}
    {admin && task && !task.plotRetired && (addRecord
      ? <ManualRecordForm farms={[]} target={null} task={task} token={token} onCancel={() => setAddRecord(false)}
          onChanged={() => {setAddRecord(false);setFeedback('已补充关联处理记录。');onChanged();}}/>
      : <button className="fm-secondary" type="button" onClick={() => setAddRecord(true)}>补充关联处理记录</button>)}
    {feedback && <p role="status">{feedback}</p>}
  </div>;
}
