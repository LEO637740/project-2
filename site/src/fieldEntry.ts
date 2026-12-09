export function fieldEntry(href: string, insideHost = false) {
  const url = new URL(href);
  const [route, query = ''] = url.hash.slice(1).split('?', 2);
  const params = new URLSearchParams(query);
  const embedded = insideHost || url.searchParams.get('embed') === '1' || params.get('embed') === '1';
  const admin = !embedded && (route === 'field-admin' || (route === 'field' && params.get('mode') === 'admin'));
  const fieldRoute = ['field', 'field-video', 'field-admin'].includes(route);
  const demo = !embedded && (route === 'demo' || (url.protocol === 'file:' && !fieldRoute));
  return { embedded, admin, demo, view: route === 'field-video' ? 'video' as const : 'readings' as const };
}
