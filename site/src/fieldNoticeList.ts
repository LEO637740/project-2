export type FieldNotice = {
  id: number; type: 'task_created' | 'review_pending'; taskId: string; farmId: string; farmName: string;
  plotId: string; plotName: string; title: string; summary: string; occurredAt: string;
};
export type Delivery = {
  taskId: string; type: FieldNotice['type']; farmId: string; status: 'sending' | 'delivered' | 'failed' | 'unconfirmed';
  attemptedAt: string; httpStatus: number | null;
  receipt: 'http_accepted' | 'http_error' | 'network_error' | 'timeout' | 'configuration_error' | 'no_receipt' | null;
};
type NoticePage = {notifications: FieldNotice[]; nextCursor: number | null; deliveries?: Delivery[]};

export async function readNotifications(token: string, admin: boolean, farmId: string | null, signal: AbortSignal, request = fetch) {
  const base = admin ? '/api/field/admin/notifications' : '/api/field/notifications';
  const query = new URLSearchParams(farmId ? {farmId} : {});
  const notifications: FieldNotice[] = [];
  let deliveries: Delivery[] = [];
  let cursor: number | null = null;
  do {
    const res = await request(base + (query.size ? '?' + query : ''), {
      signal, headers: {Authorization: 'Bearer ' + token}, redirect:'error', cache:'no-store',
    });
    if (!res.ok) throw new Error('通知清单读取失败，请重新加载。');
    const page: NoticePage = await res.json();
    if (cursor === null) deliveries = page.deliveries ?? [];
    notifications.push(...page.notifications);
    const next = page.nextCursor;
    if (next !== null && (!Number.isSafeInteger(next) || next <= 0 || (cursor !== null && next >= cursor))) {
      throw new Error('清单分页回执有误，请重新加载。');
    }
    cursor = next;
    if (cursor !== null) query.set('cursor', String(cursor));
  } while (cursor !== null);
  return {notifications, deliveries};
}

export function noticeDigest(scope: string, notices: FieldNotice[], date: Date) {
  const day = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', dateStyle:'long'}).format(date);
  const compact = (s: string) => s.replace(/\s+/g, ' ').trim();
  return [day + ' · ' + scope + '养护通知（' + notices.length + '项）', ...notices.map((n,i) => {
    const summary = compact(n.summary);
    const text = summary.length > 100 ? summary.slice(0,100) + '…' : summary;
    return (i+1) + '. ' + n.farmName + ' / ' + n.plotName + ' · ' +
      (n.type === 'review_pending' ? '结案依据待复核' : '待办') + ' · ' + compact(n.title) +
      (text && text !== compact(n.title) ? '。' + text : '');
  })].join('\n');
}

export async function copyNoticeSummary(text: string, clipboard: Pick<Clipboard,'writeText'> | undefined, page: Document) {
  if (clipboard?.writeText) {
    try { await clipboard.writeText(text); return; }
    catch { /* Some web-views only permit copying a selected text control. */ }
  }
  const box = page.createElement('textarea');
  box.value = text;
  box.readOnly = true;
  box.style.position = 'fixed';
  box.style.opacity = '0';
  page.body.append(box);
  try {
    box.select();
    if (!page.execCommand('copy')) throw new Error('需要手动复制');
  } finally { box.remove(); }
}
