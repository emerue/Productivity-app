import bcrypt from 'bcrypt';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export interface Config {
  production: boolean;
  host: string;
  port: number;
  dataDir: string;
  passwordHash: string;
  sessionSecret: string;
  cookieSecure: boolean;
  /** Built client (`client/dist`); served when it exists. */
  clientDist: string;
  version: string;
  /** Google Sheet sync (Apps Script web app). Null = off. */
  sheet: { url: string; secret: string } | null;
  /** Web push (VAPID keys). Null = notifications off. */
  push: { publicKey: string; privateKey: string; subject: string } | null;
  /** Bearer token for /api/voice (Siri Shortcuts). Null = voice off. */
  voiceToken: string | null;
}

const here = path.dirname(fileURLToPath(import.meta.url));

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8')) as {
      version: string;
    };
    return pkg.version;
  } catch {
    return '0.0.0';
  }
}

export async function loadConfig(env: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const production = env.NODE_ENV === 'production';
  const missing = (name: string) => {
    throw new Error(`${name} is not set. Add it to the env file (see deploy/.env.example).`);
  };

  let passwordHash = env.PASSWORD_HASH ?? '';
  let sessionSecret = env.SESSION_SECRET ?? '';
  if (production) {
    if (!passwordHash) missing('PASSWORD_HASH');
    if (sessionSecret.length < 32) missing('SESSION_SECRET (at least 32 characters)');
  } else {
    if (!passwordHash) {
      passwordHash = await bcrypt.hash('frog', 10);
      console.warn('[frog] PASSWORD_HASH not set; dev password is "frog".');
    }
    if (!sessionSecret) sessionSecret = 'dev-only-session-secret-change-me-please';
  }

  // Both or neither: a half-configured sheet would fail silently on every send.
  const sheetUrl = env.SHEET_URL?.trim() ?? '';
  const sheetSecret = env.SHEET_SECRET?.trim() ?? '';
  if (Boolean(sheetUrl) !== Boolean(sheetSecret)) {
    throw new Error('Set both SHEET_URL and SHEET_SECRET, or neither (see deploy/google-sheet).');
  }
  if (sheetUrl && production && !sheetUrl.startsWith('https://')) {
    throw new Error('SHEET_URL must be an https:// Apps Script web app URL.');
  }
  const vapid = [env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].map(
    (v) => v?.trim() ?? '',
  ) as [string, string, string];
  if (vapid.some(Boolean) && !vapid.every(Boolean)) {
    throw new Error(
      'Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT together (deploy.sh push).',
    );
  }
  if (vapid[2] && !/^(mailto:|https:\/\/)/.test(vapid[2])) {
    throw new Error('VAPID_SUBJECT must be a mailto: or https:// address.');
  }
  const voiceToken = env.VOICE_TOKEN?.trim() ?? '';
  if (voiceToken && voiceToken.length < 32) {
    throw new Error('VOICE_TOKEN must be at least 32 characters (deploy.sh voice).');
  }
  if (sheetSecret && sheetSecret.length < 24) {
    throw new Error('SHEET_SECRET must be at least 24 characters (openssl rand -hex 32).');
  }

  return {
    production,
    host: env.HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? 3080),
    dataDir: path.resolve(
      env.DATA_DIR ?? (production ? '/srv/frog/data' : path.join(here, '..', '..', '.data')),
    ),
    passwordHash,
    sessionSecret,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
    clientDist: path.resolve(env.CLIENT_DIST ?? path.join(here, '..', '..', 'client', 'dist')),
    version: readVersion(),
    sheet: sheetUrl ? { url: sheetUrl, secret: sheetSecret } : null,
    push: vapid[0] ? { publicKey: vapid[0], privateKey: vapid[1], subject: vapid[2] } : null,
    voiceToken: voiceToken || null,
  };
}
