import { sql } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { TABLES } from '../../../support/database';

/** Cada teste começa com o banco vazio. */
beforeEach(async () => {
  // A mesma lista que prepara os bancos de teste: tabela nova entra num lugar só.
  await db.execute(sql.raw(`truncate table ${TABLES.join(', ')} restart identity cascade`));
});

afterAll(async () => {
  await db.$client.end();
});
