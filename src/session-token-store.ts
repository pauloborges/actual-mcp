import * as fs from 'fs';
import * as path from 'path';

const TOKEN_FILE_NAME = '.session-token';

/**
 * Path of the persisted session token file inside the data directory.
 *
 * @param dataDir - Local directory where budget data is cached
 * @returns Absolute path to the token file
 */
export function sessionTokenPath(dataDir: string): string {
  return path.join(dataDir, TOKEN_FILE_NAME);
}

/**
 * Load a previously persisted session token.
 *
 * @param dataDir - Local directory where budget data is cached
 * @returns The token, or null when no (non-empty) token file exists
 */
export function loadSessionToken(dataDir: string): string | null {
  try {
    const token = fs.readFileSync(sessionTokenPath(dataDir), 'utf8').trim();
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Persist a session token, readable only by the current user.
 *
 * @param dataDir - Local directory where budget data is cached
 * @param token - Session token obtained from the Actual server
 */
export function saveSessionToken(dataDir: string, token: string): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(sessionTokenPath(dataDir), `${token}\n`, { mode: 0o600 });
}

/**
 * Remove the persisted session token, if any.
 *
 * @param dataDir - Local directory where budget data is cached
 */
export function clearSessionToken(dataDir: string): void {
  fs.rmSync(sessionTokenPath(dataDir), { force: true });
}
