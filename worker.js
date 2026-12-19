// נקודת הכניסה ב-Cloudflare Workers: /api/forum מגיע ל-API, כל השאר - קבצים סטטיים (index.html וכו').
import { onRequestGet, onRequestPost } from './functions/api/forum.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/forum') {
      if (request.method === 'GET' || request.method === 'HEAD') return onRequestGet({ request, env, ctx });
      if (request.method === 'POST') return onRequestPost({ request, env, ctx });
      return new Response('Method not allowed', { status: 405 });
    }
    return env.ASSETS.fetch(request);
  },
};
