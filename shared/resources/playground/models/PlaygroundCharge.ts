import type { ICentralChargeDetail } from '../../charge/models/Charge';
import type { IPlaygroundWebhook } from './PlaygroundWebhook';

/** Cobrança do playground: a cobrança, o endpoint próprio do webhook dela e o que ele já recebeu. */
export interface IPlaygroundCharge {
  /** A cobrança, com o Pix que a pagou. */
  charge: ICentralChargeDetail;
  webhook_url: string;
  /** Do mais antigo ao mais recente. */
  webhooks: IPlaygroundWebhook[];
}
