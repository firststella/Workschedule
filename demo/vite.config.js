// 공개 체험판 만들기: npm run build:demo → dist/site (demo/, mockup/, 둘의 목록 more/)
import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = p => fileURLToPath(new URL(p, import.meta.url));
const pages = {
  name: 'pages', apply: 'build',
  closeBundle() {
    mkdirSync(path('../dist/site/more'), { recursive: true });
    copyFileSync(path('home.html'), path('../dist/site/more/index.html'));
    mkdirSync(path('../dist/site/mockup'), { recursive: true });
    writeFileSync(path('../dist/site/mockup/index.html'), readFileSync(path('../mockup/calendar.html'), 'utf8').replace('</title>', '</title>\n<meta name="robots" content="noindex">'));
  },
};
export default defineConfig({
  root: path('.'), base: './', mode: 'demo', plugins: [pages],
  resolve: { alias: { '@supabase/supabase-js': path('backend.js') } },
  build: { outDir: path('../dist/site/demo'), emptyOutDir: true },
});
