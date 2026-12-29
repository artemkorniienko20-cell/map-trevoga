import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createTrevogaServer } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const PORT = Number(process.env.PORT || 3050);
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
const JWT_SECRET = process.env.JWT_SECRET || 'trevoga-dev-secret-key';
const ALERTS_API_TOKEN = process.env.ALERTS_API_TOKEN || '';

const server = createTrevogaServer({
  auth: {
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    jwtSecret: JWT_SECRET,
  },
  envAlertsApiToken: ALERTS_API_TOKEN,
  enableBackgroundTimers: true,
});

server.httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`🚨 Satana Map server running at http://0.0.0.0:${PORT}`);
  console.log(`🔐 Admin login: ${ADMIN_USERNAME} (configured via .env)`);
});
