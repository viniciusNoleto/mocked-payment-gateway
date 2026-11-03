import { appClient } from '~/utils/appClient';
import type { IPlaygroundCharge } from '#shared/resources/playground/models/PlaygroundCharge';
import type { QueryFnCtx } from '#shared/types/tanstack';

export const GET_PLAYGROUND_CHARGE_KEY = (txid: string) => ['get-playground-charge', txid];

export function getPlaygroundChargeService({ signal, txid }: QueryFnCtx & { txid: string }) {
  return appClient.get<IPlaygroundCharge>(`/api/central/playground/charges/${txid}`, { signal });
}
