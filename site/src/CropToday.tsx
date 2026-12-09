import { useState } from 'react';
import { ArrowRight, CalendarDays, ChevronDown, ClipboardList, MapPin, X } from 'lucide-react';
import type { TodayBrief, TodayGroup, TodayItem } from './api';
import './crop-workspace.css';

const groupLabels: Record<TodayGroup, string> = {
  pending: '待安排',
  active: '执行中',
  review: '待复核',
  followUp: '待跟进',
};
const groups: TodayGroup[] = ['pending', 'active', 'review', 'followUp'];

type Props = {
  brief: TodayBrief;
  busy: boolean;
  onAction: (item: TodayItem) => void;
  onPlot: (plotId: string) => void;
  onTasks: () => void;
};

export function CropToday({ brief, busy, onAction, onPlot, onTasks }: Props) {
  const [selected, setSelected] = useState<TodayGroup | null>(null);
  const items = selected ? brief.items.filter(item => item.groups.includes(selected)) : brief.items;

  return (
    <section className="cm-card cm-today" aria-label="今日事项">
      <div className="cm-card-heading">
        <div>
          <h2>
            <CalendarDays size={18} />
            今日事项
            <span className="cm-count">{brief.items.length} 项</span>
          </h2>
          <p>按优先级汇总基地提醒与养护进度，点选状态快速筛选</p>
        </div>
        <button className="cm-text-button" onClick={onTasks}>
          <ClipboardList size={14} />
          养护任务 <ArrowRight size={14} />
        </button>
      </div>
      <div className="cm-today-counts" role="group" aria-label="按事项状态筛选">
        {groups.map(group => {
          const count = brief.counts[group];
          return (
            <button
              key={group}
              className={`group-${group}${count > 0 ? ' has-count' : ''}`}
              aria-pressed={selected === group}
              onClick={() => setSelected(selected === group ? null : group)}
            >
              <strong>{String(count).padStart(2, '0')}</strong>
              <span>{groupLabels[group]}</span>
            </button>
          );
        })}
      </div>
      {selected && (
        <div className="cm-today-filter">
          <span role="status">
            当前筛选：{groupLabels[selected]} · {items.length} 项
          </span>
          <button onClick={() => setSelected(null)}>
            显示全部 <X size={13} />
          </button>
        </div>
      )}
      <div className="cm-today-items">
        {items.map(item => (
          <article key={item.id} className={`cm-today-item priority-${item.priority}`}>
            <span className="cm-today-mark" aria-hidden="true" />
            <div className="cm-today-copy">
              <div className="cm-today-title">
                <h3>{item.title}</h3>
                {item.plotId && <span className="cm-inline-label">{item.plotId} 区</span>}
              </div>
              <p>{item.conclusion}</p>
              <details>
                <summary>
                  查看依据 <ChevronDown size={13} />
                </summary>
                <p>{item.reason}</p>
                {item.sourceRefs.length > 0 && <small>参考记录：{item.sourceRefs.join(' · ')}</small>}
              </details>
            </div>
            <div className="cm-today-actions">
              {item.plotId && item.action.type !== 'plot' && (
                <button className="cm-text-button" onClick={() => onPlot(item.plotId!)}>
                  <MapPin size={13} />
                  {item.plotId} 区详情
                </button>
              )}
              <button
                className={`cm-button ${item.priority === 'high' ? 'cm-button-primary' : 'cm-button-white'}`}
                disabled={busy}
                onClick={() => onAction(item)}
              >
                {item.action.label}
                <ArrowRight size={14} />
              </button>
            </div>
          </article>
        ))}
        {!items.length && (
          <p className="cm-today-empty">
            {selected ? `当前没有“${groupLabels[selected]}”事项。` : '当前没有待处理事项，各监测地块状态平稳。'}
          </p>
        )}
      </div>
    </section>
  );
}
