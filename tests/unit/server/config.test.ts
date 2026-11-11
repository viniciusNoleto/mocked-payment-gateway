import { gatewayConfig, parseRetrySchedule } from '../../../server/domain/config';
import { runtimeConfig } from '../../support/nitro';

describe('parseRetrySchedule', () => {
  it('parses a comma separated list', () => {
    expect(parseRetrySchedule('10, 30,60')).toEqual([10, 30, 60]);
  });

  it('accepts a single number (runtime config may coerce it)', () => {
    expect(parseRetrySchedule(5)).toEqual([5]);
    expect(parseRetrySchedule(0)).toEqual([0]);
  });

  it('ignores invalid entries and falls back when empty', () => {
    expect(parseRetrySchedule('a,-1,20')).toEqual([20]);
    expect(parseRetrySchedule('')).toEqual([10]);
    expect(parseRetrySchedule(undefined)).toEqual([10]);
    expect(parseRetrySchedule(null)).toEqual([10]);
  });
});

describe('gatewayConfig', () => {
  it('normalizes the runtime config', () => {
    Object.assign(runtimeConfig, {
      publicBaseUrl: 'https://pix.test///',
      internalBaseUrl: 'http://127.0.0.1:3000/',
      workerEnabled: 'true',
      workerIntervalMs: '500',
      webhookTimeoutMs: 2000,
      webhookRetrySchedule: '5,15',
      retentionDays: '7',
    });

    expect(gatewayConfig()).toEqual({
      publicBaseUrl: 'https://pix.test',
      internalBaseUrl: 'http://127.0.0.1:3000',
      workerEnabled: true,
      workerIntervalMs: 500,
      webhookTimeoutMs: 2000,
      webhookRetrySchedule: [5, 15],
      retentionDays: 7,
    });
  });

  it('falls back to safe defaults for invalid numbers', () => {
    Object.assign(runtimeConfig, { workerIntervalMs: 'abc', webhookTimeoutMs: 0, workerEnabled: false });

    Object.assign(runtimeConfig, { retentionDays: -1 });

    expect(gatewayConfig()).toMatchObject({ workerEnabled: false, workerIntervalMs: 1000, webhookTimeoutMs: 5000, retentionDays: 30 });
  });
});
