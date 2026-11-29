import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAPPED_ADMIN_EMAIL = 'mayelias2000@gmail.com';
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const PHOTO_FILENAME_PATTERN = /^photo_[a-zA-Z0-9_]+\.(jpg|png|webp)$/;
const PHOTOS_DIR = path.resolve(__dirname, 'uploads', 'photos');
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

interface FirebaseConfig {
  projectId: string;
}

function loadFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseConfig;
    return parsed.projectId || '';
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

interface VerifiedToken {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface AuthenticatedRequest extends Request {
  authUser?: VerifiedToken;
}

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase verification certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedToken> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration unavailable.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed bearer token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token algorithm or key identifier.');
  }

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown token signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(certPem, decodeBase64Url(sigB64));
  if (!validSig) {
    throw new Error('Invalid token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Token subject missing.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
  };
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.emailVerified) {
      res.status(403).json({ error: 'Verified email required.' });
      return;
    }
    req.authUser = verified;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM_NUMBER
  );
}

function normalizePhoneForTwilio(rawPhone: string): string | null {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

async function sendTwilioSms(
  toPhoneRaw: string,
  body: string
): Promise<{ sent: boolean; provider: 'twilio' | 'unconfigured'; error?: string }> {
  if (!isTwilioConfigured()) {
    return { sent: false, provider: 'unconfigured' };
  }

  const toPhone = normalizePhoneForTwilio(toPhoneRaw);
  if (!toPhone) {
    return {
      sent: false,
      provider: 'twilio',
      error: 'Invalid recipient phone number format.',
    };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID as string;
  const authToken = process.env.TWILIO_AUTH_TOKEN as string;
  const fromNumber = process.env.TWILIO_FROM_NUMBER as string;

  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
    sid
  )}/Messages.json`;

  const params = new URLSearchParams({
    To: toPhone,
    From: fromNumber,
    Body: body,
  });

  const credentials = Buffer.from(`${sid}:${authToken}`).toString('base64');
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    return {
      sent: false,
      provider: 'twilio',
      error: `Twilio API returned status ${response.status}: ${errText.slice(0, 200)}`,
    };
  }

  return { sent: true, provider: 'twilio' };
}

const SMS_STORE_PATH = path.resolve(__dirname, 'uploads', 'sms-triggers.json');

interface ScheduledTriggerJob {
  triggerId: string;
  appointmentId: string;
  ownerUid: string;
  customerPhone: string;
  message: string;
  sendAtMs: number;
  status: 'scheduled' | 'sent' | 'cancelled' | 'awaiting_gateway' | 'failed';
  deliveryProvider?: 'twilio' | 'pending';
  sentAt?: string;
  lastError?: string;
}

const scheduledTriggers = new Map<string, ScheduledTriggerJob>();
const activeTriggerLocks = new Set<string>();

function loadPersistedTriggers(): void {
  try {
    if (!fs.existsSync(SMS_STORE_PATH)) return;
    const raw = fs.readFileSync(SMS_STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.triggerId === 'string' &&
        ID_PATTERN.test(item.triggerId) &&
        typeof item.appointmentId === 'string' &&
        ID_PATTERN.test(item.appointmentId) &&
        typeof item.customerPhone === 'string' &&
        typeof item.message === 'string' &&
        typeof item.sendAtMs === 'number' &&
        Number.isFinite(item.sendAtMs)
      ) {
        scheduledTriggers.set(item.triggerId, {
          triggerId: item.triggerId,
          appointmentId: item.appointmentId,
          ownerUid: typeof item.ownerUid === 'string' ? item.ownerUid : '',
          customerPhone: item.customerPhone,
          message: item.message,
          sendAtMs: item.sendAtMs,
          status:
            item.status === 'sent' ||
            item.status === 'cancelled' ||
            item.status === 'awaiting_gateway' ||
            item.status === 'failed'
              ? item.status
              : 'scheduled',
          deliveryProvider: item.deliveryProvider === 'twilio' ? 'twilio' : 'pending',
          sentAt: typeof item.sentAt === 'string' ? item.sentAt : undefined,
          lastError: typeof item.lastError === 'string' ? item.lastError : undefined,
        });
      }
    }
  } catch {
    // Start with empty trigger map if disk store is unreadable
  }
}

function savePersistedTriggers(): void {
  try {
    fs.mkdirSync(path.dirname(SMS_STORE_PATH), { recursive: true });
    const list = Array.from(scheduledTriggers.values()).slice(-500);
    const tmpPath = `${SMS_STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(list, null, 2), 'utf-8');
    fs.renameSync(tmpPath, SMS_STORE_PATH);
  } catch {
    // Non-fatal persistence error
  }
}

async function processDueTrigger(job: ScheduledTriggerJob): Promise<void> {
  if (job.status === 'sent' || job.status === 'cancelled' || job.status === 'failed') {
    return;
  }
  if (Date.now() < job.sendAtMs) return;
  if (activeTriggerLocks.has(job.triggerId)) return;

  activeTriggerLocks.add(job.triggerId);
  try {
    if (!isTwilioConfigured()) {
      if (job.status !== 'awaiting_gateway') {
        job.status = 'awaiting_gateway';
        savePersistedTriggers();
      }
      return;
    }

    const result = await sendTwilioSms(job.customerPhone, job.message);
    if (result.sent) {
      job.status = 'sent';
      job.deliveryProvider = 'twilio';
      job.sentAt = new Date().toISOString();
      job.lastError = undefined;
    } else {
      job.status = 'failed';
      job.lastError = result.error || 'SMS delivery failed.';
    }
    savePersistedTriggers();
  } finally {
    activeTriggerLocks.delete(job.triggerId);
  }
}

async function sweepDueTriggers(): Promise<void> {
  const now = Date.now();
  for (const job of scheduledTriggers.values()) {
    if (
      (job.status === 'scheduled' ||
        (job.status === 'awaiting_gateway' && isTwilioConfigured())) &&
      now >= job.sendAtMs
    ) {
      await processDueTrigger(job);
    }
  }
}

setInterval(() => {
  void sweepDueTriggers();
}, 30_000);

async function startServer() {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
  loadPersistedTriggers();
  const app = express();
  app.use('/api/photos', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '128kb' }));

  app.post('/api/photos', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const match = imageDataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid image format. Please upload a JPEG, PNG, or WebP photo.' });
      return;
    }

    const mimeType = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
      res.status(413).json({ error: 'Photo exceeds maximum 2 MB size limit.' });
      return;
    }

    const isJpeg =
      mimeType === 'jpeg' &&
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    const isPng =
      mimeType === 'png' &&
      buffer.length >= 4 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isWebp =
      mimeType === 'webp' &&
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    if (!isJpeg && !isPng && !isWebp) {
      res.status(400).json({ error: 'Image content does not match declared image type.' });
      return;
    }

    const ext = mimeType === 'jpeg' ? 'jpg' : mimeType;
    const filename = `photo_${crypto.randomBytes(16).toString('hex')}.${ext}`;
    const resolvedPath = path.resolve(PHOTOS_DIR, filename);
    if (!resolvedPath.startsWith(PHOTOS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid photo destination.' });
      return;
    }

    fs.writeFileSync(resolvedPath, buffer);
    res.json({ url: `/api/photos/${filename}` });
  });

  app.get('/api/photos/:filename', (req: Request, res: Response) => {
    const filename = typeof req.params.filename === 'string' ? req.params.filename : '';
    if (!PHOTO_FILENAME_PATTERN.test(filename)) {
      res.status(404).end();
      return;
    }
    const resolvedPath = path.resolve(PHOTOS_DIR, filename);
    if (!resolvedPath.startsWith(PHOTOS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolvedPath);
  });

  app.get('/api/sms/status', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const jobs = Array.from(scheduledTriggers.values());
    res.json({
      configured: isTwilioConfigured(),
      scheduledCount: jobs.filter((j) => j.status === 'scheduled').length,
      awaitingGatewayCount: jobs.filter((j) => j.status === 'awaiting_gateway').length,
      sentCount: jobs.filter((j) => j.status === 'sent').length,
      failedCount: jobs.filter((j) => j.status === 'failed').length,
    });
  });

  app.post('/api/sms/schedule', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const triggerId = typeof body.triggerId === 'string' ? body.triggerId.trim() : '';
    const appointmentId =
      typeof body.appointmentId === 'string' ? body.appointmentId.trim() : '';
    const customerPhone =
      typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const sendAt = typeof body.sendAt === 'string' ? body.sendAt.trim() : '';

    if (
      !ID_PATTERN.test(triggerId) ||
      !ID_PATTERN.test(appointmentId) ||
      customerPhone.length < 5 ||
      customerPhone.length > 30 ||
      message.length < 5 ||
      message.length > 600
    ) {
      res.status(400).json({ error: 'Invalid SMS trigger payload.' });
      return;
    }

    const sendAtMs = Date.parse(sendAt);
    if (!Number.isFinite(sendAtMs)) {
      res.status(400).json({ error: 'Invalid trigger sendAt timestamp.' });
      return;
    }

    const existing = scheduledTriggers.get(triggerId);
    if (existing && existing.status === 'sent') {
      res.json({
        ok: true,
        triggerId,
        status: existing.status,
        gatewayConfigured: isTwilioConfigured(),
      });
      return;
    }

    const job: ScheduledTriggerJob = {
      triggerId,
      appointmentId,
      ownerUid: req.authUser?.uid || '',
      customerPhone,
      message,
      sendAtMs,
      status: 'scheduled',
      deliveryProvider: 'pending',
    };
    scheduledTriggers.set(triggerId, job);
    savePersistedTriggers();

    // If appointment is within 24 hours, process immediately
    if (Date.now() >= sendAtMs) {
      await processDueTrigger(job);
    }

    res.json({
      ok: true,
      triggerId,
      status: job.status,
      gatewayConfigured: isTwilioConfigured(),
    });
  });

  app.post('/api/sms/sync', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const isAdminUser =
      req.authUser?.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
    if (!isAdminUser) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const rawTriggers = Array.isArray(body.triggers) ? body.triggers.slice(0, 200) : [];

    for (const item of rawTriggers) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const triggerId = typeof rec.triggerId === 'string' ? rec.triggerId.trim() : '';
      const appointmentId =
        typeof rec.appointmentId === 'string' ? rec.appointmentId.trim() : '';
      const ownerUid = typeof rec.ownerUid === 'string' ? rec.ownerUid.trim() : '';
      const customerPhone =
        typeof rec.customerPhone === 'string' ? rec.customerPhone.trim() : '';
      const message = typeof rec.message === 'string' ? rec.message.trim() : '';
      const sendAt = typeof rec.sendAt === 'string' ? rec.sendAt.trim() : '';
      const firestoreStatus = typeof rec.status === 'string' ? rec.status.trim() : '';

      if (
        !ID_PATTERN.test(triggerId) ||
        !ID_PATTERN.test(appointmentId) ||
        customerPhone.length < 5 ||
        customerPhone.length > 30 ||
        message.length < 5 ||
        message.length > 600
      ) {
        continue;
      }

      const sendAtMs = Date.parse(sendAt);
      if (!Number.isFinite(sendAtMs)) continue;

      const existing = scheduledTriggers.get(triggerId);
      if (firestoreStatus === 'cancelled') {
        if (existing) {
          existing.status = 'cancelled';
        }
        continue;
      }
      if (firestoreStatus === 'sent') {
        if (existing) {
          existing.status = 'sent';
          existing.deliveryProvider = 'twilio';
        }
        continue;
      }

      if (firestoreStatus === 'scheduled') {
        if (!existing) {
          scheduledTriggers.set(triggerId, {
            triggerId,
            appointmentId,
            ownerUid,
            customerPhone,
            message,
            sendAtMs,
            status: 'scheduled',
            deliveryProvider: 'pending',
          });
        } else if (existing.status === 'cancelled') {
          existing.status = 'scheduled';
          existing.customerPhone = customerPhone;
          existing.message = message;
          existing.sendAtMs = sendAtMs;
        }
      }
    }

    await sweepDueTriggers();
    savePersistedTriggers();

    const updates = Array.from(scheduledTriggers.values())
      .filter((j) => j.status === 'sent' || j.status === 'failed')
      .map((j) => ({
        triggerId: j.triggerId,
        appointmentId: j.appointmentId,
        status: j.status,
        sentAt: j.sentAt,
        lastError: j.lastError,
      }));

    res.json({
      ok: true,
      gatewayConfigured: isTwilioConfigured(),
      updates,
    });
  });

  app.post('/api/sms/run-due', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const isAdminUser =
      req.authUser?.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
    if (!isAdminUser) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }

    await sweepDueTriggers();
    const updates = Array.from(scheduledTriggers.values())
      .filter((j) => j.status === 'sent' || j.status === 'failed')
      .map((j) => ({
        triggerId: j.triggerId,
        appointmentId: j.appointmentId,
        status: j.status,
        sentAt: j.sentAt,
        lastError: j.lastError,
      }));

    res.json({
      ok: true,
      gatewayConfigured: isTwilioConfigured(),
      updates,
    });
  });

  app.post('/api/sms/cancel', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const triggerId = typeof body.triggerId === 'string' ? body.triggerId.trim() : '';
    const appointmentId =
      typeof body.appointmentId === 'string' ? body.appointmentId.trim() : '';

    let changed = false;
    for (const [id, job] of scheduledTriggers.entries()) {
      const matches = (triggerId && id === triggerId) || (appointmentId && job.appointmentId === appointmentId);
      if (matches) {
        const isAdminUser =
          req.authUser?.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
        if (isAdminUser || job.ownerUid === req.authUser?.uid) {
          job.status = 'cancelled';
          changed = true;
        }
      }
    }
    if (changed) savePersistedTriggers();

    res.json({ ok: true });
  });

  app.post('/api/sms/dispatch', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const isAdminUser =
      req.authUser?.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
    if (!isAdminUser) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const triggerId = typeof body.triggerId === 'string' ? body.triggerId.trim() : '';
    const customerPhone =
      typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (
      (triggerId && !ID_PATTERN.test(triggerId)) ||
      customerPhone.length < 5 ||
      customerPhone.length > 30 ||
      message.length < 5 ||
      message.length > 600
    ) {
      res.status(400).json({ error: 'Invalid SMS dispatch payload.' });
      return;
    }

    const result = await sendTwilioSms(customerPhone, message);
    if (result.sent && triggerId && scheduledTriggers.has(triggerId)) {
      const existingJob = scheduledTriggers.get(triggerId);
      if (existingJob) {
        existingJob.status = 'sent';
        existingJob.deliveryProvider = 'twilio';
        existingJob.sentAt = new Date().toISOString();
        existingJob.lastError = undefined;
        savePersistedTriggers();
      }
    }

    if (result.provider === 'twilio' && !result.sent) {
      res.status(502).json({
        sent: false,
        provider: 'twilio',
        error: result.error || 'SMS delivery failed.',
      });
      return;
    }

    res.json({
      sent: result.sent,
      provider: result.provider,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
