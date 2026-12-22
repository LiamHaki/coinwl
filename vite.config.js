import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import holdersHandler from './api/holders.js';

function localApiHoldersPlugin() {
  return {
    name: 'local-api-holders',
    configureServer(server) {
      server.middlewares.use('/api/holders', async (req, res) => {
        const env = loadEnv(server.config.mode, process.cwd(), '');
        if (env.GOLDRUSH_API_KEY && !process.env.GOLDRUSH_API_KEY) {
          process.env.GOLDRUSH_API_KEY = env.GOLDRUSH_API_KEY;
        }
        const parsed = new URL(req.url || '/', 'http://localhost');
        req.query = Object.fromEntries(parsed.searchParams);
        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        res.json = (body) => {
          if (!res.headersSent) res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
          return res;
        };
        await holdersHandler(req, res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localApiHoldersPlugin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
});
