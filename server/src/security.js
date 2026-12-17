import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const SCRYPT = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
let activeScrypt = 0;
const scryptQueue = [];

function boundedScrypt(...args) {
  return new Promise((resolve, reject) => {
    if (activeScrypt >= 2 && scryptQueue.length >= 32) {
      const error = new Error('Password service busy'); error.code = 'PASSWORD_SERVICE_BUSY'; reject(error); return;
    }
    scryptQueue.push({ args, resolve, reject });
    const pump = () => {
      while (activeScrypt < 2 && scryptQueue.length) {
        const job = scryptQueue.shift(); activeScrypt += 1;
        scrypt(...job.args).then(job.resolve, job.reject).finally(() => { activeScrypt -= 1; pump(); });
      }
    };
    pump();
  });
}

export function digestToken(token) {
  return createHash('sha256').update(token, 'utf8').digest();
}

export function safeDigestEqual(left, right) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function newToken() {
  return randomBytes(32).toString('base64url');
}

function base32Encode(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0; let value = 0; let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0; let value = 0; const out = [];
  for (const char of text.toUpperCase().replace(/=+$/, '')) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error('Invalid TOTP secret');
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function createTotpSecret() { return base32Encode(randomBytes(20)); }

export function matchTotpCounter(secret, code, now = Date.now()) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const counter = Math.floor(now / 30_000);
  for (let drift = -1; drift <= 1; drift += 1) {
    const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter + drift));
    const digest = createHmac('sha1', base32Decode(secret)).update(msg).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
    if (number.toString().padStart(6, '0') === code) return counter + drift;
  }
  return null;
}

export function verifyTotp(secret, code, now = Date.now()) { return matchTotpCounter(secret, code, now) !== null; }

export function encryptSecret(value, masterKey) {
  const key = createHash('sha256').update(masterKey).digest();
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function decryptSecret(value, masterKey) {
  const key = createHash('sha256').update(masterKey).digest();
  const packed = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
  decipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
}

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw new Error('Password must be 12-256 characters');
  }
  const salt = randomBytes(16);
  const key = await boundedScrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password, encoded) {
  try {
    const [scheme, n, r, p, saltText, keyText] = encoded.split('$');
    if (scheme !== 'scrypt' || Number(n) !== SCRYPT.N || Number(r) !== SCRYPT.r || Number(p) !== SCRYPT.p) return false;
    const expected = Buffer.from(keyText, 'base64url');
    const actual = await boundedScrypt(password, Buffer.from(saltText, 'base64url'), expected.length, SCRYPT);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch (error) {
    if (error?.code === 'PASSWORD_SERVICE_BUSY') throw error;
    return false;
  }
}

export function isWithinViewingWindow(date, start, end, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const now = Number(parts.find(p => p.type === 'hour').value) * 60 + Number(parts.find(p => p.type === 'minute').value);
  const parse = value => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Invalid viewing schedule');
    const [h, m] = value.split(':').map(Number);
    return h * 60 + m;
  };
  return now >= parse(start) && now < parse(end);
}
