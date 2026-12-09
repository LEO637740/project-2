import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {frontendReceiptPlugin} from './scripts/release-inputs.mjs';
export default defineConfig({
  plugins:[react(),frontendReceiptPlugin()],
  publicDir:'field-public',
  server:{host:'127.0.0.1',port:5173,strictPort:true,proxy:{'/api':'http://127.0.0.1:4318'}},
  build:{outDir:'web-build',emptyOutDir:false},
});
