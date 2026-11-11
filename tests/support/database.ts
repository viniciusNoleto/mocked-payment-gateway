import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { Client, type ClientConfig } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const rootDir = path.resolve(import.meta.dirname, '../..');

loadEnv({ path: path.join(rootDir, '.env'), quiet: true });

/** Tabelas do schema, na ordem em que o TRUNCATE ... CASCADE as limpa. */
export const TABLES = ['playground_webhooks', 'webhook_attempts', 'webhook_deliveries', 'pix_payments', 'charges', 'merchants'];

/** Conexão com o Postgres do `.env`, mas num banco próprio para os testes (nunca o de desenvolvimento). */
export function testDatabaseEnv(suffix: 'test' | 'e2e' | 'demo'): Record<string, string> {
  const base = process.env.POSTGRES_DB ?? 'mocked_payment_gateway';
  // Um processo filho (o servidor do e2e) já recebe o nome com o sufixo.
  const database = base.endsWith(`_${suffix}`) ? base : `${base}_${suffix}`;

  return {
    POSTGRES_HOST: process.env.POSTGRES_HOST ?? 'localhost',
    POSTGRES_PORT: process.env.POSTGRES_PORT ?? '5432',
    POSTGRES_USER: process.env.POSTGRES_USER ?? 'postgres',
    POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? '',
    POSTGRES_DB: database,
  };
}

function clientConfig(env: Record<string, string>, database = env.POSTGRES_DB): ClientConfig {
  return {
    host: env.POSTGRES_HOST,
    port: Number(env.POSTGRES_PORT),
    user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    database,
  };
}

/** Cria o banco (se faltar), aplica as migrations e esvazia as tabelas. */
export async function prepareTestDatabase(env: Record<string, string>): Promise<void> {
  const admin = new Client(clientConfig(env, 'postgres'));
  await admin.connect();

  try {
    const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [env.POSTGRES_DB]);
    if (!rowCount) await admin.query(`create database "${env.POSTGRES_DB}"`);
  } finally {
    await admin.end();
  }

  const client = new Client(clientConfig(env));
  await client.connect();

  try {
    await migrate(drizzle(client), { migrationsFolder: path.join(rootDir, 'server/db/migrations') });
    await truncateAll(client);
  } finally {
    await client.end();
  }
}

export async function truncateAll(client: Pick<Client, 'query'>): Promise<void> {
  await client.query(`truncate table ${TABLES.join(', ')} restart identity cascade`);
}
