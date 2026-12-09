import { object, text, requireValue } from './field-validation.js';
import { pestGuidance } from './field-pest.js';
import { collectFieldData, cropLabels, farmDocuments, summarizeWeather, validateFilters } from './field-views.js';

const metricLabels = {
  moisture:['土壤含水率','%'], soilTemp:['土壤温度',' °C'], ph:['土壤 pH',''],
  nitrogen:['土壤氮',' mg/kg'], phosphorus:['土壤磷',' mg/kg'], potassium:['土壤钾',' mg/kg'],
  airTemp:['空气温度',' °C'], humidity:['空气湿度','%'], rainfall:['24小时降雨',' mm'],
};
const agendaWords = /安排|待办|任务|总结|汇总|一览|全盘|所有|全部|各基地|各地块|三(?:类|种)作物|要做什么|需要做什么|做哪些|有什么(?:事情|事|活|需要做|要做)|有啥(?:事|活|要做)/;
const whereWords = /哪(?:里|儿|边|处|些|个|片|块|一|几|需要|要|应|该|得|用|缺|有|地)/;
const thisPlot = /(?:当前|这(?:个|一)?|本|所选|选中)(?:的)?(?:地块|块地)/;
const thisFarm = /(?:当前|这(?:个|一)?|本|所选|选中)(?:的)?基地/;
const thisCrop = /(?:当前|这(?:个|类|种)?|本|所选|选中)(?:的)?作物/;
const normal = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const cropWords = {coffee:/咖啡/, tea:/茶/, macadamia:/坚果/};
const careKinds = [
  {kind:'water', words:/浇水|补水|缺水|灌溉/, label:'补水'},
  {kind:'spray', words:/打药|喷药|施药|病虫|病害|虫害/, label:'病虫害'},
  {kind:'inspect', words:/巡检|巡查/, label:'巡检'},
];
const genericNames = new Set(['基地','地块','当前基地','当前地块','咖啡','茶','茶树','茶园','坚果','澳洲坚果']);
const idChar = /[a-z0-9._-]/;

// Consume longer registered names before shorter ones they contain. Removing the actual
// span also prevents a crop or action word inside a proper name from changing the intent.
function takeReferences(question, documents) {
  const aliases = new Map();
  function add(alias, entry) {
    if (!aliases.has(alias)) aliases.set(alias, new Set());
    aliases.get(alias).add(entry);
  }
  function register(entity, unit, entry) {
    const id = normal(entity.id), name = normal(entity.name);
    for (const token of new Set([id,name])) {
      for (const alias of [token + unit, token + '号' + unit, unit + token, unit + '编号' + token]) add(alias, entry);
    }
    if (name.length > 1 && !genericNames.has(name)) add(name, entry);
  }
  for (const farm of documents) {
    register(farm, '基地', {farm});
    for (const plot of farm.plots) register(plot, '地块', {farm,plot});
  }
  const matches = new Set();
  let rest = question;
  for (const alias of [...aliases.keys()].sort((a,b) => b.length - a.length)) {
    let start = 0, index;
    while ((index = rest.indexOf(alias,start)) !== -1) {
      start = index + alias.length;
      if ((idChar.test(alias[0]) && index && idChar.test(rest[index-1])) ||
          (idChar.test(alias.at(-1)) && start < rest.length && idChar.test(rest[start]))) continue;
      for (const entry of aliases.get(alias)) matches.add(entry);
      rest = rest.slice(0,index) + ' ' + rest.slice(start);
      start = index + 1;
    }
  }
  return {matches:[...matches], rest};
}

function assistantScope(question, input, documents) {
  const {matches, rest:q} = takeReferences(normal(question), documents);
  const farmRefs = matches.filter(ref => !ref.plot).map(ref => ref.farm);
  const plotRefs = matches.filter(ref => ref.plot);
  // Strip common non-name expressions before checking a remaining named scope.
  const unrecognized = q.replace(/(?:咖啡|茶树?|茶园|澳洲坚果|坚果)(?:种植)?(?:基地|地块)/g,' ')
    .replace(/(?:当前|所选|选中|这(?:个|一)?|本|所有|全部|各(?:个)?|每(?:个)?|哪(?:些|几(?:个)?|一个|个|块)?|跨|相关|其他|不同|三类作物|作物)(?:的)?(?:种植)?(?:基地|地块)/g,' ')
    .replace(/(?:查看|查询|看看|介绍|显示|列出|汇总|比较|有|查|问|的|浇水|缺水|补水|打药|喷药)(?:基地|地块)/g,' ');
  requireValue(!/[a-z0-9._-]+(?:号)?(?:基地|地块)|(?:基地|地块)(?:编号)?[a-z0-9._-]+/.test(q) &&
    !/[\p{Script=Han}]+(?:基地|地块)/u.test(unrecognized), '未找到问题中指定的基地或地块，请核对名称或编号。', 404);
  const crops = Object.keys(cropWords).filter(c => cropWords[c].test(q));
  const farmMatches = farmRefs.filter(f => !crops.length || crops.includes(f.crop));
  requireValue(!farmRefs.length || farmMatches.length, '指定基地与问题中的作物不符。', 404);
  const byCurrentFarm = thisFarm.test(q);
  const byCurrentPlot = thisPlot.test(q);
  const byCurrentCrop = thisCrop.test(q);
  const agenda = agendaWords.test(q) || whereWords.test(q);
  const intent = {agenda, targetedCare:careKinds.filter(care => care.words.test(q))};
  const explicit = farmRefs.length || plotRefs.length || crops.length;
  const here = !explicit && /这里|这儿|此处|这边/.test(q);
  if (here) requireValue(input.plotId || input.farmId || input.crop, '请先选择作物、基地或地块。');
  const useDefaults = !explicit && !byCurrentFarm && !byCurrentPlot && !byCurrentCrop &&
    (here || (!agenda && !intent.targetedCare.length));
  let farms = farmMatches.length ? farmMatches : documents.filter(f => !crops.length || crops.includes(f.crop));
  if ((byCurrentFarm && !farmMatches.length) || (byCurrentPlot && !plotRefs.length && input.farmId) ||
      (useDefaults && input.farmId)) {
    requireValue(input.farmId, '请先选择基地。');
    farms = farms.filter(f => f.id === input.farmId);
    requireValue(farms.length, '未找到当前基地，或所选基地与问题中的范围不符。', 404);
  }
  if ((byCurrentCrop && !crops.length) || (useDefaults && !input.farmId && input.crop)) {
    requireValue(input.crop, '请先选择作物。');
    farms = farms.filter(f => f.crop === input.crop);
  }
  if (plotRefs.length || byCurrentPlot || (useDefaults && input.plotId)) {
    let matches = plotRefs;
    if (!matches.length) {
      requireValue(input.plotId, '请先选择地块或在问题中写明地块编号。');
      matches = farms.flatMap(farm => farm.plots.filter(plot => plot.id === input.plotId).map(plot => ({farm,plot})));
    }
    matches = matches.filter(({farm}) => farms.includes(farm));
    requireValue(matches.length, '未找到指定范围内的地块。', 404);
    requireValue(matches.length === 1, '地块范围不唯一，请在问题中写明基地名称或基地编号及一个地块。', 409);
    const {farm,plot} = matches[0];
    return {...intent, scope:'plot', filters:{farmId:farm.id,plotId:plot.id}, farms:[farm], crops:[farm.crop]};
  }
  if (farmMatches.length || byCurrentFarm || (useDefaults && input.farmId)) {
    requireValue(farms.length, '未找到指定作物下的基地。', 404);
    requireValue(farms.length === 1, '基地范围不唯一，请在问题中写明作物或基地编号。', 409);
    const farm = farms[0];
    return {...intent, scope:'farm', filters:{farmId:farm.id}, farms:[farm], crops:[farm.crop]};
  }
  if (!crops.length && input.crop && (byCurrentCrop || useDefaults)) crops.push(input.crop);
  if (crops.length) {
    return {...intent, scope:'crop', filters:crops.length === 1 ? {crop:crops[0]} : {},
      farms:farms.filter(f => crops.includes(f.crop)), crops};
  }
  return {...intent, scope:'all_crops', filters:{}, farms, crops:Object.keys(cropLabels)};
}

const localTime = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', dateStyle:'short', timeStyle:'short'});
const weatherTime = stamp => localTime.format(new Date(stamp));

function pestEvidence(report) {
  const reports = report.reports ?? [report];
  const detail = reports.map(r => `${r.source}（${{suspected:'疑似',confirmed:'确诊',clear:'未见异常'}[r.status]}）：${r.finding}`).join('；');
  return `${pestGuidance(report)} · ${weatherTime(report.sampledAt)} · ${detail}`;
}

function measuredFacts(plot, now, asksWeather) {
  const facts = [];
  for (const [key, [label, unit]] of Object.entries(metricLabels)) {
    const reading = plot.metrics[key];
    if (reading) facts.push(label + ' ' + reading.value + unit + (reading.stale ? '（采样已过期）' : ''));
  }
  const {current,forecast} = summarizeWeather({plots:[plot]}, now);
  if (current) {
    const values = [current.condition, current.airTemp == null ? null : current.airTemp + ' °C',
      current.humidity == null ? null : '湿度 ' + current.humidity + '%'].filter(Boolean);
    facts.push(`当前天气（${current.kind === 'model' ? '模式估算' : '现场观测'}，${current.source}，${weatherTime(current.sampledAt)}）${values.join('、')}`);
  } else if (asksWeather) facts.push('暂无有效当前天气');
  if (forecast) {
    facts.push(`24小时预报降水 ${forecast.value} mm（${forecast.source}，${weatherTime(forecast.sampledAt)} 发布，${weatherTime(forecast.validFrom)} 至 ${weatherTime(forecast.validTo)}）`);
  } else if (asksWeather) facts.push('暂无有效降水预报');
  if (plot.pest) {
    facts.push('病虫害巡查：' + pestEvidence(plot.pest));
  }
  return (facts.join('，') || '暂无现场采样') + '。' + plot.irrigation.reason;
}

export async function readAssistant(db, input, now) {
  object(input, ['question','crop','farmId','plotId']);
  const {question, ...context} = input;
  const prompt = text(question, '问题', 2000);
  validateFilters(context, ['crop','farmId','plotId']);
  const selected = assistantScope(prompt, context, await farmDocuments(db));
  const {targetedCare} = selected;
  const includesCare = kind => !targetedCare.length || targetedCare.some(care => care.kind === kind);
  const groups = selected.scope === 'crop' && selected.crops.length > 1
    ? await Promise.all(selected.crops.map(crop =>
      collectFieldData(db, {crop}, now, selected.farms.filter(farm => farm.crop === crop))))
    : [await collectFieldData(db, selected.filters, now, selected.farms)];
  const farms = groups.flatMap(group => group.farms);
  const byCrop = Object.fromEntries(selected.crops.map(c => [c, []]));
  const totals = {openTasks:0, waterTasks:0, sprayTasks:0};
  const pestReminders = [];
  let suggestions = 0;
  for (const farm of farms) {
    for (const plot of farm.plots) {
      const where = {crop:farm.crop, farmId:farm.id, farmName:farm.name, plotId:plot.id, plotName:plot.name};
      for (const task of plot.openTasks) {
        if (!includesCare(task.kind)) continue;
        const item = {...task, ...where, type:'task'};
        if (task.kind === 'spray' && plot.pest) {
          if (task.triggerMetric === 'pest') item.title = plot.name + ' ' + pestGuidance(plot.pest);
          item.reason = (task.triggerMetric === 'pest' ? '' : task.reason + '。最近巡查：') + pestEvidence(plot.pest);
        }
        byCrop[farm.crop].push(item);
        totals.openTasks++;
        if (task.kind === 'water') totals.waterTasks++;
        if (task.kind === 'spray') totals.sprayTasks++;
      }
      const last = plot.lastPestAnomaly;
      if (includesCare('spray') && last?.stale &&
          (last.sampledAt !== plot.pest?.sampledAt || !plot.openTasks.some(t => t.kind === 'spray'))) {
        let reminder = `${farm.name} / ${plot.name}：${pestEvidence(last)}`;
        if (plot.pest?.sampledAt > last.sampledAt) reminder += '。随后巡查：' + pestEvidence(plot.pest);
        pestReminders.push(reminder);
      }
      if (includesCare('water') && plot.irrigation.state === 'water' && !plot.openTasks.some(t => t.kind === 'water')) {
        byCrop[farm.crop].push({...where, type:'advice', kind:'water', title:plot.name + ' 建议补水', reason:plot.irrigation.reason});
        suggestions++;
      }
    }
  }
  const firstFarm = farms[0];
  const label = selected.scope === 'plot' ? firstFarm.name + ' / ' + firstFarm.plots[0].name
    : selected.scope === 'farm' ? firstFarm.name
    : selected.scope === 'crop' ? selected.crops.map(c => cropLabels[c]).join('、') : '三类作物';
  const category = targetedCare.map(care => care.label).join('、');
  const lines = [`今日${label}共 ${totals.openTasks} 项${category}待办` + (suggestions ? `，另有 ${suggestions} 条补水建议。` : '。')];
  for (const [crop, entries] of Object.entries(byCrop)) {
    const details = entries.map(item => `${item.farmName} / ${item.plotName}：${item.title}（${item.reason}）`);
    lines.push('【' + cropLabels[crop] + '】' + (details.join('；') || '暂无' + category + '待办。'));
  }
  if (pestReminders.length) lines.push('巡查提醒：' + pestReminders.join('；'));
  if (selected.scope !== 'all_crops' && !selected.agenda && (!targetedCare.length || selected.scope === 'plot')) {
    const asksWeather = /天气|预报/.test(prompt);
    for (const farm of farms) {
      for (const plot of farm.plots) lines.push(farm.name + ' / ' + plot.name + '：' + measuredFacts(plot,now,asksWeather));
    }
    const last = groups.flatMap(group => group.records.slice(0, 1))
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt) || a.id.localeCompare(b.id))[0];
    lines.push(last ? `最近处理记录（${last.recordedAt}，${last.farmName} / ${last.plotName}）：${last.summary}` : '暂无处理记录。');
  }
  return {answer:lines.join('\n'), scope:selected.scope, generatedAt:new Date(now).toISOString(), totals, byCrop};
}
