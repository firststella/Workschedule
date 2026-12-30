import { defineConfig } from 'vite';

// 개발할 때만 시험용 서버를 함께 띄운다. 빌드 결과에는 들어가지 않는다.
const devBackend = {
  name: 'dev-backend',
  apply: 'serve',
  async configureServer(server) {
    const { createBackend, seed } = await import('./dev/backend.js');
    const b = await createBackend('.dev-data');
    if (b.fresh) await seed(b);
    server.httpServer?.on('close', () => b.close());
    server.middlewares.use(async (req, res, next) => {
      if (!/^\/(auth|rest|functions)\/v1\//.test(req.url)) return next();
      let out;
      try {
        let raw = ''; for await (const c of req) raw += c;
        out = await b.handle(req.method, req.url, req.headers, raw ? JSON.parse(raw) : {});
      } catch (e) { console.error(e); out = { status: 500, body: { message: '시험용 서버 오류' } }; }
      out ??= { status: 404, body: { message: '시험용 서버에 없는 주소' } };
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(out.status === 204 ? undefined : JSON.stringify(out.body ?? null));
    });
  },
};

export default defineConfig({ plugins: [devBackend], server: { host: '127.0.0.1', port: 5173, strictPort: true, watch: { ignored: ['**/.dev-data/**'] } } });
