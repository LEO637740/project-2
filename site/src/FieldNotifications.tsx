import { useEffect, useState } from 'react';
import { copyNoticeSummary, noticeDigest, readNotifications } from './fieldNoticeList';
import { showDate } from './fieldTypes';

function NotificationList({token,admin,farmId,label}: {token:string; admin:boolean; farmId:string|null; label:string}) {
  const [data,setData] = useState<Awaited<ReturnType<typeof readNotifications>> | null>(null);
  const [error,setError] = useState('');
  const [copied,setCopied] = useState<{text:string;manual:boolean} | null>(null);
  const [revision,setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (busy) return;
      busy = true;
      try {
        const next = await readNotifications(token,admin,farmId,controller.signal);
        if (!controller.signal.aborted) { setData(next); setError(''); }
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '读取通知失败。');
      } finally { busy = false; }
    }
    void load();
    const timer = window.setInterval(load,30_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  },[token,admin,farmId,revision]);
  async function copy() {
    if (!data?.notifications.length || error) return;
    const content = noticeDigest(label,data.notifications,new Date());
    try {
      await copyNoticeSummary(content,navigator.clipboard,document);
      setCopied({text:content,manual:false});
    } catch { setCopied({text:content,manual:true}); }
  }
  const currentCopy = copied && !error && data?.notifications.length && copied.text === noticeDigest(label,data.notifications,new Date()) ? copied : null;
  const names = {sending:'发送中', delivered:'接收端已受理', failed:'投递失败',unconfirmed:'回执未确认'};
  const reasons = {http_accepted:'',http_error:'接收端报错',network_error:'连接异常',timeout:'请求超时',
    configuration_error:'地址配置有误',no_receipt:'请与中转方核实'};
  return <>
    {error && <p className="fm-alert" role="alert">{error} <button type="button" onClick={() => setRevision(n=>n+1)}>重试</button></p>}
    {!data && !error && <p role="status">正在读取通知…</p>}
    {data && <>
      <div className="fm-actions">
        <strong>{label} · {data.notifications.length} 项待办及复核</strong>
        <button className="fm-secondary" type="button" disabled={!data.notifications.length || !!error} onClick={copy}>复制转发摘要</button>
      </div>
      {currentCopy && <p role="status">{currentCopy.manual ? '请选中下方摘要复制。' : '摘要已复制，可粘贴到微信群或发给负责人。'}</p>}
      {currentCopy?.manual && <textarea aria-label="待复制摘要" readOnly rows={5} value={currentCopy.text} onFocus={e=>e.currentTarget.select()}/>}
      {data.notifications.length ? <ul className="fm-notice-list">{data.notifications.map(n =>
        <li key={n.id}><strong>{n.type === 'review_pending' ? '结案依据待复核' : '养护待办'} · {n.title}</strong>
          <p>{n.farmName} / {n.plotName} · {showDate(n.occurredAt)}</p><p>{n.summary}</p></li>
      )}</ul> : <p>当前范围暂无待办或冲突复核。</p>}
      {admin && data.deliveries.length > 0 && <details><summary>最近 Webhook 投递回执</summary>
        <ul>{data.deliveries.map(d => <li key={d.taskId+'/'+d.type}>{showDate(d.attemptedAt)} · {d.farmId} · {d.taskId} ·
          {d.type === 'review_pending' ? ' 依据待复核' : ' 新待办'} · {names[d.status]}{d.httpStatus ? '（HTTP '+d.httpStatus+'）' : ''}
          {d.receipt && reasons[d.receipt] && ' · ' + reasons[d.receipt]}</li>)}</ul>
      </details>}
    </>}
  </>;
}

export function FieldNotifications({farm,admin,token}: {farm:{id:string;name:string}|null; admin:boolean; token:string}) {
  const [all,setAll] = useState(!farm);
  const scoped = !all && !!farm;
  return <section className="fm-panel"><h2>待办通知</h2>
    <div className="fm-filter-row">
      <button className="fm-chip" type="button" aria-pressed={scoped} disabled={!farm} onClick={()=>setAll(false)}>当前基地</button>
      <button className="fm-chip" type="button" aria-pressed={!scoped} onClick={()=>setAll(true)}>全部基地</button>
    </div>
    <NotificationList key={scoped ? farm.id : 'all/'} farmId={scoped ? farm.id : null}
      label={scoped ? farm.name : '全部基地'} token={token} admin={admin}/>
  </section>;
}
