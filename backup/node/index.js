// Backup copy of the Node API routes for abhishekmed101.space.
import { onRequest } from 'firebase-functions/https';
import { defineSecret } from 'firebase-functions/params';

const BACKUP_ENV = defineSecret('BACKUP_ENV');
const BACKUP_ORIGINS = ['https://backup.abhishekmed101.space', 'https://med101-1.firebaseapp.com', 'https://abhishekmed101.space', 'https://www.abhishekmed101.space', 'https://med101-1.web.app'];

const ROUTES = {
  '/api/ai-explanation': './app/api/ai-explanation.js',
  '/api/telegram/account-created': './app/api/telegram/_account-created.js',
  '/api/telegram/payment-submission': './app/api/telegram/_payment-submission.js',
};

let loaded = false;
function loadEnv() {
  if (loaded) return;
  for (const line of BACKUP_ENV.value().split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  loaded = true;
}

export const apinode = onRequest(
  { region: 'us-central1', secrets: [BACKUP_ENV], maxInstances: 5, invoker: 'public' },
  async (req, res) => {
    const file = ROUTES[req.path.replace(/\/$/, '')];
    if (!file) return res.status(404).json({ error: 'Not found' });
    loadEnv();
    // The shared API code only knows the main domain.
    if (BACKUP_ORIGINS.includes(req.headers.origin)) req.headers.origin = 'https://med101.space';
    const { default: handler } = await import(file);
    return handler(req, res);
  },
);
