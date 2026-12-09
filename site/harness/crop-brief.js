import { createBriefItems, prioritizeBriefItems } from './brief-items.js';
import { isReviewTerminal } from './review-lifecycle.js';

export function cropWorkspaceBrief({snapshot,tasks,activities,now,snapshotId}) {
  const {items,add}=createBriefItems();
  const active=[...new Map(tasks.filter(task=>!isReviewTerminal(task)).map(task=>[task.id,task])).values()];
  const followUpPlots=new Set(snapshot.followUpPlotIds);
  const stageGroup={created:'pending',assigned:'pending',returned:'pending',in_progress:'active',submitted:'review'};
  for(const task of active){
    const status={created:'待指派',assigned:'待开始',in_progress:'执行中',submitted:'待审核',returned:'已退回'}[task.status];
    const groups=[stageGroup[task.status],...(task.kind==='inspect'&&followUpPlots.has(task.plotId)?['followUp']:[])].filter(Boolean);
    add({id:`task-${task.id}`,groups,priority:['submitted','returned'].includes(task.status)?'high':'medium',title:`${task.title} · ${status}`,
      conclusion:task.status==='submitted'?'现场反馈已提交，需要复核后才能更新养护状态。':task.status==='returned'?`反馈已退回：${task.review?.note??'请补充依据'}`:task.status==='in_progress'?`${task.assigneeName}正在执行模拟作业。`:task.status==='assigned'?`已指派${task.assigneeName}，等待开始。`:'已创建任务，请指派模拟执行人员。',
      reason:task.reason,sourceRefs:[task.id,...(task.submission?[task.submission.evidence.id]:[])],plotId:task.plotId,taskId:task.id,
      action:{type:'task',label:task.status==='submitted'?'审核反馈':task.status==='returned'?'补充反馈':'查看任务',taskId:task.id,plotId:task.plotId}});
  }
  for(const plot of snapshot.plots){
    const kinds=[...(plot.needsWater?['water']:[]),...(plot.needsInspection||snapshot.inspectedPlotIds.includes(plot.id)&&!snapshot.reviewedPlotIds.includes(plot.id)?['inspect']:[])];
    for(const kind of kinds)if(!active.some(task=>task.plotId===plot.id&&task.kind===kind))add({id:`care-${plot.id}-${kind}`,groups:['pending'],priority:'high',title:`${plot.name} · ${kind==='water'?'需要补水':'需要巡检复核'}`,
      conclusion:plot.recommendation,reason:plot.reason,sourceRefs:[snapshotId,`sensor-${plot.id}`],plotId:plot.id,
      action:{type:'create_task',label:'创建养护任务',plotId:plot.id,kind}});
    if(followUpPlots.has(plot.id)&&!active.some(task=>task.plotId===plot.id&&task.kind==='inspect'))add({id:`follow-up-${plot.id}`,groups:['followUp'],priority:'info',title:`${plot.name} · 已复核待跟进`,conclusion:'本次巡检已审核完成，保留异常关注，继续观察变化。',reason:plot.reason,
      sourceRefs:tasks.filter(task=>task.plotId===plot.id&&task.status==='completed').map(task=>task.id),plotId:plot.id,action:{type:'create_task',label:'安排跟进巡检',plotId:plot.id,kind:'inspect'}});
  }
  if(snapshot.weather.forecastRain>=10)add({id:'weather-rain',groups:[],priority:'high',title:'降雨将至，暂缓浇水',conclusion:`未来24小时模拟降雨 ${snapshot.weather.forecastRain} mm，暂不创建补水任务。`,reason:'复用天气约束，优先观察土壤与低洼处排水。',sourceRefs:[snapshotId,'weather-demo'],action:{type:'monitor',label:'查看环境趋势',plotId:'A'},plotId:'A'});
  if(!items.length)add({id:'clear',groups:[],priority:'info',title:'当前没有待处理事项',conclusion:'养护任务与复核已完成，可继续查看地块和现场画面。',reason:'依据当前模拟监测与已审核的任务记录。',sourceRefs:[snapshotId],action:{type:'plot',label:'查看地块',plotId:'A'},plotId:'A'});
  prioritizeBriefItems(items);
  const plotDetails=Object.fromEntries(snapshot.plots.map((plot,index)=>{
    const related=tasks.filter(task=>task.plotId===plot.id),plotActivities=activities.filter(a=>a.plot===plot.id&&a.scenario===snapshot.scenario);
    return [plot.id,{plotId:plot.id,plot,cameraId:index+1,deviceId:plot.deviceId,weather:snapshot.weather,recommendation:plot.recommendation,reason:plot.reason,
      taskIds:related.map(t=>t.id),activeTaskIds:related.filter(t=>!isReviewTerminal(t)).map(t=>t.id),latestTaskId:related[0]?.id??null,latestActivity:plotActivities[0]??null,
      sourceRefs:[snapshotId,`sensor-${plot.id}`,...related.slice(0,3).map(t=>t.id)]}];
  }));
  // Task stages count actionable items; follow-up counts physical plots. A
  // follow-up inspection can belong to both, without counting another task on
  // the same plot (for example watering) as a second follow-up plot.
  const counts=Object.fromEntries(['pending','active','review','followUp'].map(group=>[group,
    new Set(items.filter(item=>item.groups.includes(group)).map(item=>group==='followUp'?(item.plotId??item.id):item.id)).size]));
  return {today:{generatedAt:now.toISOString(),counts,items},plotDetails};
}
