import { randomUUID } from 'node:crypto';
import { s, validate, id } from './schema.js';
import { invariant } from './errors.js';
import { digest } from './util.js';
import { findOpenReview, isReviewTerminal, requireReviewStatus, requireCollectedEvidence, reviewNote, reviewEventSnapshot } from './review-lifecycle.js';

export const cropAssignees = [
  {id:'demo-operator-lin',name:'林晓',role:'operator',simulated:true},
  {id:'demo-operator-chen',name:'陈宁',role:'operator',simulated:true},
  {id:'demo-reviewer-zhou',name:'周主管',role:'reviewer',simulated:true},
];
const manager={id:'demo-manager',name:'演示管理员',role:'manager'};
const common={crop:s.enum('coffee','tea','macadamia'),scenario:s.enum('normal','dry','rain','pest'),requestId:s.str({pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$',maxLength:128}),expectedRevision:s.int()};
const schemas={
  create:s.obj({...common,plotId:s.enum('A','B','C','D'),kind:s.enum('water','inspect')}),
  assign:s.obj({...common,assigneeId:id}),start:s.obj(common),
  submit:s.obj({...common,note:s.str({maxLength:1000}),evidence:s.obj({type:s.enum('simulation'),description:s.str({maxLength:1000})}),conclusion:s.enum('watered','clear','follow_up')}),
  review:s.obj({...common,decision:s.enum('approve','return'),note:s.str({maxLength:1000}),reviewerId:id}),
};
export function normalizeCropScene(scene={}) {
  return {revision:scene.revision??0,generation:scene.generation??0,treatedPlotIds:scene.treatedPlotIds??[],inspectedPlotIds:scene.inspectedPlotIds??[],reviewedPlotIds:scene.reviewedPlotIds??[],followUpPlotIds:scene.followUpPlotIds??[]};
}
export function migrateCropWorkflowState(state) {
  state.tasks??=[];
  for(const [key,scene] of Object.entries(state.scenes))state.scenes[key]=normalizeCropScene(scene);
  return state;
}
export function cropTaskEvent(task,type,fromStatus,actor,note,now) {
  const snapshot=reviewEventSnapshot(task,type,now);
  task.events.push({...snapshot,id:`task-event-${randomUUID()}`,type,at:now,fromStatus,toStatus:task.status,note,actor:{id:actor.id,name:actor.name,role:actor.role}});
  task.updatedAt=now;task.version++;
}
export function cancelCropTasks(state,crop,scenario,now) {
  for(const task of state.tasks??[])if(task.crop===crop&&task.scenario===scenario&&!isReviewTerminal(task)){
    const from=task.status;task.status='cancelled';cropTaskEvent(task,'cancelled',from,manager,'场景已恢复，旧任务已取消；请按新读数重新创建任务。',now);
  }
}
function person(id,role){const p=cropAssignees.find(p=>p.id===id&&p.role===role);invariant(p,'INVALID_ASSIGNEE',role==='reviewer'?'请选择模拟复核人员':'请选择模拟执行人员',422);return p;}
function taskFor(service,taskId,input){const task=service.state.tasks.find(t=>t.id===taskId);invariant(task&&task.crop===input.crop&&task.scenario===input.scenario,'TASK_NOT_FOUND','任务不存在于当前基地和场景',404);return task;}
function bump(service,input){const key=`${input.crop}:${input.scenario}`;service.state.scenes[key]={...service.scene(input.crop,input.scenario),revision:service.scene(input.crop,input.scenario).revision+1};}
function remember(service,key,hash,task){service.state.requests[key]={hash,taskId:task.id,kind:'task',at:service.clock().toISOString()};}
export async function applyCropTaskAction(service,action,taskId,input) {
  invariant(schemas[action],'INVALID_TASK_ACTION','任务动作无效',404);validate(schemas[action],input);
  const payload={...input,taskAction:action,...(taskId?{taskId}:{})},hash=digest(payload);
  const prior=Object.hasOwn(service.state.requests,input.requestId)?service.state.requests[input.requestId]:null;
  if(prior){
    invariant(prior.hash===hash,'IDEMPOTENCY_CONFLICT','requestId 已用于不同请求；重试须保持内容一致',409);
    const task=taskFor(service,prior.taskId,input);
    return {...await service.snapshot({crop:input.crop,scenario:input.scenario}),task:structuredClone(task),deduplicated:true};
  }
  invariant(Object.keys(service.state.requests).length<1000,'SESSION_OPERATION_LIMIT','当前演示会话已达到操作上限',429);
  invariant(service.scene(input.crop,input.scenario).revision===input.expectedRevision,'REVISION_CONFLICT','状态已更新，请刷新后再操作',409);
  const before=structuredClone(service.state),now=service.clock().toISOString();
  try {
    let task;
    if(action==='create') {
      const scene=service.scene(input.crop,input.scenario);
      const active=findOpenReview(service.state.tasks,t=>t.crop===input.crop&&t.scenario===input.scenario&&t.plotId===input.plotId&&t.kind===input.kind&&t.generation===scene.generation);
      if(active){remember(service,input.requestId,hash,active);return {...await service.snapshot({crop:input.crop,scenario:input.scenario}),task:structuredClone(active),deduplicated:true};}
      invariant(service.state.tasks.length<100,'TASK_LIMIT','当前演示会话已有100项任务，请新建演示会话继续',429);
      const {snapshot,harness}=await service.snapshot({crop:input.crop,scenario:input.scenario});
      const plot=snapshot.plots.find(p=>p.id===input.plotId);
      invariant(input.kind==='water'?plot.needsWater:plot.needsInspection||snapshot.followUpPlotIds.includes(plot.id)||snapshot.inspectedPlotIds.includes(plot.id)&&!snapshot.reviewedPlotIds.includes(plot.id),'ACTION_NOT_NEEDED','该地块当前不需要此类养护任务',409);
      task={id:`crop-task-${randomUUID()}`,crop:input.crop,scenario:input.scenario,plotId:input.plotId,kind:input.kind,status:'created',
        title:`${plot.name} · ${input.kind==='water'?'补水养护':'现场巡检'}`,reason:plot.reason,createdAt:now,updatedAt:now,generation:scene.generation,version:0,
        assigneeId:null,assigneeName:null,submission:null,review:null,events:[],sourceRefs:[harness.snapshotId,`sensor-${plot.id}`,'crop-demo-care-v2'],runId:null};
      cropTaskEvent(task,'created',null,manager,'依据当前模拟监测建议创建任务。',now);service.state.tasks.unshift(task);bump(service,input);
    } else {
      task=taskFor(service,taskId,input);
      invariant(task.generation===service.scene(input.crop,input.scenario).generation&&!isReviewTerminal(task),'TASK_CLOSED','任务已关闭或场景已更新，请查看历史或创建新任务',409);
      const from=task.status;
      if(action==='assign') {
        requireReviewStatus(task,['created','assigned','returned']);const assignee=person(input.assigneeId,'operator');task.assigneeId=assignee.id;task.assigneeName=assignee.name;task.status='assigned';
        cropTaskEvent(task,'assigned',from,manager,`已指派给${assignee.name}（模拟人员）。`,now);bump(service,input);
      } else if(action==='start') {
        requireReviewStatus(task,['assigned','returned']);const assignee=person(task.assigneeId,'operator');task.status='in_progress';task.review=null;
        cropTaskEvent(task,'started',from,assignee,'已开始模拟现场作业。',now);bump(service,input);
      } else if(action==='submit') {
        requireReviewStatus(task,['in_progress']);const assignee=person(task.assigneeId,'operator'),note=reviewNote(input.note),description=reviewNote(input.evidence.description);
        invariant(task.kind==='water'?input.conclusion==='watered':['clear','follow_up'].includes(input.conclusion),'INVALID_CONCLUSION','反馈结论与任务类型不匹配',422);
        task.submission={note,conclusion:input.conclusion,evidence:{id:`crop-evidence-${randomUUID()}`,type:'simulation',description,capturedAt:now,plotId:task.plotId},submittedAt:now,submittedBy:assignee.id};
        task.status='submitted';task.review=null;cropTaskEvent(task,'submitted',from,assignee,'模拟现场反馈已提交，等待审核；监测状态尚未改变。',now);bump(service,input);
      } else if(action==='review') {
        requireCollectedEvidence(task,{statuses:['submitted'],message:'请先提交现场反馈和证据，再进行审核'});
        const reviewer=person(input.reviewerId,'reviewer'),note=reviewNote(input.note);
        invariant(reviewer.id!==task.assigneeId,'REVIEWER_CONFLICT','复核人员需与执行人员不同',422);
        if(input.decision==='approve') {
          const result=await service.mutate(payload,{type:task.kind,plotId:task.plotId,question:'',taskId:task.id,evidenceId:task.submission.evidence.id,approval:{status:'submitted',taskId:task.id,kind:task.kind,plotId:task.plotId,generation:task.generation,conclusion:task.submission.conclusion,submittedBy:task.submission.submittedBy,reviewerId:reviewer.id,reviewedAt:now,note,evidence:structuredClone(task.submission.evidence)},...(task.kind==='inspect'?{reviewConclusion:task.submission.conclusion}:{})});
          task.runId=result.harness.runId;task.status='completed';
          task.review={decision:'approve',note,reviewerId:reviewer.id,reviewerName:reviewer.name,at:now};
          cropTaskEvent(task,'approved',from,reviewer,note,now);
        } else {
          task.status='returned';task.review={decision:'return',note,reviewerId:reviewer.id,reviewerName:reviewer.name,at:now};
          cropTaskEvent(task,'returned',from,reviewer,note,now);bump(service,input);
        }
      }
    }
    remember(service,input.requestId,hash,task);
    return {...await service.snapshot({crop:input.crop,scenario:input.scenario}),task:structuredClone(task)};
  } catch(error) {
    // Keep Node and Worker behavior identical: partial workflow changes never
    // survive a failed validation, Harness run, or response construction.
    for(const key of Object.keys(service.state))delete service.state[key];Object.assign(service.state,before);throw error;
  }
}
