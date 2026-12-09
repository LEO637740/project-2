type CareRoute = 'tasks' | 'tasks/complete' | 'records';

// One form owns a writer. Retrying an unacknowledged submission uses its original key.
export function createCareWriter(request: typeof fetch = fetch, newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join('')) {
  const pending = new Map<string, string>();
  let busy = false;
  return {
    get busy() { return busy; },
    async submit(route: CareRoute, token: string, payload: Record<string, unknown>) {
      if (busy) return false;
      const signature = JSON.stringify([route, payload]);
      const requestId = pending.get(signature) ?? newId();
      pending.set(signature, requestId);
      busy = true;
      try {
        const response = await request('/api/field/' + route, {
          method:'POST', redirect:'error', cache:'no-store',
          headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
          body:JSON.stringify({...payload, requestId}),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.accepted) throw new Error(body?.error?.message || '提交未确认。可使用当前表单重试。');
        pending.delete(signature);
        return true;
      } finally { busy = false; }
    },
  };
}
