// 공개 체험판 만들기: npm run build:demo → dist/site (첫 화면, demo/, mockup/)
import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = p => fileURLToPath(new URL(p, import.meta.url));
const pages = {
  name: 'pages', apply: 'build',
  closeBundle() {
    copyFileSync(path('home.html'), path('../dist/site/index.html'));
    mkdirSync(path('../dist/site/mockup'), { recursive: true });
    writeFileSync(path('../dist/site/mockup/index.html'), readFileSync(path('../mockup/calendar.html'), 'utf8').replace('</title>', '</title>\n<meta name="robots" content="noindex">'));
  },
};
export default defineConfig({
  root: path('.'), base: './', mode: 'demo', plugins: [pages],
  resolve: { alias: { '@supabase/supabase-js': path('backend.js') } },
  build: { outDir: path('../dist/site/demo'), emptyOutDir: true },
});
