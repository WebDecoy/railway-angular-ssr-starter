import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { webdecoy } from '@webdecoy/express';
import { join } from 'node:path';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
// Angular refuses to render for a Host it does not recognise (SSRF protection).
// Railway's and Render's generated domains are allowed here; add a custom domain with the
// NG_ALLOWED_HOSTS variable, comma-separated (e.g. "example.com,*.example.com").
const angularApp = new AngularNodeAppEngine({
  allowedHosts: [
    '*.up.railway.app',
    '*.onrender.com',
    'localhost',
    ...(process.env['NG_ALLOWED_HOSTS'] ?? '')
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean),
  ],
});

// Where the real visitor IP is depends on the platform in front of the app.
// Railway rewrites X-Forwarded-For to exactly "<client>, <edge>" (anything the
// client sent is dropped). Render appends to whatever the client sent:
// "<anything>, <client>, <cloudflare>, <render>". Count the hops you actually
// have, or req.ip is the platform's proxy (or a value the client chose).
const onRender = Boolean(process.env['RENDER']);
app.set('trust proxy', onRender ? 3 : 2);

// The platform healthcheck. Registered before the middleware so it is never analyzed.
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

const apiKey = process.env['WEBDECOY_API_KEY'];
if (!apiKey) {
  console.warn('WEBDECOY_API_KEY is not set: running local rules only, nothing reports to WebDecoy.');
}

/**
 * Example Express Rest API endpoints can be defined here.
 * Uncomment and define endpoints as necessary.
 *
 * Example:
 * ```ts
 * app.get('/api/{*splat}', (req, res) => {
 *   // Handle API request
 * });
 * ```
 */

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * WebDecoy bot detection on every page render. Static assets above are served
 * first and never analyzed. Monitor mode (the default) records detections and
 * still serves every request; switch to mode: 'enforce' once you have seen what
 * it would block. The hidden honeytoken link is injected into rendered HTML.
 */
app.use(
  webdecoy({
    apiKey,
    // Render sits behind Cloudflare, which sets CF-Connecting-IP and refuses a
    // request that tries to supply its own.
    trustProxy: onRender ? 'cloudflare' : 'railway',
    skipPaths: ['/health'],
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
