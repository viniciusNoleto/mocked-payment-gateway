import { z } from 'zod';
import { merchantFields } from '../../../server/schemas/merchant';
import { payerSchema, simulationSettingsSchema, toWebhookOptions, webhookSimulationSchema } from '../../../server/schemas/simulation';

const merchant = z.object(merchantFields);
const valid = { name: 'Loja', pix_key: 'chave', city: 'SAO PAULO', webhook_url: 'https://loja.test/hook', webhook_auth_mode: 'hmac', webhook_payload_mode: 'full' };

describe('schemas', () => {
  describe('merchantFields', () => {
    it('accepts a valid merchant and a null webhook url', () => {
      expect(merchant.safeParse(valid).success).toBe(true);
      expect(merchant.safeParse({ ...valid, webhook_url: null, webhook_auth_mode: 'token', webhook_payload_mode: 'minimal' }).success).toBe(true);
    });

    it.each([
      ['empty name', { name: '' }],
      ['name over 150', { name: 'x'.repeat(151) }],
      ['city over 15 (BR Code limit)', { city: 'x'.repeat(16) }],
      ['pix key over 77', { pix_key: 'x'.repeat(78) }],
      ['non-http webhook', { webhook_url: 'ftp://loja.test/hook' }],
      ['not a url', { webhook_url: 'loja' }],
      ['unknown auth mode', { webhook_auth_mode: 'basic' }],
      ['unknown payload mode', { webhook_payload_mode: 'huge' }],
    ])('rejects %s', (_label, patch) => {
      expect(merchant.safeParse({ ...valid, ...patch }).success).toBe(false);
    });
  });

  describe('payerSchema', () => {
    it('accepts CPF (11) or CNPJ (14) digits and an 8-digit ISPB', () => {
      expect(payerSchema.safeParse({ name: 'Ana', document: '52998224725', ispb: '18236120' }).success).toBe(true);
      expect(payerSchema.safeParse({ document: '11222333000181' }).success).toBe(true);
      expect(payerSchema.safeParse({}).success).toBe(true);
    });

    it('rejects malformed documents and ISPBs', () => {
      expect(payerSchema.safeParse({ document: '529.982.247-25' }).success).toBe(false);
      expect(payerSchema.safeParse({ ispb: '1823' }).success).toBe(false);
      expect(payerSchema.safeParse({ name: '' }).success).toBe(false);
    });
  });

  describe('webhookSimulationSchema', () => {
    it('defaults to sending on time, once', () => {
      expect(webhookSimulationSchema.parse(undefined)).toEqual({ mode: 'send', delay_seconds: 0, duplicates: 0 });
      expect(webhookSimulationSchema.parse({ mode: 'skip' })).toEqual({ mode: 'skip', delay_seconds: 0, duplicates: 0 });
    });

    it('limits delay to one day and duplicates to ten', () => {
      expect(webhookSimulationSchema.safeParse({ delay_seconds: 86_400, duplicates: 10 }).success).toBe(true);
      expect(webhookSimulationSchema.safeParse({ delay_seconds: 86_401 }).success).toBe(false);
      expect(webhookSimulationSchema.safeParse({ duplicates: 11 }).success).toBe(false);
      expect(webhookSimulationSchema.safeParse({ mode: 'later' }).success).toBe(false);
    });

    it('toWebhookOptions maps to the domain options', () => {
      expect(toWebhookOptions({ mode: 'skip' as never, delay_seconds: 5, duplicates: 2 })).toEqual({ skip: true, delaySeconds: 5, duplicates: 2 });
      expect(toWebhookOptions({ mode: 'send' as never, delay_seconds: 0, duplicates: 0 })).toEqual({ skip: false, delaySeconds: 0, duplicates: 0 });
    });
  });

  describe('simulationSettingsSchema', () => {
    it('accepts partial updates, including auto-pay off', () => {
      expect(simulationSettingsSchema.parse({})).toEqual({});
      expect(simulationSettingsSchema.parse({ outage: true, auto_pay_after_seconds: null })).toEqual({ outage: true, auto_pay_after_seconds: null });
    });

    it.each([
      ['latency over 60 s', { latency_ms: 60_001 }],
      ['failure rate over 100%', { failure_rate: 101 }],
      ['negative delay', { webhook_delay_seconds: -1 }],
      ['more than 10 duplicates', { webhook_duplicates: 11 }],
      ['auto-pay over a day', { auto_pay_after_seconds: 86_401 }],
      ['non-boolean outage', { outage: 'yes' }],
    ])('rejects %s', (_label, body) => {
      expect(simulationSettingsSchema.safeParse(body).success).toBe(false);
    });
  });
});
