import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@actual-app/api', () => ({
  init: vi.fn(),
  getBudgets: vi.fn(),
  downloadBudget: vi.fn(),
  sync: vi.fn(),
  shutdown: vi.fn(),
}));

import * as api from '@actual-app/api';
import { buildInitConfig, initActualApi, shutdownActualApi } from './actual-api.js';
import { saveSessionToken } from './session-token-store.js';

const DATA_DIR = '/tmp/actual-data';

describe('buildInitConfig', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.ACTUAL_SERVER_URL;
    delete process.env.ACTUAL_PASSWORD;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses password auth when ACTUAL_SERVER_URL and ACTUAL_PASSWORD are set', () => {
    process.env.ACTUAL_SERVER_URL = 'https://actual.example.com';
    process.env.ACTUAL_PASSWORD = 'secret';

    expect(buildInitConfig(DATA_DIR)).toEqual({
      dataDir: DATA_DIR,
      serverURL: 'https://actual.example.com',
      password: 'secret',
    });
  });

  it('returns a local-only config when no server URL is set, ignoring auth vars', () => {
    process.env.ACTUAL_PASSWORD = 'secret';

    expect(buildInitConfig(DATA_DIR)).toEqual({ dataDir: DATA_DIR });
  });

  it('falls back to an empty password when only ACTUAL_SERVER_URL is set', () => {
    process.env.ACTUAL_SERVER_URL = 'https://actual.example.com';

    expect(buildInitConfig(DATA_DIR)).toEqual({
      dataDir: DATA_DIR,
      serverURL: 'https://actual.example.com',
      password: '',
    });
  });

  describe('with a persisted session token file', () => {
    let tmpDataDir: string;

    beforeEach(() => {
      tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-test-'));
      saveSessionToken(tmpDataDir, 'stored-token');
    });

    afterEach(() => {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    });

    it('prefers the stored token over ACTUAL_PASSWORD', () => {
      process.env.ACTUAL_SERVER_URL = 'https://actual.example.com';
      process.env.ACTUAL_PASSWORD = 'secret';

      expect(buildInitConfig(tmpDataDir)).toEqual({
        dataDir: tmpDataDir,
        serverURL: 'https://actual.example.com',
        sessionToken: 'stored-token',
      });
    });
  });
});

describe('initActualApi syncing', () => {
  let tmpDataDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'budget-1', cloudFileId: 'cloud-1' }] as never);
    // Reason: buildInitConfig reads a session token from the data dir, so keep the
    // tests off the real ~/.actual directory
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-test-'));
    process.env.ACTUAL_DATA_DIR = tmpDataDir;
    process.env.ACTUAL_SERVER_URL = 'https://example.invalid';
    process.env.ACTUAL_PASSWORD = 'secret';
    delete process.env.ACTUAL_SYNC_TTL_MS;
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await shutdownActualApi();
    delete process.env.ACTUAL_DATA_DIR;
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it('downloads the budget once and does not sync on the first call', async () => {
    await initActualApi();

    expect(api.downloadBudget).toHaveBeenCalledTimes(1);
    expect(api.sync).not.toHaveBeenCalled();
  });

  it('does not re-download the budget on later calls', async () => {
    await initActualApi();
    vi.advanceTimersByTime(120_000);
    await initActualApi();

    expect(api.downloadBudget).toHaveBeenCalledTimes(1);
  });

  it('syncs once the data is older than the TTL', async () => {
    await initActualApi();

    vi.advanceTimersByTime(30_000);
    await initActualApi();
    expect(api.sync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(31_000);
    await initActualApi();
    expect(api.sync).toHaveBeenCalledTimes(1);
  });

  it('honours ACTUAL_SYNC_TTL_MS', async () => {
    process.env.ACTUAL_SYNC_TTL_MS = '0';
    await initActualApi();

    await initActualApi();
    await initActualApi();
    expect(api.sync).toHaveBeenCalledTimes(2);
  });

  it('never syncs when ACTUAL_SYNC_TTL_MS is negative', async () => {
    process.env.ACTUAL_SYNC_TTL_MS = '-1';
    await initActualApi();

    vi.advanceTimersByTime(600_000);
    await initActualApi();
    expect(api.sync).not.toHaveBeenCalled();
  });

  it('keeps serving when a sync fails', async () => {
    await initActualApi();
    vi.mocked(api.sync).mockRejectedValueOnce(new Error('server unreachable'));

    vi.advanceTimersByTime(61_000);
    await expect(initActualApi()).resolves.toBeUndefined();
  });
});
