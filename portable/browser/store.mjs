// The original Worker performs one SELECT and one compare-and-swap per request.
// Each local session gets its own document and may fall back to RAM independently.
const prefix = 'qinghe-portable-document-v1:';

export function createBrowserStore({ storage, onVolatile = () => {} } = {}) {
  const memory = new Map();
  const volatile = new Set();
  function read(id) {
    if (storage && !volatile.has(id)) {
      try {
        const text = storage.getItem(prefix + id);
        if (text === null) return null;
        return JSON.parse(text);
      } catch {
        volatile.add(id);
        onVolatile();
      }
    }
    return memory.get(id) ?? null;
  }
  function write(id, row) {
    memory.set(id, row);
    if (storage && !volatile.has(id)) {
      try { storage.setItem(prefix + id, JSON.stringify(row)); return; }
      catch { volatile.add(id); }
    }
    onVolatile();
  }
  function statement(sql, values = []) {
    return {
      bind(...args) { return statement(sql, args); },
      async first() {
        if (sql === 'SELECT version FROM crop_sessions LIMIT 1') return null;
        if (sql === 'SELECT version, body FROM crop_sessions WHERE id = ?') return read(values[0]);
        throw new Error('Unsupported local read');
      },
      async run() {
        let id, body, expected;
        if (sql.startsWith('INSERT INTO crop_sessions (id, version, body, updated_at) VALUES (?, 1, ?, ?)')) {
          [id, body] = values;
          expected = 0;
        } else if (sql.startsWith('UPDATE crop_sessions SET version = version + 1, body = ?, updated_at = ? WHERE id = ? AND version = ?')) {
          [body, , id, expected] = values;
        } else throw new Error('Unsupported local write');
        const commit = () => {
          if ((read(id)?.version ?? 0) !== expected) return { meta: { changes: 0 } };
          write(id, { version: expected + 1, body });
          return { meta: { changes: 1 } };
        };
        const locks = globalThis.navigator?.locks;
        if (locks) {
          try { return await locks.request(prefix + id, commit); }
          catch (error) { if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') throw error; }
        }
        return commit();
      },
    };
  }
  return { prepare: statement };
}
