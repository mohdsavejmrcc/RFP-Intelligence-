import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // Listen on localhost + 127.0.0.1 so OAuth redirect_uri matches the URL you open.
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        timeout: 600_000,
        proxyTimeout: 600_000,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:4000',
        ws: true,
      },
      // Browser token exchange → same-origin /exauth/* → v9beta (avoids broken multi-origin CORS)
      '/exauth': {
        target: 'https://v9beta.tenneo.com',
        changeOrigin: true,
        secure: true,
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes) => {
            for (const key of Object.keys(proxyRes.headers)) {
              if (key.toLowerCase().startsWith('access-control-')) {
                delete proxyRes.headers[key];
              }
            }
          });
        },
      },
    },
  },
});
