import * as http from 'http';
import type { AddressInfo } from 'net';
import { afterEach, describe, expect, it } from 'vitest';
import { performOpenIdLogin } from './openid-login.js';

/**
 * Stub of the Actual sync-server's POST /account/login endpoint.
 *
 * @param handler - Maps the parsed request body to the HTTP response
 * @returns The stub server and its base URL
 */
async function startStubActualServer(
  handler: (body: { loginMethod: string; returnUrl: string }) => { status: number; payload: unknown }
): Promise<{ server: http.Server; url: string }> {
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/account/login') {
      res.writeHead(404).end();
      return;
    }
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const { status, payload } = handler(JSON.parse(raw) as { loginMethod: string; returnUrl: string });
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://localhost:${port}` };
}

describe('performOpenIdLogin', () => {
  const servers: http.Server[] = [];

  afterEach(() => {
    servers.forEach((server) => server.close());
    servers.length = 0;
  });

  it('resolves the session token delivered via the localhost callback', async () => {
    const { server, url } = await startStubActualServer((body) => {
      expect(body.loginMethod).toBe('openid');
      // Reason: mirrors the real server, which redirects the browser to `${returnUrl}/openid-cb?token=...`
      return { status: 200, payload: { status: 'ok', data: { returnUrl: `${body.returnUrl}/openid-cb?token=tok-1` } } };
    });
    servers.push(server);

    const token = await performOpenIdLogin(url, {
      // Simulate the browser following the IdP redirect chain back to our callback
      onAuthUrl: (authUrl) => void fetch(authUrl),
    });

    expect(token).toBe('tok-1');
  });

  it('rejects with the server-provided reason when the login request fails', async () => {
    const { server, url } = await startStubActualServer(() => ({
      status: 400,
      payload: { status: 'error', reason: 'openid-not-configured' },
    }));
    servers.push(server);

    await expect(performOpenIdLogin(url, { onAuthUrl: () => {} })).rejects.toThrow('openid-not-configured');
  });

  it('rejects when the callback arrives without a token', async () => {
    const { server, url } = await startStubActualServer((body) => ({
      status: 200,
      payload: { status: 'ok', data: { returnUrl: `${body.returnUrl}/openid-cb` } },
    }));
    servers.push(server);

    await expect(performOpenIdLogin(url, { onAuthUrl: (authUrl) => void fetch(authUrl) })).rejects.toThrow(
      'did not include a session token'
    );
  });

  it('rejects when no callback arrives before the timeout', async () => {
    const { server, url } = await startStubActualServer((body) => ({
      status: 200,
      payload: { status: 'ok', data: { returnUrl: `${body.returnUrl}/openid-cb?token=never-fetched` } },
    }));
    servers.push(server);

    await expect(performOpenIdLogin(url, { onAuthUrl: () => {}, timeoutMs: 50 })).rejects.toThrow('Timed out');
  });
});
