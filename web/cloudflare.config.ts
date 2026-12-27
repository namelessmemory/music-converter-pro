/**
 * Cloudflare CLI（cf）部署配置
 * 线上绑定的自定义域：https://music.tech-memory.com/
 */
export default {
  name: 'music-converter',
  main: 'dist/worker.js',
  compatibilityDate: '2026-12-25',
  domains: ['music.tech-memory.com'],
  observability: {
    enabled: true,
    logs: {
      enabled: true,
      invocation_logs: true,
    },
    traces: {
      enabled: true,
    },
  },
};
