import { prepareTestDatabase, testDatabaseEnv } from './database';

/**
 * Antes de subir o servidor dos testes e2e: banco `<POSTGRES_DB>_e2e` criado, migrado e vazio.
 * O vídeo de apresentação usa o próprio banco: `tsx tests/support/prepareE2eDatabase.ts demo`.
 */
const suffix = process.argv[2] === 'demo' ? 'demo' : 'e2e';
await prepareTestDatabase(testDatabaseEnv(suffix));
