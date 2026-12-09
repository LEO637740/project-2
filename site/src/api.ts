import type { CropKey, ScenarioKey, MetricKey, MonitorSnapshot } from './model';
import type {CropTask,CropAssignee} from './CropTaskBoard';

export type TodayGroup='pending'|'active'|'review'|'followUp';
export type TodayItem={id:string;groups:TodayGroup[];priority:'high'|'medium'|'info';title:string;conclusion:string;reason:string;sourceRefs:string[];plotId?:string;taskId?:string;action:{type:'task'|'create_task'|'plot'|'video'|'monitor';label:string;plotId?:string;taskId?:string;kind?:'water'|'inspect'}};
export type TodayBrief={generatedAt:string;counts:{pending:number;active:number;review:number;followUp:number};items:TodayItem[]};
export type PlotDetail={plotId:string;cameraId:number;deviceId:string;taskIds:string[];activeTaskIds:string[];latestTaskId?:string;latestActivity?:Activity;sourceRefs:string[]};

export type Activity = {id:string;crop:CropKey;plot:string;scenario:ScenarioKey;action:string;at:string;kind:'water'|'inspect'|'reset';runId?:string};
export type HarnessResult = {
  runId:string; status:string; generatorMode:string; engine:string; dataMode:string;
  snapshotId:string; contentHash:string; stages:string[];
  checks:{code:string;status:string;message:string}[]; generatedAt:string; modelCalled:boolean;
};
export type SnapshotResponse = {
  snapshot:MonitorSnapshot;
  series:Record<string,Record<MetricKey,Record<'24h'|'7d',{label:string;value:number}[]>>>;
  activities:Activity[]; revision:number; harness:HarnessResult;
  tasks:CropTask[]; assignees:CropAssignee[]; today:TodayBrief; plotDetails:Record<string,PlotDetail>; task?:CropTask;
};
export type RunSummary = {runId:string;kind:string;status:string;createdAt:string;summary:string;generatorMode:string};
export type RunDetail = {run:{runId:string;status:string;createdAt:string;request:unknown;result:unknown};events:{seq:number;stage:string;at:string;data:unknown}[]};
const sessionKey='qinghe-harness-session-v1';
let session:string|undefined;
function sessionToken(){
  if(session)return session;
  try { const saved=localStorage.getItem(sessionKey); if(saved&&/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(saved))session=saved; } catch {}
  if(!session){ session=crypto.randomUUID(); try{localStorage.setItem(sessionKey,session);}catch{} }
  return session;
}
export class CropApiError extends Error { constructor(message:string,public status:number,public code:string){super(message);} }
export async function cropApi<T>(path:string,body?:unknown,signal?:AbortSignal,retry=1):Promise<T>{
  const controller=new AbortController();
  const abort=()=>controller.abort();
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)controller.abort();
  const timeout=setTimeout(abort,25000);
  try{
    const response=await fetch(`/api/crops${path}`,{
      method:body===undefined?'GET':'POST',cache:'no-store',signal:controller.signal,
      headers:{'X-Crop-Session':sessionToken(),...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
    const data=await response.json().catch(()=>null);
    if(response.status===409&&data?.error?.code==='SESSION_CONFLICT'&&retry>0&&!signal?.aborted)return cropApi<T>(path,body,signal,retry-1);
    if(!response.ok)throw new CropApiError(data?.error?.message||data?.message||'后台暂时无法完成请求，请重试。',response.status,data?.error?.code||'REQUEST_FAILED');
    if(!data)throw new CropApiError('未收到有效的后台数据，请检查服务连接。',502,'INVALID_RESPONSE');
    return data as T;
  }catch(error){
    if(error instanceof CropApiError||signal?.aborted)throw error;
    throw new CropApiError('连接后台失败，请检查网络后重试。',0,'CONNECTION_FAILED');
  }finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
}
