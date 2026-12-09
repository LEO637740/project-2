export class FieldError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function requireValue(valid, message, status = 400) {
  if (!valid) throw new FieldError(status, message);
}
export function object(input, allowed) {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), '需要 JSON 对象。');
  requireValue(Object.keys(input).every(key => allowed.includes(key)), '包含未知字段。');
  return input;
}
export function text(input, label, max = 200) {
  requireValue(typeof input === 'string' && input.trim().length > 0 && input.length <= max &&
    !/[\u0000-\u001f\u007f]/.test(input), label + '应为有效文本。');
  return input.trim();
}
export function id(input) {
  requireValue(typeof input === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(input), '基地或地块编号无效。');
  return input;
}
export function number(input, label, min, max = Infinity) {
  requireValue(Number.isFinite(input) && input >= min && input <= max, label + '数值超出范围。');
  return input;
}

export function cropValue(input) {
  requireValue(['coffee', 'tea', 'macadamia'].includes(input), '作物应为 coffee、tea 或 macadamia。');
  return input;
}

export function roundArea(plots) {
  const sum = plots.reduce((total, plot) => total + plot.area, 0);
  requireValue(Number.isFinite(sum), '总面积超出范围。');
  if (sum >= Number.MAX_SAFE_INTEGER / 100) return sum;
  return Math.round((sum + sum * Number.EPSILON) * 100) / 100;
}
