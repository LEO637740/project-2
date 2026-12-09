import { id, object, requireValue, text } from './field-validation.js';

export const pestLifetime = 7 * 24 * 3_600_000;
export const overduePest = '上次异常（已过 7 天，需复查）';

export function pestReport(value, source, sampledAt, now) {
  const expires = Date.parse(sampledAt) + pestLifetime;
  return {...value, source, sampledAt, stale:now > expires, validUntil:new Date(expires).toISOString()};
}

export function summarizePest(reports) {
  if (!reports.length) return null;
  if (reports.length === 1) return reports[0];
  const rank = {confirmed:3, suspected:2, clear:1};
  reports.sort((a,b) => rank[b.status] - rank[a.status] || a.source.localeCompare(b.source));
  return {...reports[0], conflict:reports.some(r => r.status !== reports[0].status), reports};
}

export function pestGuidance(report) {
  if (report.stale && report.status !== 'clear') return overduePest;
  if (report.conflict) return '来源结论冲突，待现场核实/复查';
  if (report.status === 'confirmed') return '确诊，建议安排打药/处置';
  if (report.status === 'suspected') return '疑似，待现场核实/复查';
  return report.stale ? '上次巡查未见异常（已过期）' : '未见异常';
}

export async function readPestHistory(db, input, now) {
  object(input, ['farmId','plotId','cursor','limit']);
  const farmId = id(input.farmId), plotId = id(input.plotId);
  const limit = Number(input.limit ?? 20);
  requireValue(Number.isInteger(limit) && limit >= 1 && limit <= 100, '每页巡查记录数须为 1 至 100 的整数。');
  const target = await db.prepare(`SELECT 1 FROM field_farms f,json_each(f.document,'$.plots') p
    WHERE f.id=? AND json_extract(p.value,'$.id')=?
    UNION ALL SELECT 1 FROM field_retired_plots WHERE farm_id=? AND plot_id=? LIMIT 1`)
    .bind(farmId,plotId,farmId,plotId).first();
  requireValue(target,'未找到该基地的地块。',404);
  let after = [];
  if (input.cursor !== undefined) {
    let key;
    try { key = JSON.parse(input.cursor); } catch { /* validated below */ }
    requireValue(Array.isArray(key) && key.length === 4 && key[0] === farmId && key[1] === plotId &&
      typeof key[2] === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(key[2]) &&
      Number.isFinite(Date.parse(key[2])), '巡查分页位置无效，请从第一页重新查询。');
    after = [key[2],text(key[3],'来源',128)];
  }
  const {results} = await db.prepare(`SELECT s.sampled_at,s.source,s.value_json,EXISTS (
    SELECT 1 FROM field_samples other WHERE other.farm_id=s.farm_id AND other.plot_id=s.plot_id AND other.field='pest'
      AND other.sampled_at=s.sampled_at AND json_extract(other.value_json,'$.status')<>json_extract(s.value_json,'$.status')
    ) AS conflict FROM field_samples s WHERE s.farm_id=? AND s.plot_id=? AND s.field='pest'
    ${after.length ? 'AND (s.sampled_at,s.source)<(?,?)' : ''}
    ORDER BY s.sampled_at DESC,s.source DESC LIMIT ?`).bind(farmId,plotId,...after,limit + 1).all();
  const items = results.slice(0,limit).map(row => ({
    ...pestReport(JSON.parse(row.value_json),row.source,row.sampled_at,now), conflict:Boolean(row.conflict),
  }));
  const last = items.at(-1);
  return {farmId,plotId,items, nextCursor:results.length > limit ? JSON.stringify([farmId,plotId,last.sampledAt,last.source]) : null};
}
