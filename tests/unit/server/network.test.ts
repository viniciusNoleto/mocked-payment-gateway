import { describe, expect, it } from 'vitest';
import { isBlockedAddress, isBlockedUrl, resolvesToBlockedAddress } from '../../../server/utils/network';

describe('network (SSRF guard)', () => {
  it('blocks link-local, unspecified and multicast addresses', () => {
    for (const address of ['169.254.169.254', '169.254.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::', 'fe80::1', 'ff02::1', '::ffff:169.254.169.254', '[fe80::1]']) {
      expect(isBlockedAddress(address), address).toBe(true);
    }
  });

  it('allows loopback and private networks: the merchant usually runs on the same machine', () => {
    for (const address of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '172.17.0.1', '8.8.8.8', '::1', '::ffff:127.0.0.1', 'localhost']) {
      expect(isBlockedAddress(address), address).toBe(false);
    }
  });

  it('checks literal hosts in urls, and ignores what is not a url', () => {
    expect(isBlockedUrl('http://169.254.169.254/latest/meta-data/')).toBe(true);
    expect(isBlockedUrl('http://[fe80::1]:8080/hook')).toBe(true);
    expect(isBlockedUrl('http://host.docker.internal:8000/hook')).toBe(false);
    expect(isBlockedUrl('not a url')).toBe(false);
  });

  it('resolves names before deciding', async () => {
    expect(await resolvesToBlockedAddress('http://169.254.169.254/')).toBe(true);
    expect(await resolvesToBlockedAddress('http://localhost:3000/hook')).toBe(false);
    expect(await resolvesToBlockedAddress('http://does-not-exist.invalid/hook')).toBe(false);
  });
});
