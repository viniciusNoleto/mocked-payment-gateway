import { z } from 'zod';
import { EWebhookAuthMode } from '#shared/resources/webhook/enums/WebhookAuthMode';
import { EWebhookPayloadMode } from '#shared/resources/webhook/enums/WebhookPayloadMode';
import { isBlockedUrl } from '../utils/network';

export const merchantFields = {
  name: z.string().min(1).max(150),
  pix_key: z.string().min(1).max(77),
  city: z.string().min(1).max(15),
  // Link-local (metadado de nuvem), não especificado e multicast são recusados já no cadastro (SSRF).
  webhook_url: z.url({ protocol: /^https?$/ }).refine(url => !isBlockedUrl(url), 'webhook_url_blocked').nullable(),
  webhook_auth_mode: z.enum(EWebhookAuthMode),
  webhook_payload_mode: z.enum(EWebhookPayloadMode),
};
