// Enter an existing inspection or test result through the field ingestion API.
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectionToken, readFieldAccess } from './field-access.mjs';

class InspectionError extends Error {}
const statuses = [
  { name: '未见异常', id: 'clear' },
  { name: '疑似异常，待核查', id: 'suspected' },
  { name: '已有检测确认异常', id: 'confirmed' },
];
const displayTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

function serviceOrigin(value) {
  const url = URL.parse(value);
  const local = url?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!url || !(local || url.protocol === 'https:') || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new InspectionError('现场服务地址无效。请设置可信 HTTPS 服务源地址，或使用本机回环 HTTP 地址。');
  }
  if (url.protocol === 'https:' && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new InspectionError('HTTPS 证书校验已关闭，请恢复证书校验后再访问现场服务。');
  }
  return url.origin;
}

function observationTime(input, current) {
  if (!input) return current.toISOString();
  const parts = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(input);
  if (!parts) return null;
  const [, year, month, day, hour, minute, second = '00'] = parts;
  const lastDay = new Date(Date.UTC(+year, +month, 0)).getUTCDate();
  if (+year < 1000 || +month < 1 || +month > 12 || +day < 1 || +day > lastDay ||
      +hour > 23 || +minute > 59 || +second > 59) return null;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}+08:00`);
  return +date <= +current ? date.toISOString() : null;
}

function serviceProblem(status) {
  if (status === 401 || status === 403) return '现场访问口令无效或没有权限，请检查本机配置。';
  if (status === 404) return '找不到现场接口或所选地块。请核对服务配置后重新选择。';
  if (status === 409) return '记录存在冲突。请核对该地块同一来源和时间的原始结果。';
  if (status === 400 || status === 422) return '现场服务未接受录入内容。请核对地块、采样时间和记录字段。';
  return '现场服务暂时无法处理请求。';
}

export async function recordInspection({ endpoint, access, input, output, request = fetch, now = () => new Date() }) {
  const origin = serviceOrigin(endpoint);
  const read = access.FIELD_READ_TOKEN, write = collectionToken(access);
  if (!read || !write || read === write) throw new InspectionError('请先配置各自独立的现场查看口令和采集写入口令。');
  const terminal = createInterface({ input, output, terminal: Boolean(input.isTTY && output.isTTY), crlfDelay: Infinity });
  const lines = terminal[Symbol.asyncIterator]();
  const say = message => output.write(message + '\n');
  const cancel = () => terminal.close();
  terminal.on('SIGINT', cancel);
  const ask = async label => {
    // A single iterator preserves lines from both terminals and piped input.
    terminal.setPrompt(label + ' ');
    if (terminal.terminal && !terminal.closed) terminal.prompt();
    else output.write(label + ' ');
    const line = await lines.next();
    if (line.done) throw new InspectionError('输入已结束，未确认提交。');
    return line.value.trim();
  };
  async function choose(list, prompt) {
    list.forEach((item, index) => say(`  ${index + 1}. ${item.name}（${item.id}）`));
    for (;;) {
      const number = await ask(prompt + '（输入序号，0 取消）');
      if (number === '0') return null;
      if (/^[1-9]\d*$/.test(number) && Number(number) <= list.length) return list[Number(number) - 1];
      say('请输入列表中的序号。');
    }
  }
  async function text(prompt, limit) {
    for (;;) {
      const value = await ask(prompt);
      if (value && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value)) return value;
      say(`请填写 1 至 ${limit} 个字符的单行文本。`);
    }
  }
  async function api(route, key, body) {
    let response;
    try {
      response = await request(new URL('/api/field/' + route, origin), {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { authorization: 'Bearer ' + key, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new InspectionError(body
        ? '未收到提交回执。请保留以上摘要，核对地块现有记录后再重试。'
        : '未能连接现场服务。请核对服务是否启动、网络和证书是否有效。');
    }
    if (!response.ok) throw new InspectionError(serviceProblem(response.status));
    try { return await response.json(); } catch { throw new InspectionError('现场服务返回了无法识别的回执，请核对服务地址和现有记录。'); }
  }

  try {
    say('现场病虫害记录 · 录入已完成的检测或人工巡查结果');
    const farms = (await api('farms', read))?.farms;
    if (!Array.isArray(farms)) throw new InspectionError('无法读取基地档案，请核对现场服务。');
    if (!farms.length) { say('尚无基地档案。请先录入基地和地块，再登记检测结果。'); return; }
    const farm = await choose(farms, '选择基地');
    if (!farm) { say('已取消录入。'); return; }
    if (!Array.isArray(farm.plots) || !farm.plots.length) { say('该基地尚无地块档案。'); return; }
    const plot = await choose(farm.plots, '选择地块');
    if (!plot) { say('已取消录入。'); return; }
    const source = await text('检测或巡查来源（如报告编号、巡查人员或机构）', 128);
    let sampledAt;
    while (!sampledAt) {
      const answer = await ask('实际检测时间（北京时间 YYYY-MM-DD HH:mm，可含秒；直接回车表示刚刚完成）');
      sampledAt = observationTime(answer, now());
      if (!sampledAt) say('请输入有效的北京时间，且不能晚于当前时间。');
    }
    const status = await choose(statuses, '选择已有检测或巡查结论');
    if (!status) { say('已取消录入。'); return; }
    const finding = await text('观察情况或检测结果（请填写实际记录）', 2000);
    say(`\n待提交记录\n基地  ${farm.name}（${farm.id}）\n地块  ${plot.name}（${plot.id}）\n来源  ${source}\n检测时间  ${displayTime.format(new Date(sampledAt))} 北京时间\n结论  ${status.name}\n观察情况  ${finding}`);
    if (await ask('确认无误请输入“提交”，其他输入取消。') !== '提交') { say('已取消，记录未提交。'); return; }
    const receipt = await api('samples', write, { farmId: farm.id, plotId: plot.id, source, sampledAt, pest: { status: status.id, finding } });
    if (receipt?.accepted !== true) throw new InspectionError('未收到有效的提交回执，请先核对地块现有记录。');
    say('现场服务已接收这条病虫害记录。手机刷新后展示该地块采样时间最新的结果。');
  } finally {
    terminal.removeListener('SIGINT', cancel);
    terminal.close();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const directory = process.env.DEMO_DATA_DIR ? resolve(process.env.DEMO_DATA_DIR) : join(dirname(fileURLToPath(import.meta.url)), '.data');
    let access;
    try { access = readFieldAccess(directory); } catch { throw new InspectionError('无法读取本机现场口令配置。'); }
    await recordInspection({
      endpoint: process.env.FIELD_SERVER_URL || 'http://127.0.0.1:4328', access,
      input: process.stdin, output: process.stdout,
    });
  } catch (error) {
    console.error(error instanceof InspectionError ? error.message : '录入未完成，请检查本机配置并核对现有记录。');
    process.exitCode = 1;
  }
}
