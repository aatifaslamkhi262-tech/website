import https from 'node:https';
import http from 'node:http';

/**
 * Server-only Upstash Redis REST Client using Node native https/http.
 *
 * Why native https instead of global fetch():
 * 1. Never gets cached/poisoned by Next.js Data Cache (GET/SET/DEL always hit Upstash live).
 * 2. Never triggers Next.js DYNAMIC_SERVER_USAGE bailout on ISR pages (`export const revalidate = 600`).
 * 3. Strictly server-only — zero Upstash credentials in browser bundles.
 */

const REDIS_TIMEOUT_MS = 2500;

function getRedisConfig(): { url: URL; token: string } | null {
  if (typeof window !== 'undefined') {
    throw new Error('lib/redis.ts must only be used on the server');
  }
  const rawUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!rawUrl || !token) return null;
  try {
    return { url: new URL(rawUrl), token };
  } catch {
    return null;
  }
}

function postRedisCommand(command: unknown[]): Promise<{ result?: unknown } | null> {
  const cfg = getRedisConfig();
  if (!cfg) return Promise.resolve(null);

  const body = JSON.stringify(command);
  const client = cfg.url.protocol === 'http:' ? http : https;

  return new Promise(resolve => {
    const req = client.request(
      cfg.url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: REDIS_TIMEOUT_MS,
      },
      res => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(parsed);
          } catch {
            resolve(null);
          }
        });
        res.on('error', () => resolve(null));
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.write(body);
    req.end();
  });
}

export async function redisGet<T = unknown>(key: string): Promise<T | null> {
  try {
    const json = await postRedisCommand(['GET', key]);
    if (!json || json.result === null || json.result === undefined) return null;

    if (typeof json.result === 'string') {
      try {
        return JSON.parse(json.result) as T;
      } catch {
        return json.result as T;
      }
    }
    return json.result as T;
  } catch {
    return null;
  }
}

export async function redisSet(key: string, value: unknown, ttlSeconds: number = 900): Promise<boolean> {
  try {
    const valString = typeof value === 'string' ? value : JSON.stringify(value);
    const json = await postRedisCommand(['SET', key, valString, 'EX', ttlSeconds]);
    return json?.result === 'OK';
  } catch {
    return false;
  }
}

export async function redisDel(key: string): Promise<boolean> {
  try {
    const json = await postRedisCommand(['DEL', key]);
    return typeof json?.result === 'number' && json.result > 0;
  } catch {
    return false;
  }
}
