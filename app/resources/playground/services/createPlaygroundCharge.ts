import { appClient } from '~/utils/appClient';
import type { IPlaygroundCharge } from '#shared/resources/playground/models/PlaygroundCharge';
import type { PayloadBody } from '#shared/types/api';

export type CreatePlaygroundChargeServicePayload = {
  merchant_id: string;
};

export function createPlaygroundChargeService({ body }: PayloadBody<CreatePlaygroundChargeServicePayload>) {
  return appClient.post<IPlaygroundCharge>('/api/central/playground/charges', { body });
}
