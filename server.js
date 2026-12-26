import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import dotenv from 'dotenv';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, cert, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isDev = process.argv.includes('--dev') || process.env.USE_VITE_DEV === 'true';

let firebaseAppletConfig = {};
try {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    firebaseAppletConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
} catch (err) {
  console.warn('Could not read firebase-applet-config.json:', err.message);
}

const allowedOrigins = new Set(
  [
    ...(process.env.FRONTEND_URL || '').split(','),
    process.env.APP_URL || '',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean)
);

const app = express();
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      const clean = origin.replace(/\/$/, '');
      if (allowedOrigins.has(clean)) return cb(null, true);
      return cb(null, false);
    },
  })
);

app.use((req, res, next) => {
  if (req.path === '/api/verify/scan-id') return next();
  return express.json({ limit: '1mb' })(req, res, next);
});

const geminiAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Safaricom Daraja Production API URLs
const DARAJA_BASE = 'https://api.safaricom.co.ke';
const DARAJA_URLS = {
  oauth: `${DARAJA_BASE}/oauth/v1/generate?grant_type=client_credentials`,
  stkPush: `${DARAJA_BASE}/mpesa/stkpush/v1/processrequest`,
  stkQuery: `${DARAJA_BASE}/mpesa/stkpushquery/v1/query`,
  reversal: `${DARAJA_BASE}/mpesa/reversal/v1/request`,
  transactionStatus: `${DARAJA_BASE}/mpesa/transactionstatus/v1/query`,
  accountBalance: `${DARAJA_BASE}/mpesa/accountbalance/v1/query`,
  c2bRegisterV2: `${DARAJA_BASE}/mpesa/c2b/v2/registerurl`,
  dynamicQr: `${DARAJA_BASE}/mpesa/qrcode/v1/generate`,
};

const RESOLVED_CALLBACK_URL = (
  process.env.MPESA_CALLBACK_URL ||
  (process.env.APP_URL ? `${process.env.APP_URL.replace(/\/$/, '')}/api/payments/callback` : '')
).trim();

const RESOLVED_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || firebaseAppletConfig.firestoreDatabaseId || '(default)';

// Load Firebase credentials from an environment variable or a private secret file.
// On Render, add the file under Settings -> Environment -> Secret Files.
function getFirebaseServiceAccountRaw() {
  const fromEnvironment = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (fromEnvironment) return fromEnvironment;

  const configuredFile = String(process.env.FIREBASE_SERVICE_ACCOUNT_FILE || '').trim();
  const candidatePaths = [
    ...(configuredFile
      ? [path.isAbsolute(configuredFile) ? configuredFile : path.resolve(__dirname, configuredFile)]
      : []),
    '/etc/secrets/firebase-service-account.json',
    path.join(__dirname, 'firebase-service-account.json'),
  ];

  for (const filePath of candidatePaths) {
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const contents = fs.readFileSync(filePath, 'utf8').trim();
        if (contents) {
          console.log(`Firebase service account loaded from file: ${filePath}`);
          return contents;
        }
      }
    } catch (err) {
      console.warn(`Could not read Firebase service account file (${filePath}):`, err.message);
    }
  }

  return '';
}

const required = [
  'DARAJA_CONSUMER_KEY',
  'DARAJA_CONSUMER_SECRET',
  'MPESA_PASSKEY',
];

const firebaseServiceAccountRaw = getFirebaseServiceAccountRaw();

const missing = [
  ...required.filter((key) => !process.env[key]),
  ...(!firebaseServiceAccountRaw ? ['FIREBASE_SERVICE_ACCOUNT_JSON'] : []),
  ...(RESOLVED_CALLBACK_URL ? [] : ['MPESA_CALLBACK_URL']),
];

if (missing.length) {
  console.warn('Missing server environment variables:', missing.join(', '));
}

let serviceAccount = null;
let firebaseAdminStatus = 'missing';
let firebaseAdminDiag = null;

function normalizePem(pem) {
  let key = String(pem || '')
    .replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r/g, '')
    .trim();

  const begin = '-----BEGIN PRIVATE KEY-----';
  const end = '-----END PRIVATE KEY-----';

  if (key.includes(begin) && key.includes(end) && !key.includes(`${begin}\n`)) {
    const body = key
      .slice(key.indexOf(begin) + begin.length, key.indexOf(end))
      .replace(/\s+/g, '');
    const wrapped = body.match(/.{1,64}/g)?.join('\n') || body;
    key = `${begin}\n${wrapped}\n${end}\n`;
  }

  return key;
}

function parseServiceAccount(raw) {
  if (!raw || !String(raw).trim()) return { account: null, status: 'missing', diag: null };

  const original = String(raw).trim();

  const diag = {
    length: original.length,
    startsWithBrace: original.startsWith('{'),
    endsWithBrace: original.endsWith('}'),
    hasTypeServiceAccount: original.includes('service_account'),
    hasProjectId: original.includes('project_id'),
    hasClientEmail: original.includes('client_email'),
    hasPrivateKey: original.includes('private_key') || original.includes('BEGIN PRIVATE KEY'),
    hasLiteralNewline: /\r|\n/.test(original),
    hasEnvPrefix: /^FIREBASE_SERVICE_ACCOUNT_JSON\s*=/.test(original),
  };

  let value = original
    .replace(/^FIREBASE_SERVICE_ACCOUNT_JSON\s*=\s*/, '')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .trim();

  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"') && !value.startsWith('{"'))
  ) {
    value = value.slice(1, -1).trim();
  }

  const candidates = [
    value,
    value.replace(/,\s*}/g, '}'),
    value.replace(/\r?\n/g, '\\n'),
    value.replace(/\r?\n/g, ' '),
    !value.startsWith('{') && value.includes('project_id') ? `{${value}}` : null,
  ].filter(Boolean);

  try {
    candidates.push(Buffer.from(value.replace(/\s+/g, ''), 'base64').toString('utf8'));
  } catch {
    // ignore
  }

  try {
    if (value.includes('%7B') || value.includes('%22')) {
      candidates.push(decodeURIComponent(value));
    }
  } catch {
    // ignore
  }

  const tryExtract = (input) => {
    let parsed = JSON.parse(input);

    // Handle double-encoded JSON string
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed);
    }

    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.project_id &&
      parsed.private_key &&
      parsed.client_email
    ) {
      parsed.private_key = normalizePem(parsed.private_key);
      return parsed;
    }

    return null;
  };

  let lastReason = 'unknown';

  for (const candidate of candidates) {
    try {
      const account = tryExtract(candidate);
      if (account) return { account, status: 'ok', diag: { ...diag, valid: true } };
      lastReason = 'missing_required_fields';
    } catch (err) {
      lastReason = err?.name === 'SyntaxError' ? 'syntax_error' : 'parse_error';
    }
  }

  return {
    account: null,
    status: 'invalid_json',
    diag: { ...diag, valid: false, reason: lastReason },
  };
}

{
  const parsed = parseServiceAccount(firebaseServiceAccountRaw);
  serviceAccount = parsed.account;
  firebaseAdminStatus = parsed.status;
  firebaseAdminDiag = parsed.diag;

  if (firebaseAdminStatus === 'invalid_json') {
    console.error(
      'FIREBASE_SERVICE_ACCOUNT_JSON could not be parsed. Diagnostics:',
      JSON.stringify(firebaseAdminDiag)
    );
  }
}

if (serviceAccount && !getApps().length) {
  try {
    initializeApp({ credential: cert(serviceAccount) });
  } catch (err) {
    firebaseAdminStatus = 'init_failed';
    console.error('Firebase Admin cert initialization failed:', err.message);
  }
} else if (!getApps().length && firebaseAppletConfig.projectId) {
  initializeApp({ projectId: firebaseAppletConfig.projectId });
}

const db =
  serviceAccount && firebaseAdminStatus === 'ok' && getApps().length
    ? getFirestore(getApp(), RESOLVED_DATABASE_ID)
    : null;

const PACKAGES = {
  premium: { name: 'Premium', amount: 100, type: 'credits', credits: 1 },
  gold: { name: 'Gold', amount: 400, type: 'credits', credits: 5 },
  weekly_ladies: { name: 'Weekly Ladies', amount: 1000, type: 'unlimited', days: 7, ladies: true },
  monthly_ladies: { name: 'Monthly Ladies', amount: 2000, type: 'unlimited', days: 30, ladies: true },
  vvip: { name: 'VVIP', amount: 3000, type: 'unlimited', days: 30 },
};

const CHAT_UNLOCK_KES = 100;
const SHORT_CODE = process.env.MPESA_SHORT_CODE || '6229510';
const TILL_NUMBER = process.env.MPESA_TILL_NUMBER || '8290768';

function getConfigStatus() {
  return {
    hasFirebaseAdmin: Boolean(db),
    hasConsumerKey: Boolean(process.env.DARAJA_CONSUMER_KEY),
    hasConsumerSecret: Boolean(process.env.DARAJA_CONSUMER_SECRET),
    hasPasskey: Boolean(process.env.MPESA_PASSKEY),
    hasCallbackUrl: Boolean(RESOLVED_CALLBACK_URL),
  };
}

function getMissingEnvNames() {
  const s = getConfigStatus();
  const list = [];
  if (!s.hasFirebaseAdmin) list.push('FIREBASE_SERVICE_ACCOUNT_JSON');
  if (!s.hasConsumerKey) list.push('DARAJA_CONSUMER_KEY');
  if (!s.hasConsumerSecret) list.push('DARAJA_CONSUMER_SECRET');
  if (!s.hasPasskey) list.push('MPESA_PASSKEY');
  if (!s.hasCallbackUrl) list.push('MPESA_CALLBACK_URL');
  return list;
}

function isDarajaConfigured() {
  return getMissingEnvNames().length === 0;
}

function normalizePhone(value) {
  let phone = String(value || '').replace(/\D/g, '');
  if (phone.startsWith('0')) phone = '254' + phone.slice(1);
  if (phone.startsWith('7') || phone.startsWith('1')) phone = '254' + phone;
  if (!/^254[17]\d{8}$/.test(phone)) {
    throw new Error('Enter a valid Kenyan M-Pesa number (e.g. 0712345678).');
  }
  return phone;
}

function timestamp() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());

  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${v.year}${v.month}${v.day}${v.hour}${v.minute}${v.second}`;
}

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';

    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Sign in is required.' });
    }

    if (!getApps().length) {
      return res.status(503).json({ error: 'Firebase Auth verifier is not configured yet.' });
    }

    req.user = await getAuth().verifyIdToken(header.slice(7));
    next();
  } catch {
    res.status(401).json({ error: 'Your session is invalid. Please sign in again.' });
  }
}

async function darajaToken() {
  if (!process.env.DARAJA_CONSUMER_KEY || !process.env.DARAJA_CONSUMER_SECRET) {
    throw new Error('DARAJA_CONSUMER_KEY and DARAJA_CONSUMER_SECRET are not set on the server.');
  }

  const credentials = Buffer.from(
    `${process.env.DARAJA_CONSUMER_KEY}:${process.env.DARAJA_CONSUMER_SECRET}`
  ).toString('base64');

  const response = await fetch(DARAJA_URLS.oauth, {
    headers: { Authorization: `Basic ${credentials}` },
  });

  const text = await response.text();
  let data = null;

  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  if (!response.ok || !data?.access_token) {
    throw new Error(
      data?.errorMessage ||
        data?.error_description ||
        `Safaricom Daraja OAuth rejected the credentials (HTTP ${response.status}).`
    );
  }

  return data;
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'Gusii Meet M-Pesa Till Payments',
    environment: 'production',
    paymentMethod: 'mpesa',
    transactionType: 'CustomerBuyGoodsOnline',
    shortCode: SHORT_CODE,
    tillNumber: TILL_NUMBER,
    endpoints: {
      oauth: DARAJA_URLS.oauth,
      stkPush: DARAJA_URLS.stkPush,
      stkQuery: DARAJA_URLS.stkQuery,
      reversal: DARAJA_URLS.reversal,
      transactionStatus: DARAJA_URLS.transactionStatus,
      accountBalance: DARAJA_URLS.accountBalance,
    },
    readiness: getConfigStatus(),
    firebaseAdminStatus,
    firebaseAdminDiag,
    missingEnv: getMissingEnvNames(),
    callbackUrlConfiguredFrom: process.env.MPESA_CALLBACK_URL
      ? 'MPESA_CALLBACK_URL'
      : RESOLVED_CALLBACK_URL
        ? 'APP_URL'
        : null,
    databaseId: RESOLVED_DATABASE_ID,
    hasIdScanner: Boolean(geminiAi),
    hasEmailOtp: Boolean(getEmailProvider()),
    emailOtpProvider: getEmailProvider() || null,
    emailOtpDiag: getEmailOtpDiagnostics(),
    configured: isDarajaConfigured(),
  });
});

app.post('/api/payments/test-oauth', authenticate, async (req, res) => {
  try {
    const isAdminUser =
      (req.user.email_verified && req.user.email === 'obomobwane@gmail.com') ||
      (db && (await db.collection('admins').doc(req.user.uid).get()).exists);

    if (!isAdminUser) {
      return res.status(403).json({ error: 'Admin access is required to test Daraja auth.' });
    }

    if (!process.env.DARAJA_CONSUMER_KEY || !process.env.DARAJA_CONSUMER_SECRET) {
      return res.status(503).json({
        error: 'Set DARAJA_CONSUMER_KEY and DARAJA_CONSUMER_SECRET in server secrets first.',
      });
    }

    const tokenData = await darajaToken();

    res.json({
      ok: true,
      environment: 'production',
      shortCode: SHORT_CODE,
      tillNumber: TILL_NUMBER,
      expiresIn: tokenData.expires_in || null,
      message: 'Safaricom Daraja OAuth connection succeeded.',
    });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Could not reach Safaricom Daraja OAuth.' });
  }
});

app.post('/api/payments/test-stk', authenticate, async (req, res) => {
  try {
    const isAdminUser =
      (req.user.email_verified && req.user.email === 'obomobwane@gmail.com') ||
      (db && (await db.collection('admins').doc(req.user.uid).get()).exists);

    if (!isAdminUser) {
      return res.status(403).json({ error: 'Admin access is required to send a test STK Push.' });
    }

    const darajaMissing = [];
    if (!process.env.DARAJA_CONSUMER_KEY) darajaMissing.push('DARAJA_CONSUMER_KEY');
    if (!process.env.DARAJA_CONSUMER_SECRET) darajaMissing.push('DARAJA_CONSUMER_SECRET');
    if (!process.env.MPESA_PASSKEY) darajaMissing.push('MPESA_PASSKEY');
    if (!RESOLVED_CALLBACK_URL) darajaMissing.push('MPESA_CALLBACK_URL');

    if (darajaMissing.length) {
      return res.status(503).json({
        error: `Missing Daraja secrets: ${darajaMissing.join(', ')}.`,
      });
    }

    const phone = normalizePhone(req.body?.phone);
    const now = timestamp();
    const password = Buffer.from(`${SHORT_CODE}${process.env.MPESA_PASSKEY}${now}`).toString('base64');
    const { access_token: token } = await darajaToken();

    const response = await fetch(DARAJA_URLS.stkPush, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        BusinessShortCode: SHORT_CODE,
        Password: password,
        Timestamp: now,
        TransactionType: 'CustomerBuyGoodsOnline',
        Amount: 1,
        PartyA: phone,
        PartyB: TILL_NUMBER,
        PhoneNumber: phone,
        CallBackURL: RESOLVED_CALLBACK_URL,
        AccountReference: 'GUSIIMEET-TEST',
        TransactionDesc: `STK Test - Till ${TILL_NUMBER}`,
      }),
    });

    const text = await response.text();
    let result = null;

    try {
      result = JSON.parse(text);
    } catch {
      result = null;
    }

    if (!response.ok || result?.ResponseCode !== '0') {
      return res.status(502).json({
        error:
          result?.errorMessage ||
          result?.ResponseDescription ||
          `Safaricom rejected the test STK Push (HTTP ${response.status}).`,
        details: result,
      });
    }

    res.json({
      success: true,
      phone,
      amountKes: 1,
      shortCode: SHORT_CODE,
      tillNumber: TILL_NUMBER,
      merchantRequestId: result.MerchantRequestID,
      checkoutRequestId: result.CheckoutRequestID,
      responseDescription: result.ResponseDescription,
      message: `Live KSh 1 STK Push sent to ${phone} for Till ${TILL_NUMBER}. Check your phone for the M-Pesa PIN prompt.`,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Could not send test STK Push.' });
  }
});

function normalizeVoucherCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function evaluateVoucher(voucher, { scope, amountKes, alreadyRedeemed }) {
  if (!voucher || voucher.active !== true) {
    return { valid: false, error: 'This voucher code is inactive or does not exist.' };
  }
  const expiresDate = voucher.expiresAt?.toDate ? voucher.expiresAt.toDate() : null;
  if (expiresDate && expiresDate.getTime() <= Date.now()) {
    return { valid: false, error: 'This voucher code has expired.' };
  }
  const maxUses = Number(voucher.maxUses || 0);
  const usedCount = Number(voucher.usedCount || 0);
  if (maxUses > 0 && usedCount >= maxUses) {
    return { valid: false, error: 'This voucher has reached its maximum redemptions.' };
  }
  if (alreadyRedeemed) {
    return { valid: false, error: 'You have already used this voucher code.' };
  }
  const voucherScope = String(voucher.appliesTo || 'all');
  if (voucherScope !== 'all' && voucherScope !== scope) {
    const scopeLabels = {
      chat_unlock: '24h chat unlocks',
      service: 'services',
      package: 'unlock packages',
    };
    return {
      valid: false,
      error: `This voucher only applies to ${scopeLabels[voucherScope] || voucherScope}.`,
    };
  }
  const cleanOriginal = Math.max(0, Math.round(Number(amountKes || 0)));
  const type = String(voucher.discountType || 'fixed_kes');
  const val = Math.max(0, Number(voucher.discountValue || 0));
  let discountKes = 0;
  if (type === 'free_unlock') {
    discountKes = cleanOriginal;
  } else if (type === 'percent') {
    discountKes = Math.min(cleanOriginal, Math.round((cleanOriginal * Math.min(100, val)) / 100));
  } else {
    discountKes = Math.min(cleanOriginal, Math.round(val));
  }
  const finalAmountKes = Math.max(0, cleanOriginal - discountKes);
  return {
    valid: true,
    code: String(voucher.code || voucher.voucherId || ''),
    discountType: type,
    discountValue: val,
    description: String(voucher.description || ''),
    originalAmountKes: cleanOriginal,
    discountKes,
    finalAmountKes,
    isFree: finalAmountKes === 0,
  };
}

app.post('/api/vouchers/validate', authenticate, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({
        error: 'Voucher validation requires server Firebase credentials (FIREBASE_SERVICE_ACCOUNT_JSON).',
      });
    }
    const code = normalizeVoucherCode(req.body?.code);
    if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
      return res.status(400).json({ error: 'Enter a valid voucher code (4–32 letters or numbers).' });
    }

    const { packageId, serviceId } = req.body || {};
    let scope = 'chat_unlock';
    let originalAmountKes = CHAT_UNLOCK_KES;

    if (packageId === 'chat_unlock') {
      scope = 'chat_unlock';
      originalAmountKes = CHAT_UNLOCK_KES;
    } else if (serviceId) {
      const cleanServiceId = String(serviceId).trim();
      const srvSnap = await db.collection('services').doc(cleanServiceId).get();
      if (!srvSnap.exists || srvSnap.data()?.active !== true) {
        return res.status(404).json({ error: 'Selected service is not active.' });
      }
      scope = 'service';
      originalAmountKes = Math.max(0, Math.round(Number(srvSnap.data()?.priceCents || 0) / 100));
    } else if (packageId && PACKAGES[packageId]) {
      scope = 'package';
      originalAmountKes = PACKAGES[packageId].amount;
    } else {
      return res.status(400).json({ error: 'Select a valid service or package before applying a voucher.' });
    }

    const voucherRef = db.collection('vouchers').doc(code);
    const [voucherSnap, redemptionSnap] = await Promise.all([
      voucherRef.get(),
      voucherRef.collection('redemptions').doc(req.user.uid).get(),
    ]);

    if (!voucherSnap.exists) {
      return res.status(404).json({ error: 'Voucher code not found. Double-check the spelling.' });
    }

    const evaluation = evaluateVoucher(voucherSnap.data(), {
      scope,
      amountKes: originalAmountKes,
      alreadyRedeemed: redemptionSnap.exists,
    });

    if (!evaluation.valid) {
      return res.status(400).json({ error: evaluation.error });
    }

    return res.json(evaluation);
  } catch (error) {
    console.error('Voucher validation error:', error);
    return res.status(500).json({ error: error.message || 'Could not validate voucher code.' });
  }
});

app.post('/api/payments/stk', authenticate, async (req, res) => {
  try {
    const { packageId, serviceId, targetUserId, notes } = req.body || {};
    const voucherCodeRaw = req.body?.voucherCode;
    const cleanVoucherCode = voucherCodeRaw ? normalizeVoucherCode(voucherCodeRaw) : '';

    if (cleanVoucherCode && !/^[A-Z0-9_-]{4,32}$/.test(cleanVoucherCode)) {
      return res.status(400).json({ error: 'Invalid voucher code format.' });
    }

    if (!db) {
      const missingList = getMissingEnvNames();
      const extraHint =
        firebaseAdminStatus === 'invalid_json'
          ? ' (FIREBASE_SERVICE_ACCOUNT_JSON is present in Secrets but is not valid service account JSON—paste the entire JSON object or base64 string.)'
          : ' Add FIREBASE_SERVICE_ACCOUNT_JSON in Settings → Secrets to enable full checkout & auto-unlocks. To test a live KSh 1 prompt right now, use Admin → Settings → Send Test STK (KSh 1).';
      return res.status(503).json({
        error: `Payment backend is missing server secrets: ${missingList.join(', ')}.${extraHint}`,
      });
    }

    const profileSnap = await db.collection('profiles').doc(req.user.uid).get();
    if (!profileSnap.exists) return res.status(404).json({ error: 'Your profile was not found.' });
    const profile = profileSnap.data();

    let paymentType = 'package';
    let serviceName = '';
    let amountKes = 0;
    let resolvedServiceId = '';
    let accountRef = 'GUSIIMEET';
    let targetProfile = null;
    let selectedServiceData = null;

    if (packageId === 'chat_unlock') {
      const cleanTargetId = String(targetUserId || '').trim();

      if (!cleanTargetId || cleanTargetId === req.user.uid) {
        return res.status(400).json({ error: 'Select a valid member profile to unlock.' });
      }

      const [targetSnap, unlockSnap, reverseUnlockSnap] = await Promise.all([
        db.collection('profiles').doc(cleanTargetId).get(),
        db.collection('chatUnlocks').doc(`${req.user.uid}_${cleanTargetId}`).get(),
        db.collection('chatUnlocks').doc(`${cleanTargetId}_${req.user.uid}`).get(),
      ]);

      if (!targetSnap.exists) {
        return res.status(404).json({ error: 'Member profile not found.' });
      }

      const forwardUnlock = unlockSnap.exists ? unlockSnap.data() : null;
      const reverseUnlock = reverseUnlockSnap.exists ? reverseUnlockSnap.data() : null;
      const activeExistingUnlock = [forwardUnlock, reverseUnlock].find(
        (item) =>
          item?.status === 'active' &&
          item?.expiresAt?.toDate?.() > new Date()
      );

      if (activeExistingUnlock) {
        return res.json({
          success: true,
          alreadyActive: true,
          unlock: activeExistingUnlock,
          message: 'A 24-hour chat pass with this member is already active for both participants.',
        });
      }

      if (
        forwardUnlock?.status === 'revoked' ||
        reverseUnlock?.status === 'revoked'
      ) {
        return res.status(403).json({ error: 'This chat pass was flagged by admin review. Contact support.' });
      }

      targetProfile = targetSnap.data();
      paymentType = 'chat_unlock';
      serviceName = `24h Chat Pass - ${String(targetProfile.displayName || 'Member').slice(0, 40)}`;
      resolvedServiceId = 'chat_unlock';
      amountKes = CHAT_UNLOCK_KES;
      accountRef = 'GUSIIMEET-CHAT';
    } else if (serviceId) {
      const cleanServiceId = String(serviceId).trim();
      const srvSnap = await db.collection('services').doc(cleanServiceId).get();

      if (!srvSnap.exists || srvSnap.data()?.active !== true) {
        return res.status(404).json({ error: 'Selected service is not active.' });
      }

      const srv = srvSnap.data();
      selectedServiceData = srv;
      amountKes = Math.round(Number(srv.priceCents || 0) / 100);

      if (!Number.isFinite(amountKes) || amountKes < 1) {
        return res.status(400).json({ error: 'Invalid service price.' });
      }

      paymentType = 'service';
      serviceName = String(srv.name || 'Service').slice(0, 80);
      resolvedServiceId = cleanServiceId;
      accountRef = `GM-${cleanServiceId.slice(0, 9).toUpperCase()}`;
    } else {
      const pack = PACKAGES[packageId];
      if (!pack) return res.status(400).json({ error: 'Invalid payment selection.' });

      if (pack.ladies && profile.gender !== 'woman') {
        return res.status(403).json({ error: 'This package is only available to female accounts.' });
      }

      paymentType = 'package';
      serviceName = pack.name;
      resolvedServiceId = packageId;
      amountKes = pack.amount;
      accountRef = `GUSIIMEET-${String(packageId).toUpperCase().slice(0, 10)}`;
    }

    const originalAmountKes = amountKes;
    let discountKes = 0;
    let appliedVoucher = null;

    if (cleanVoucherCode) {
      const voucherRef = db.collection('vouchers').doc(cleanVoucherCode);
      const [voucherSnap, redemptionSnap] = await Promise.all([
        voucherRef.get(),
        voucherRef.collection('redemptions').doc(req.user.uid).get(),
      ]);
      if (!voucherSnap.exists) {
        return res.status(404).json({ error: 'Voucher code not found.' });
      }
      const evaluation = evaluateVoucher(voucherSnap.data(), {
        scope: paymentType,
        amountKes: originalAmountKes,
        alreadyRedeemed: redemptionSnap.exists,
      });
      if (!evaluation.valid) {
        return res.status(400).json({ error: evaluation.error });
      }
      appliedVoucher = evaluation;
      discountKes = evaluation.discountKes;
      amountKes = evaluation.finalAmountKes;
    }

    // 100% Voucher redemption — unlock immediately without requiring Daraja STK Push
    if (appliedVoucher && amountKes === 0) {
      const paymentRef = db.collection('payments').doc();
      const voucherRef = db.collection('vouchers').doc(appliedVoucher.code);
      const redemptionRef = voucherRef.collection('redemptions').doc(req.user.uid);
      const voucherReceipt = `VCH-${appliedVoucher.code.replace(/[^A-Z0-9]/g, '').slice(0, 8)}-${paymentRef.id.slice(0, 5).toUpperCase()}`.slice(0, 32);

      await db.runTransaction(async (tx) => {
        const [freshVoucher, freshRedemption] = await Promise.all([
          tx.get(voucherRef),
          tx.get(redemptionRef),
        ]);
        if (!freshVoucher.exists) {
          throw new Error('Voucher code is no longer available.');
        }
        const check = evaluateVoucher(freshVoucher.data(), {
          scope: paymentType,
          amountKes: originalAmountKes,
          alreadyRedeemed: freshRedemption.exists,
        });
        if (!check.valid || check.finalAmountKes !== 0) {
          throw new Error(check.error || 'Voucher discount changed; please try again.');
        }

        const entitlementRef = paymentType === 'package'
          ? db.collection('userEntitlements').doc(req.user.uid)
          : null;
        const entitlementSnap = entitlementRef ? await tx.get(entitlementRef) : null;
        const existingEntitlement = entitlementSnap?.exists ? entitlementSnap.data() : {};
        tx.update(voucherRef, {
          usedCount: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(redemptionRef, {
          userId: req.user.uid,
          code: appliedVoucher.code,
          paymentId: paymentRef.id,
          discountKes,
          redeemedAt: FieldValue.serverTimestamp(),
        });

        tx.set(paymentRef, {
          paymentId: paymentRef.id,
          userId: req.user.uid,
          userDisplayName: String(profile.displayName || 'Member').slice(0, 60),
          paymentType,
          ...(paymentType === 'package' ? { packageId } : {}),
          ...(paymentType === 'chat_unlock'
            ? {
                targetUserId: String(targetUserId).trim(),
                targetName: String(targetProfile.displayName || 'Member').slice(0, 60),
                targetPhoto: String(targetProfile.primaryPhotoUrl || '').slice(0, 1000),
              }
            : {}),
          serviceId: resolvedServiceId,
          serviceName,
          amountKes: 0,
          amountCents: 0,
          originalAmountKes,
          discountKes,
          voucherCode: appliedVoucher.code,
          currency: 'KES',
          paymentMethod: 'voucher',
          mpesaPhone: 'VOUCHER',
          mpesaReceipt: voucherReceipt,
          referenceCode: voucherReceipt,
          status: 'completed',
          notes: `Redeemed with voucher ${appliedVoucher.code}${notes ? ` · ${String(notes).trim().slice(0, 180)}` : ''}`,
          paidAmountKes: 0,
          paidAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        if (paymentType === 'chat_unlock' && targetProfile) {
          const cleanTargetId = String(targetUserId).trim();
          const unlockId = `${req.user.uid}_${cleanTargetId}`;
          const unlockRef = db.collection('chatUnlocks').doc(unlockId);
          const expiresAt = Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
          tx.set(unlockRef, {
            unlockId,
            buyerId: req.user.uid,
            buyerName: String(profile.displayName || 'Member').slice(0, 60),
            targetUserId: cleanTargetId,
            targetName: String(targetProfile.displayName || 'Member').slice(0, 60),
            targetPhoto: String(targetProfile.primaryPhotoUrl || '').slice(0, 1000),
            amountKes: 0,
            currency: 'KES',
            mpesaPhone: 'VOUCHER',
            mpesaReceipt: voucherReceipt,
            status: 'active',
            adminNote: `Unlocked via voucher ${appliedVoucher.code}`,
            createdAt: FieldValue.serverTimestamp(),
            expiresAt,
          });
        } else if (paymentType === 'package') {
          const pack = PACKAGES[packageId];
          const existing = existingEntitlement;
          const nowTs = Timestamp.now();
          const currentExpiry = existing.expiresAt?.toDate?.() || new Date(0);
          const base = currentExpiry > nowTs.toDate() ? currentExpiry : nowTs.toDate();
          const expiresAt =
            pack.type === 'unlimited'
              ? Timestamp.fromDate(new Date(base.getTime() + pack.days * 86400000))
              : existing.expiresAt || null;
          tx.set(
            entitlementRef,
            {
              userId: req.user.uid,
              packageId,
              packageName: pack.name,
              unlimited: pack.type === 'unlimited',
              remainingUnlocks:
                pack.type === 'credits'
                  ? Number(existing.remainingUnlocks || 0) + pack.credits
                  : null,
              expiresAt,
              ladiesMatching: Boolean(pack.ladies),
              lastPaymentId: paymentRef.id,
              lastMpesaReceipt: voucherReceipt,
              lastMpesaPhone: 'VOUCHER',
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        } else if (paymentType === 'service' && selectedServiceData) {
          const lowerName = String(selectedServiceData.name || '').toLowerCase();
          if (selectedServiceData.category === 'membership' || lowerName.includes('plus') || lowerName.includes('priority')) {
            tx.update(db.collection('profiles').doc(req.user.uid), {
              membershipTier: lowerName.includes('priority') || lowerName.includes('vvip') ? 'priority' : 'plus',
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }
      });

      return res.json({
        success: true,
        redeemedFree: true,
        paymentId: paymentRef.id,
        voucherCode: appliedVoucher.code,
        voucherReceipt,
        originalAmountKes,
        discountKes,
        finalAmountKes: 0,
        message: `Voucher ${appliedVoucher.code} redeemed! ${serviceName} is now active.`,
      });
    }

    if (!isDarajaConfigured()) {
      const missingList = getMissingEnvNames();
      return res.status(503).json({
        error: `M-Pesa Till STK Push is missing server secrets: ${missingList.join(', ')}.`,
      });
    }

    const phone = normalizePhone(req.body?.phone);

    const paymentRef = db.collection('payments').doc();
    const now = timestamp();
    const password = Buffer.from(`${SHORT_CODE}${process.env.MPESA_PASSKEY}${now}`).toString('base64');

    await paymentRef.set({
      paymentId: paymentRef.id,
      userId: req.user.uid,
      userDisplayName: String(profile.displayName || 'Member').slice(0, 60),
      paymentType,
      ...(paymentType === 'package' ? { packageId } : {}),
      ...(paymentType === 'chat_unlock'
        ? {
            targetUserId: String(targetUserId).trim(),
            targetName: String(targetProfile.displayName || 'Member').slice(0, 60),
            targetPhoto: String(targetProfile.primaryPhotoUrl || '').slice(0, 1000),
          }
        : {}),
      serviceId: resolvedServiceId,
      serviceName,
      amountKes,
      amountCents: amountKes * 100,
      ...(appliedVoucher
        ? {
            voucherCode: appliedVoucher.code,
            originalAmountKes,
            discountKes,
          }
        : {}),
      currency: 'KES',
      paymentMethod: 'mpesa',
      tillNumber: TILL_NUMBER,
      mpesaPhone: phone,
      referenceCode: `STK-${paymentRef.id.slice(0, 8).toUpperCase()}`,
      status: 'pending',
      ...(notes && String(notes).trim() ? { notes: String(notes).trim().slice(0, 300) } : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const { access_token: token } = await darajaToken();

    const response = await fetch(DARAJA_URLS.stkPush, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        BusinessShortCode: SHORT_CODE,
        Password: password,
        Timestamp: now,
        TransactionType: 'CustomerBuyGoodsOnline',
        Amount: amountKes,
        PartyA: phone,
        PartyB: TILL_NUMBER,
        PhoneNumber: phone,
        CallBackURL: RESOLVED_CALLBACK_URL,
        AccountReference: accountRef,
        TransactionDesc: `${serviceName} - Till ${TILL_NUMBER}`.slice(0, 60),
      }),
    });

    const result = await response.json();

    if (!response.ok || result.ResponseCode !== '0') {
      await paymentRef.update({
        status: 'failed',
        failureReason: result.errorMessage || result.ResponseDescription || 'STK request failed',
        updatedAt: FieldValue.serverTimestamp(),
      });

      return res.status(502).json({
        error: result.errorMessage || result.ResponseDescription || 'Safaricom rejected the STK Push request.',
      });
    }

    await paymentRef.update({
      merchantRequestId: result.MerchantRequestID,
      checkoutRequestId: result.CheckoutRequestID,
      updatedAt: FieldValue.serverTimestamp(),
    });

    res.json({
      success: true,
      paymentId: paymentRef.id,
      merchantRequestId: result.MerchantRequestID,
      checkoutRequestId: result.CheckoutRequestID,
      tillNumber: TILL_NUMBER,
      message: `STK Push sent to ${phone} for Till ${TILL_NUMBER}. Enter your M-Pesa PIN to complete KSh ${amountKes}.`,
    });
  } catch (error) {
    console.error('STK error:', error);
    res.status(500).json({ error: error.message || 'Could not start M-Pesa STK Push payment.' });
  }
});

// Live STK Push Query endpoint for admins & owners
app.post('/api/payments/query', authenticate, async (req, res) => {
  try {
    if (!isDarajaConfigured()) {
      return res.status(503).json({ error: 'M-Pesa STK Push query backend is not configured yet.' });
    }

    const { paymentId } = req.body || {};
    if (!paymentId) return res.status(400).json({ error: 'paymentId is required.' });

    const paymentRef = db.collection('payments').doc(String(paymentId));
    const snap = await paymentRef.get();

    if (!snap.exists) return res.status(404).json({ error: 'Payment record not found.' });

    const payment = snap.data();
    const isAdminUser =
      (req.user.email_verified && req.user.email === 'obomobwane@gmail.com') ||
      (await db.collection('admins').doc(req.user.uid).get()).exists;

    if (payment.userId !== req.user.uid && !isAdminUser) {
      return res.status(403).json({ error: 'Not authorized to query this payment.' });
    }

    if (!payment.checkoutRequestId) {
      return res.status(400).json({ error: 'This payment has no Safaricom CheckoutRequestID.' });
    }

    const now = timestamp();
    const password = Buffer.from(`${SHORT_CODE}${process.env.MPESA_PASSKEY}${now}`).toString('base64');
    const { access_token: token } = await darajaToken();

    const response = await fetch(DARAJA_URLS.stkQuery, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        BusinessShortCode: SHORT_CODE,
        Password: password,
        Timestamp: now,
        CheckoutRequestID: payment.checkoutRequestId,
      }),
    });

    const result = await response.json();
    const rc = result?.ResultCode !== undefined ? String(result.ResultCode) : '';

    if (payment.status === 'pending' && rc && rc !== '0' && rc !== '4999') {
      await paymentRef.update({
        status: rc === '1032' ? 'cancelled' : 'failed',
        failureReason: result.ResultDesc || 'Payment was not completed',
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    res.json({ success: true, result });
  } catch (error) {
    console.error('STK Query error:', error);
    res.status(500).json({ error: error.message || 'Could not query STK Push status.' });
  }
});

app.post('/api/payments/callback', async (req, res) => {
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

  try {
    if (!db) return;

    const callback = req.body?.Body?.stkCallback;
    if (!callback?.CheckoutRequestID) return;

    const snapshot = await db
      .collection('payments')
      .where('checkoutRequestId', '==', callback.CheckoutRequestID)
      .limit(1)
      .get();

    if (snapshot.empty) return;

    const paymentDoc = snapshot.docs[0];
    const payment = paymentDoc.data();

    if (payment.status === 'completed') return;

    const resultCode = Number(callback.ResultCode);

    if (resultCode !== 0) {
      await paymentDoc.ref.update({
        status: resultCode === 1032 ? 'cancelled' : 'failed',
        failureReason: callback.ResultDesc || 'Payment was not completed',
        updatedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const items = callback.CallbackMetadata?.Item || [];
    const metadata = Object.fromEntries(items.map((item) => [item.Name, item.Value]));
    const receipt = String(metadata.MpesaReceiptNumber || '').trim().toUpperCase();
    const amount = Number(metadata.Amount);
    let phone = String(metadata.PhoneNumber || '').replace(/\D/g, '');

    if (phone.startsWith('0')) phone = '254' + phone.slice(1);

    const expectedAmount = Number(payment.amountKes || Math.round(Number(payment.amountCents || 0) / 100));

    if (!receipt || amount !== expectedAmount || phone !== String(payment.mpesaPhone || '')) {
      console.error('Payment callback validation failed:', paymentDoc.id, {
        receipt,
        amount,
        expectedAmount,
        phone,
      });
      return;
    }

    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(paymentDoc.ref);
      if (fresh.data()?.status === 'completed') return;

      const paymentType = payment.paymentType || 'package';

      const entitlementRef = paymentType === 'package'
        ? db.collection('userEntitlements').doc(payment.userId)
        : null;
      const entitlementSnap = entitlementRef ? await tx.get(entitlementRef) : null;
      const existingEntitlement = entitlementSnap?.exists ? entitlementSnap.data() : {};

      let vSnap = null;
      let rSnap = null;
      let vRef = null;
      let rRef = null;

      if (payment.voucherCode) {
        vRef = db.collection('vouchers').doc(String(payment.voucherCode));
        rRef = vRef.collection('redemptions').doc(payment.userId);
        [vSnap, rSnap] = await Promise.all([tx.get(vRef), tx.get(rRef)]);
      }
      if (paymentType === 'chat_unlock' && payment.targetUserId) {
        const unlockId = `${payment.userId}_${payment.targetUserId}`;
        const unlockRef = db.collection('chatUnlocks').doc(unlockId);
        const expiresAt = Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000));

        tx.set(unlockRef, {
          unlockId,
          buyerId: payment.userId,
          buyerName: String(payment.userDisplayName || 'Member').slice(0, 60),
          targetUserId: payment.targetUserId,
          targetName: String(payment.targetName || 'Member').slice(0, 60),
          targetPhoto: String(payment.targetPhoto || '').slice(0, 1000),
          amountKes: expectedAmount,
          currency: 'KES',
          mpesaPhone: phone,
          mpesaReceipt: receipt,
          status: 'active',
          ...(payment.voucherCode ? { adminNote: `Voucher applied: ${payment.voucherCode}` } : {}),
          createdAt: FieldValue.serverTimestamp(),
          expiresAt,
        });
      } else if (paymentType === 'package') {
        const pack = PACKAGES[payment.packageId];

        if (!pack) {
          console.error('Unknown package in callback:', payment.packageId);
          return;
        }

        const existing = existingEntitlement;

        const now = Timestamp.now();
        const currentExpiry = existing.expiresAt?.toDate?.() || new Date(0);
        const base = currentExpiry > now.toDate() ? currentExpiry : now.toDate();

        const expiresAt =
          pack.type === 'unlimited'
            ? Timestamp.fromDate(new Date(base.getTime() + pack.days * 86400000))
            : existing.expiresAt || null;

        tx.set(
          entitlementRef,
          {
            userId: payment.userId,
            packageId: payment.packageId,
            packageName: pack.name,
            unlimited: pack.type === 'unlimited',
            remainingUnlocks:
              pack.type === 'credits'
                ? Number(existing.remainingUnlocks || 0) + pack.credits
                : null,
            expiresAt,
            ladiesMatching: Boolean(pack.ladies),
            lastPaymentId: paymentDoc.id,
            lastMpesaReceipt: receipt,
            lastMpesaPhone: phone,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      if (payment.voucherCode) {
        if (vSnap.exists && !rSnap.exists) {
          tx.update(vRef, {
            usedCount: FieldValue.increment(1),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(rRef, {
            userId: payment.userId,
            code: String(payment.voucherCode),
            paymentId: paymentDoc.id,
            discountKes: Number(payment.discountKes || 0),
            redeemedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.update(paymentDoc.ref, {
        status: 'completed',
        mpesaReceipt: receipt,
        referenceCode: receipt,
        mpesaPhone: phone,
        paidAmountKes: amount,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  } catch (error) {
    console.error('M-Pesa callback processing error:', error);
  }
});

app.post('/api/unlocks', authenticate, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ error: 'Payment backend is not configured yet.' });
    }

    const buyerId = req.user.uid;
    const targetId = String(req.body.targetUserId || '');

    if (!targetId || targetId === buyerId) {
      return res.status(400).json({ error: 'Invalid profile to unlock.' });
    }

    const unlockRef = db.collection('chatUnlocks').doc(`${buyerId}_${targetId}`);
    const reverseUnlockRef = db.collection('chatUnlocks').doc(`${targetId}_${buyerId}`);
    const entitlementRef = db.collection('userEntitlements').doc(buyerId);
    const buyerRef = db.collection('profiles').doc(buyerId);
    const targetRef = db.collection('profiles').doc(targetId);

    const result = await db.runTransaction(async (tx) => {
      const [unlockSnap, reverseUnlockSnap, entitlementSnap, buyerSnap, targetSnap] = await Promise.all([
        tx.get(unlockRef),
        tx.get(reverseUnlockRef),
        tx.get(entitlementRef),
        tx.get(buyerRef),
        tx.get(targetRef),
      ]);

      if (!buyerSnap.exists || !targetSnap.exists) throw new Error('Profile not found.');

      const buyer = buyerSnap.data();
      const target = targetSnap.data();
      const entitlement = entitlementSnap.data();


      const activeUnlock = [unlockSnap, reverseUnlockSnap].find(
        (snap) =>
          snap.exists &&
          snap.data()?.status === 'active' &&
          snap.data()?.expiresAt?.toDate?.() > new Date()
      );

      if (activeUnlock) return activeUnlock.data();

      if (!entitlement) {
        throw new Error('Purchase an unlock package via M-Pesa Till STK Push first.');
      }

      if (
        (unlockSnap.exists && unlockSnap.data()?.status === 'revoked') ||
        (reverseUnlockSnap.exists && reverseUnlockSnap.data()?.status === 'revoked')
      ) {
        throw new Error('This chat pass was flagged by admin review. Contact support.');
      }

      const unlimited =
        entitlement.unlimited === true &&
        entitlement.expiresAt?.toDate?.() > new Date();

      if (!unlimited && Number(entitlement.remainingUnlocks || 0) < 1) {
        throw new Error('Your profile unlock credits are used up or expired. Please pay via M-Pesa Till STK Push.');
      }

      if (!unlimited) {
        tx.update(entitlementRef, {
          remainingUnlocks: FieldValue.increment(-1),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const unlock = {
        unlockId: unlockRef.id,
        buyerId,
        buyerName: buyer.displayName || 'Member',
        targetUserId: targetId,
        targetName: target.displayName || 'Member',
        targetPhoto: target.primaryPhotoUrl || '',
        amountKes: CHAT_UNLOCK_KES,
        currency: 'KES',
        mpesaPhone: entitlement.lastMpesaPhone || '',
        mpesaReceipt: entitlement.lastMpesaReceipt || 'PACKAGE',
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
        // Unlimited packages last through their remaining package term.
        // Credit-based profile unlocks last 24 hours each.
        expiresAt: unlimited
          ? entitlement.expiresAt
          : Timestamp.fromDate(new Date(Date.now() + 86400000)),
      };

      tx.set(unlockRef, unlock);
      return unlock;
    });

    res.json({ success: true, unlock: result });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not unlock this profile.' });
  }
});

const ALLOWED_ID_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_ID_IMAGE_BYTES = 7.5 * 1024 * 1024;

function computeAgeFromDob(dobStr) {
  if (typeof dobStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) return null;

  const [y, m, d] = dobStr.split('-').map(Number);
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > 31) return null;

  const dob = new Date(Date.UTC(y, m - 1, d));

  if (dob.getUTCFullYear() !== y || dob.getUTCMonth() !== m - 1 || dob.getUTCDate() !== d) {
    return null;
  }

  const now = new Date();
  if (dob.getTime() > now.getTime()) return null;

  let age = now.getUTCFullYear() - y;
  const monthDiff = now.getUTCMonth() + 1 - m;

  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < d)) {
    age -= 1;
  }

  return age >= 0 && age <= 125 ? age : null;
}

function normalizeNameTokens(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function checkNameMatch(detectedName, profileName) {
  const idTokens = new Set(normalizeNameTokens(detectedName));
  const profileTokens = normalizeNameTokens(profileName);

  if (!idTokens.size || !profileTokens.length) return null;

  const matched = profileTokens.filter((t) => idTokens.has(t));
  const requiredMatches = Math.min(2, profileTokens.length);

  return matched.length >= requiredMatches;
}

function sanitizeIdLast4(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  if (cleaned.length < 4) return '';

  return cleaned.slice(-4);
}

const ID_SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    isValidIdDocument: {
      type: 'boolean',
      description: 'True only if the image clearly shows a government-issued photo ID card, passport, or driver license.',
    },
    detectedIdType: {
      type: 'string',
      enum: ['national_id', 'passport', 'drivers_license', 'unknown'],
      description: 'Document type detected from the card layout and headings.',
    },
    fullName: {
      type: 'string',
      description: 'Full legal name printed on the ID document, or empty string if unreadable.',
    },
    dateOfBirth: {
      type: 'string',
      description: 'Date of birth converted to strict YYYY-MM-DD format, or empty string if unreadable.',
    },
    idLast4: {
      type: 'string',
      description: 'ONLY the final 4 alphanumeric characters of the ID/document number (never the full number), or empty string if unreadable.',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Overall legibility and extraction confidence.',
    },
    warnings: {
      type: 'array',
      items: { type: 'string' },
      description: 'Short helpful issues such as glare, blur, cropped corners, or missing DOB.',
    },
  },
  required: [
    'isValidIdDocument',
    'detectedIdType',
    'fullName',
    'dateOfBirth',
    'idLast4',
    'confidence',
    'warnings',
  ],
};

app.post(
  '/api/verify/scan-id',
  express.json({ limit: '10mb' }),
  authenticate,
  async (req, res) => {
    try {
      if (!geminiAi) {
        return res.status(503).json({
          error: 'ID scanning is not configured on the server yet (GEMINI_API_KEY missing).',
        });
      }

      const rawBase64 = String(req.body?.imageBase64 || '').trim();
      const rawMime = String(req.body?.mimeType || '').trim().toLowerCase();
      const profileName = String(req.body?.profileName || '').trim().slice(0, 80);

      if (!rawBase64) {
        return res.status(400).json({ error: 'Please upload a photo of your ID document.' });
      }

      const dataUrlMatch = rawBase64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
      const mimeType = dataUrlMatch ? dataUrlMatch[1].toLowerCase() : rawMime;
      const cleanBase64 = (dataUrlMatch ? dataUrlMatch[2] : rawBase64).replace(/\s+/g, '');

      if (!ALLOWED_ID_MIME_TYPES.has(mimeType)) {
        return res.status(400).json({
          error: 'Unsupported file format. Upload a JPG, PNG, or WebP photo of your ID.',
        });
      }

      const approxBytes = Math.floor((cleanBase64.length * 3) / 4);

      if (approxBytes < 500 || approxBytes > MAX_ID_IMAGE_BYTES) {
        return res.status(400).json({
          error: 'ID image must be between 500 bytes and 7.5 MB.',
        });
      }

      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a careful identity document OCR assistant for a Kenyan community safety check. ' +
          'Extract ONLY the document validity, ID type (national_id, passport, drivers_license, or unknown), ' +
          'full name printed on the card, date of birth normalized to YYYY-MM-DD (note: Kenyan IDs often use DD.MM.YYYY or DD/MM/YYYY — convert carefully to YYYY-MM-DD), ' +
          'and ONLY the last 4 alphanumeric characters of the ID/document number (never output the full number). ' +
          'If the image is NOT a real government ID document, set isValidIdDocument to false and add a short warning. ' +
          'Never guess missing text; return empty strings and medium/low confidence with clear warnings.',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: cleanBase64,
          },
          {
            type: 'text',
            text: 'Inspect this ID document image and return the extracted fields as JSON.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ID_SCAN_RESPONSE_SCHEMA,
        },
      });

      const rawOutput = interaction.output_text;

      if (!rawOutput) {
        return res.status(502).json({
          error: 'The ID scanner did not return a readable result. Please try a clearer photo.',
        });
      }

      let parsed;

      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        return res.status(502).json({
          error: 'Could not parse the ID scan result. Please try again with a clearer photo.',
        });
      }

      const isValidIdDocument = Boolean(parsed?.isValidIdDocument);
      const validTypes = new Set(['national_id', 'passport', 'drivers_license', 'unknown']);
      const detectedIdType = validTypes.has(parsed?.detectedIdType) ? parsed.detectedIdType : 'unknown';
      const fullName = String(parsed?.fullName || '').trim().slice(0, 100);

      const dateOfBirth = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed?.dateOfBirth || '').trim())
        ? String(parsed.dateOfBirth).trim()
        : '';

      const computedAge = computeAgeFromDob(dateOfBirth);
      const isOver18 = computedAge === null ? null : computedAge >= 18;
      const idLast4 = sanitizeIdLast4(parsed?.idLast4);
      const validConfidence = new Set(['high', 'medium', 'low']);
      const confidence = validConfidence.has(parsed?.confidence) ? parsed.confidence : 'low';

      const warnings = Array.isArray(parsed?.warnings)
        ? parsed.warnings
            .map((w) => String(w || '').trim().slice(0, 140))
            .filter(Boolean)
            .slice(0, 5)
        : [];

      if (isValidIdDocument && isOver18 === false) {
        warnings.unshift('Detected date of birth is under 18 years old. Gusii Meet is strictly 18+.');
      }

      const nameMatches = isValidIdDocument && fullName ? checkNameMatch(fullName, profileName) : null;

      res.json({
        isValidIdDocument,
        detectedIdType,
        fullName,
        dateOfBirth,
        computedAge,
        isOver18,
        idLast4,
        nameMatches,
        confidence,
        warnings,
      });
    } catch (error) {
      console.error('ID scan error:', error?.message || error);

      res.status(502).json({
        error:
          error?.message && !String(error.message).includes('API_KEY')
            ? `ID scan failed: ${String(error.message).slice(0, 180)}`
            : 'Could not scan your ID image right now. Please try a clearer photo or try again.',
      });
    }
  }
);

// ==================== 6-Digit Email OTP Verification (Free-Tier HTTPS/SMTP) ====================
const PHONE_EMAIL_DOMAIN = 'phone.gusiimeet.app';
const OTP_SIGNING_SECRET = process.env.OTP_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_SENDS_PER_HOUR = 5;
const OTP_MAX_IP_SENDS_PER_HOUR = 20;

const otpChallenges = new Map();
const otpVerifiedEmails = new Map();
const otpSendHistoryByUid = new Map();
const otpSendHistoryByIp = new Map();

function pruneOtpMaps() {
  const now = Date.now();
  const oneHourAgo = now - 60 * 60 * 1000;
  for (const [k, entry] of otpChallenges.entries()) {
    if (entry.expiresAt <= now) otpChallenges.delete(k);
  }
  for (const [k, list] of otpSendHistoryByUid.entries()) {
    const fresh = list.filter((t) => t > oneHourAgo);
    if (fresh.length) otpSendHistoryByUid.set(k, fresh);
    else otpSendHistoryByUid.delete(k);
  }
  for (const [k, list] of otpSendHistoryByIp.entries()) {
    const fresh = list.filter((t) => t > oneHourAgo);
    if (fresh.length) otpSendHistoryByIp.set(k, fresh);
    else otpSendHistoryByIp.delete(k);
  }
}

const otpPruneTimer = setInterval(pruneOtpMaps, 5 * 60 * 1000);
if (typeof otpPruneTimer.unref === 'function') otpPruneTimer.unref();

function cleanSecretValue(raw) {
  let v = String(raw || '').trim();
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

function parseEmailFrom(raw) {
  const cleaned = cleanSecretValue(raw);
  if (!cleaned) return { name: 'Gusii Meet', email: '', valid: false, hadAngleBrackets: false };
  const angleMatch = cleaned.match(/^(.*?)<([^<>]+)>$/);
  if (angleMatch) {
    const name = cleanSecretValue(angleMatch[1]).slice(0, 80) || 'Gusii Meet';
    const email = angleMatch[2].trim().toLowerCase();
    const valid = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
    return { name, email, valid, hadAngleBrackets: true };
  }
  const email = cleaned.toLowerCase();
  const valid = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
  return { name: 'Gusii Meet', email, valid, hadAngleBrackets: false };
}

function getEmailProvider() {
  if (cleanSecretValue(process.env.BREVO_API_KEY) && cleanSecretValue(process.env.EMAIL_FROM)) {
    return 'brevo';
  }
  if (cleanSecretValue(process.env.RESEND_API_KEY)) return 'resend';
  if (cleanSecretValue(process.env.SMTP_USER) && cleanSecretValue(process.env.SMTP_PASS)) {
    return 'smtp';
  }
  return null;
}

function getEmailOtpDiagnostics() {
  const brevoKey = cleanSecretValue(process.env.BREVO_API_KEY);
  const parsedFrom = parseEmailFrom(process.env.EMAIL_FROM);
  return {
    provider: getEmailProvider(),
    hasBrevoApiKey: Boolean(brevoKey),
    brevoKeyLooksLikeApiV3: brevoKey.startsWith('xkeysib-'),
    brevoKeyLooksLikeSmtpKey: brevoKey.startsWith('xsmtpsib-'),
    hasEmailFrom: Boolean(cleanSecretValue(process.env.EMAIL_FROM)),
    emailFromFormatValid: parsedFrom.valid,
    emailFromHadDisplayName: parsedFrom.hadAngleBrackets,
    hasResendApiKey: Boolean(cleanSecretValue(process.env.RESEND_API_KEY)),
    hasSmtpCredentials: Boolean(
      cleanSecretValue(process.env.SMTP_USER) && cleanSecretValue(process.env.SMTP_PASS)
    ),
  };
}

function sanitizeProviderMessage(raw) {
  let msg = String(raw || '').replace(/[\r\n\t]+/g, ' ').trim();
  // Redact any potential API keys, bearer tokens, emails, or 6-digit OTP codes
  msg = msg
    .replace(/xkeysib-[a-zA-Z0-9\-_]+/gi, '[REDACTED_KEY]')
    .replace(/xsmtpsib-[a-zA-Z0-9\-_]+/gi, '[REDACTED_KEY]')
    .replace(/re_[a-zA-Z0-9\-_]+/gi, '[REDACTED_KEY]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email]')
    .replace(/\b\d{6}\b/g, '[code]');
  return msg.slice(0, 180);
}

function createEmailDeliveryError(provider, status, providerCode, userMessage, rawDetail = '') {
  const err = new Error(userMessage);
  err.provider = provider;
  err.providerStatus = status;
  err.providerCode = String(providerCode || '').slice(0, 60);
  err.sanitizedDetail = sanitizeProviderMessage(rawDetail);
  return err;
}

function describeBrevoFailure(status, code, rawMessage) {
  const cleanCode = String(code || '').toLowerCase();
  const detail = sanitizeProviderMessage(rawMessage);
  const suffix = detail ? ` (${detail})` : '';

  if (status === 401) {
    return `Brevo rejected the API key (HTTP 401)${suffix}. Confirm BREVO_API_KEY is a Brevo v3 API key starting with "xkeysib-" (not an SMTP key) and check Authorized IPs in Brevo security settings.`;
  }
  if (status === 403) {
    if (cleanCode.includes('ip') || detail.toLowerCase().includes('ip')) {
      return `Brevo blocked this server's IP address (HTTP 403)${suffix}. Add/disable IP restriction under Brevo → Security → Authorized IPs.`;
    }
    return `Brevo refused permission to send (HTTP 403)${suffix}. Verify your sender email and confirm transactional email sending is enabled on your Brevo account.`;
  }
  if (status === 400 || status === 422) {
    if (detail.toLowerCase().includes('sender') || detail.toLowerCase().includes('from') || cleanCode.includes('invalid_parameter')) {
      return `Brevo rejected the email sender or payload (HTTP ${status})${suffix}. Confirm EMAIL_FROM is a verified sender email in Brevo → Senders & IP.`;
    }
    return `Brevo rejected the request (HTTP ${status})${suffix}.`;
  }
  if (status === 429) {
    return `Brevo rate limit reached (HTTP 429)${suffix}. Please wait a moment and try again.`;
  }
  return `Brevo failed to send the verification email (HTTP ${status})${suffix}.`;
}

function isLegacyPhoneAlias(email) {
  return Boolean(email && String(email).toLowerCase().endsWith(`@${PHONE_EMAIL_DOMAIN}`));
}

function maskEmailAddress(email) {
  const clean = String(email || '').trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}@${domain}`;
}

function hashOtpCode(uid, email, code) {
  return crypto
    .createHmac('sha256', OTP_SIGNING_SECRET)
    .update(`${uid}:${email.toLowerCase()}:${code}`)
    .digest();
}

function buildOtpEmailText(code) {
  return [
    'Welcome to Gusii Meet!',
    '',
    `Your 6-digit verification code is: ${code}`,
    '',
    'This code expires in 10 minutes. Enter it on the verification screen to activate your account.',
    'If you did not request this code, you can safely ignore this email.',
  ].join('\n');
}

function buildOtpEmailHtml(code) {
  const safeCode = String(code).replace(/\D/g, '').slice(0, 6);
  return `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #E4E6EB;border-radius:12px;">
      <h2 style="margin:0 0 8px;color:#1877F2;font-size:22px;">gusii meet</h2>
      <p style="margin:0 0 16px;color:#050505;font-size:15px;line-height:1.5;">
        Use this 6-digit code to verify your email address and finish creating your account:
      </p>
      <div style="margin:20px 0;padding:16px;background:#F0F2F5;border-radius:10px;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;color:#050505;font-family:monospace;">
        ${safeCode}
      </div>
      <p style="margin:0;color:#65676B;font-size:13px;line-height:1.5;">
        This code expires in 10 minutes. Never share it with anyone. If you did not create a Gusii Meet account, ignore this email.
      </p>
    </div>
  `.trim();
}

async function sendOtpEmail(toEmail, code) {
  const provider = getEmailProvider();
  const subject = 'Your Gusii Meet verification code';
  const text = buildOtpEmailText(code);
  const html = buildOtpEmailHtml(code);

  if (provider === 'brevo') {
    const apiKey = cleanSecretValue(process.env.BREVO_API_KEY);
    const sender = parseEmailFrom(process.env.EMAIL_FROM);

    if (apiKey.startsWith('xsmtpsib-')) {
      throw createEmailDeliveryError(
        'brevo',
        400,
        'smtp_key_used',
        'BREVO_API_KEY looks like an SMTP key ("xsmtpsib-"), not a Brevo v3 API key ("xkeysib-"). Generate a v3 API key in Brevo → SMTP & API → API Keys.',
        'SMTP key supplied instead of API v3 key'
      );
    }

    if (!sender.valid) {
      throw createEmailDeliveryError(
        'brevo',
        400,
        'invalid_sender_format',
        'EMAIL_FROM is not a valid email address. Set it to your verified sender email (e.g. you@example.com or Gusii Meet <you@example.com>).',
        'Invalid EMAIL_FROM format'
      );
    }

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.email },
        to: [{ email: toEmail }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    });

    if (!res.ok) {
      const rawBody = await res.text().catch(() => '');
      let parsed = null;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        parsed = null;
      }
      const brevoCode = parsed?.code || '';
      const brevoMessage = parsed?.message || rawBody;
      throw createEmailDeliveryError(
        'brevo',
        res.status,
        brevoCode,
        describeBrevoFailure(res.status, brevoCode, brevoMessage),
        brevoMessage
      );
    }
    return;
  }

  if (provider === 'resend') {
    const apiKey = cleanSecretValue(process.env.RESEND_API_KEY);
    const sender = cleanSecretValue(process.env.EMAIL_FROM) || 'Gusii Meet <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: sender,
        to: [toEmail],
        subject,
        text,
        html,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Email provider (Resend) rejected the request (HTTP ${res.status}): ${body.slice(0, 120)}`);
    }
    return;
  }

  if (provider === 'smtp') {
    const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT || 465);
    const secure = port === 465;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
    const sender = String(process.env.EMAIL_FROM || process.env.SMTP_USER).trim();
    await transporter.sendMail({
      from: sender.includes('<') ? sender : `"Gusii Meet" <${sender}>`,
      to: toEmail,
      subject,
      text,
      html,
    });
    return;
  }

  throw new Error('No email delivery provider configured.');
}

function getOtpVerifiedKey(uid, email) {
  return `${uid}:${String(email || '').trim().toLowerCase()}`;
}

app.get('/api/auth/otp/status', authenticate, (req, res) => {
  const email = String(req.user?.email || '').trim().toLowerCase();
  const legacyPhoneAlias = isLegacyPhoneAlias(email);
  const key = getOtpVerifiedKey(req.user.uid, email);
  const verified = Boolean(
    legacyPhoneAlias || req.user?.email_verified === true || otpVerifiedEmails.has(key)
  );
  res.json({
    verified,
    legacyPhoneAlias,
    email: legacyPhoneAlias ? '' : maskEmailAddress(email),
    providerConfigured: Boolean(getEmailProvider()),
  });
});

app.post('/api/auth/otp/send', authenticate, async (req, res) => {
  try {
    const uid = req.user.uid;
    const email = String(req.user?.email || '').trim().toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'No valid email address is linked to this account.' });
    }
    if (isLegacyPhoneAlias(email)) {
      return res.json({ alreadyVerified: true, legacyPhoneAlias: true });
    }

    const verifiedKey = getOtpVerifiedKey(uid, email);
    if (req.user.email_verified === true || otpVerifiedEmails.has(verifiedKey)) {
      return res.json({ alreadyVerified: true });
    }

    if (!getEmailProvider()) {
      return res.status(503).json({
        error:
          'Email verification is not configured yet. Add free BREVO_API_KEY + EMAIL_FROM (recommended), RESEND_API_KEY, or SMTP_USER + SMTP_PASS in server secrets.',
      });
    }

    pruneOtpMaps();
    const now = Date.now();
    const existing = otpChallenges.get(uid);
    if (existing && now - existing.sentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.sentAt)) / 1000);
      return res.status(429).json({
        error: `Please wait ${waitSec}s before requesting another code.`,
        retryAfterSeconds: waitSec,
      });
    }

    const oneHourAgo = now - 60 * 60 * 1000;
    const uidHistory = (otpSendHistoryByUid.get(uid) || []).filter((t) => t > oneHourAgo);
    if (uidHistory.length >= OTP_MAX_SENDS_PER_HOUR) {
      return res.status(429).json({
        error: 'Too many verification codes sent. Please wait an hour and try again.',
      });
    }

    const ipKey = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    const ipHistory = (otpSendHistoryByIp.get(ipKey) || []).filter((t) => t > oneHourAgo);
    if (ipHistory.length >= OTP_MAX_IP_SENDS_PER_HOUR) {
      return res.status(429).json({
        error: 'Too many verification requests from this network. Please try again later.',
      });
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const codeHash = hashOtpCode(uid, email, code);

    await sendOtpEmail(email, code);

    otpChallenges.set(uid, {
      email,
      codeHash,
      sentAt: now,
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
    });
    uidHistory.push(now);
    otpSendHistoryByUid.set(uid, uidHistory);
    ipHistory.push(now);
    otpSendHistoryByIp.set(ipKey, ipHistory);

    return res.json({
      success: true,
      maskedEmail: maskEmailAddress(email),
      cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      expiresInMinutes: Math.floor(OTP_TTL_MS / 60000),
    });
  } catch (error) {
    const provider = error?.provider || getEmailProvider() || 'unknown';
    const providerStatus = error?.providerStatus || null;
    const providerCode = error?.providerCode || '';
    const sanitizedDetail = error?.sanitizedDetail || sanitizeProviderMessage(error?.message || '');
    console.error('OTP send error:', JSON.stringify({
      provider,
      providerStatus,
      providerCode,
      detail: sanitizedDetail,
      diag: getEmailOtpDiagnostics(),
    }));
    return res.status(502).json({
      error:
        error?.providerStatus
          ? error.message
          : 'Could not send the verification email right now. Please check your email settings or try again.',
      provider,
      ...(providerStatus ? { providerStatus } : {}),
      ...(providerCode ? { providerCode } : {}),
    });
  }
});

app.post('/api/auth/otp/verify', authenticate, async (req, res) => {
  try {
    const uid = req.user.uid;
    const email = String(req.user?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim().replace(/\s+/g, '');

    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Enter the 6-digit code sent to your email.' });
    }

    const verifiedKey = getOtpVerifiedKey(uid, email);
    if (req.user.email_verified === true || otpVerifiedEmails.has(verifiedKey)) {
      return res.json({ verified: true, firebaseEmailVerifiedUpdated: req.user.email_verified === true });
    }

    const challenge = otpChallenges.get(uid);
    if (!challenge || challenge.email !== email) {
      return res.status(400).json({ error: 'No active verification code found. Please tap Resend code.' });
    }

    if (Date.now() > challenge.expiresAt) {
      otpChallenges.delete(uid);
      return res.status(400).json({ error: 'This code has expired. Please tap Resend code.' });
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      otpChallenges.delete(uid);
      return res.status(429).json({ error: 'Too many incorrect attempts. Request a new code.' });
    }

    const expectedHash = challenge.codeHash;
    const actualHash = hashOtpCode(uid, email, code);
    const matches =
      expectedHash.length === actualHash.length &&
      crypto.timingSafeEqual(expectedHash, actualHash);

    if (!matches) {
      challenge.attempts += 1;
      const remaining = OTP_MAX_ATTEMPTS - challenge.attempts;
      if (remaining <= 0) {
        otpChallenges.delete(uid);
        return res.status(429).json({ error: 'Too many incorrect attempts. Please request a new code.' });
      }
      return res.status(400).json({
        error: `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      });
    }

    otpChallenges.delete(uid);
    otpVerifiedEmails.set(verifiedKey, Date.now());

    // Best-effort: mark emailVerified in Firebase Auth when Admin SDK IAM is available
    let firebaseEmailVerifiedUpdated = false;
    if (serviceAccount && firebaseAdminStatus === 'ok' && getApps().length) {
      try {
        await getAuth().updateUser(uid, { emailVerified: true });
        firebaseEmailVerifiedUpdated = true;
      } catch (err) {
        console.warn('Could not update Firebase emailVerified flag:', err?.message || err);
      }
    }

    return res.json({
      verified: true,
      firebaseEmailVerifiedUpdated,
    });
  } catch (error) {
    console.error('OTP verify error:', error?.message || error);
    return res.status(500).json({ error: 'Could not verify the code right now. Please try again.' });
  }
});

function resolveSiteOrigin(req) {
  const configured = String(process.env.APP_URL || '').trim().replace(/\/$/, '');
  if (configured && /^https?:\/\//i.test(configured)) return configured;
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  const host = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${host}`;
}

app.get('/robots.txt', (req, res) => {
  const origin = resolveSiteOrigin(req);
  res
    .type('text/plain')
    .send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /admin',
        'Disallow: /api/',
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        '',
      ].join('\n')
    );
});

app.get('/sitemap.xml', (req, res) => {
  const origin = resolveSiteOrigin(req);
  const safeOrigin = origin
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const today = new Date().toISOString().slice(0, 10);
  res
    .type('application/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n` +
        `    <loc>${safeOrigin}/</loc>\n` +
        `    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>daily</changefreq>\n` +
        `    <priority>1.0</priority>\n` +
        `  </url>\n` +
        `  <url>\n` +
        `    <loc>${safeOrigin}/#services</loc>\n` +
        `    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>0.9</priority>\n` +
        `  </url>\n` +
        `</urlset>\n`
    );
});

async function startServer() {
  const port = Number(process.env.PORT || (isDev ? 3000 : 10000));

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `Gusii Meet (${isDev ? 'dev+vite' : 'production'}) listening on http://0.0.0.0:${port}`
    );
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
