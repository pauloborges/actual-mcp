import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearSessionToken, loadSessionToken, saveSessionToken, sessionTokenPath } from './session-token-store.js';

describe('session-token-store', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-test-'));
  });

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('round-trips a token and restricts file permissions to the owner', () => {
    saveSessionToken(dataDir, 'token-uuid');

    expect(loadSessionToken(dataDir)).toBe('token-uuid');
    if (process.platform !== 'win32') {
      const mode = fs.statSync(sessionTokenPath(dataDir)).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });

  it('creates the data directory when saving if it does not exist yet', () => {
    const nestedDir = path.join(dataDir, 'nested');

    saveSessionToken(nestedDir, 'token-uuid');

    expect(loadSessionToken(nestedDir)).toBe('token-uuid');
  });

  it('returns null when no token file exists or the file is empty', () => {
    expect(loadSessionToken(dataDir)).toBeNull();

    fs.writeFileSync(sessionTokenPath(dataDir), '  \n');
    expect(loadSessionToken(dataDir)).toBeNull();
  });

  it('clears a stored token and tolerates clearing a missing one', () => {
    saveSessionToken(dataDir, 'token-uuid');
    clearSessionToken(dataDir);

    expect(loadSessionToken(dataDir)).toBeNull();
    expect(() => clearSessionToken(dataDir)).not.toThrow();
  });
});
