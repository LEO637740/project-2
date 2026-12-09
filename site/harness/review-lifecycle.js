import { invariant } from './errors.js';

// Shared by rubber-tree reviews and crop care tasks: an open job is reused,
// evidence must precede a conclusion, and completed reviews are immutable.
export const isReviewTerminal = job => ['completed', 'cancelled'].includes(job.status);
export function findOpenReview(jobs, matches) { return jobs.find(job => matches(job) && !isReviewTerminal(job)); }
export function requireReviewStatus(job, statuses, code='INVALID_TASK_STATUS', message='当前任务状态不允许此操作') {
  invariant(statuses.includes(job.status),code,message,409);
}
export function requireCollectedEvidence(job, {statuses=['collected'],code='NO_EVIDENCE',message='请先采集核查证据'}={}) {
  requireReviewStatus(job,statuses,code,message);
  const evidence=job.evidence??job.submission?.evidence;
  invariant(evidence&&typeof evidence==='object'&&typeof evidence.id==='string'&&evidence.id.length>0,code,message,409);
  return evidence;
}
export function reviewNote(note) {
  invariant(typeof note==='string'&&note.trim().length>=2&&note.length<=1000,'NOTE_REQUIRED','请填写至少两个字的核查依据（不超过1000字）',400);
  return note.trim();
}
export function assertReviewReplay(job,input,{skipConclusion=false}={}) {
  invariant(input.note?.trim()===job.note&&(skipConclusion||input.conclusion===job.conclusion),'REVIEW_CONFLICT','已提交的核查不可改写，请创建新的核查',409);
  return job;
}
export function reviewEventSnapshot(job,event,at) {
  return {at,event,status:job.status,evidence:job.evidence??job.submission?.evidence,conclusion:job.conclusion??job.submission?.conclusion,note:job.note??job.review?.note??job.submission?.note,runs:job.runs??(job.runId?[job.runId]:undefined)};
}
