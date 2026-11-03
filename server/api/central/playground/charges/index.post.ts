import { z } from 'zod';
import { defineCentralHandler } from '../../../../utils/auth';
import { apiOk } from '../../../../utils/api';
import { readValidatedJson } from '../../../../utils/validation';
import { findMerchant } from '../../../../domain/merchants';
import { createPlaygroundCharge } from '../../../../domain/playground';
import { serializePlaygroundCharge } from '../../../../domain/serializers';
import { EApiCode } from '#shared/constants/apiCode';

const bodySchema = z.object({
  merchant_id: z.uuid(),
});

/** Playground: cobrança de valor aleatório para o cliente, com webhook próprio. */
export default defineCentralHandler(async (event) => {
  const { merchant_id: merchantId } = await readValidatedJson(event, bodySchema);
  const merchant = await findMerchant(merchantId);
  const charge = await createPlaygroundCharge(merchant);

  return apiOk(event, serializePlaygroundCharge(charge, merchant, null, []), EApiCode.CHARGE_CREATED, 201);
});
