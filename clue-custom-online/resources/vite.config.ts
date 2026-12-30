import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  // JS/CSS를 index.html 하나에 인라인해서 ../index.html 만 산출한다.
  plugins: [react(), viteSingleFile()],
  // 공용 코드(clue-shared)가 이 앱의 React를 쓰게 한다.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { fs: { allow: ['.', '../../clue-shared'] } },
  build: {
    outDir: '..',
    // 주의: true로 바꾸면 빌드할 때 clue-custom-online/ 전체(이 소스 폴더 포함)가 삭제된다.
    emptyOutDir: false,
  },
});
