import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';

type Crop = 'coffee' | 'tea' | 'macadamia';
type Scenario = 'normal' | 'dry' | 'rain' | 'pest';

const plots = [
  { id: 'A', points: '118,90 328,67 347,185 142,206', x: 235, y: 136 },
  { id: 'B', points: '351,65 613,91 586,191 370,184', x: 487, y: 130 },
  { id: 'C', points: '149,226 349,204 375,324 194,347', x: 263, y: 271 },
  { id: 'D', points: '374,204 580,212 645,327 398,325', x: 496, y: 268 },
];

export interface MapPlotSummary {
  name?: string;
  moisture?: number;
  statusLabel?: string;
}

export interface TrendPoint {
  label: string;
  value: number;
  timestamp?: number;
  source?: string;
}

/** A schematic map; deliberately avoids presenting invented satellite imagery as live GIS. */
export function FarmMap({
  crop,
  selectedPlot,
  onSelect,
  statuses = {},
  plotSummaries = {},
  large = false,
}: {
  crop: Crop;
  selectedPlot: string;
  onSelect: (id: string) => void;
  statuses?: Record<string, string>;
  plotSummaries?: Record<string, MapPlotSummary>;
  large?: boolean;
}) {
  const uid = `map-${useId().replace(/:/g, '')}`;
  const [hovered, setHovered] = useState<string | null>(null);
  const fill = crop === 'tea' ? '#6c8f60' : crop === 'coffee' ? '#7f9066' : '#7b9068';

  return (
    <div
      className="cm-farm-map"
      style={{ position: 'relative', width: '100%', overflow: 'hidden', borderRadius: 12, background: '#e7ecdd' }}
    >
      <svg
        viewBox="0 0 760 400"
        role="group"
        aria-label="农场四个地块示意图，选择地块查看监测数据"
        style={{ display: 'block', width: '100%', minHeight: large ? 350 : 230 }}
      >
        <defs>
          <linearGradient id={`${uid}-land`} x2="1" y2="1">
            <stop stopColor="#ebf0e2" />
            <stop offset="1" stopColor="#dde6d4" />
          </linearGradient>
          <linearGradient id={`${uid}-selected`} x2="0.7" y2="1">
            <stop stopColor="#4c8160" />
            <stop offset="1" stopColor="#26543d" />
          </linearGradient>
          <linearGradient id={`${uid}-hover`} x2="0.7" y2="1">
            <stop stopColor="#6c8f62" />
            <stop offset="1" stopColor="#4c7453" />
          </linearGradient>
          <pattern
            id={`${uid}-rows`}
            width={crop === 'macadamia' ? 23 : 14}
            height={crop === 'macadamia' ? 23 : 14}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-8)"
          >
            {crop === 'macadamia' ? (
              <>
                <circle cx="11" cy="11" r="6" fill="#234837" opacity=".42" />
                <circle cx="9" cy="9" r="4" fill="#b4c59a" opacity=".32" />
              </>
            ) : (
              <>
                <path
                  d="M0 4H30 M0 7H30"
                  stroke="#2a553d"
                  strokeWidth={crop === 'tea' ? 4 : 3}
                  opacity=".45"
                />
                <path d="M0 2H30" stroke="#b9ca93" opacity=".45" />
              </>
            )}
          </pattern>
          <filter id={`${uid}-shadow`} x="-30%" y="-50%" width="160%" height="220%">
            <feDropShadow dx="0" dy="3" stdDeviation="5" floodColor="#183d2a" floodOpacity=".18" />
          </filter>
          {plots.map(p => (
            <clipPath key={p.id} id={`${uid}-${p.id}`}>
              <polygon points={p.points} />
            </clipPath>
          ))}
        </defs>

        <rect width="760" height="400" fill={`url(#${uid}-land)`} />

        {/* Subtle topographic contour lines */}
        <g fill="none" stroke="#b5c6a7" strokeWidth="1" opacity=".52">
          {[0, 1, 2, 3, 4, 5].map(i => (
            <path
              key={i}
              d={`M${-70 + i * 15},${40 + i * 14} C100,${-40 + i * 12} 154,${45 + i * 16} 234,${20 + i * 15} S570,${-30 + i * 15} 815,${56 + i * 16}`}
            />
          ))}
          {[0, 1, 2, 3, 4, 5].map(i => (
            <path
              key={i}
              d={`M${580 + i * 12},-30 C${650 + i * 10},80 ${580 + i * 15},170 ${650 + i * 13},240 S${650 + i * 14},350 ${750 + i * 12},420`}
            />
          ))}
          {[0, 1, 2, 3].map(i => (
            <path
              key={i}
              d={`M50,${340 + i * 16} C180,${260 + i * 20} 290,${410 + i * 12} 590,${363 + i * 16}`}
            />
          ))}
        </g>

        {/* Stream */}
        <path d="M-40 136C80 154 28 225 94 283S152 354 124 430" fill="none" stroke="#c3d7cb" strokeWidth="31" />
        <path d="M-40 136C80 154 28 225 94 283S152 354 124 430" fill="none" stroke="#92b9b2" strokeWidth="19" />
        <path d="M-40 134C80 152 28 222 94 280S152 352 124 430" fill="none" stroke="#e4f1e6" strokeWidth="2" opacity=".7" />

        {/* Perimeter trees */}
        <g opacity=".7" fill="#b1c39d">
          {Array.from({ length: 42 }, (_, i) => (
            <circle
              key={i}
              cx={i < 21 ? 18 + ((i * 41) % 674) : 658 + ((i * 11) % 80)}
              cy={i < 21 ? 17 + ((i * 17) % 31) : 120 + ((i * 37) % 220)}
              r={7 + (i % 5)}
            />
          ))}
        </g>

        {/* Access paths */}
        <path
          d="M96 67L130 214 182 367M333 44L359 194 391 351M128 217L364 194 604 204 671 338M176 364L665 344"
          fill="none"
          stroke="#c4c8b6"
          strokeWidth="15"
          strokeLinejoin="round"
        />
        <path
          d="M96 67L130 214 182 367M333 44L359 194 391 351M128 217L364 194 604 204 671 338M176 364L665 344"
          fill="none"
          stroke="#f8f5e9"
          strokeWidth="10"
          strokeLinejoin="round"
        />

        {/* Plot polygons */}
        {plots.map(p => {
          const selected = p.id === selectedPlot;
          const isHover = hovered === p.id && !selected;
          const status = statuses[p.id] || '';
          const summary = plotSummaries[p.id];
          const alert = /pest|异常|高风险|严重|危险|告警|critical|danger|high/i.test(status);
          const warning = !alert && /dry|预警|关注|注意|中风险|偏|warning|medium|watch/i.test(status);
          const indicator = alert ? '#d46a49' : warning ? '#d89b2b' : status === 'rain' ? '#4a88a8' : '#589763';
          const hasMoisture = typeof summary?.moisture === 'number' && Number.isFinite(summary.moisture);
          const badgeWidth = hasMoisture ? 140 : 94;
          const labelText = summary?.name ? `${p.id} · ${summary.name.slice(0, 4)}` : `${p.id} 地块`;

          return (
            <g
              key={p.id}
              className={`cm-map-plot${selected ? ' is-selected' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`地块 ${p.id}${summary?.name ? ` ${summary.name}` : ''}${summary?.statusLabel ? `，${summary.statusLabel}` : status ? `，${status}` : ''}${hasMoisture ? `，含水率 ${summary!.moisture!.toFixed(1)}%` : ''}`}
              aria-pressed={selected}
              onClick={() => onSelect(p.id)}
              onMouseEnter={() => setHovered(p.id)}
              onMouseLeave={() => setHovered(prev => (prev === p.id ? null : prev))}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(p.id);
                }
              }}
              style={{ cursor: 'pointer', outlineOffset: 4 }}
            >
              <title>
                {`${summary?.name ? `${p.id}区 · ${summary.name}` : `地块 ${p.id}`}${summary?.statusLabel ? ` · ${summary.statusLabel}` : status ? ` · ${status}` : ''}${hasMoisture ? ` · 含水率 ${summary!.moisture!.toFixed(1)}%` : ''}，点击查看详情`}
              </title>
              <polygon
                points={p.points}
                fill={selected ? `url(#${uid}-selected)` : isHover ? `url(#${uid}-hover)` : fill}
                stroke={selected ? '#fffef8' : isHover ? '#f0f4e6' : '#d6dfc9'}
                strokeWidth={selected ? 4 : isHover ? 3 : 2}
                filter={selected || isHover ? `url(#${uid}-shadow)` : undefined}
              />
              <rect
                x="80"
                y="40"
                width="620"
                height="330"
                clipPath={`url(#${uid}-${p.id})`}
                fill={`url(#${uid}-rows)`}
                opacity={selected ? 0.92 : isHover ? 0.78 : 0.58}
              />

              {/* Plot badge pill */}
              <g transform={`translate(${p.x},${p.y})`} filter={`url(#${uid}-shadow)`} pointerEvents="none">
                <rect
                  x={-badgeWidth / 2}
                  y="-22"
                  width={badgeWidth}
                  height="44"
                  rx="11"
                  fill={selected ? '#fffef9' : '#f7f8ef'}
                  stroke={selected ? '#2c6144' : 'none'}
                  strokeWidth={selected ? 1.6 : 0}
                  opacity={selected ? 1 : 0.96}
                />
                <circle cx={-badgeWidth / 2 + 15} cy="0" r="4.5" fill={indicator} />
                {hasMoisture ? (
                  <>
                    <text
                      x={-badgeWidth / 2 + 26}
                      y="-2"
                      fill="#1e3d2d"
                      fontSize="13.5"
                      fontWeight="650"
                      fontFamily="inherit"
                    >
                      {labelText}
                    </text>
                    <text
                      x={-badgeWidth / 2 + 26}
                      y="14"
                      fill={warning || alert ? '#965c1e' : '#4a6553'}
                      fontSize="11.5"
                      fontWeight="600"
                      fontFamily="inherit"
                    >
                      水分 {summary!.moisture!.toFixed(1)}%
                    </text>
                  </>
                ) : (
                  <text x="6" y="5" fill="#1e3d2d" textAnchor="middle" fontSize="13.5" fontWeight="650" fontFamily="inherit">
                    {p.id} 地块
                  </text>
                )}
              </g>

              {/* Sensor node */}
              <g transform={`translate(${p.x + 68},${p.y + 38})`} pointerEvents="none">
                {(alert || warning) && (
                  <circle className="cm-map-pulse" r="13" fill="none" stroke={indicator} strokeWidth="2" opacity=".55" />
                )}
                <circle r="10" fill="#fff" opacity=".25" />
                <circle r="5.5" fill="#fafaf2" />
                <circle r="3" fill={indicator} />
              </g>
            </g>
          );
        })}

        {/* Compass rose */}
        <g transform="translate(690 42)" fill="#49654a">
          <text x="0" y="-12" textAnchor="middle" fontSize="11" fontWeight="700">
            N
          </text>
          <path d="M0 0L-6 20 0 16 6 20Z" fill="#355b3e" />
          <path d="M0 0V16L6 20Z" fill="#a2b494" />
        </g>

        {/* Scale note */}
        <g transform="translate(27 367)" fill="#4e664f" fontFamily="inherit">
          <path d="M0-5V0H73V-5M36-4V0" fill="none" stroke="#4e664f" strokeWidth="1.5" />
          <text y="15" fontSize="11" fontWeight="500">
            示意地图 · 非测绘比例
          </text>
        </g>

        {/* Sensor legend */}
        <g transform="translate(626 371)" fontSize="11" fill="#4b644d" fontFamily="inherit" fontWeight="500">
          <circle r="3.5" fill="#588e62" />
          <text x="10" y="4">
            监测节点
          </text>
        </g>
      </svg>
    </div>
  );
}

const seriesPalette = ['#3a7f9c', '#6a8f54', '#b47c44', '#866da3', '#528b7a'];

export function TrendChart({
  points,
  color = '#397959',
  unit = '',
  compact = false,
  showStats = true,
  windowLabel,
}: {
  points: TrendPoint[];
  color?: string;
  unit?: string;
  compact?: boolean;
  showStats?: boolean;
  windowLabel?: string;
}) {
  const uid = `chart-${useId().replace(/:/g, '')}`;
  const svgBoxRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(compact ? 96 : 600);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = svgBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const next = Math.round(el.clientWidth);
      if (next > 20) setMeasuredWidth(next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const data = useMemo(() => points.filter(p => Number.isFinite(p.value)), [points]);

  const hasTimestamps = useMemo(
    () => data.length > 0 && data.every(p => typeof p.timestamp === 'number' && Number.isFinite(p.timestamp)),
    [data],
  );

  const timeBounds = useMemo(() => {
    if (!hasTimestamps) return { minT: 0, maxT: 1, sameInstant: false };
    const ts = data.map(p => p.timestamp!);
    const minT = Math.min(...ts);
    const maxT = Math.max(...ts);
    return { minT, maxT, sameInstant: maxT === minT };
  }, [data, hasTimestamps]);

  const sourceGroups = useMemo(() => {
    const sources = Array.from(new Set(data.map(p => p.source).filter((s): s is string => Boolean(s))));
    if (sources.length <= 1) return null;
    return sources.map((src, idx) => ({
      source: src,
      color: idx === 0 ? color : seriesPalette[idx % seriesPalette.length],
      indices: data.map((p, i) => (p.source === src ? i : -1)).filter(i => i >= 0),
    }));
  }, [data, color]);

  const w = Math.max(compact ? 56 : 240, measuredWidth);
  const h = compact ? 32 : 216;
  const pad = compact ? { l: 2, r: 2, t: 4, b: 4 } : { l: 44, r: 18, t: 22, b: 32 };
  const plotW = Math.max(1, w - pad.l - pad.r);
  const plotH = Math.max(1, h - pad.t - pad.b);

  const x = (i: number) => {
    if (hasTimestamps) {
      if (timeBounds.sameInstant) return pad.l + plotW / 2;
      return pad.l + ((data[i].timestamp! - timeBounds.minT) / (timeBounds.maxT - timeBounds.minT)) * plotW;
    }
    return pad.l + (i / Math.max(data.length - 1, 1)) * plotW;
  };

  const tickCount = w < 380 ? 4 : 6;
  const step = Math.max(1, Math.ceil(data.length / tickCount));

  // Keep all hooks above early return to satisfy Rules of Hooks.
  const xTickIndices = useMemo(() => {
    if (compact || !data.length) return [] as number[];
    if (hasTimestamps && timeBounds.sameInstant) return [0];
    const chosen: number[] = [];
    let lastX = -Infinity;
    const minGap = w < 380 ? 64 : 76;
    for (let i = 0; i < data.length; i++) {
      const isLast = i === data.length - 1;
      const candidate = i === 0 || isLast || (!hasTimestamps && i % step === 0) || hasTimestamps;
      if (!candidate) continue;
      const cx = hasTimestamps
        ? pad.l + ((data[i].timestamp! - timeBounds.minT) / (timeBounds.maxT - timeBounds.minT)) * plotW
        : pad.l + (i / Math.max(data.length - 1, 1)) * plotW;
      if (isLast) {
        if (chosen.length && cx - lastX < minGap * 0.7) chosen.pop();
        chosen.push(i);
      } else if (cx - lastX >= minGap) {
        chosen.push(i);
        lastX = cx;
      }
    }
    return chosen;
  }, [compact, data, hasTimestamps, pad.l, plotW, step, timeBounds.maxT, timeBounds.minT, timeBounds.sameInstant, w]);

  if (!data.length) {
    return (
      <div
        className="cm-chart-empty"
        style={{
          minHeight: compact ? 24 : 190,
          display: 'grid',
          placeItems: 'center',
          color: '#6e7f6d',
          fontSize: 12,
        }}
      >
        暂无监测记录
      </div>
    );
  }

  const values = data.map(p => p.value);
  const dataMin = Math.min(...values);
  const dataMax = Math.max(...values);
  const dataAvg = values.reduce((acc, v) => acc + v, 0) / values.length;
  const span = dataMax - dataMin;
  const min = dataMin < 0 ? dataMin * 1.12 : Math.max(0, dataMin - (span || Math.max(Math.abs(dataMax) * 0.25, 4)) * 0.45);
  const max = dataMax + (dataMax - min || 1) * 0.16;

  const y = (v: number) => pad.t + ((max - v) / (max - min || 1)) * plotH;

  const buildPath = (indices: number[]) =>
    indices
      .map((idx, pos) => {
        const cx = x(idx);
        const cy = y(data[idx].value);
        if (pos === 0) return `M${cx.toFixed(1)} ${cy.toFixed(1)}`;
        const prevIdx = indices[pos - 1];
        const px = x(prevIdx);
        const py = y(data[prevIdx].value);
        const mx = (px + cx) / 2;
        return `C${mx.toFixed(1)} ${py.toFixed(1)}, ${mx.toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`;
      })
      .join(' ');

  const allIndices = data.map((_, i) => i);
  const singlePath = !sourceGroups ? buildPath(allIndices) : '';
  const current = active !== null ? data[active] : undefined;
  const format = (v: number) => (Math.abs(v) >= 100 ? String(Math.round(v)) : Number(v.toFixed(1)).toString());

  // Scale clientX/clientY directly against SVG's actual rendered box (no outer padding mismatch).
  const updatePointer = (clientX: number, clientY: number, rect: DOMRect) => {
    if (compact || !rect.width) return;
    const svgX = ((clientX - rect.left) / rect.width) * w;
    const svgY = ((clientY - rect.top) / Math.max(rect.height, 1)) * h;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < data.length; i++) {
      const dx = x(i) - svgX;
      const dy = (y(data[i].value) - svgY) * (sourceGroups ? 0.45 : 0.08);
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    setActive(best);
  };

  const tooltipLeftPct = current && active !== null ? Math.max(18, Math.min(82, (x(active) / w) * 100)) : 50;

  return (
    <div className="cm-trend-chart" style={{ position: 'relative', width: '100%' }}>
      {!compact && (showStats || windowLabel || sourceGroups) && (
        <div className="cm-chart-stats" aria-label="区间统计">
          {windowLabel && <span className="cm-chart-window">{windowLabel}</span>}
          {sourceGroups && (
            <span className="cm-chart-sources">
              {sourceGroups.map(g => (
                <em key={g.source}>
                  <i style={{ background: g.color }} />
                  {g.source}
                </em>
              ))}
            </span>
          )}
          {showStats && (
            <span className="cm-chart-minmax">
              <span>
                最低 <b>{format(dataMin)}</b>
                {unit}
              </span>
              <span>
                均值 <b>{format(dataAvg)}</b>
                {unit}
              </span>
              <span>
                最高 <b>{format(dataMax)}</b>
                {unit}
              </span>
            </span>
          )}
        </div>
      )}
      <div ref={svgBoxRef} style={{ position: 'relative', width: '100%' }}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width={w}
          height={h}
          role="img"
          aria-label={`监测趋势，${data.map(p => `${p.source ? `${p.source} ` : ''}${p.label} ${p.value}${unit}`).join('，')}`}
          style={{ display: 'block', width: '100%', height: compact ? '100%' : h, overflow: 'visible', touchAction: 'pan-y' }}
          onPointerDown={e => updatePointer(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())}
          onPointerMove={e => updatePointer(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())}
          onPointerLeave={() => setActive(null)}
        >
          <defs>
            <linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor={color} stopOpacity={compact ? '.24' : '.18'} />
              <stop offset="1" stopColor={color} stopOpacity=".01" />
            </linearGradient>
          </defs>
          {!compact &&
            Array.from({ length: 4 }, (_, i) => {
              const v = min + ((max - min) * i) / 3;
              const yy = y(v);
              return (
                <g key={i}>
                  <line x1={pad.l} y1={yy} x2={w - pad.r} y2={yy} stroke="#e3e9de" strokeDasharray={i === 0 ? undefined : '3 5'} />
                  <text x={pad.l - 9} y={yy + 3.5} fontSize="11" fill="#6d7e6c" textAnchor="end" fontFamily="inherit">
                    {format(v)}
                  </text>
                </g>
              );
            })}
          {!sourceGroups ? (
            <>
              <path
                d={`${singlePath} L${x(data.length - 1).toFixed(1)} ${(h - pad.b).toFixed(1)} L${x(0).toFixed(1)} ${(h - pad.b).toFixed(1)} Z`}
                fill={`url(#${uid})`}
              />
              <path
                d={singlePath}
                fill="none"
                stroke={color}
                strokeWidth={compact ? 2.1 : 2.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : (
            sourceGroups.map(group => (
              <g key={group.source}>
                {group.indices.length > 1 && (
                  <path
                    d={buildPath(group.indices)}
                    fill="none"
                    stroke={group.color}
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {group.indices.map(idx => (
                  <circle
                    key={idx}
                    cx={x(idx)}
                    cy={y(data[idx].value)}
                    r="3.5"
                    fill={group.color}
                    stroke="#fffefb"
                    strokeWidth="1.6"
                  />
                ))}
              </g>
            ))
          )}
          {!compact &&
            xTickIndices.map(i => {
              const isFirst = i === 0;
              const isLast = i === data.length - 1;
              return (
                <text
                  key={i}
                  x={x(i)}
                  y={h - 9}
                  fontSize="11"
                  textAnchor={isFirst ? 'start' : isLast ? 'end' : 'middle'}
                  fill="#697b68"
                  fontFamily="inherit"
                >
                  {data[i].label}
                </text>
              );
            })}
          {!compact && unit && (
            <text x={pad.l} y="12" fontSize="11" fill="#6f816d" fontFamily="inherit">
              {unit}
            </text>
          )}
          {!compact && !sourceGroups && (
            <circle
              cx={x(data.length - 1)}
              cy={y(data[data.length - 1].value)}
              r="3.5"
              fill={color}
              stroke="#fffefb"
              strokeWidth="2"
              opacity={active === null ? 0.9 : 0.35}
            />
          )}
          {current && active !== null && (
            <g>
              <line
                x1={x(active)}
                x2={x(active)}
                y1={pad.t}
                y2={h - pad.b}
                stroke={color}
                strokeOpacity=".35"
                strokeDasharray="3 4"
              />
              <circle cx={x(active)} cy={y(current.value)} r="9" fill={color} opacity=".14" />
              <circle cx={x(active)} cy={y(current.value)} r="5" fill={color} stroke="#fffefb" strokeWidth="2.2" />
            </g>
          )}
        </svg>
        {current && active !== null && (
          <div
            role="status"
            className="cm-chart-tooltip"
            style={{
              position: 'absolute',
              left: `${tooltipLeftPct}%`,
              top: compact ? -14 : 6,
              transform: 'translateX(-50%)',
              padding: '6px 11px',
              borderRadius: 8,
              background: '#1c3b2c',
              color: '#f5f9ef',
              fontSize: 12,
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
              boxShadow: '0 6px 20px rgba(20, 44, 31, 0.22)',
              zIndex: 2,
            }}
          >
            {current.source && <span style={{ opacity: 0.72, marginRight: 6 }}>{current.source} ·</span>}
            <span style={{ opacity: 0.82 }}>{current.label}</span>
            <strong style={{ marginLeft: 8, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}>
              {format(current.value)}
              {unit}
            </strong>
          </div>
        )}
      </div>
    </div>
  );
}

function noise(seed: number) {
  const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function drawFarm(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  crop: Crop,
  camera: number,
  time: number,
  scenario: Scenario = 'normal',
) {
  const w = width,
    h = height,
    horizon = h * (0.33 + (camera % 3) * 0.025);
  const sky = ctx.createLinearGradient(0, 0, 0, horizon + 45);
  if (scenario === 'rain') {
    sky.addColorStop(0, '#8ba6ae');
    sky.addColorStop(0.7, '#b4c6c4');
    sky.addColorStop(1, '#cfd7ce');
  } else if (scenario === 'dry') {
    sky.addColorStop(0, '#9fc4c6');
    sky.addColorStop(0.65, '#dbe3c7');
    sky.addColorStop(1, '#f4ebd0');
  } else {
    sky.addColorStop(0, '#a5c8c8');
    sky.addColorStop(0.7, '#d5e0c9');
    sky.addColorStop(1, '#ede8cf');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  if (scenario !== 'rain') {
    const glow = ctx.createRadialGradient(w * 0.75, h * 0.12, 4, w * 0.75, h * 0.12, w * 0.32);
    glow.addColorStop(0, scenario === 'dry' ? '#fff4be96' : '#fff6d272');
    glow.addColorStop(1, '#fff6d200');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, horizon);
  }

  // Distant mountain layers keep a clear horizon while giving the scene depth.
  const mountainColors =
    scenario === 'rain' ? ['#7e9692', '#68827a', '#516c5e'] : ['#97afa1', '#7f9c88', '#627f68'];
  for (let layer = 0; layer < 3; layer++) {
    ctx.beginPath();
    ctx.moveTo(0, horizon + 35);
    for (let i = 0; i <= 40; i++) {
      const xx = (i / 40) * w;
      const yy =
        horizon -
        32 +
        layer * 18 -
        (Math.sin(i * 0.19 + layer * 1.3 + camera) * 20 + Math.sin(i * 0.51 + layer) * 9);
      ctx.lineTo(xx, yy);
    }
    ctx.lineTo(w, horizon + 50);
    ctx.closePath();
    ctx.fillStyle = mountainColors[layer];
    ctx.fill();
  }

  const field = ctx.createLinearGradient(0, horizon, 0, h);
  field.addColorStop(0, '#82905a');
  field.addColorStop(0.6, '#77834e');
  field.addColorStop(1, '#677849');
  ctx.fillStyle = field;
  ctx.fillRect(0, horizon + 20, w, h - horizon);

  const vanX = w * (0.36 + (camera % 4) * 0.09),
    vanY = horizon + 8;
  const perspective = (lane: number, depth: number) => ({
    x: vanX + lane * w * 0.092 * depth,
    y: vanY + Math.pow(depth, 1.5) * (h - vanY),
  });

  // Soil lanes and plant rows share the same perspective rather than floating over a photograph.
  for (let lane = -13; lane < 13; lane++) {
    const a = perspective(lane - 0.23, 0.03),
      b = perspective(lane + 0.23, 0.03),
      c = perspective(lane + 0.23, 1.5),
      d = perspective(lane - 0.23, 1.5);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.closePath();
    ctx.fillStyle = lane === 3 ? '#b6ad82' : '#939268';
    ctx.fill();
  }

  if (crop === 'tea') {
    for (let lane = -15; lane <= 15; lane++) {
      if (lane === 3) continue;
      const a = perspective(lane, 0.045),
        b = perspective(lane + 0.72, 0.045),
        c = perspective(lane + 0.72, 1.45),
        d = perspective(lane, 1.45);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fillStyle = lane % 2 ? '#526d39' : '#5d7940';
      ctx.fill();
      for (let i = 1; i <= 39; i++) {
        const dep = i / 28,
          p = perspective(lane + 0.35, dep),
          size = 4 + dep * 17;
        const sway = Math.sin(time * 0.8 + lane + i) * dep;
        ctx.fillStyle = '#283f27';
        ctx.beginPath();
        ctx.ellipse(p.x + 6 * dep, p.y + 7 * dep, size * 1.15, size * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = i % 3 === 0 ? '#759449' : '#688744';
        ctx.beginPath();
        ctx.ellipse(p.x + sway, p.y - 3 * dep, size * 1.2, size * 0.67, -0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9daf5d66';
        ctx.beginPath();
        ctx.ellipse(p.x - size * 0.2, p.y - size * 0.25, size * 0.7, size * 0.28, -0.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    for (let row = 1; row <= 13; row++) {
      const depth = row / 11;
      for (let lane = -13; lane <= 13; lane++) {
        if (lane === 3 || (crop === 'macadamia' && lane % 2 !== 0)) continue;
        const p = perspective(lane + 0.4, depth),
          seed = lane * 5 + row * 13 + camera;
        if (p.x < -150 || p.x > w + 150) continue;
        const size = (crop === 'macadamia' ? 40 : 25) * depth + 2;
        const sway = Math.sin(time * 1.1 + seed) * depth * 1.8;
        ctx.fillStyle = '#31452a45';
        ctx.beginPath();
        ctx.ellipse(p.x + size * 0.6, p.y + 5, size * 1.3, size * 0.3, 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#645b36';
        ctx.lineWidth = Math.max(1, depth * 3);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + sway, p.y - size * 1.15);
        ctx.stroke();
        for (let cluster = 0; cluster < 8; cluster++) {
          const angle = (cluster / 8) * Math.PI * 2,
            xx = p.x + sway + Math.cos(angle) * size * 0.4,
            yy = p.y - size + Math.sin(angle) * size * 0.35;
          ctx.fillStyle = ['#365830', '#436a35', '#527d3d', '#628a45'][Math.floor(noise(seed + cluster) * 4)];
          ctx.beginPath();
          ctx.ellipse(xx, yy, size * 0.6, size * 0.5, angle * 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#a0af5d55';
        ctx.beginPath();
        ctx.ellipse(p.x + sway - size * 0.25, p.y - size * 1.42, size * 0.6, size * 0.25, -0.3, 0, Math.PI * 2);
        ctx.fill();
        if (crop === 'coffee' && depth > 0.5) {
          ctx.fillStyle = '#a75535';
          for (let berry = 0; berry < 5; berry++) {
            ctx.beginPath();
            ctx.arc(
              p.x + (noise(seed + berry) - 0.5) * size,
              p.y - size + (noise(seed + berry + 23) - 0.5) * size,
              depth * 1.6,
              0,
              Math.PI * 2,
            );
            ctx.fill();
          }
        }
      }
    }
  }

  // A small station connects the camera view to an instrumented farm.
  const sx = w * 0.79,
    sy = horizon + (h - horizon) * 0.49;
  ctx.strokeStyle = '#bac6b0';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx, sy - 62);
  ctx.stroke();
  ctx.fillStyle = '#d8dfc7';
  ctx.fillRect(sx - 9, sy - 43, 18, 24);
  ctx.fillStyle = '#849b8b';
  ctx.fillRect(sx - 4, sy - 37, 8, 6);
  ctx.save();
  ctx.translate(sx, sy - 61);
  ctx.rotate(-0.18);
  ctx.fillStyle = '#4d6764';
  ctx.fillRect(-15, -8, 30, 14);
  ctx.strokeStyle = '#a4b9a1';
  ctx.lineWidth = 0.7;
  ctx.strokeRect(-15, -8, 30, 14);
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(0, 6);
  ctx.moveTo(-15, -1);
  ctx.lineTo(15, -1);
  ctx.stroke();
  ctx.restore();

  // Gentle simulated rainfall streaks when viewing the rain scenario.
  if (scenario === 'rain') {
    ctx.strokeStyle = 'rgba(235, 246, 248, 0.34)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < 65; i++) {
      const rx = ((noise(i * 19 + camera) * w + time * 140) % (w + 60)) - 30;
      const ry = ((noise(i * 37 + 5) * h + time * 420) % (h + 40)) - 20;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 7, ry + 20);
    }
    ctx.stroke();
  }

  // Soft lens falloff, without fake timestamps or hardware logos burned into the imagery.
  const vignette = ctx.createRadialGradient(w * 0.5, h * 0.4, w * 0.1, w * 0.5, h * 0.45, w * 0.7);
  vignette.addColorStop(0, '#102c1700');
  vignette.addColorStop(1, '#132b173c');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}

export function SimulatedCamera({
  crop,
  camera,
  scenario = 'normal',
  expanded = false,
}: {
  crop: Crop;
  camera: number;
  scenario?: Scenario;
  expanded?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const [paused, setPaused] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [notice, setNotice] = useState('');
  const pausedRef = useRef(false);
  const inViewRef = useRef(true);
  const scenarioRef = useRef<Scenario>(scenario);
  scenarioRef.current = scenario;
  const resumeLoopRef = useRef<(() => void) | null>(null);

  const sceneLabel = useMemo(() => ({ coffee: '咖啡种植区', tea: '茶园种植区', macadamia: '坚果种植区' })[crop], [crop]);

  useEffect(() => {
    pausedRef.current = paused;
    const video = videoRef.current;
    if (video) {
      if (paused) video.pause();
      else if (video.srcObject) void video.play().catch(() => setStreamReady(false));
    }
    if (!paused) resumeLoopRef.current?.();
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current,
      video = videoRef.current,
      frameEl = frameRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !video) return;
    let stream: MediaStream | undefined,
      raf = 0,
      previous = 0,
      sceneTime = 0,
      dead = false;
    canvas.width = 1120;
    canvas.height = 630;
    setStreamReady(false);
    drawFarm(context, canvas.width, canvas.height, crop, camera, 0, scenarioRef.current);
    if (typeof canvas.captureStream === 'function') {
      try {
        stream = canvas.captureStream(24);
        video.srcObject = stream;
        if (!pausedRef.current) {
          void video
            .play()
            .then(() => {
              if (!dead) setStreamReady(true);
            })
            .catch(() => {
              if (!dead) setStreamReady(false);
            });
        }
      } catch {
        setStreamReady(false);
      }
    }

    const canRun = () => !dead && !pausedRef.current && inViewRef.current && !document.hidden;

    const frame = (now: number) => {
      raf = 0;
      if (!canRun()) return;
      if (now - previous >= 1000 / 24) {
        sceneTime += previous ? Math.min((now - previous) / 1000, 0.08) : 0;
        drawFarm(context, canvas.width, canvas.height, crop, camera, sceneTime, scenarioRef.current);
        if (clockRef.current) {
          clockRef.current.textContent = new Date().toLocaleTimeString('zh-CN', {
            hour12: false,
            timeZone: 'Asia/Shanghai',
          });
        }
        previous = now;
      }
      raf = requestAnimationFrame(frame);
    };

    const startLoop = () => {
      if (!raf && canRun()) {
        previous = 0;
        raf = requestAnimationFrame(frame);
      }
    };
    const stopLoop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    resumeLoopRef.current = startLoop;

    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    document.addEventListener('visibilitychange', onVisibility);

    let observer: IntersectionObserver | undefined;
    if (frameEl && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        entries => {
          inViewRef.current = entries.some(entry => entry.isIntersecting);
          if (inViewRef.current) startLoop();
          else stopLoop();
        },
        { threshold: 0.05 },
      );
      observer.observe(frameEl);
    }

    startLoop();
    return () => {
      dead = true;
      resumeLoopRef.current = null;
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibility);
      observer?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      video.srcObject = null;
    };
  }, [crop, camera]);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  const toggleFullscreen = async () => {
    setNotice('');
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (frameRef.current?.requestFullscreen) await frameRef.current.requestFullscreen();
      else setNotice('当前浏览器不支持全屏');
    } catch {
      setNotice('无法进入全屏，请使用浏览器全屏功能');
    }
  };

  const control: CSSProperties = {
    width: 34,
    height: 32,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid rgba(255,255,255,0.24)',
    borderRadius: 8,
    background: 'rgba(16,38,27,0.45)',
    backdropFilter: 'blur(6px)',
    color: 'white',
    cursor: 'pointer',
  };
  const media: CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' };

  return (
    <div
      ref={frameRef}
      className="cm-camera"
      style={{
        position: 'relative',
        width: '100%',
        aspectRatio: '16 / 9',
        minHeight: expanded ? 330 : 180,
        background: '#4d6845',
        overflow: 'hidden',
        borderRadius: fullscreen ? 0 : 12,
      }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`${sceneLabel}，摄像头 ${camera} 程序绘制的模拟画面`}
        style={{ ...media, position: 'absolute', inset: 0, visibility: streamReady ? 'hidden' : 'visible' }}
      />
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        aria-label={`${sceneLabel}模拟视频`}
        style={{ ...media, position: 'absolute', inset: 0, opacity: streamReady ? 1 : 0 }}
      />
      <div
        style={{
          position: 'absolute',
          inset: '0 0 auto',
          height: 82,
          background: 'linear-gradient(rgba(16,35,27,0.52),transparent)',
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 14,
          top: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          padding: '4px 10px',
          borderRadius: 999,
          background: 'rgba(18, 39, 29, 0.56)',
          backdropFilter: 'blur(6px)',
          color: '#f8faf4',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '.02em',
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: paused ? '#c6cdb9' : '#c9f093',
            boxShadow: paused ? 'none' : '0 0 8px rgba(201,240,147,0.75)',
          }}
        />
        <span>模拟画面</span>
        <span style={{ opacity: 0.45 }}>|</span>
        <span style={{ opacity: 0.92 }}>CAM {String(camera).padStart(2, '0')}</span>
      </div>
      <span
        ref={clockRef}
        style={{
          position: 'absolute',
          top: 13,
          right: 14,
          padding: '3px 8px',
          borderRadius: 6,
          background: 'rgba(18, 39, 29, 0.45)',
          color: '#f5f7ed',
          fontSize: 11,
          fontFamily: 'ui-monospace, SFMono-Regular, monospace',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {new Date().toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })}
      </span>
      {paused && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
            color: '#fff',
          }}
        >
          <span
            style={{
              padding: '8px 14px',
              borderRadius: 9,
              background: 'rgba(20, 48, 34, 0.72)',
              backdropFilter: 'blur(6px)',
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            画面已暂停
          </span>
        </div>
      )}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '28px 14px 12px',
          background: 'linear-gradient(transparent,rgba(14,37,28,0.72))',
          color: '#fff',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            {sceneLabel} · 视角 {camera}
          </div>
          <div style={{ fontSize: 11, marginTop: 2, opacity: 0.82 }}>程序生成预览 · 未连接现场摄像头</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setPaused(v => !v)}
            aria-label={paused ? '播放模拟视频' : '暂停模拟视频'}
            title={paused ? '播放' : '暂停'}
            style={control}
          >
            {paused ? (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                <path d="M5 2.5L13 8 5 13.5Z" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                <rect x="4" y="3" width="3" height="10" rx=".7" />
                <rect x="9" y="3" width="3" height="10" rx=".7" />
              </svg>
            )}
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={fullscreen ? '退出全屏' : '全屏查看模拟视频'}
            title={fullscreen ? '退出全屏' : '全屏'}
            style={control}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path
                d={
                  fullscreen
                    ? 'M1 5H5V1M11 1V5H15M15 11H11V15M5 15V11H1'
                    : 'M6 2H2V6M10 2H14V6M14 10V14H10M6 14H2V10'
                }
              />
            </svg>
          </button>
        </div>
      </div>
      {notice && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: 66,
            left: 12,
            right: 12,
            textAlign: 'center',
            fontSize: 12,
            padding: 8,
            borderRadius: 8,
            color: '#fff',
            background: 'rgba(26, 56, 42, 0.92)',
          }}
        >
          {notice}
        </div>
      )}
    </div>
  );
}
