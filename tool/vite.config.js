// 관리자 도구 묶기: npm run build:demo → dist/site 첫 화면. 먼저 묶은 demo/, mockup/, more/를 지우지 않는다.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const path = p => fileURLToPath(new URL(p, import.meta.url));
// 근무표 자료가 밖으로 나갈 길을 브라우저가 막게 한다. 개발할 때는 새로 고침 연결이 필요해 넣지 않는다.
const lock = { name: 'lock', apply: 'build', transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'" } }] };
export default defineConfig({ root: path('.'), base: './', plugins: [lock], build: { outDir: path('../dist/site'), emptyOutDir: false, modulePreload: false } });
