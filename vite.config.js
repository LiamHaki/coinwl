import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import holdersHandler from './api/holders.js';
import eventsHandler from './api/events.js';
import derivativesHandler from './api/derivatives.js';

function attachExpressHelpers(req, res) {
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
}

function localApiPlugin() {
  return {
    name: 'local-api-proxy',
    configureServer(server) {
      const syncEnv = () => {
        const env = loadEnv(server.config.mode, process.cwd(), '');
        for (const key of [
          'GOLDRUSH_API_KEY',
          'GEMINI_API_KEY',
          'GEMINI_TIMELINE_MODEL',
          'SOCIALDATA_API_KEY',
          'SUPABASE_URL',
          'SUPABASE_ANON_KEY',
          'VITE_SUPABASE_URL',
          'VITE_SUPABASE_ANON_KEY',
        ]) {
          if (env[key] && !process.env[key]) process.env[key] = env[key];
        }
      };

      server.middlewares.use('/api/holders', async (req, res) => {
        syncEnv();
        attachExpressHelpers(req, res);
        await holdersHandler(req, res);
      });

      server.middlewares.use('/api/events', async (req, res) => {
        syncEnv();
        attachExpressHelpers(req, res);
        await eventsHandler(req, res);
      });

      server.middlewares.use('/api/derivatives', async (req, res) => {
        syncEnv();
        attachExpressHelpers(req, res);
        await derivativesHandler(req, res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localApiPlugin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
});
