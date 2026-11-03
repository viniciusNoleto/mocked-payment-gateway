import { getRouterParam } from 'h3';
import { defineCentralHandler } from '../../../../utils/auth';
import { apiOk } from '../../../../utils/api';
import { findChargeWithMerchant } from '../../../../domain/charges';
import { findPixByChargeId } from '../../../../domain/pix';
import { serializeCentralChargeDetail } from '../../../../domain/serializers';

/** Uma cobrança, com o cliente dono e o Pix que a pagou (quem pagou, de qual banco). */
export default defineCentralHandler(async (event) => {
  const { charge, merchant } = await findChargeWithMerchant(getRouterParam(event, 'txid')!);
  const pix = await findPixByChargeId(charge.id);

  return apiOk(event, serializeCentralChargeDetail(charge, merchant, pix));
});
