import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type ClientConfig } from 'pg';
import * as schema from '../db/schema';

/**
 * Conexão com o Postgres, lida das variáveis `POSTGRES_*`. Fonte única para o pool das consultas e para a
 * conexão dedicada do LISTEN (`domain/realtime.ts`). Fica fora do `runtimeConfig` de propósito: os mesmos
 * nomes valem para o drizzle-kit, a seed e os testes, que rodam fora do Nitro.
 */
export function postgresConnectionConfig(): ClientConfig {
  return {
    host: process.env.POSTGRES_HOST,
    port: Number(process.env.POSTGRES_PORT),
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB,
  };
}

const pool = new Pool(postgresConnectionConfig());

export const db = drizzle(pool, { schema });

let closing: Promise<void> | null = null;

/** Fecha o pool (desligamento). Idempotente: chamadas repetidas esperam o mesmo encerramento. */
export function closeDb(): Promise<void> {
  closing ??= pool.end();
  return closing;
}

export type Db = typeof db;
export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Aceita o `db` ou uma transação aberta — para funções de domínio que rodam nos dois contextos. */
export type DbExecutor = Db | DbTransaction;
