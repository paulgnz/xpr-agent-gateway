import http from 'http';
import httpProxy from 'http-proxy';

const PORT = parseInt(process.env.PORT || '3000', 10);
const INTERNAL_PORT = parseInt(process.env.INTERNAL_PORT || '3000', 10);

// EOSIO account name format (dots replaced with hyphens in service names)
const AGENT_NAME_RE = /^[a-z1-5.]{1,12}$/;

const proxy = httpProxy.createProxyServer({
  xfwd: true,
  proxyTimeout: 120_000,
  timeout: 120_000,
});

proxy.on('error', (err, _req, res) => {
  console.error(`[proxy] upstream error: ${err.message}`);
  if (res instanceof http.ServerResponse && !res.headersSent) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Agent unreachable', detail: err.message }));
  }
});

const server = http.createServer((req, res) => {
  const url = req.url || '/';

  // CORS preflight + headers for A2A custom headers
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-A2A-Account, X-A2A-Signature, X-A2A-Timestamp, X-A2A-Chain-Id');
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Proxy health check
  if (url === '/health' || url === '/health/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'agent-gateway-proxy' }));
    return;
  }

  // Extract agent name from first path segment: /{agent}/rest/of/path
  const match = url.match(/^\/([a-z1-5][a-z1-5.]{0,11})(\/.*)?$/);
  if (!match) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found. Use /{agent-name}/...' }));
    return;
  }

  const agentName = match[1];
  const restPath = match[2] || '/';

  // Validate EOSIO name format
  if (!AGENT_NAME_RE.test(agentName)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid agent name format' }));
    return;
  }

  // Build internal Railway target: dots → hyphens for service name
  const slug = agentName.replace(/\./g, '-');
  const target = `http://agent-${slug}.railway.internal:${INTERNAL_PORT}`;

  // Rewrite path to strip agent prefix
  req.url = restPath;

  proxy.web(req, res, { target });
});

server.listen(PORT, () => {
  console.log(`[gateway] Agent gateway proxy listening on port ${PORT}`);
  console.log(`[gateway] Routing: /{agent}/* → agent-{slug}.railway.internal:${INTERNAL_PORT}/*`);
});
