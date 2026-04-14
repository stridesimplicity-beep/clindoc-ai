// ─────────────────────────────────────────────────────────
// ClinDoc AI — Backend Proxy Server
// ─────────────────────────────────────────────────────────
// Your API key lives HERE. Customers never see it.
//
// Quick start:
//   1. npm install express cors
//   2. export ANTHROPIC_API_KEY=sk-ant-your-key-here
//   3. node server.js
//   4. Open index.html (update API_BASE to http://localhost:3001/api/generate)
//
// Deploy on Railway, Render, Fly.io, Vercel, AWS, etc.
// Then update API_BASE in index.html to your deployed URL.
// ─────────────────────────────────────────────────────────

const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

if (!ANTHROPIC_API_KEY) {
  console.error('\n❌  Missing ANTHROPIC_API_KEY environment variable.');
  console.error('   Run:  export ANTHROPIC_API_KEY=sk-ant-your-key-here\n');
  process.exit(1);
}

// Middleware
app.use(cors({
  // Lock down in production:
  // origin: 'https://app.clindoc.ai'
  origin: '*'
}));
app.use(express.json({ limit: '1mb' }));

// Serve the frontend
app.use(express.static(path.join(__dirname)));

// ─── Rate limiting (basic — use Redis for production) ───
const rateLimits = new Map();
const RATE_LIMIT = 20;
const RATE_WINDOW = 60000;

function checkRateLimit(ip) {
  const now = Date.now();
  const r = rateLimits.get(ip);
  if (!r || now - r.start > RATE_WINDOW) {
    rateLimits.set(ip, { start: now, count: 1 });
    return true;
  }
  if (r.count >= RATE_LIMIT) return false;
  r.count++;
  return true;
}

// ─── API proxy endpoint ───
app.post('/api/generate', async (req, res) => {
  const ip = req.ip || req.connection.remoteAddress;

  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: { message: 'Rate limit exceeded. Please wait and try again.' } });
  }

  const { model, max_tokens, messages } = req.body;

  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: { message: 'Invalid request: messages required.' } });
  }

  const ALLOWED_MODELS = ['claude-sonnet-4-5-20250929', 'claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001'];
  const safeModel = ALLOWED_MODELS.includes(model) ? model : ALLOWED_MODELS[0];
  const safeMaxTokens = Math.min(max_tokens || 1000, 4096);

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({ model: safeModel, max_tokens: safeMaxTokens, messages })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error(`API error [${response.status}]:`, data);
      return res.status(response.status).json(data);
    }

    // Log usage for billing
    console.log(`[${new Date().toISOString()}] ${ip} | ${safeModel} | ${data.usage?.input_tokens || 0}in/${data.usage?.output_tokens || 0}out`);

    return res.json(data);
  } catch (err) {
    console.error('Proxy error:', err.message);
    return res.status(500).json({ error: { message: 'Internal server error.' } });
  }
});

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok', service: 'clindoc-ai' }));

app.listen(PORT, () => {
  console.log(`\n✅  ClinDoc AI running on http://localhost:${PORT}`);
  console.log(`   Frontend: http://localhost:${PORT}/index.html`);
  console.log(`   API:      http://localhost:${PORT}/api/generate`);
  console.log(`   Health:   http://localhost:${PORT}/health\n`);
});
