import { defineConfig } from 'vite';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/@xyflow/')) return 'flow';
          if (id.includes('/lucide-react/')) return 'icons';
          if (id.includes('/react-markdown/') || id.includes('/remark-gfm/')) return 'markdown-renderer';
        },
      },
    },
  },
  server: {
    port: 5174, strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4322' },
  },
});
