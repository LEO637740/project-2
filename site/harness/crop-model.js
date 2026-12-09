// Multi-crop simulation fixtures. Backend is the source of truth for monitoring and decisions.

// These farms, observations and thresholds are demonstration fixtures, not agronomic standards.
// Plot locations describe relative positions within each demo base. Elevations
// are simulated metres above sea level, not surveyed coordinates or addresses.
export const cropConfigs= [
  {
    id: 'coffee', name: '咖啡', baseName: '云岭咖啡示范园', location: '云南 · 普洱', area: 30, elevation: 1280,
    subtitle: '从一块咖啡园开始，看见每一处变化', icon: '☕',
    plots: [
      { id: 'A', name: '东坡一号地', location: '基地东侧坡地', elevation: 1315, area: 8, variety: '卡蒂姆' },
      { id: 'B', name: '南坡二号地', location: '基地南侧缓坡', elevation: 1268, area: 7, variety: '卡蒂姆' },
      { id: 'C', name: '溪畔三号地', location: '基地西侧溪畔低地', elevation: 1242, area: 9, variety: '铁皮卡' },
      { id: 'D', name: '北坡四号地', location: '基地北侧坡地', elevation: 1296, area: 6, variety: '波旁' },
    ],
  },
  {
    id: 'tea', name: '茶树', baseName: '青岚茶树示范园', location: '浙江 · 杭州', area: 24, elevation: 460,
    subtitle: '掌握茶园水分、天气与巡检动态', icon: '🍃',
    plots: [
      { id: 'A', name: '向阳一号地', location: '基地南向坡地上段', elevation: 488, area: 6, variety: '龙井43' },
      { id: 'B', name: '山腰二号地', location: '基地中部山腰', elevation: 460, area: 5, variety: '龙井43' },
      { id: 'C', name: '谷地三号地', location: '基地下部谷地', elevation: 428, area: 7, variety: '中茶108' },
      { id: 'D', name: '林边四号地', location: '基地北侧林缘', elevation: 474, area: 6, variety: '鸠坑种' },
    ],
  },
  {
    id: 'macadamia', name: '澳洲坚果', baseName: '澜山坚果示范园', location: '云南 · 临沧', area: 42, elevation: 920,
    subtitle: '把分散的果园观测汇聚到一处', icon: '🌰',
    plots: [
      { id: 'A', name: '东岭一号地', location: '基地东侧山岭', elevation: 951, area: 12, variety: '桂热1号' },
      { id: 'B', name: '南岭二号地', location: '基地南侧缓坡', elevation: 932, area: 10, variety: '桂热1号' },
      { id: 'C', name: '河谷三号地', location: '基地中部河谷低地', elevation: 886, area: 11, variety: '南亚1号' },
      { id: 'D', name: '西岭四号地', location: '基地西侧山岭', elevation: 918, area: 9, variety: '南亚1号' },
    ],
  },
];

export const scenarios= [
  { id: 'normal', name: '日常监测', description: '各地块状态平稳，查看环境数据和变化趋势。' },
  { id: 'dry', name: '持续少雨', description: '两个地块水分偏低，体验提醒与浇水处理。' },
  { id: 'rain', name: '降雨来临', description: '预计未来24小时有雨，关注排水并暂缓浇水。' },
  { id: 'pest', name: '巡检异常', description: '一个地块出现疑似叶片异常，安排现场巡检。' },
];

export const metricConfigs= [
  { key: 'moisture', label: '土壤含水率', unit: '%', decimals: 1, color: '#4c8eaa', min: 0, max: 80 },
  { key: 'soilTemp', label: '土壤温度', unit: '°C', decimals: 1, color: '#b48558', min: 5, max: 45 },
  { key: 'ph', label: '土壤 pH', unit: '', decimals: 1, color: '#9a84ad', min: 3, max: 9 },
  { key: 'nitrogen', label: '土壤氮', unit: 'mg/kg', decimals: 0, color: '#789a5d', min: 0, max: 220 },
  { key: 'phosphorus', label: '土壤磷', unit: 'mg/kg', decimals: 0, color: '#c19a5b', min: 0, max: 100 },
  { key: 'potassium', label: '土壤钾', unit: 'mg/kg', decimals: 0, color: '#ad825d', min: 0, max: 300 },
  { key: 'airTemp', label: '空气温度', unit: '°C', decimals: 1, color: '#c88367', min: 0, max: 45 },
  { key: 'humidity', label: '空气湿度', unit: '%', decimals: 0, color: '#6a9c95', min: 0, max: 100 },
  { key: 'rainfall', label: '24小时降雨', unit: 'mm', decimals: 1, color: '#7997be', min: 0, max: 50 },
];

const profiles= {
  coffee: { moisture: 44, threshold: 35, temperature: 26.4, ph: 5.8, nitrogen: 128, phosphorus: 32, potassium: 176 },
  tea: { moisture: 49, threshold: 38, temperature: 23.8, ph: 5.2, nitrogen: 146, phosphorus: 28, potassium: 162 },
  macadamia: { moisture: 39, threshold: 30, temperature: 27.6, ph: 6.0, nitrogen: 112, phosphorus: 36, potassium: 194 },
};
const round = (value, decimals = 1) => Number(value.toFixed(decimals));
const average = (values) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

export function getSnapshot(
  cropKey,
  scenarioKey,
  treatedPlotIds= [],
  inspectedPlotIds= [],
  reviewedPlotIds = [],
  followUpPlotIds = [],
) {
  const crop = cropConfigs.find(item => item.id === cropKey) ?? cropConfigs[0];
  const profile = profiles[crop.id];
  const rainy = scenarioKey === 'rain';
  const weather = {
    temperature: round(profile.temperature + (scenarioKey === 'dry' ? 5.2 : rainy ? -3.1 : 0)),
    humidity: rainy ? 91 : scenarioKey === 'dry' ? 46 : scenarioKey === 'pest' ? 83 : 72,
    rainProbability: rainy ? 92 : scenarioKey === 'dry' ? 10 : scenarioKey === 'pest' ? 45 : 25,
    forecastRain: rainy ? 22.6 : scenarioKey === 'dry' ? 0.4 : scenarioKey === 'pest' ? 2.4 : 1.2,
    condition: rainy ? '阵雨转中雨' : scenarioKey === 'dry' ? '晴，持续少雨' : scenarioKey === 'pest' ? '多云，湿度偏高' : '晴间多云',
  };
  const treated = new Set(treatedPlotIds);
  const inspected = new Set(inspectedPlotIds);
  const reviewed = new Set(reviewedPlotIds), followUp = new Set(followUpPlotIds);
  const plots= crop.plots.map((plot, index) => {
    let moisture = profile.moisture + [0, 2.4, -1.6, 3.1][index];
    if (scenarioKey === 'dry' && index < 2) moisture = profile.threshold - [10.2, 5.7][index];
    if (rainy) moisture = profile.moisture + 13 + index * 1.4;
    if (treated.has(plot.id)) moisture = Math.max(moisture, profile.threshold + 9.2 + index * 0.8);
    const needsWater = !rainy && moisture < profile.threshold && !treated.has(plot.id);
    const hasPestFlag = scenarioKey === 'pest' && index === 2 && (!reviewed.has(plot.id) || followUp.has(plot.id));
    const needsInspection = hasPestFlag && !inspected.has(plot.id);
    const status= rainy ? 'rain' : hasPestFlag ? 'pest' : needsWater ? 'dry' : 'normal';
    const metrics= {
      moisture: round(moisture),
      soilTemp: round(weather.temperature - 2.8 + index * 0.4),
      ph: round(profile.ph + [0, -0.2, 0.1, 0.2][index]),
      nitrogen: profile.nitrogen + [0, -9, 6, 3][index],
      phosphorus: profile.phosphorus + [0, 3, -2, 1][index],
      potassium: profile.potassium + [0, 8, -6, 12][index],
      airTemp: round(weather.temperature + [0, 0.4, -0.6, 0.2][index]),
      humidity: weather.humidity + [0, -2, 3, -1][index],
      rainfall: rainy ? round(12.8 + index * 0.4) : scenarioKey === 'dry' ? 0 : round(0.8 + index * 0.2),
    };
    let recommendation = '保持日常监测';
    let reason = '当前演示读数平稳，暂无待处理提醒。';
    if (rainy) {
      recommendation = '暂缓浇水，留意低洼处排水';
      reason = `未来24小时预计降雨 ${weather.forecastRain} mm，当前含水率 ${metrics.moisture}%，优先观察雨后变化。`;
    } else if (needsInspection) {
      recommendation = '安排现场巡检，核对叶片情况';
      reason = '本地块有疑似叶片异常的演示标记，需要现场核查；尚未形成病虫害诊断。';
    } else if (needsWater) {
      recommendation = '现场核对土壤后安排浇水';
      reason = `含水率 ${metrics.moisture}% 低于本场景的演示阈值 ${profile.threshold}%，未来24小时预计仅降雨 ${weather.forecastRain} mm。`;
    } else if (reviewed.has(plot.id)) {
      recommendation = followUp.has(plot.id) ? '复核已完成，按计划跟进观察' : '模拟巡检已闭环，继续日常观察';
      reason = followUp.has(plot.id) ? '模拟反馈已审核，保留异常关注并安排后续跟进；本次任务已完成，不代表病害确诊或消除。' : '模拟现场反馈及依据已审核，本次巡检结论为未见异常；不代表真实现场或病害诊断。';
    } else if (hasPestFlag && inspected.has(plot.id)) {
      recommendation = '巡查已记录，等待现场复核';
      reason = '已记录本次模拟巡查，疑似叶片异常仍待复核，尚未形成病虫害诊断。';
    } else if (treated.has(plot.id)) {
      recommendation = '浇水已记录，持续观察含水率';
      reason = `模拟浇水后含水率回升至 ${metrics.moisture}%，当前浇水提醒已解除。`;
    }
    const statusLabel = reviewed.has(plot.id) ? (followUp.has(plot.id) ? '已复核·待跟进' : '已复核·已闭环') : status === 'pest' && !needsInspection ? '已巡查·待复核'
      : { normal: '状态平稳', dry: '水分偏低', pest: '待巡检', rain: '关注降雨' }[status];
    return { ...plot, metrics, status, statusLabel, recommendation, reason, needsWater, needsInspection,
      deviceId: `${crop.id === 'coffee' ? 'CF' : crop.id === 'tea' ? 'TE' : 'MC'}-0${index + 1}` };
  });
  const alerts= [];
  for (const plot of plots) {
    if (plot.needsWater) alerts.push({ id: `water-${plot.id}`, plotId: plot.id, title: `${plot.name}水分偏低`, detail: plot.reason, type: 'water' });
    if (plot.status === 'pest') alerts.push({ id: `pest-${plot.id}`, plotId: plot.id,
      title: `${plot.name}${plot.statusLabel}`, detail: plot.reason, type: 'pest' });
  }
  if (rainy) alerts.push({ id: `weather-${crop.id}`, plotId: plots[0].id, title: '降雨将至，暂缓浇水',
    detail: `未来24小时降雨概率 ${weather.rainProbability}%，预计降雨 ${weather.forecastRain} mm，留意园内排水。`, type: 'weather' });
  return { crop, scenario: scenarioKey, treatedPlotIds: [...treated], inspectedPlotIds: [...inspected], reviewedPlotIds:[...reviewed],followUpPlotIds:[...followUp],plots, weather, alerts };
}

export function getSeries(snapshot, plotId, metricKey, range) {
  const plot = snapshot.plots.find(item => item.id === plotId) ?? snapshot.plots[0];
  const config = metricConfigs.find(item => item.key === metricKey) ;
  const current = plot.metrics[metricKey];
  // Recording irrigation changes the latest observation, never earlier measurements.
  if (metricKey === 'moisture' && snapshot.treatedPlotIds.includes(plot.id)) {
    const beforeTreatment = getSnapshot(snapshot.crop.id, snapshot.scenario, [], snapshot.inspectedPlotIds);
    const baseline = getSeries(beforeTreatment, plot.id, metricKey, range);
    return baseline.map((point, index) => index === baseline.length - 1 ? { ...point, value: current } : point);
  }
  const count = range === '7d' ? 7 : 13;
  const amplitudes= { moisture: 2.2, soilTemp: 2.3, ph: 0.1, nitrogen: 4, phosphorus: 2, potassium: 5, airTemp: 3.6, humidity: 7, rainfall: 2.5 };
  const plotIndex = snapshot.plots.indexOf(plot);
  return Array.from({ length: count }, (_, index) => {
    const ago = count - 1 - index;
    const label = ago === 0 ? (range === '7d' ? '今天' : '现在') : range === '7d' ? `${ago}天前` : `${ago * 2}小时前`;
    if (!ago) return { label, value: current };
    let value = current + Math.sin(index * 0.75 + plotIndex * 0.6) * amplitudes[metricKey];
    if (metricKey === 'moisture' && plot.status === 'dry') value = current + ago * (range === '7d' ? 1.1 : 0.45);
    if (metricKey === 'rainfall') {
      value = current === 0 ? 0 : current > 10 ? Math.max(0, current - ago * (range === '7d' ? 1.8 : 0.8)) : Math.max(0, current + Math.sin(index * 0.9) * 0.7);
    }
    return { label, value: round(Math.max(config.min, Math.min(config.max, value)), config.decimals) };
  });
}

export function getAssistantAnswer(question, snapshot, plotId) {
  // The UI selection is context, not an implicit restriction on a whole-farm question.
  const explicitPlot = question.match(/\b([A-D])\s*(?:区|地块)|地块\s*([A-D])\b/i);
  const selectedId = explicitPlot ? (explicitPlot[1] ?? explicitPlot[2]).toUpperCase()
    : /当前|这块|本地块/.test(question) ? plotId : undefined;
  const selected = snapshot.plots.find(plot => plot.id === selectedId);
  const plots = selected ? [selected] : snapshot.plots;
  const scope = selected?.name ?? snapshot.crop.baseName;
  const watering = plots.filter(plot => plot.needsWater);
  const inspections = plots.filter(plot => plot.needsInspection);
  const reviews = plots.filter(plot => plot.status === 'pest' && !plot.needsInspection && !(snapshot.reviewedPlotIds??[]).includes(plot.id));
  const followUps = plots.filter(plot => (snapshot.followUpPlotIds??[]).includes(plot.id));
  const moisture = round(average(plots.map(plot => plot.metrics.moisture)));
  const names = (items) => items.map(item => item.name).join('、');
  const weather = snapshot.weather;
  const prefix = `根据当前演示数据，${scope}`;
  if (/视频|监控|摄像|海康|直播/.test(question)) {
    return `${scope}的视频区目前展示演示画面，尚未连接海康摄像头或实时视频流。可在视频卡片中切换地块查看；接入设备后才能核对现场实时情况。`;
  }
  if (/浇水|灌溉|缺水|补水|水分|含水/.test(question)) {
    if (weather.forecastRain >= 10) return `${prefix}暂缓浇水。当前${selected ? '' : '平均'}含水率 ${moisture}%，未来24小时降雨概率 ${weather.rainProbability}%，预计降雨 ${weather.forecastRain} mm。先观察排水和雨后含水率。`;
    if (watering.length) return `${prefix}有 ${watering.length} 个地块出现水分偏低提醒：${watering.map(plot => `${plot.name} ${plot.metrics.moisture}%`).join('、')}。未来24小时预计降雨 ${weather.forecastRain} mm。先现场核对土壤，再安排浇水；页面中的阈值仅用于演示，实际用水需结合土壤和作物生育期确定。`;
    return `${prefix}当前没有浇水待办，${selected ? '' : '平均'}含水率为 ${moisture}%。继续关注后续水分变化和天气预报即可。${plots.some(plot => plot.reason.startsWith('模拟浇水后')) ? '已完成的模拟浇水已反映在当前读数中。' : ''}`;
  }
  if (/异常|告警|提醒|病虫|巡检|叶片|虫害/.test(question)) {
    const parts= [];
    if (watering.length) parts.push(`${names(watering)}水分偏低，建议现场核对后安排浇水`);
    if (inspections.length) parts.push(`${names(inspections)}有疑似叶片异常标记，需现场巡检，目前没有病虫害诊断`);
    if (followUps.length) parts.push(`${names(followUps)}已复核，本次巡检已完成，需继续跟进观察`);
    if (reviews.length) parts.push(`${names(reviews)}已巡查，疑似叶片异常仍待复核，尚不能判定异常解除`);
    if (weather.forecastRain >= 10) parts.push(`未来24小时预计降雨 ${weather.forecastRain} mm，暂缓浇水并关注排水`);
    return parts.length ? `${prefix}需要关注：${parts.join('；')}。` : `${prefix}目前没有未处理的水分或巡检异常，继续日常观察。`;
  }
  if (/土壤|土温|酸碱|pH|ph|氮|磷|钾|肥/.test(question)) {
    const mean = (key) => round(average(plots.map(plot => plot.metrics[key])), metricConfigs.find(metric => metric.key === key) .decimals);
    return `${prefix}的${selected ? '土壤读数' : '地块平均土壤读数'}为：含水率 ${moisture}%，土温 ${mean('soilTemp')}°C，pH ${mean('ph')}，氮 ${mean('nitrogen')} mg/kg、磷 ${mean('phosphorus')} mg/kg、钾 ${mean('potassium')} mg/kg。${watering.length ? `${names(watering)}的水分需优先核对。` : '当前没有浇水提醒。'}这些为模拟读数，不据此直接决定施肥量。`;
  }
  if (/天气|降雨|下雨|气温|温度|湿度|预报/.test(question)) {
    return `${prefix}当前天气为${weather.condition}，气温 ${weather.temperature}°C，空气湿度 ${weather.humidity}%。未来24小时降雨概率 ${weather.rainProbability}%，预计降雨 ${weather.forecastRain} mm。${weather.forecastRain >= 10 ? '暂缓浇水，留意排水。' : watering.length ? `${names(watering)}水分偏低，需结合现场情况安排浇水。` : '继续观察地块读数变化。'}`;
  }
  const area = selected?.area ?? snapshot.crop.area;
  return `${prefix}共有 ${area} 亩${snapshot.crop.name}${selected ? '' : `、${plots.length} 个监测地块`}，位于${snapshot.crop.location}，园区海拔约 ${snapshot.crop.elevation} m。当前${selected ? '' : '平均'}土壤含水率 ${moisture}%，${watering.length} 个地块需核对浇水、${inspections.length} 个地块待巡检${reviews.length ? `、${reviews.length} 个地块已巡查待复核` : ''}${followUps.length ? `、${followUps.length} 个地块已复核待跟进` : ''}。${weather.forecastRain >= 10 ? '降雨将至，优先关注排水。' : watering.length ? `优先查看${watering[0].name}。` : inspections.length ? `优先巡检${inspections[0].name}。` : reviews.length ? `${names(reviews)}的疑似异常需继续复核。` : followUps.length ? `${names(followUps)}本次巡检已闭环，需继续跟进观察。` : '整体平稳，可继续查看趋势和地块详情。'}`;
}
