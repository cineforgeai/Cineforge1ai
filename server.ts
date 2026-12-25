import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { securityHeadersMiddleware, strictCorsMiddleware } from './server/security';
import { registerOAuthRoutes } from './server/oauth';
import { registerApiRoutes } from './server/routes';
import { registerMcpRoutes } from './server/mcp';
import { loadStore } from './server/store';
import { getCostPolicySummary } from './server/costGuard';
import { listImageProviders } from './server/imageProviders';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure persistent store is initialized on startup
loadStore();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(securityHeadersMiddleware);
app.use(strictCorsMiddleware);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: false }));

// 1. OAuth 2.0 metadata & PKCE authorization routes (for ChatGPT & Claude remote MCP)
registerOAuthRoutes(app);

// 2. REST API (/api/health, /api/openapi.json, /api/auth/*, /api/v1/*, /api/ai/*)
registerApiRoutes(app);

// 3. Remote Model Context Protocol (MCP) Streamable HTTP endpoint (/mcp)
registerMcpRoutes(app);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/mcp') ||
        req.path.startsWith('/oauth/') ||
        req.path.startsWith('/auth/')
      ) {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.', retryable: false } });
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    const policy = getCostPolicySummary();
    const freeImg = listImageProviders().filter((p) => p.costClassification === 'free' && p.availabilityStatus === 'available');
    console.log(`CINEFORGE AI Studio & Remote MCP server running on port ${PORT}`);
    console.log(
      `[Zero-Budget Mode] active=${policy.zeroBudgetMode} maxCharge=$${policy.maxPermittedChargeUsd.toFixed(2)} freeImageProviders=${freeImg.map((p) => p.id).join(',') || 'none'}`
    );
  });
}

startServer();
