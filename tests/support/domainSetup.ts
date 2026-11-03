import { testDatabaseEnv, prepareTestDatabase } from './database';

/** globalSetup do projeto `domain`: banco `<POSTGRES_DB>_test` criado, migrado e vazio. */
export default async function setup() {
  await prepareTestDatabase(testDatabaseEnv('test'));
}
