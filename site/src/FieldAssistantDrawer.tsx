import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Bot, MessageCircle, Send, Sparkles, X } from 'lucide-react';
import type { CropKey } from './model';
import { cropNames, showDate } from './fieldTypes';
import type { FieldAssistantReply } from './fieldTypes';

type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  scope?: FieldAssistantReply['scope'];
  totals?: FieldAssistantReply['totals'];
  at?: string;
  error?: boolean;
};

const scopeLabels: Record<FieldAssistantReply['scope'], string> = {
  all_crops: '咖啡 · 茶树 · 坚果全作物汇总',
  crop: '按指定作物查询',
  farm: '按指定基地查询',
  plot: '按指定地块查询',
};

export function FieldAssistantDrawer({
  open,
  onClose,
  token,
  crop,
  farmId,
  plotId,
  plotName,
}: {
  open: boolean;
  onClose: () => void;
  token: string;
  crop: CropKey;
  farmId?: string;
  plotId?: string;
  plotName?: string;
}) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  if (!open) return null;

  const quickQuestions = [
    '今天有什么安排',
    `${cropNames[crop]}现在哪些地块需要浇水或打药`,
    plotName ? '当前地块的实测情况怎么样' : farmId ? '当前基地今天有什么安排' : '哪里需要打药',
  ];

  async function ask(raw: string) {
    const text = raw.trim();
    if (!text || busy) return;
    setQuestion('');
    const userMsg: Message = { id: `u-${Date.now()}`, role: 'user', text };
    setMessages(prev => [...prev, userMsg]);
    setBusy(true);
    window.setTimeout(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }), 30);

    try {
      const payload: Record<string, string> = { question: text, crop };
      if (farmId) payload.farmId = farmId;
      if (plotId) payload.plotId = plotId;

      const response = await fetch('/api/field/assistant', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        cache: 'no-store',
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.answer) {
        throw new Error(body?.error?.message || '助手查询失败，请稍后重试。');
      }
      const reply = body as FieldAssistantReply;
      setMessages(prev => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: reply.answer,
          scope: reply.scope,
          totals: reply.totals,
          at: reply.generatedAt,
        },
      ]);
    } catch (err) {
      setMessages(prev => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : '无法连接现场助手服务。',
          error: true,
        },
      ]);
    } finally {
      setBusy(false);
      window.setTimeout(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }), 40);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void ask(question);
  }

  return (
    <div className="fm-drawer-backdrop" role="dialog" aria-modal="true" aria-label="现场智能助手">
      <div className="fm-drawer">
        <header className="fm-drawer-head">
          <div className="fm-drawer-title">
            <span className="fm-drawer-icon">
              <Bot size={18} />
            </span>
            <div>
              <strong>现场养护助手</strong>
              <span>可按作物、基地或地块查询养护待办</span>
            </div>
          </div>
          <button type="button" className="fm-icon-btn" onClick={onClose} aria-label="关闭助手">
            <X size={18} />
          </button>
        </header>

        <div className="fm-drawer-quick">
          <span className="fm-drawer-quick-label">
            <Sparkles size={13} />
            快捷提问
          </span>
          <div className="fm-chip-row">
            {quickQuestions.map(q => (
              <button key={q} type="button" className="fm-chip" disabled={busy} onClick={() => void ask(q)}>
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="fm-drawer-messages" ref={listRef}>
          {messages.length === 0 ? (
            <div className="fm-drawer-empty">
              <MessageCircle size={28} />
              <p>问“今天有什么安排”可查看三类作物的待办。问“哪里需要浇水”可查看需要补水的地块，也可以直接输入基地或地块名称。</p>
            </div>
          ) : (
            messages.map(msg => (
              <div key={msg.id} className={`fm-msg fm-msg--${msg.role}${msg.error ? ' is-error' : ''}`}>
                {msg.scope && (
                  <div className="fm-msg-meta">
                    <span className="fm-scope-tag">{scopeLabels[msg.scope]}</span>
                    {msg.totals && (
                      <span className="fm-scope-counts">
                        待办 {msg.totals.openTasks}
                        {msg.totals.waterTasks > 0 && ` · 补水 ${msg.totals.waterTasks}`}
                        {msg.totals.sprayTasks > 0 && ` · 排查/打药 ${msg.totals.sprayTasks}`}
                      </span>
                    )}
                  </div>
                )}
                <div className="fm-msg-body">{msg.text}</div>
                {msg.at && <time className="fm-msg-time">{showDate(msg.at)}</time>}
              </div>
            ))
          )}
          {busy && (
            <div className="fm-msg fm-msg--assistant">
              <div className="fm-msg-body">正在汇总基地最新实测与养护待办…</div>
            </div>
          )}
        </div>

        <form className="fm-drawer-input" onSubmit={onSubmit}>
          <input
            type="text"
            value={question}
            onChange={e => setQuestion(e.target.value)}
            placeholder="例如：今天有什么安排？"
            disabled={busy}
          />
          <button type="submit" className="fm-primary" disabled={busy || !question.trim()}>
            <Send size={15} />
            发送
          </button>
        </form>
      </div>
    </div>
  );
}
