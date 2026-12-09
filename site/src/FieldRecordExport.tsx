import {useState} from 'react';
import {ArrowDownToLine} from 'lucide-react';
import {cropNames} from './fieldTypes';
import type {FieldFarm} from './fieldTypes';
import type {CropKey} from './model';

export type RecordScope = {farmId:string; farmName:string; plotId:string; plotName:string; plotRetired:boolean};

type Continuation = {cursor:string; batch:number; offset:number; total:number};

function exportCounts(response: Response, continuation:Continuation | null) {
  const count = response.headers.get('X-Export-Count'), total = response.headers.get('X-Total-Count');
  const truncated = response.headers.get('X-Export-Truncated');
  const offset = response.headers.get('X-Export-Offset') ?? '0';
  const next = response.headers.get('X-Export-Next-Cursor');
  if (!/^\d+$/.test(count ?? '') || !/^\d+$/.test(total ?? '') ||
      !Number.isSafeInteger(Number(count)) || !Number.isSafeInteger(Number(total)) ||
      !/^\d+$/.test(offset) || Number(offset) !== (continuation?.offset ?? 0) ||
      (continuation && Number(total) !== continuation.total) || Number(offset)+Number(count) > Number(total) ||
      truncated !== String(Number(offset)+Number(count) < Number(total)) ||
      Boolean(next) !== (truncated === 'true') || (next && Number(count) === 0)) {
    throw new Error('导出服务未返回可核对的记录数，请刷新或检查服务版本。');
  }
  return {count:Number(count), total:Number(total), end:Number(offset)+Number(count), next};
}

export function FieldRecordExport({crop, farms, scopes, scopeError, token, admin, date}: {
  crop:CropKey; farms:FieldFarm[]; scopes:RecordScope[]; scopeError:boolean; token:string; admin:boolean; date:string;
}) {
  const [farmId,setFarm] = useState(''), [plotId,setPlot] = useState('');
  const [busy,setBusy] = useState(false);
  const [continuation,setContinuation] = useState<Continuation | null>(null);
  const [result,setResult] = useState<{text:string; warning:boolean} | null>(null);
  const farmNames = new Map(farms.map(farm => [farm.id,farm.name]));
  const plots = new Map<string,string>();
  const farm = farms.find(f => f.id === farmId);
  for (const p of farm?.plots ?? []) plots.set(p.id,p.name);
  for (const id of farm?.retiredPlotIds ?? []) plots.set(id,id + ' · 已退役');
  for (const scope of scopes) {
    if (!farmNames.has(scope.farmId)) farmNames.set(scope.farmId,scope.farmName);
    if (scope.farmId === farmId) plots.set(scope.plotId,scope.plotName + (scope.plotRetired ? ' · 已退役' : ''));
  }

  async function download() {
    const params = new URLSearchParams({format:'csv',crop});
    if (farmId) params.set('farmId',farmId);
    if (plotId) params.set('plotId',plotId);
    if (continuation) params.set('cursor',continuation.cursor);
    const batch = continuation?.batch ?? 1;
    const range = [cropNames[crop], farmId ? (farmNames.get(farmId) ?? farmId) + '（' + farmId + '）' : '全部基地',
      plotId ? (plots.get(plotId) ?? plotId) + '（' + plotId + '）' : '全部地块'].join(' · ');
    setBusy(true);
    try {
      const base = admin ? '/api/field/admin/records?' : '/api/field/records?';
      const response = await fetch(base + params, {headers:{Authorization:'Bearer ' + token},cache:'no-store',redirect:'error'});
      if (!response.ok) {
        const problem = await response.json().catch(()=>null);
        throw new Error(problem?.error?.message ?? '导出失败，请检查连接或重新解锁。');
      }
      if (!/^text\/csv\b/i.test(response.headers.get('content-type') ?? '')) throw new Error('服务未返回 CSV 文件。');
      const {count,total,end,next} = exportCounts(response,continuation);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      try {
        link.href = url;
        link.download = ['care-records',crop,farmId,plotId,date,next || continuation ? 'part-'+batch : ''].filter(Boolean).join('-') + '.csv';
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url),1000);
      }
      setContinuation(next ? {cursor:next,batch:batch+1,offset:end,total} : null);
      setResult({text:range + '：第 ' + batch + ' 批已导出 ' + count + ' 条，共 ' + total + ' 条。' +
        (next || continuation ? '累计已导出 ' + end + ' 条。' : '') +
        (next ? '本批已截断，续导沿用首批的记录范围，任务与复核状态按各批读取时显示。' : ''),warning:Boolean(next)});
    } catch (error) {
      setResult({text:range + '：' + (error instanceof Error ? error.message : '下载失败，请重试。'),warning:true});
    } finally { setBusy(false); }
  }

  return <div className="fm-subform">
    <div className="fm-form-grid">
      <label>导出基地<select disabled={busy} value={farmId} onChange={e=>{setFarm(e.target.value);setPlot('');setResult(null);setContinuation(null);}}>
        <option value="">全部基地</option>
        {[...farmNames].map(([id,name])=><option key={id} value={id}>{name}（{id}）</option>)}
      </select></label>
      <label>导出地块<select disabled={!farmId || busy} value={plotId} onChange={e=>{setPlot(e.target.value);setResult(null);setContinuation(null);}}>
        <option value="">全部地块</option>
        {[...plots].map(([id,name])=><option key={id} value={id}>{name}（{id}）</option>)}
      </select></label>
    </div>
    {scopeError && <p className="fm-warn">历史地块清单暂未读取，仍可按整个作物或已有档案导出。</p>}
    <button type="button" className="fm-secondary" disabled={busy} onClick={download}>
      <ArrowDownToLine size={15} />{busy ? '正在导出…' : continuation ? '继续下载第 ' + continuation.batch + ' 批' : '导出 CSV (Excel)'}
    </button>
    {result && <p className={result.warning ? 'fm-warn' : 'fm-note'} role={result.warning ? 'alert' : 'status'}>{result.text}</p>}
  </div>;
}
