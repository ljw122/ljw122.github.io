import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  // JS/CSS를 index.html 하나에 인라인해서 ../index.html 만 산출한다.
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: '..',
    // 주의: true로 바꾸면 빌드할 때 clue-custom-online/ 전체(이 소스 폴더 포함)가 삭제된다.
    emptyOutDir: false,
  },
});
