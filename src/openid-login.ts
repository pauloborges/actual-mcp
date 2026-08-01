import { spawn } from 'child_process';
import * as http from 'http';
import type { AddressInfo } from 'net';

// Reason: the sync-server expires pending OpenID requests after 5 minutes; waiting longer is pointless
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

export interface OpenIdLoginOptions {
  /** Receives the IdP authorization URL; defaults to opening the system browser. */
  onAuthUrl?: (url: string) => void;
  /** Maximum time to wait for the browser callback (default: 5 minutes). */
  timeoutMs?: number;
}

interface LoginResponse {
  status?: string;
  reason?: string;
  data?: { returnUrl?: string };
}

/**
 * Perform an interactive OpenID login against an Actual server.
 *
 * Starts a temporary localhost HTTP listener, asks the server for the IdP
 * authorization URL with the listener as returnUrl, opens it in the browser,
 * and waits for the server to redirect back with a session token.
 *
 * @param serverURL - Base URL of the Actual server
 * @param options - Optional auth URL handler and timeout overrides
 * @returns The session token issued by the Actual server
 */
export async function performOpenIdLogin(serverURL: string, options: OpenIdLoginOptions = {}): Promise<string> {
  const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const onAuthUrl = options.onAuthUrl ?? openInBrowser;

  let resolveToken!: (token: string) => void;
  let rejectToken!: (error: Error) => void;
  const tokenPromise = new Promise<string>((resolve, reject) => {
    resolveToken = resolve;
    rejectToken = reject;
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // Reason: the Actual server redirects the browser to `${returnUrl}/openid-cb?token=...`
    if (url.pathname !== '/openid-cb') {
      res.writeHead(404).end();
      return;
    }
    const token = url.searchParams.get('token');
    if (!token) {
      res.writeHead(400, { 'Content-Type': 'text/html' }).end('<p>Login failed: no session token received.</p>');
      rejectToken(new Error('OpenID callback did not include a session token'));
      return;
    }
    res
      .writeHead(200, { 'Content-Type': 'text/html' })
      .end('<p>Login successful. You can close this tab and return to the terminal.</p>');
    resolveToken(token);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  const timeout = setTimeout(() => {
    rejectToken(new Error(`Timed out waiting for the OpenID login callback after ${timeoutMs / 1000}s`));
  }, timeoutMs);

  try {
    const authUrl = await requestAuthUrl(serverURL, `http://localhost:${port}`);
    onAuthUrl(authUrl);
    return await tokenPromise;
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}

/**
 * Ask the Actual server to start an OpenID login and return the IdP authorization URL.
 *
 * @param serverURL - Base URL of the Actual server
 * @param returnUrl - Localhost callback URL the server should redirect back to
 * @returns The IdP authorization URL to open in a browser
 */
async function requestAuthUrl(serverURL: string, returnUrl: string): Promise<string> {
  const loginUrl = `${serverURL.replace(/\/+$/, '')}/account/login`;
  const response = await fetch(loginUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Reason: the password is only consulted by the server for first-time bootstrap setups
    body: JSON.stringify({ loginMethod: 'openid', returnUrl, password: process.env.ACTUAL_PASSWORD ?? '' }),
  });
  const body = (await response.json().catch(() => null)) as LoginResponse | null;
  if (!response.ok || body?.status !== 'ok' || !body.data?.returnUrl) {
    throw new Error(`OpenID login request failed: ${body?.reason ?? `HTTP ${response.status}`}`);
  }
  return body.data.returnUrl;
}

/**
 * Open a URL in the system browser, printing it as a fallback.
 *
 * @param url - URL to open
 */
function openInBrowser(url: string): void {
  console.log(`Opening your browser for OpenID login. If it does not open, visit:\n\n  ${url}\n`);
  let command: string;
  let args: string[];
  if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', url];
  } else {
    command = 'xdg-open';
    args = [url];
  }
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  // Reason: failure to spawn a browser is non-fatal — the URL is already printed above
  child.on('error', () => {});
  child.unref();
}
