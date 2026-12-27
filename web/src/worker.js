/**
 * MusicConverter Pro 网页版 — Cloudflare Worker 入口模板
 *
 * 构建脚本（web/scripts/build-worker.mjs）会将 public/ 下静态资源内联进 dist/worker.js，
 * 线上部署时也可配合 Cloudflare Workers Static Assets 直接由边缘节点托管静态文件。
 *
 * 路由说明：
 * - GET / 与 /index.html、/kgm.js、/decrypt.js、/ffmpeg-worker.js、/app.js：静态资源
 * - GET /api/health：健康检查接口
 * - GET /vendor/ffmpeg-core.{js,wasm}：严格白名单流式代理（jsDelivr -> unpkg 回退），
 *   禁止对 32 MB WASM 调用 res.clone()，改用 cf.cacheEverything 直接流式转发，避免 Worker 内存溢出。
 */
import indexHtml from './assets/index.html.js';
import kgmJs from './assets/kgm.js.js';
import decryptJs from './assets/decrypt.js.js';
import ffmpegWorkerJs from './assets/ffmpeg-worker.js.js';
import appJs from './assets/app.js.js';

// 静态资源路径映射表
const STATIC_ASSETS = new Map([
  ['/', { body: indexHtml, contentType: 'text/html; charset=utf-8' }],
  ['/index.html', { body: indexHtml, contentType: 'text/html; charset=utf-8' }],
  ['/kgm.js', { body: kgmJs, contentType: 'text/javascript; charset=utf-8' }],
  ['/decrypt.js', { body: decryptJs, contentType: 'text/javascript; charset=utf-8' }],
  ['/ffmpeg-worker.js', { body: ffmpegWorkerJs, contentType: 'text/javascript; charset=utf-8' }],
  ['/app.js', { body: appJs, contentType: 'text/javascript; charset=utf-8' }],
]);

// 严格受限的 FFmpeg 核心文件上游白名单（非开放代理）
const VENDOR_UPSTREAMS = new Map([
  [
    '/vendor/ffmpeg-core.js',
    {
      contentType: 'text/javascript; charset=utf-8',
      urls: [
        'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js',
        'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js',
      ],
    },
  ],
  [
    '/vendor/ffmpeg-core.wasm',
    {
      contentType: 'application/wasm',
      urls: [
        'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm',
        'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm',
      ],
    },
  ],
]);

/**
 * 流式代理白名单内的 FFmpeg WASM 核心资源
 * - 开启 Cloudflare 边缘永久缓存（cacheTtl: 1 年）
 * - 主源失败时自动回退至备用 CDN 并输出结构化 JSON 日志
 */
async function handleVendor(pathname, method) {
  const entry = VENDOR_UPSTREAMS.get(pathname);
  let lastStatus = 502;
  let lastError = 'no upstream succeeded';

  for (let i = 0; i < entry.urls.length; i++) {
    const upstreamUrl = entry.urls[i];
    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method: method === 'HEAD' ? 'HEAD' : 'GET',
        cf: {
          cacheEverything: true,
          cacheTtl: 31536000,
        },
      });
      if (!upstreamRes.ok) {
        lastStatus = upstreamRes.status;
        lastError = `upstream HTTP ${upstreamRes.status}`;
        console.log(
          JSON.stringify({
            event: 'vendor_upstream_fallback',
            path: pathname,
            status: upstreamRes.status,
            upstream: upstreamUrl,
            attempt: i + 1,
          })
        );
        continue;
      }

      const headers = new Headers({
        'Content-Type': entry.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      const contentLength = upstreamRes.headers.get('content-length');
      if (contentLength) headers.set('Content-Length', contentLength);
      const etag = upstreamRes.headers.get('etag');
      if (etag) headers.set('ETag', etag);

      return new Response(method === 'HEAD' ? null : upstreamRes.body, {
        status: 200,
        headers,
      });
    } catch (err) {
      lastError = err && err.message ? err.message : String(err);
      console.log(
        JSON.stringify({
          event: 'vendor_upstream_error',
          path: pathname,
          upstream: upstreamUrl,
          attempt: i + 1,
          error: lastError,
        })
      );
    }
  }

  return new Response(JSON.stringify({ error: lastError }), {
    status: lastStatus >= 400 ? lastStatus : 502,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request) {
    // 仅允许只读 GET / HEAD 请求
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD' },
      });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/favicon.ico') {
      return new Response(null, { status: 204 });
    }

    if (pathname === '/api/health') {
      const body = JSON.stringify({
        ok: true,
        service: 'music-converter',
        mode: 'browser-wasm',
      });
      return new Response(request.method === 'HEAD' ? null : body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (VENDOR_UPSTREAMS.has(pathname)) {
      return handleVendor(pathname, request.method);
    }

    const asset = STATIC_ASSETS.get(pathname);
    if (asset) {
      return new Response(request.method === 'HEAD' ? null : asset.body, {
        status: 200,
        headers: {
          'Content-Type': asset.contentType,
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  },
};
