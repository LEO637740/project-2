import {useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,ArrowUpRight,Check,CheckCircle2,ChevronRight,ClipboardCheck,Clock3,Droplets,FileCheck2,History,ListChecks,LoaderCircle,MapPin,Play,RefreshCw,RotateCcw,Search,ShieldCheck,UserRound,FilePenLine} from 'lucide-react';
import type {CropKey,ScenarioKey} from './model';
import './crop-tasks.css';

export type CropTaskStatus='created'|'assigned'|'in_progress'|'submitted'|'returned'|'completed'|'cancelled';
export type CropAssignee={id:string;name:string;role:'operator'|'reviewer';simulated:true};
export type CropTask={
  id:string;crop:CropKey;scenario:ScenarioKey;plotId:string;kind:'water'|'inspect';status:CropTaskStatus;
  title:string;reason:string;createdAt:string;updatedAt:string;generation:number;version:number;
  assigneeId:string|null;assigneeName:string|null;
  submission:null|{note:string;conclusion:'watered'|'clear'|'follow_up';evidence:{id:string;type:'simulation';description:string;capturedAt:string;plotId:string};submittedAt:string;submittedBy:string};
  review:null|{decision:'approve'|'return';note:string;reviewerId:string;reviewerName:string;at:string};
  events:{id:string;type:string;at:string;fromStatus:string|null;toStatus:string;note:string;actor:{id:string;name:string;role:string}}[];
  sourceRefs:string[];runId:string|null;
};
export type CropTaskAction='assign'|'start'|'submit'|'review';
export type CropTaskBoardProps={
  tasks:CropTask[];personnel:CropAssignee[];loading?:boolean;busy?:boolean;error?:string;
  focusTaskId?:string|null;focusPlotId?:string|null;focusRequestKey?:number;
  onSelectPlot:(plotId:string)=>void;onShowRun:(runId:string)=>void;
  onRefresh:()=>void|Promise<void>;
  onAction:(task:CropTask,action:CropTaskAction,input:Record<string,unknown>)=>Promise<void>;
};

export const cropTaskStatusLabels:Record<CropTaskStatus,string>={created:'待安排',assigned:'已指派',in_progress:'执行中',submitted:'待复核',returned:'待补充',completed:'已完成',cancelled:'已取消'};
const statusTone:Record<CropTaskStatus,string>={created:'amber',assigned:'blue',in_progress:'blue',submitted:'amber',returned:'red',completed:'green',cancelled:'muted'};
const statusHelp:Record<CropTaskStatus,string>={
  created:'指定一位执行人员，安排本次养护。',assigned:'人员已指派，开始后填写现场反馈。',
  in_progress:'填写现场情况与模拟证据，提交后交由复核人员确认。',
  submitted:'反馈已提交，复核通过后才会更新对应的模拟观测。',
  returned:'请按复核意见补充现场情况，再次提交。',completed:'复核结论已保存，可回看本次处理依据与记录。',
  cancelled:'此任务已取消，保留先前记录供核对。',
};
const conclusionNames={watered:'已完成浇水',clear:'本次未见异常',follow_up:'仍有异常，需跟进'};
const eventNames:Record<string,string>={created:'创建养护任务',assigned:'指派执行人员',started:'开始执行',submitted:'提交现场反馈',approved:'复核通过',returned:'退回补充',cancelled:'取消任务',assign:'指派执行人员',start:'开始执行',submit:'提交现场反馈',review:'复核结果'};
const time=(value:string)=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'时间待记录';
const closed=(task:CropTask)=>task.status==='completed'||task.status==='cancelled';
type FeedbackConclusion='watered'|'clear'|'follow_up';
type TaskDraft={assigneeId:string;reviewerId:string;note:string;evidence:string;conclusion:FeedbackConclusion;reviewNote:string;reviewExample:'approve'|'return'};
function taskExamples(task:CropTask,conclusion:FeedbackConclusion,reviewExample:'approve'|'return'){
  const cropNames:Record<CropKey,string>={coffee:'咖啡',tea:'茶树',macadamia:'澳洲坚果'};
  const place=`${task.plotId} 区${cropNames[task.crop]}地块`;
  const returning=task.events.some(event=>event.toStatus==='returned');
  const follow=returning?'本次为退回后的补充演示，已重新核对反馈范围。':'';
  const result=task.kind==='water'?'已完成根区模拟补水，检查示例中周边未见明显积水。'
    :conclusion==='clear'?'已模拟查看叶片与枝干，本次示例未见原标记异常，提交复核确认。'
    :'模拟巡查时仍见少量叶片斑点，保留异常记录，建议后续跟进；未作病害诊断。';
  const evidence=task.kind==='water'?'演示检查顺序为根区、浇水范围和周边排水，仅用文字说明模拟过程，未采集真实照片或设备读数。'
    :conclusion==='clear'?'演示核对叶片正反面与枝干，按“本次未见异常”记录；未采集真实照片，仍需人工复核。'
    :'演示记录叶片斑点所在位置及观察范围，保留待跟进标记；没有真实照片或确诊依据。';
  return {
    note:`【模拟反馈】${place}：${follow}${result}`,
    evidence:`【模拟证据】${place}：${evidence}`,
    reviewNote:reviewExample==='return'
      ?`【模拟退回意见】${place}：请补充${task.kind==='water'?'模拟补水范围与排水检查情况':'巡查部位、观察范围及结论依据'}，使现场反馈与模拟证据对应后再次提交。`
      :`【模拟通过意见】已核对${place}的反馈与模拟证据，按“${conclusionNames[conclusion]}”归档。${conclusion==='follow_up'?'继续保留异常跟进，不作已消除判断。':'本次通过仅确认演示记录，不代表真实现场结果。'}`,
  };
}

/** Crop-domain presentation of the original TaskLifecycle / ReviewDesk pattern:
 * source → assignment → execution → feedback → review, with persistent evidence.
 * All transitions are delegated to the backend; this component stores drafts only. */
export function CropTaskBoard({tasks,personnel,loading=false,busy=false,error='',focusTaskId,focusPlotId,focusRequestKey=0,onSelectPlot,onShowRun,onRefresh,onAction}:CropTaskBoardProps){
  const id=useId();
  const [filter,setFilter]=useState<'active'|'review'|'history'|'all'>('active');
  const [plotFilter,setPlotFilter]=useState(focusPlotId??'');
  const [selectedId,setSelectedId]=useState(focusTaskId??'');
  const [pending,setPending]=useState(false);
  const [notice,setNotice]=useState<{kind:'success'|'error';text:string}|null>(null);
  const [assigneeId,setAssigneeId]=useState('');
  const [reviewerId,setReviewerId]=useState('');
  const [note,setNote]=useState('');
  const [evidence,setEvidence]=useState('');
  const [conclusion,setConclusion]=useState<FeedbackConclusion>('watered');
  const [reviewNote,setReviewNote]=useState('');
  const [reviewExample,setReviewExample]=useState<'approve'|'return'>('approve');
  const drafts=useRef<Record<string,TaskDraft>>({});
  const draftValues=useRef<TaskDraft>({assigneeId,reviewerId,note,evidence,conclusion,reviewNote,reviewExample});
  draftValues.current={assigneeId,reviewerId,note,evidence,conclusion,reviewNote,reviewExample};
  const lock=useRef(false);
  const operatorList=personnel.filter(person=>person.role==='operator');
  const reviewerList=personnel.filter(person=>person.role==='reviewer');
  const blocked=busy||pending||loading;
  const rows=useMemo(()=>tasks.filter(task=>(!plotFilter||task.plotId===plotFilter)&&(filter==='all'||filter==='history'?filter==='all'||closed(task):filter==='review'?task.status==='submitted':!closed(task))),[tasks,plotFilter,filter]);
  const task=rows.find(item=>item.id===selectedId)??rows[0];
  const draftKey=task?`${task.id}:${task.status}:${task.submission?.submittedAt??''}`:'';
  const currentTask=useRef(task?.id);currentTask.current=task?.id;
  const activeCount=tasks.filter(item=>!closed(item)).length;
  const reviewCount=tasks.filter(item=>item.status==='submitted').length;
  const completeCount=tasks.filter(item=>item.status==='completed').length;

  useEffect(()=>{
    if(focusTaskId){setSelectedId(focusTaskId);setFilter('all');setPlotFilter('');}
    else if(focusPlotId){setPlotFilter(focusPlotId);setFilter('all');setSelectedId('');}
    else{setPlotFilter('');setFilter('active');setSelectedId('');}
  },[focusTaskId,focusPlotId,focusRequestKey]);
  useEffect(()=>{
    const draft=drafts.current[draftKey];
    setNotice(null);setAssigneeId(draft?.assigneeId??task?.assigneeId??operatorList[0]?.id??'');setReviewerId(draft?.reviewerId??reviewerList[0]?.id??'');
    setNote(draft?.note??'');setEvidence(draft?.evidence??'');setReviewNote(draft?.reviewNote??'');setConclusion(draft?.conclusion??(task?.kind==='water'?'watered':'follow_up'));setReviewExample(draft?.reviewExample??'approve');
    // Keep drafts when browsing another task. A new submission cycle starts a
    // distinct draft, while polling the same stage never overwrites typing.
  },[draftKey]);

  function updateDraft(patch:Partial<TaskDraft>){
    if(!draftKey)return;
    drafts.current[draftKey]={...(drafts.current[draftKey]??draftValues.current),...patch};
    if(patch.assigneeId!==undefined)setAssigneeId(patch.assigneeId);
    if(patch.reviewerId!==undefined)setReviewerId(patch.reviewerId);
    if(patch.note!==undefined)setNote(patch.note);
    if(patch.evidence!==undefined)setEvidence(patch.evidence);
    if(patch.conclusion!==undefined)setConclusion(patch.conclusion);
    if(patch.reviewNote!==undefined)setReviewNote(patch.reviewNote);
    if(patch.reviewExample!==undefined)setReviewExample(patch.reviewExample);
  }

  function fillFeedbackExample(){
    if(!task||blocked)return;
    const example=taskExamples(task,conclusion,reviewExample);
    updateDraft({...(!note.trim()?{note:example.note}:{}),...(!evidence.trim()?{evidence:example.evidence}:{})});
  }
  function fillReviewExample(){
    if(!task||blocked||reviewNote.trim())return;
    updateDraft({reviewNote:taskExamples(task,task.submission?.conclusion??(task.kind==='water'?'watered':'follow_up'),reviewExample).reviewNote});
  }

  async function act(action:CropTaskAction,input:Record<string,unknown>,success:string){
    if(!task||blocked||lock.current)return;
    const target=task;lock.current=true;setPending(true);setNotice(null);
    try{
      await onAction(target,action,input);
      if(currentTask.current===target.id){
        if(action==='review'){setFilter('all');setSelectedId(target.id);}
        setNotice({kind:'success',text:success});
      }
    }
    catch(cause){if(currentTask.current===target.id)setNotice({kind:'error',text:cause instanceof Error?cause.message:'暂时无法保存，请重试。'});}
    finally{lock.current=false;setPending(false);}
  }
  function submitFeedback(event:FormEvent){
    event.preventDefault();
    if(note.trim().length<2||evidence.trim().length<2){setNotice({kind:'error',text:'请填写现场反馈和模拟证据说明，每项至少 2 个字。'});return;}
    void act('submit',{note:note.trim(),conclusion,evidence:{type:'simulation',description:evidence.trim()}},'现场反馈已提交，等待复核。');
  }
  function review(decision:'approve'|'return'){
    if(!reviewerId||reviewNote.trim().length<2){setNotice({kind:'error',text:'请选择复核人员，并填写至少 2 个字的复核意见。'});return;}
    void act('review',{decision,note:reviewNote.trim(),reviewerId},decision==='approve'?'复核已通过，记录和模拟观测已同步。':'已退回补充，请执行人员完善反馈。');
  }
  async function refresh(){
    if(blocked||lock.current)return;
    setNotice(null);setPending(true);lock.current=true;
    try{await onRefresh();}catch(cause){setNotice({kind:'error',text:cause instanceof Error?cause.message:'刷新失败，请重试。'});}
    finally{lock.current=false;setPending(false);}
  }
  const phases=[{label:'安排',icon:ListChecks},{label:'指派',icon:UserRound},{label:'执行',icon:Play},{label:'反馈',icon:ClipboardCheck},{label:'复核',icon:ShieldCheck}];
  const phase=task?({created:0,assigned:1,in_progress:2,submitted:3,returned:2,completed:4,cancelled:-1} as const)[task.status]:0;

  return <section className="ct-board" aria-label="养护任务闭环" aria-busy={blocked}>
    <header className="ct-heading"><div><span className="ct-eyebrow">从建议，到现场</span><h2>养护任务 <span>{tasks.length}</span></h2><p>安排人员、记录反馈，让每一次处理有据可查。</p></div><button className="cm-button cm-button-white" type="button" disabled={blocked} onClick={()=>void refresh()} aria-label="刷新养护任务"><RefreshCw size={14} className={pending?'ct-spin':''}/><span>刷新</span></button></header>
    <div className="ct-summary" aria-label="任务统计"><span><ListChecks size={17}/><b>{activeCount}</b> 项进行中</span><span><FileCheck2 size={17}/><b>{reviewCount}</b> 项待复核</span><span><CheckCircle2 size={17}/><b>{completeCount}</b> 项已完成</span><small>模拟人员 · 模拟现场反馈</small></div>
    <div className="ct-toolbar"><div className="ct-tabs" aria-label="任务范围">{([{key:'active',label:'进行中'},{key:'review',label:'待复核'},{key:'history',label:'历史记录'},{key:'all',label:'全部'}] as const).map(item=><button key={item.key} type="button" aria-pressed={filter===item.key} onClick={()=>{setFilter(item.key);setSelectedId('');}}>{item.label}{item.key==='review'&&reviewCount>0&&<b>{reviewCount}</b>}</button>)}</div><label className="ct-plot-filter"><MapPin size={13}/><span className="ct-sr-only">筛选任务地块</span><select value={plotFilter} onChange={event=>{setPlotFilter(event.target.value);setSelectedId('');}}><option value="">全部地块</option>{['A','B','C','D'].map(plot=><option key={plot} value={plot}>{plot} 区</option>)}</select></label></div>
    {error&&<div className="ct-notice error" role="alert"><span>{error}</span><button type="button" disabled={blocked} onClick={()=>void refresh()}>重新读取</button></div>}
    {loading&&!tasks.length?<div className="ct-empty" role="status"><LoaderCircle size={26} className="ct-spin"/><h3>正在读取养护任务</h3><p>获取本次场景的安排与处理记录。</p></div>:!rows.length?<div className="ct-empty"><ClipboardCheck size={34}/><h3>{filter==='history'?'还没有完成的任务':filter==='review'?'当前没有待复核反馈':plotFilter?`${plotFilter} 区暂无符合条件的任务`:'当前暂无进行中的任务'}</h3><p>{filter==='history'?'完成现场反馈并通过复核后，可在这里回看。':'可从今日事项或地块养护建议中安排任务。'}</p>{(plotFilter||filter!=='all')&&<button type="button" className="cm-text-button" onClick={()=>{setPlotFilter('');setFilter('all');}}>查看全部任务 <ArrowRight size={13}/></button>}</div>:<div className="ct-workspace">
      <nav className="ct-task-list" aria-label="养护任务列表">{rows.map(item=><button type="button" key={item.id} className={`ct-task-row ${task?.id===item.id?'selected':''}`} aria-pressed={task?.id===item.id} onClick={()=>setSelectedId(item.id)}><span className={`ct-task-symbol ${item.kind}`}>{item.kind==='water'?<Droplets size={20}/>:<Search size={20}/>}</span><span className="ct-task-row-main"><span className="ct-task-row-title"><strong>{item.title}</strong><span className={`ct-state ${statusTone[item.status]}`}>{cropTaskStatusLabels[item.status]}</span></span><span className="ct-task-row-meta">{item.plotId} 区 · {item.assigneeName??'等待指派人员'}</span><small>{time(item.updatedAt)}</small></span><ChevronRight size={15}/></button>)}</nav>
      {task&&<article className="ct-detail" aria-label={`${task.plotId}区${task.title}详情`}>
        <header className="ct-detail-heading"><div><div className="ct-detail-kicker">{task.plotId} 区 <span>·</span> {task.kind==='water'?'水分养护':'现场巡检'}</div><h3>{task.title}</h3><p>{task.reason}</p></div><span className={`ct-state ${statusTone[task.status]}`}>{cropTaskStatusLabels[task.status]}</span></header>
        <div className="ct-detail-links"><button type="button" onClick={()=>onSelectPlot(task.plotId)}><MapPin size={14}/>定位地块<ArrowUpRight size={12}/></button>{task.runId&&<button type="button" onClick={()=>onShowRun(task.runId!)}><ShieldCheck size={14}/>查看 Harness 依据<ArrowUpRight size={12}/></button>}</div>
        <ol className="ct-progress" aria-label="任务流转进度">{phases.map((step,index)=><li key={step.label} className={phase>index||task.status==='completed'?'done':phase===index?'current':''} aria-current={phase===index&&task.status!=='completed'?'step':undefined}><span>{phase>index||task.status==='completed'?<Check size={13}/>:<step.icon size={13}/>}</span><small>{step.label}</small></li>)}</ol>
        <div className="ct-status-context"><Clock3 size={15}/><span>{statusHelp[task.status]}</span></div>
        {task.status==='returned'&&task.review&&<div className="ct-return-note"><RotateCcw size={17}/><div><strong>{task.review.reviewerName} 的补充意见</strong><p>{task.review.note}</p><small>{time(task.review.at)}</small></div></div>}
        {(task.status==='created'||task.status==='assigned')&&<form className="ct-form ct-assign-form" onSubmit={event=>{event.preventDefault();if(assigneeId)void act('assign',{assigneeId},'执行人员已指派。');}}><label htmlFor={`${id}-assignee`}>执行人员<select id={`${id}-assignee`} value={assigneeId} onChange={event=>updateDraft({assigneeId:event.target.value})} disabled={blocked} required><option value="" disabled>选择模拟执行人员</option>{operatorList.map(person=><option key={person.id} value={person.id}>{person.name} · 模拟养护员</option>)}</select></label><button className="cm-button cm-button-primary" type="submit" disabled={blocked||!assigneeId||(task.status==='assigned'&&assigneeId===task.assigneeId)}>{pending?<LoaderCircle size={15} className="ct-spin"/>:<UserRound size={15}/>} {task.status==='assigned'?'调整指派':'确认指派'}</button></form>}
        {(task.status==='assigned'||task.status==='returned')&&<div className="ct-start-box"><div><span className="ct-person-avatar">{(task.assigneeName??'人').slice(0,1)}</span><span><strong>{task.assigneeName??'待指派'}</strong><small>{task.status==='returned'?'补充现场情况后再次提交':'准备开始本次模拟养护'}</small></span></div><button type="button" className="cm-button cm-button-primary" disabled={blocked||!task.assigneeId} onClick={()=>void act('start',{},task.status==='returned'?'已重新开始，请补充现场反馈。':'任务已开始，请记录现场反馈。')}><Play size={14}/>{task.status==='returned'?'开始补充':'开始执行'}</button></div>}
        {task.status==='in_progress'&&<form className="ct-form ct-feedback-form" onSubmit={submitFeedback}><div className="ct-form-heading"><ClipboardCheck size={17}/><h4>现场反馈</h4><span>提交后进入复核</span></div><fieldset disabled={blocked}><label htmlFor={`${id}-conclusion`}>本次结果<select id={`${id}-conclusion`} value={conclusion} onChange={event=>updateDraft({conclusion:event.target.value as FeedbackConclusion})}>{task.kind==='water'?<option value="watered">已完成模拟浇水</option>:<><option value="follow_up">仍有异常，需跟进</option><option value="clear">本次未见异常</option></>}</select></label><div className="ct-example-tools"><button type="button" className="ct-example-button" onClick={fillFeedbackExample} disabled={blocked||Boolean(note.trim()&&evidence.trim())}><FilePenLine size={14}/>填入模拟示例</button><small>仅补空白，可编辑；切换结果后请核对文字。</small></div><label htmlFor={`${id}-note`}>现场情况<textarea id={`${id}-note`} value={note} onChange={event=>updateDraft({note:event.target.value})} minLength={2} maxLength={1000} required rows={3} placeholder={task.kind==='water'?'例如：已对根区完成模拟补水，周边没有明显积水。':'例如：检查叶片与枝干后，仍见少量斑点，建议继续跟踪。'}/></label><label htmlFor={`${id}-evidence`}>模拟证据说明<textarea id={`${id}-evidence`} value={evidence} onChange={event=>updateDraft({evidence:event.target.value})} minLength={2} maxLength={1000} required rows={2} placeholder="描述本次观察或检查过程，内容作为模拟回执留档。"/></label><p className="ct-form-note">仅记录演示反馈，不代表真实设备回执或病害诊断。</p><button type="submit" className="cm-button cm-button-primary cm-full" disabled={note.trim().length<2||evidence.trim().length<2}>{pending?<LoaderCircle size={15} className="ct-spin"/>:<ArrowRight size={15}/>}提交反馈，进入复核</button></fieldset></form>}
        {task.submission&&<section className="ct-receipt" aria-label="最近一次现场回执"><header><ClipboardCheck size={16}/><h4>{task.status==='in_progress'||task.status==='returned'?'上次提交的现场反馈':'现场反馈回执'}</h4><span>模拟回执</span></header><dl><div><dt>结果</dt><dd>{conclusionNames[task.submission.conclusion]}</dd></div><div><dt>现场情况</dt><dd>{task.submission.note}</dd></div><div><dt>证据说明</dt><dd>{task.submission.evidence.description}</dd></div><div><dt>提交时间</dt><dd>{time(task.submission.submittedAt)}</dd></div></dl></section>}
        {task.status==='submitted'&&<section className="ct-form ct-review-form" aria-label="复核现场反馈"><div className="ct-form-heading"><ShieldCheck size={17}/><h4>复核现场反馈</h4></div><fieldset disabled={blocked}><div className="ct-example-tools ct-review-examples"><label htmlFor={`${id}-review-example`}><span>示例用途</span><select id={`${id}-review-example`} aria-label="复核示例用途" value={reviewExample} onChange={event=>updateDraft({reviewExample:event.target.value as 'approve'|'return'})}><option value="approve">通过参考</option><option value="return">退回参考</option></select></label><button type="button" className="ct-example-button" onClick={fillReviewExample} disabled={blocked||Boolean(reviewNote.trim())}><FilePenLine size={14}/>填入模拟示例</button><small>仅补空白，仍需手动确认复核结果。</small></div><label htmlFor={`${id}-reviewer`}>复核人员<select id={`${id}-reviewer`} value={reviewerId} onChange={event=>updateDraft({reviewerId:event.target.value})} required><option value="" disabled>选择模拟复核人员</option>{reviewerList.map(person=><option key={person.id} value={person.id}>{person.name} · 模拟复核员</option>)}</select></label><label htmlFor={`${id}-review-note`}>复核意见<textarea id={`${id}-review-note`} value={reviewNote} onChange={event=>updateDraft({reviewNote:event.target.value})} minLength={2} maxLength={1000} rows={3} placeholder="记录通过依据，或说明需要补充的现场信息。"/></label><p className="ct-form-note">通过后保存处理结论并更新模拟观测；退回会保留本次反馈供补充。</p><div className="ct-review-actions"><button type="button" className="cm-button cm-button-white" onClick={()=>review('return')} disabled={!reviewerId||reviewNote.trim().length<2}><RotateCcw size={14}/>退回补充</button><button type="button" className="cm-button cm-button-primary" onClick={()=>review('approve')} disabled={!reviewerId||reviewNote.trim().length<2}>{pending?<LoaderCircle size={14} className="ct-spin"/>:<Check size={14}/>}复核通过</button></div></fieldset></section>}
        {task.status==='completed'&&task.review&&<section className="ct-approved"><CheckCircle2 size={21}/><div><h4>复核通过</h4><p>{task.review.note}</p><small>{task.review.reviewerName} · {time(task.review.at)}</small></div></section>}
        {notice&&<div className={`ct-notice ${notice.kind}`} role={notice.kind==='error'?'alert':'status'}>{notice.kind==='success'&&<CheckCircle2 size={16}/>}<span>{notice.text}</span></div>}
        <details className="ct-history" key={`history-${task.id}`}><summary><History size={15}/><span>任务事件链</span><small>{task.events.length} 条记录</small><ChevronRight size={14}/></summary><ol>{task.events.map((event,index)=><li key={event.id}><span className="ct-history-dot">{index+1}</span><div><div className="ct-history-title"><strong>{eventNames[event.type]??cropTaskStatusLabels[event.toStatus as CropTaskStatus]??event.type}</strong><time dateTime={event.at}>{time(event.at)}</time></div><p>{event.note}</p><small>{event.actor.name} · {event.fromStatus?`${cropTaskStatusLabels[event.fromStatus as CropTaskStatus]??event.fromStatus} → `:''}{cropTaskStatusLabels[event.toStatus as CropTaskStatus]??event.toStatus}</small></div></li>)}</ol></details>
        <details className="ct-source"><summary>任务来源与记录编号</summary><dl><div><dt>创建时间</dt><dd>{time(task.createdAt)}</dd></div><div><dt>任务编号</dt><dd>{task.id}</dd></div><div><dt>记录版本</dt><dd>v{task.version}</dd></div>{task.sourceRefs.length>0&&<div><dt>来源记录</dt><dd>{task.sourceRefs.map(source=><span key={source}>{source}<br/></span>)}</dd></div>}{task.runId&&<div><dt>处理依据</dt><dd><button type="button" onClick={()=>onShowRun(task.runId!)}>查看本次 Harness 运行 <ArrowUpRight size={12}/></button></dd></div>}</dl></details>
      </article>}
    </div>}
  </section>;
}
