import { route } from './http.mjs';
import { createStore, StationQuota } from './store-a.mjs';

export { StationQuota };

const ERROR_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

export default {
  async fetch(request, env, ctx) {
    try {
      const store = createStore(env);
      return await route(request, env, store);
    } catch (err) {
      return new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: '服务内部错误' } }), { status: 500, headers: ERROR_HEADERS });
    }
  },
  async queue(batch, env, ctx) {
    const store = createStore(env);
    return store.handleQueue(batch, env, ctx);
  },
  async scheduled(event, env, ctx) {
    const store = createStore(env);
    return store.sweepAll();
  }
};
