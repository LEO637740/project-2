import {cropAssignees,migrateCropWorkflowState,normalizeCropScene,applyCropTaskAction,cancelCropTasks} from './crop-tasks.js';
import {cropWorkspaceBrief} from './crop-brief.js';
import { HarnessRuntime } from './runtime.js';
import { cropCapabilityProfile, CropRuleGenerator, makeCropContext } from './crop-profile.js';
import { cropConfigs, metricConfigs, getSeries } from './crop-model.js';
import { validate, s, id } from './schema.js';
import { invariant } from './errors.js';
import { digest } from './util.js';

const cropId=s.enum('coffee','tea','macadamia'),scenarioId=s.enum('normal','dry','rain','pest'),plotId=s.enum('A','B','C','D');
const selection={crop:cropId,scenario:scenarioId};
const requestId=s.str({pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$',maxLength:128});
export function createCropState(){return {version:1,scenes:{},activities:[],requests:{},tasks:[]};}
export function createCropRuntime(store,clock=()=>new Date()){
  return new HarnessRuntime({store,clock,capabilityProfile:cropCapabilityProfile,generator:new CropRuleGenerator(),
    contextProvider:{mode:'demo',async getContext({snapshotId,version}){const context=store.getContext(snapshotId,version);invariant(context,'CONTEXT_NOT_FOUND','输入快照不存在',404);return context;}}});
}
export class CropService {
  constructor({store,runtime,state=createCropState(),sessionKey,clock=()=>new Date()}){
    invariant(/^[a-f0-9]{24,64}$/.test(sessionKey),'INVALID_SESSION','匿名会话无效',401);
    invariant(state.version===1&&state.scenes&&state.requests&&Array.isArray(state.activities),'INVALID_STATE','会话状态版本不兼容',500);
    migrateCropWorkflowState(state);
    Object.assign(this,{store,runtime,state,sessionKey,clock});
  }
  scene(crop,scenario){return normalizeCropScene(this.state.scenes[`${crop}:${scenario}`]);}
  siteId(crop){return `crop-${this.sessionKey}-${crop}`;}
  permitted(run){return Boolean(run&&cropConfigs.some(c=>run.request.siteId===this.siteId(c.id)));}
  harness(run){
    const context=this.store.getRunContext(run.runId)??this.store.getContext(run.request.inputSnapshot.snapshotId,run.request.inputSnapshot.version),strategy=run.result?.strategy;
    return {runId:run.runId,status:run.status,generatorMode:run.request.generatorMode,engine:'HarnessRuntime',dataMode:'demo',snapshotId:run.request.inputSnapshot.snapshotId,contentHash:context?digest(context):null,
      stages:this.store.events(run.runId).map(e=>e.stage),checks:strategy?.constraintsChecked??[],generatedAt:strategy?.generatedAt??run.updatedAt,modelCalled:false};
  }
  envelope(run){
    const snapshot=run.result.strategy.proposal.snapshot;
    const series=Object.fromEntries(snapshot.plots.map(p=>[p.id,Object.fromEntries(metricConfigs.map(m=>[m.key,{'24h':getSeries(snapshot,p.id,m.key,'24h'),'7d':getSeries(snapshot,p.id,m.key,'7d')}]))]));
    const activities=this.state.activities.filter(a=>a.crop===snapshot.crop.id),tasks=this.state.tasks.filter(t=>t.crop===snapshot.crop.id&&t.scenario===snapshot.scenario);
    const brief=cropWorkspaceBrief({snapshot,tasks,activities,now:this.clock(),snapshotId:run.request.inputSnapshot.snapshotId});
    return {snapshot,series,activities,tasks:structuredClone(tasks),assignees:cropAssignees,revision:run.result.strategy.proposal.state.revision,harness:this.harness(run),...brief};
  }
  async execute(input,operation,operationKey){
    const inputHash=digest(input),serverRequestId=`crop-rq-${digest([this.sessionKey,operationKey]).slice(0,48)}`;
    const previous=Object.hasOwn(this.state.requests,operationKey)?this.state.requests[operationKey]:undefined;
    if(operation.type!=='read'&&!previous)invariant(Object.keys(this.state.requests).length<1000,'SESSION_OPERATION_LIMIT','当前演示会话已达到 1000 次操作上限，请创建新演示会话',429);
    invariant(!previous||previous.hash===inputHash,'IDEMPOTENCY_CONFLICT','requestId 已用于不同请求；重试须保持内容一致',409);
    let run=this.store.getRunByRequestId(serverRequestId);
    // A retained deduplication entry cannot silently create another mutation
    // after its verbose run has left the bounded public-demo ledger.
    invariant(!previous||run,'IDEMPOTENCY_EXPIRED','该请求的运行详情已归档，请刷新状态后发起新操作',409);
    if(run){
      invariant(this.permitted(run)&&run.request.trigger?.eventId===inputHash,'IDEMPOTENCY_CONFLICT','requestId 已用于不同请求',409);
    }else{
      const context=makeCropContext({sessionKey:this.sessionKey,crop:input.crop,scenario:input.scenario,state:this.scene(input.crop,input.scenario),operation,now:this.clock()});
      this.store.saveContext(context);
      const request={requestId:serverRequestId,kind:operation.type==='ask'?'crop_assistant':operation.type==='read'?'crop_monitor':'crop_care',siteId:context.siteId,targetSnapshotId:context.targetSnapshot.targetSnapshotId,
        inputSnapshot:{snapshotId:context.snapshotId,version:context.version},executionMode:'simulation',generatorMode:'demo_rules',trigger:{type:'user',eventId:inputHash}};
      const submitted=this.runtime.submit(request);run=this.store.getRun(submitted.runId);
    }
    if(run.status==='queued'||run.status==='running'){await this.runtime.idle(10000);run=this.store.getRun(run.runId);}
    invariant(run.status==='succeeded',run.result?.error?.code??'HARNESS_INCOMPLETE',run.result?.error?.message??'分析尚未完成，请刷新后重试',422,{runId:run.runId,status:run.status});
    return {run,previous,inputHash,operationKey};
  }
  remember({run,inputHash,operationKey}){
    this.state.requests[operationKey]={hash:inputHash,runId:run.runId,at:this.clock().toISOString()};
  }
  async snapshot(input){
    validate(s.obj(selection),input);
    const scene=this.scene(input.crop,input.scenario),bucket=Math.floor(+this.clock()/300000);
    const operationKey=`read:v3:${input.crop}:${input.scenario}:${scene.revision}:${bucket}`;
    const executed=await this.execute({...input,revision:scene.revision,bucket},{type:'read',plotId:null,question:''},operationKey);
    // Reads cache in Store; they do not consume mutation idempotency keys.
    return this.envelope(executed.run);
  }
  async assistant(input){
    validate(s.obj({...selection,plotId:s.nullable(plotId),question:s.str({maxLength:1000}),requestId}),input);
    invariant(input.question.trim().length>0,'INVALID_QUESTION','请输入问题',422);
    const executed=await this.execute(input,{type:'ask',plotId:input.plotId,question:input.question.trim()},input.requestId);
    this.remember(executed);
    return {answer:executed.run.result.strategy.proposal.answer,harness:this.harness(executed.run)};
  }
  async care(input){
    validate(s.obj({...selection,plotId,action:s.enum('water','inspect'),requestId,expectedRevision:s.int()}),input);
    invariant(false,'WORKFLOW_REQUIRED','请创建养护任务并完成指派、反馈与审核后再更新模拟状态',409);
  }
  async reset(input){
    validate(s.obj({...selection,requestId,expectedRevision:s.int()}),input);
    return this.mutate(input,{type:'reset',plotId:null,question:''});
  }
  async mutate(input,operation){
    const prior=Object.hasOwn(this.state.requests,input.requestId)?this.state.requests[input.requestId]:undefined;
    if(!prior)invariant(this.scene(input.crop,input.scenario).revision===input.expectedRevision,'REVISION_CONFLICT','状态已更新，请刷新后再操作',409);
    const executed=await this.execute(input,operation,input.requestId);
    if(!executed.previous){
      const context=this.store.getRunContext(executed.run.runId),current=this.scene(input.crop,input.scenario);
      invariant(current.revision===context.modules.state.revision,'REVISION_CONFLICT','状态已更新，请刷新后再操作',409);
      const proposal=executed.run.result.strategy.proposal;
      this.state.scenes[`${input.crop}:${input.scenario}`]=structuredClone(proposal.state);
      if(operation.type==='reset')cancelCropTasks(this.state,input.crop,input.scenario,this.clock().toISOString());
      const action=operation.type==='water'?'审核通过 · 模拟浇水已完成':operation.type==='inspect'?(operation.reviewConclusion==='follow_up'?'巡检审核通过 · 已闭环待跟进':'巡检审核通过 · 本次任务已闭环'):'恢复模拟场景 · 活跃任务已取消';
      this.state.activities.unshift({id:`activity-${executed.run.runId}`,crop:input.crop,plot:operation.plotId??'全部',scenario:input.scenario,kind:operation.type==='reset'?'reset':operation.type,action,at:executed.run.updatedAt,runId:executed.run.runId});
      this.state.activities=this.state.activities.slice(0,100);
      this.remember(executed);
    }
    // A reset retried after a release keeps its original run and effects, but
    // returns a current read view rather than replaying a pre-geography view.
    if(operation.type==='reset'&&!executed.run.result.strategy.proposal.snapshot.plots.every(plot=>typeof plot.location==='string'&&Number.isFinite(plot.elevation)))
      return this.snapshot({crop:input.crop,scenario:input.scenario});
    return this.envelope(executed.run);
  }
  async createTask(input){return applyCropTaskAction(this,'create',null,input);}
  async taskAction(taskId,action,input){validate(id,taskId);return applyCropTaskAction(this,action,taskId,input);}
  runs({crop}={}){
    if(crop!==undefined)validate(cropId,crop);
    // Never enumerate a global Store without an explicit authenticated site partition.
    const selected=crop?[crop]:cropConfigs.map(c=>c.id);
    const runs=selected.flatMap(c=>this.store.listRuns({siteId:this.siteId(c),limit:20}).items).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,20);
    return {items:runs.map(run=>({runId:run.runId,kind:run.request.kind,crop:run.request.siteId.split('-').at(-1),status:run.status,createdAt:run.createdAt,summary:run.result?.strategy?.summary??run.result?.error?.message??'处理中',generatorMode:run.request.generatorMode,...this.harness(run)})),nextCursor:null};
  }
  run(runId){
    validate(id,runId);const run=this.store.getRun(runId);invariant(this.permitted(run),'RUN_NOT_FOUND','运行不存在',404);
    return {run,events:this.store.events(runId)};
  }
}
