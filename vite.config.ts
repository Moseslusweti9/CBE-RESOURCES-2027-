import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function rewriteOwnerPortal(req: { url?: string }) {
  if (req.url === '/owner-portal' || req.url?.startsWith('/owner-portal?')) {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    req.url = `/owner-portal/index.html${query}`;
  }
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'owner-portal-route',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          rewriteOwnerPortal(req);
          next();
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, _res, next) => {
          rewriteOwnerPortal(req);
          next();
        });
      },
    },
  ],
  build: {
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        ownerPortal: new URL('./owner-portal/index.html', import.meta.url).pathname,
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
});