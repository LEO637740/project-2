import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  CloudRain,
  Leaf,
  MapPin,
  Mountain,
  Radio,
  Video,
} from 'lucide-react';
import type { SnapshotResponse } from './api';
import type { PlotSnapshot } from './model';
import { SimulatedCamera } from './Visuals';
import './crop-workspace.css';

const states: Record<string, string> = {
  created: '待指派',
  assigned: '已指派',
  in_progress: '执行中',
  submitted: '待复核',
  returned: '已退回',
  completed: '已完成',
  cancelled: '已取消',
};

const statusClass = (status: string) =>
  status === 'dry' ? 'amber' : status === 'pest' ? 'red' : status === 'rain' ? 'blue' : 'green';

export function CropPlotDetail({
  data,
  plot,
  onMonitor,
  onVideo,
  onTask,
  onCreate,
  busy,
}: {
  data: SnapshotResponse;
  plot: PlotSnapshot;
  onMonitor: () => void;
  onVideo: () => void;
  onTask: (id?: string) => void;
  onCreate: (kind: 'water' | 'inspect') => void;
  busy: boolean;
}) {
  const detail = data.plotDetails[plot.id];
  const tasks = data.tasks.filter(t => t.plotId === plot.id);
  const latest = detail?.latestActivity;
  const active = tasks.filter(t => !['completed', 'cancelled'].includes(t.status));
  const camera = data.snapshot.plots.findIndex(p => p.id === plot.id) + 1;
  const isFollowUp = data.snapshot.followUpPlotIds.includes(plot.id);
  const isReviewed = data.snapshot.reviewedPlotIds.includes(plot.id);
  const hasPestIssue = isFollowUp || plot.status === 'pest';
  const pestText = isFollowUp
    ? '已复核 · 保留异常持续跟进'
    : plot.status === 'pest' && !plot.needsInspection
      ? '已巡查 · 等待人工复核'
      : plot.status === 'pest'
        ? '疑似叶片异常（待现场巡检复核）'
        : isReviewed
          ? '本次巡检已复核闭环（未见异常）'
          : '本演示场景未设置异常';

  return (
    <section className="cm-card cm-plot-detail" aria-label={`${plot.name}详情`}>
      <div className="cm-card-heading">
        <div>
          <h2>
            <span className="cm-plot-letter">{plot.id}</span>
            {plot.name} · 地块详情
            <span className={`cm-status ${statusClass(plot.status)}`}>{plot.statusLabel}</span>
          </h2>
          <p>{data.snapshot.crop.baseName}</p>
        </div>
        <span className="cm-inline-label">随地图选中地块联动</span>
      </div>
      <dl className="cm-plot-basic-info" aria-label="地块位置与面积">
        <div className="cm-plot-basic-location">
          <dt>
            <MapPin size={13} aria-hidden="true" />
            地块位置
          </dt>
          <dd>
            <span>{data.snapshot.crop.location}</span>
            <strong>{plot.location || '场内方位待补充'}</strong>
          </dd>
        </div>
        <div>
          <dt>
            <Mountain size={13} aria-hidden="true" />
            模拟海拔
          </dt>
          <dd>
            {Number.isFinite(plot.elevation) ? (
              <>
                <strong>{plot.elevation}</strong>
                <span className="cm-plot-basic-unit">m</span>
              </>
            ) : (
              <span>待补充</span>
            )}
          </dd>
        </div>
        <div>
          <dt>基地总面积</dt>
          <dd>
            <strong>{data.snapshot.crop.area}</strong>
            <span className="cm-plot-basic-unit">亩</span>
          </dd>
        </div>
        <div>
          <dt>本地块面积</dt>
          <dd>
            <strong>{plot.area}</strong>
            <span className="cm-plot-basic-unit">亩</span>
          </dd>
        </div>
      </dl>
      <div className="cm-plot-detail-grid">
        <div>
          <div className="cm-plot-detail-meta">
            <span>
              品种：{plot.variety}
              {data.snapshot.crop.id === 'macadamia' ? '（澳洲坚果示例）' : ''}
            </span>
            <span>
              <Radio size={13} />
              {plot.deviceId} · 模拟测点
            </span>
          </div>
          <h3>{plot.recommendation}</h3>
          <p className="cm-plot-detail-reason">{plot.reason}</p>
          <div className="cm-plot-detail-readings">
            <div>
              <small>土壤含水率</small>
              <strong>
                {plot.metrics.moisture.toFixed(1)}
                <em>%</em>
              </strong>
            </div>
            <div>
              <small>土壤温度</small>
              <strong>
                {plot.metrics.soilTemp.toFixed(1)}
                <em>°C</em>
              </strong>
            </div>
            <div>
              <small>土壤 pH</small>
              <strong>{plot.metrics.ph.toFixed(1)}</strong>
            </div>
            <div>
              <small>土壤氮 N</small>
              <strong>
                {Math.round(plot.metrics.nitrogen)}
                <em>mg/kg</em>
              </strong>
            </div>
            <div>
              <small>土壤磷 P</small>
              <strong>
                {Math.round(plot.metrics.phosphorus)}
                <em>mg/kg</em>
              </strong>
            </div>
            <div>
              <small>土壤钾 K</small>
              <strong>
                {Math.round(plot.metrics.potassium)}
                <em>mg/kg</em>
              </strong>
            </div>
          </div>
          <div className={`cm-plot-detail-pest${hasPestIssue ? ' is-alert' : ''}`}>
            {hasPestIssue ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
            <span>
              <Leaf size={13} /> 病虫害监测：<b>{pestText}</b>
            </span>
          </div>
          <div className="cm-plot-detail-weather">
            <CloudRain size={16} />
            <span>
              过去 24 小时模拟累计降雨 {plot.metrics.rainfall.toFixed(1)} mm · 基地模拟预报：{data.snapshot.weather.condition}，未来 24 小时预计降雨{' '}
              {data.snapshot.weather.forecastRain} mm
            </span>
          </div>
          <button className="cm-text-button" onClick={onMonitor}>
            查看完整指标与趋势 <ArrowRight size={14} />
          </button>
        </div>

        <div className="cm-plot-detail-camera">
          <SimulatedCamera
            key={`${data.snapshot.crop.id}-${plot.id}`}
            crop={data.snapshot.crop.id}
            camera={camera}
            scenario={data.snapshot.scenario}
          />
          <button className="cm-text-button" onClick={onVideo}>
            <Video size={14} />
            CAM {String(camera).padStart(2, '0')} · {plot.name} <ArrowRight size={14} />
          </button>
        </div>

        <div className="cm-plot-detail-tasks">
          <h3>
            <ClipboardList size={16} />
            关联养护任务 <span className="cm-count">{active.length} 项进行中</span>
          </h3>
          {tasks.length ? (
            <div>
              {tasks.slice(0, 3).map(t => (
                <button key={t.id} className="cm-plot-task-row" onClick={() => onTask(t.id)}>
                  <span>
                    <strong>{t.kind === 'water' ? '补水养护' : '现场巡检'}</strong>
                    <small>
                      {t.assigneeId ? data.assignees.find(p => p.id === t.assigneeId)?.name || '模拟人员' : '尚未指派'}
                    </small>
                  </span>
                  <span>
                    {states[t.status]} <ArrowRight size={12} />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p>当前地块还没有养护任务。</p>
          )}
          <div className="cm-plot-detail-actions">
            {active.length ? (
              <button className="cm-button cm-button-primary" onClick={() => onTask(active[0].id)}>
                继续处理任务 <ArrowRight size={13} />
              </button>
            ) : plot.needsWater || plot.needsInspection || data.snapshot.followUpPlotIds.includes(plot.id) ? (
              <button
                className="cm-button cm-button-primary"
                disabled={busy}
                onClick={() => onCreate(plot.needsWater ? 'water' : 'inspect')}
              >
                创建{plot.needsWater ? '补水' : '巡检'}任务 <ArrowRight size={13} />
              </button>
            ) : (
              <span className="cm-text-muted">当前无需新增养护任务</span>
            )}
            <button className="cm-text-button" onClick={() => onTask()}>
              全部任务
            </button>
          </div>
          {latest && (
            <div className="cm-plot-last-action">
              <small>最近处理</small>
              <p>{latest.action}</p>
              <time>{new Date(latest.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
