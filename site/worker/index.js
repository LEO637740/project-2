import { handleCropRequest } from '../harness/crop-worker.js';
import { handleFieldRequest } from '../harness/field-monitor.js';
import { assets } from 'virtual:crop-assets';

export default {
  async fetch(request, env, context) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/field/')) return handleFieldRequest(request, env, {waitUntil:context?.waitUntil?.bind(context)});
    if (path.startsWith('/api/')) {
      return await handleCropRequest(request, env) ?? new Response('Not found', { status: 404 });
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
    const file = assets[path === '/' || path === '/crops.html' ? '/index.html' : path];
    if (!file) return new Response('Not found', { status: 404 });
    const body = request.method === 'HEAD' ? null : file.base64 ? Uint8Array.from(atob(file.body), char => char.charCodeAt(0)) : file.body;
    return new Response(body, { headers: {
      'content-type': file.type, 'x-content-type-options': 'nosniff',
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'referrer-policy': 'same-origin',
    } });
  },
};
