import {requireCollectedEvidence,reviewNote} from './review-lifecycle.js';
import { s, id, timestamp, validate } from './schema.js';
import { invariant } from './errors.js';
import { digest, deepFreeze } from './util.js';
import { metricConfigs, getSnapshot, getAssistantAnswer } from './crop-model.js';

export const CROP_KINDS = ['crop_monitor', 'crop_assistant', 'crop_care'];
const cropId = s.enum('coffee', 'tea', 'macadamia');
const scenarioId = s.enum('normal', 'dry', 'rain', 'pest');
const plotId = s.enum('A', 'B', 'C', 'D');
const refs = s.arr(id, { uniqueItems: true });
// Geography stays optional in the wire schema only so saved pre-v3 runs can
// finish/replay their original frozen facts. All newly created contexts have it.
const plot = s.obj({ id: plotId, name: s.str(), location:s.str({maxLength:100}), elevation:s.num({minimum:-500,maximum:9000}), area: s.num(), variety: s.str() }, ['location','elevation']);
export const cropSnapshotSchema = s.obj({
  crop: s.obj({ id: cropId, name: s.str(), baseName: s.str(), location: s.str(), area: s.num(), elevation: s.num(), subtitle: s.str(), icon: s.str(), plots: s.arr(plot, {minItems:4,maxItems:4}) }),
  scenario: scenarioId, treatedPlotIds: s.arr(plotId,{uniqueItems:true}), inspectedPlotIds: s.arr(plotId,{uniqueItems:true}),reviewedPlotIds:s.arr(plotId,{uniqueItems:true}),followUpPlotIds:s.arr(plotId,{uniqueItems:true}),
  plots: s.arr(s.obj({...plot.properties, metrics:s.obj(Object.fromEntries(metricConfigs.map(m=>[m.key,s.num({minimum:m.min,maximum:m.max})]))),
    status:s.enum('normal','dry','pest','rain'),statusLabel:s.str(),recommendation:s.str(),reason:s.str(),needsWater:s.bool(),needsInspection:s.bool(),deviceId:id},['location','elevation']),{minItems:4,maxItems:4}),
  weather:s.obj({temperature:s.num(),humidity:s.num({minimum:0,maximum:100}),rainProbability:s.num({minimum:0,maximum:100}),forecastRain:s.num({minimum:0}),condition:s.str()}),
  alerts:s.arr(s.obj({id,plotId,title:s.str(),detail:s.str(),type:s.enum('water','pest','weather')})),
});
const approvalSchema=s.obj({status:s.enum('submitted'),taskId:id,kind:s.enum('water','inspect'),plotId,generation:s.int(),conclusion:s.enum('watered','clear','follow_up'),submittedBy:id,reviewerId:id,reviewedAt:timestamp,note:s.str(),evidence:s.obj({id,type:s.enum('simulation'),description:s.str(),capturedAt:timestamp,plotId})});
const operationSchema=s.obj({type:s.enum('read','ask','water','inspect','reset'),plotId:s.nullable(plotId),question:s.str({minLength:0,maxLength:1000}),reviewConclusion:s.enum('clear','follow_up'),taskId:id,evidenceId:id,approval:approvalSchema},['reviewConclusion','taskId','evidenceId','approval']);
const sceneSchema=s.obj({revision:s.int(),generation:s.int(),treatedPlotIds:s.arr(plotId,{uniqueItems:true}),inspectedPlotIds:s.arr(plotId,{uniqueItems:true}),reviewedPlotIds:s.arr(plotId,{uniqueItems:true}),followUpPlotIds:s.arr(plotId,{uniqueItems:true})});
const provenance=s.obj({sourceId:id,sourceClass:s.enum('research_partner'),mode:s.enum('simulated')});
const ruleSchema=s.obj({ruleId:id,version:id,title:s.str(),text:s.str(),validUntil:timestamp,provenance});
export const cropContextSchema=s.obj({snapshotId:id,version:s.int({minimum:1}),siteId:id,asOf:timestamp,validUntil:timestamp,executionMode:s.enum('simulation'),
  targetSnapshot:s.obj({targetSnapshotId:id,siteId:id,treeIds:refs}),
  constraints:s.obj({ruleSetId:id}),dataPolicy:s.obj({mode:s.enum('demo'),notices:s.arr(s.str()),substitutions:s.arr(s.str())}),
  modules:s.obj({monitor:cropSnapshotSchema,state:sceneSchema,operation:operationSchema,knowledge:s.obj({rules:s.arr(ruleSchema,{minItems:1})})}),
});
const cropRequestSchema=s.obj({requestId:id,kind:s.enum(...CROP_KINDS),siteId:id,targetSnapshotId:id,inputSnapshot:s.obj({snapshotId:id,version:s.int({minimum:1})}),executionMode:s.enum('simulation','live'),generatorMode:s.enum('demo_rules'),trigger:s.obj({type:s.enum('user'),eventId:id})},['trigger']);
const candidateSchema=s.obj({summary:s.str(),reasons:s.arr(s.obj({text:s.str(),sourceRefs:refs}),{minItems:1}),evidenceRefs:refs,
  proposal:s.obj({snapshot:cropSnapshotSchema,state:sceneSchema,answer:s.str(),operation:operationSchema,reviewRequired:s.enum(true)})});
const check=s.obj({code:id,status:s.enum('pass','fail','not_checked'),message:s.str()});
const strategySchema=s.obj({strategyId:id,revision:s.int({minimum:1}),runId:id,kind:s.enum(...CROP_KINDS),siteId:id,targetSnapshotId:id,inputSnapshot:cropRequestSchema.properties.inputSnapshot,generatedAt:timestamp,expiresAt:timestamp,executionMode:s.enum('simulation'),provenance,ruleVersion:id,modelVersion:s.nullable(id),schemaVersion:s.str(),
  ruleBindings:s.arr(s.obj({ruleId:id,version:id,contentHash:id})),dataPolicy:cropContextSchema.properties.dataPolicy,
  constraintsChecked:s.arr(check,{minItems:1}),...candidateSchema.properties});
const cropResultSchema={anyOf:[s.obj({runId:id,requestId:id,status:s.enum('succeeded'),updatedAt:timestamp,strategy:strategySchema}),
  s.obj({runId:id,requestId:id,status:s.enum('needs_data'),updatedAt:timestamp,missingData:s.arr(s.obj({module:id,field:s.str(),objectId:id,reason:s.str()}),{minItems:1})}),
  s.obj({runId:id,requestId:id,status:s.enum('failed'),updatedAt:timestamp,error:s.obj({code:id,message:s.str(),retryable:s.bool(),details:s.arr(s.str())},['details'])})]};

function sameGeographyGeneration(snapshot, reference) {
  const records=[...reference.crop.plots,...reference.plots];
  const present=records.every(plot=>Object.hasOwn(plot,'location')&&Object.hasOwn(plot,'elevation'));
  const legacy=records.every(plot=>!Object.hasOwn(plot,'location')&&!Object.hasOwn(plot,'elevation'));
  invariant(present||legacy,'PLOT_GEOGRAPHY_INCOMPLETE','地块位置与海拔档案不完整',422);
  if(present)return snapshot;
  // Do not retroactively insert new geography into a historical run's facts.
  const projected=structuredClone(snapshot);
  for(const plot of [...projected.crop.plots,...projected.plots]){delete plot.location;delete plot.elevation;}
  return projected;
}

export function applyCropOperation(context) {
  const {monitor,state,operation}=context.modules;
  const next=structuredClone(state);
  if(operation.type==='reset'){next.treatedPlotIds=[];next.inspectedPlotIds=[];next.reviewedPlotIds=[];next.followUpPlotIds=[];next.generation++;next.revision++;}
  if(operation.type==='water'||operation.type==='inspect') {
    const approval=operation.approval;
    invariant(approval,'WORKFLOW_REQUIRED','必须先完成任务反馈及复核再更新模拟观测',409);
    requireCollectedEvidence(approval,{statuses:['submitted']});reviewNote(approval.note);
    invariant(approval.taskId===operation.taskId&&approval.evidence.id===operation.evidenceId&&approval.evidence.plotId===operation.plotId&&approval.plotId===operation.plotId&&approval.kind===operation.type&&approval.generation===state.generation,'REVIEW_SCOPE_MISMATCH','复核证据与任务地块或场景不一致',409);
    invariant(approval.reviewerId==='demo-reviewer-zhou'&&['demo-operator-lin','demo-operator-chen'].includes(approval.submittedBy)&&approval.reviewerId!==approval.submittedBy,'INVALID_REVIEWER','复核人员与执行人员无效',422);
    invariant(Date.parse(approval.evidence.capturedAt)<=Date.parse(approval.reviewedAt)&&Date.parse(approval.reviewedAt)<=Date.parse(context.asOf),'INVALID_REVIEW_TIME','证据、复核与快照时间顺序无效',422);
    invariant(operation.type==='water'?approval.conclusion==='watered':approval.conclusion===operation.reviewConclusion,'INVALID_CONCLUSION','审核结论与执行动作不一致',422);
    const target=monitor.plots.find(p=>p.id===operation.plotId);
    invariant(target,'PLOT_NOT_FOUND','地块不存在',404);
    invariant(operation.type==='water'?target.needsWater:(target.needsInspection||monitor.followUpPlotIds.includes(target.id)||monitor.inspectedPlotIds.includes(target.id)&&!monitor.reviewedPlotIds.includes(target.id)),'ACTION_NOT_NEEDED','该地块当前没有这项待办，请刷新数据',409);
    const key=operation.type==='water'?'treatedPlotIds':'inspectedPlotIds';
    next[key]=[...new Set([...next[key],target.id])];
    if(operation.type==='inspect'&&operation.reviewConclusion){next.reviewedPlotIds=[...new Set([...next.reviewedPlotIds,target.id])];next.followUpPlotIds=next.followUpPlotIds.filter(id=>id!==target.id);if(operation.reviewConclusion==='follow_up')next.followUpPlotIds.push(target.id);}
    next.revision++;
  }
  return {state:next,snapshot:sameGeographyGeneration(getSnapshot(monitor.crop.id,monitor.scenario,next.treatedPlotIds,next.inspectedPlotIds,next.reviewedPlotIds,next.followUpPlotIds),monitor)};
}
function evidenceIndex(context){
  const index=new Map();
  for(const p of context.modules.monitor.plots)index.set(`sensor-${p.id}`,{sourceId:`sensor-${p.id}`,expiresAt:context.validUntil,provenance:{sourceId:'crop-demo-sensors',sourceClass:'research_partner',mode:'simulated'}});
  const approval=context.modules.operation.approval;
  if(approval)index.set(approval.evidence.id,{...approval.evidence,expiresAt:context.validUntil,provenance:{sourceId:approval.taskId,sourceClass:'research_partner',mode:'simulated'}});
  index.set('weather-demo',{sourceId:'weather-demo',expiresAt:context.validUntil,provenance:{sourceId:'crop-demo-weather',sourceClass:'research_partner',mode:'simulated'}});
  for(const r of context.modules.knowledge.rules)index.set(r.ruleId,{...r,expiresAt:r.validUntil});
  return index;
}
function cropAnswer(operation,snapshot) {
    const question=operation.type==='ask'?operation.question:'有哪些异常？';
    return operation.type==='water'?`${operation.plotId} 区模拟浇水已记录，含水率更新为 ${snapshot.plots.find(p=>p.id===operation.plotId).metrics.moisture}%。`
      :operation.type==='inspect'?(operation.reviewConclusion?`${operation.plotId} 区模拟巡检反馈已审核，本次任务已闭环。${operation.reviewConclusion==='follow_up'?'保留异常关注，后续继续跟进。':'模拟结论为未见异常，继续日常观察。'}不代表真实病害诊断。`:`${operation.plotId} 区巡查已记录，疑似叶片异常仍待复核，尚未形成病虫害诊断。`)
      :operation.type==='reset'?'当前场景已恢复初始模拟读数，历史处理记录保留。'
      :getAssistantAnswer(question,snapshot,operation.plotId??undefined);
}
export class CropRuleGenerator {
  mode='demo_rules'; modelVersion=null;
  async generate({context}) {
    const operation=context.modules.operation;
    const {snapshot,state}=applyCropOperation(context);
    const answer=cropAnswer(operation,snapshot);
    const sourceRefs=[...evidenceIndex(context).keys()];
    return {summary:answer,reasons:[{text:'依据冻结的多作物模拟监测快照与演示规则生成；数据与阈值仅供演示。',sourceRefs}],evidenceRefs:sourceRefs,proposal:{snapshot,state,answer,operation,reviewRequired:true}};
  }
}
function checkContext(request,context,now){
  validate(cropContextSchema,context,'INVALID_CONTEXT');
  invariant(context.snapshotId===request.inputSnapshot.snapshotId&&context.version===request.inputSnapshot.version,'SNAPSHOT_MISMATCH','输入快照与请求不一致',409);
  invariant(context.siteId===request.siteId&&context.targetSnapshot.siteId===request.siteId&&context.targetSnapshot.targetSnapshotId===request.targetSnapshotId,'SITE_MISMATCH','会话园区与目标快照不一致',403);
  invariant(context.targetSnapshot.treeIds.join(',')==='A,B,C,D','TARGET_SNAPSHOT_MISMATCH','多作物监测目标必须是四个固定地块',422);
  const m=context.modules;
  invariant(digest(m.monitor)===digest(sameGeographyGeneration(getSnapshot(m.monitor.crop.id,m.monitor.scenario,m.state.treatedPlotIds,m.state.inspectedPlotIds,m.state.reviewedPlotIds,m.state.followUpPlotIds),m.monitor)),'OBSERVATION_MISMATCH','模拟读数与场景状态不一致',422);
  const expectedKind=m.operation.type==='ask'?'crop_assistant':['read'].includes(m.operation.type)?'crop_monitor':'crop_care';
  invariant(request.kind===expectedKind,'OPERATION_MISMATCH','任务类型与操作不一致',422);
  const missing=[];
  if(Date.parse(context.asOf)>+now+1000||Date.parse(context.validUntil)<=+now||m.knowledge.rules.some(r=>Date.parse(r.validUntil)<=+now))missing.push({module:'monitor',field:'validUntil',objectId:context.snapshotId,reason:'监测快照已过期，请刷新后重试'});
  return {context:deepFreeze(structuredClone(context)),missing};
}
function checkCandidate(kind,candidate,context,now){
  validate(candidateSchema,candidate,'INVALID_CANDIDATE');
  const expected=applyCropOperation(context), index=evidenceIndex(context);
  invariant(digest(candidate.proposal.snapshot)===digest(expected.snapshot)&&digest(candidate.proposal.state)===digest(expected.state),'CANDIDATE_REJECTED','候选结果改变了模拟观测或越过操作约束',422);
  invariant(digest(candidate.proposal.operation)===digest(context.modules.operation),'CANDIDATE_REJECTED','候选操作与冻结请求不一致',422);
  const answer=cropAnswer(context.modules.operation,expected.snapshot);
  invariant(candidate.proposal.answer===answer&&candidate.summary===answer,'CANDIDATE_REJECTED','演示结论与已核验的数据规则不一致',422);
  invariant(candidate.evidenceRefs.length>0&&candidate.evidenceRefs.every(ref=>index.has(ref))&&candidate.reasons.every(r=>r.sourceRefs.length>0&&r.sourceRefs.every(ref=>candidate.evidenceRefs.includes(ref))),'CANDIDATE_REJECTED','候选引用了未知证据',422);
  invariant(Date.parse(context.validUntil)>+now,'CANDIDATE_REJECTED','结果依据已过期',422);
  return [{code:'crop-observation-fidelity',status:'pass',message:'指标与冻结模拟快照一致'},
    {code:'crop-action-preconditions',status:'pass',message:context.modules.operation.approval?'任务状态、反馈证据与复核人员通过校验':'地块、降雨与待办状态通过校验'},
    {code:'crop-evidence-closure',status:'pass',message:'结论引用均来自当前输入证据'},
    {code:'crop-simulation-only',status:'pass',message:'仅更新模拟状态，未控制真实设备'}];
}
export const cropCapabilityProfile={requestSchema:cropRequestSchema,resultSchema:cropResultSchema,checkContext,checkCandidate,evidenceIndex,
  catalog:CROP_KINDS.map(kind=>({kind,modules:['monitor','knowledge']})),ruleGenerator:()=>new CropRuleGenerator(),routes:()=>[],
  strategyExpiry:(_kind,_candidate,context)=>Math.min(Date.parse(context.validUntil),...context.modules.knowledge.rules.map(r=>Date.parse(r.validUntil))),schemaVersion:'crop-harness-v3'};

export function makeCropContext({sessionKey,crop,scenario,state,operation,now}) {
  state={generation:0,reviewedPlotIds:[],followUpPlotIds:[],...state};
  const siteId=`crop-${sessionKey}-${crop}`,asOf=now.toISOString(),validUntil=new Date(+now+15*60000).toISOString();
  const context={snapshotId:'pending',version:1,siteId,asOf,validUntil,executionMode:'simulation',
    // treeIds is the existing Harness target storage field; members here are plot IDs, not rubber trees.
    targetSnapshot:{targetSnapshotId:`target-${siteId}`,siteId,treeIds:['A','B','C','D']},constraints:{ruleSetId:'crop-demo-rules-v2'},
    dataPolicy:{mode:'demo',notices:['全部监测、天气及养护阈值为模拟；没有真实传感器、摄像头或设备执行。'],substitutions:[]},
    modules:{monitor:getSnapshot(crop,scenario,state.treatedPlotIds,state.inspectedPlotIds,state.reviewedPlotIds,state.followUpPlotIds),state:structuredClone(state),operation,
      knowledge:{rules:[{ruleId:'crop-demo-care-v2',version:'2',title:'多作物模拟养护规则',text:'以模拟土壤含水率与作物演示阈值判断补水；预报降雨达到10mm暂缓浇水；现场反馈先提交证据再复核；只有审核通过才更新模拟观测；巡检可闭环或保留待跟进，不宣称真实病害消除。',validUntil,provenance:{sourceId:'crop-demo-rules',sourceClass:'research_partner',mode:'simulated'}}]}}};
  context.snapshotId=`crop-input-${digest(context).slice(0,32)}`;
  return validate(cropContextSchema,context,'INVALID_CONTEXT');
}
