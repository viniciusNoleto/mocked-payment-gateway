import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { overviewDocs } from '~/content/docs/overview';
import { integrationDocs } from '~/content/docs/integration';
import { webhooksDocs } from '~/content/docs/webhooks';
import { simulationDocs } from '~/content/docs/simulation';
import { apiDocs } from '~/content/docs/api';
import type { DocsBlock, DocsPageContent, DocsPageDefinition } from '~/content/docs/types';
import { EApiCode } from '#shared/constants/apiCode';
import { SUPPORTED_LOCALES } from '#shared/constants/locale';
import { HTTP_METHOD_TONE } from '~/utils/httpMethodTone';

const rootDir = path.resolve(import.meta.dirname, '../../..');
const ORIGIN = 'https://gateway.example';

const PAGES: [string, DocsPageDefinition][] = [
  ['overview', overviewDocs],
  ['integration', integrationDocs],
  ['webhooks', webhooksDocs],
  ['simulation', simulationDocs],
  ['api', apiDocs],
];

/** Todo o texto de uma página, para procurar links e rotas. */
function texts(page: DocsPageContent): string[] {
  const fromBlock = (block: DocsBlock): string[] => {
    switch (block.type) {
      case 'p': return [block.text];
      case 'ul': return block.items;
      case 'code': return [block.code];
      case 'tabs': return block.samples.map(sample => sample.code);
      case 'table': return block.rows.flat();
      case 'events': return block.rows.flatMap(row => [row.name, row.description, row.example ?? '']);
      case 'endpoints': return block.rows.flatMap(row => [row.path, row.description, ...(row.body?.fields.map(field => field.text) ?? [])]);
      default: return [];
    }
  };
  return [page.title, page.lead, ...page.sections.flatMap(section => [section.title, ...section.blocks.flatMap(fromBlock)])];
}

/** Rota do painel existe em app/pages (`/docs/api` → docs/api.vue, `/` → index.vue). */
function pageExists(route: string): boolean {
  const clean = route.split(/[?#]/)[0]!.replace(/\/$/, '');
  const base = path.join(rootDir, 'app/pages', clean || 'index');
  return existsSync(`${base}.vue`) || existsSync(path.join(base, 'index.vue'));
}

/** Rota da API existe em server/api (`GET /api/charges/:txid` → charges/[txid]/index.get.ts). */
function apiRouteExists(method: string, route: string): boolean {
  const base = path.join(rootDir, 'server', route.replace(/^\//, '').replace(/:(\w+)/g, '[$1]'));
  const verb = method.toLowerCase();
  return [`${base}.${verb}.ts`, path.join(base, `index.${verb}.ts`)].some(existsSync);
}

describe.each(PAGES)('docs: %s', (_name, definition) => {
  const content = definition({ origin: ORIGIN });

  it('exists in every locale with the same structure', () => {
    expect(Object.keys(content).sort()).toEqual([...SUPPORTED_LOCALES].sort());

    const structure = (page: DocsPageContent) => ({
      next: page.next?.to ?? null,
      sections: page.sections.map(section => ({ id: section.id, blocks: section.blocks.map(block => block.type) })),
    });

    expect(structure(content['es-mx'])).toEqual(structure(content['pt-br']));
    expect(structure(content['en-us'])).toEqual(structure(content['pt-br']));
  });

  it('has a title, a lead and unique, url-safe section ids', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const page = content[locale];
      expect(page.title.trim()).not.toBe('');
      expect(page.lead.trim()).not.toBe('');
      const ids = page.sections.map(section => section.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('links only to pages that exist', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const page = content[locale];
      const links = texts(page).flatMap(text => [...text.matchAll(/\]\((\/[^)]*)\)/g)].map(match => match[1]!));
      if (page.next) links.push(page.next.to);
      for (const link of links) expect(pageExists(link), `${locale}: ${link}`).toBe(true);
    }
  });

  it('writes the examples with the gateway url and never a hardcoded localhost', () => {
    const all = texts(content['pt-br']).join('\n');
    expect(all).not.toMatch(/localhost:3000/);
  });
});

describe('docs: integration samples', () => {
  it('use the origin they are given', () => {
    const all = texts(integrationDocs({ origin: ORIGIN })['pt-br']).join('\n');
    expect(all).toContain(`${ORIGIN}/api/charges`);
  });
});

describe('docs: API reference', () => {
  const pages = apiDocs({ origin: ORIGIN });

  it('documents only integration routes that exist', () => {
    const endpoints = pages['pt-br'].sections.flatMap(section => section.blocks).flatMap(block => (block.type === 'endpoints' ? block.rows : []));

    expect(endpoints.length).toBeGreaterThan(5);
    for (const endpoint of endpoints) {
      expect(endpoint.path, 'central routes stay out of the API reference').not.toMatch(/\/api\/central|simulat/);
      expect(apiRouteExists(endpoint.method, endpoint.path), `${endpoint.method} ${endpoint.path}`).toBe(true);
      expect(HTTP_METHOD_TONE[endpoint.method], endpoint.method).toBeDefined();
    }
  });

  it('lists only real response codes', () => {
    const table = pages['pt-br'].sections.find(section => section.id === 'codigos')!.blocks.find(block => block.type === 'table');
    if (table?.type !== 'table') throw new Error('codes table missing');

    for (const [code, status] of table.rows) {
      expect(Object.values(EApiCode)).toContain(code);
      expect(status).toMatch(/^\d{3}$/);
    }
  });

  it('never mentions central-only codes or routes', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const all = texts(pages[locale]).join('\n');
      expect(all).not.toContain('/api/central');
      expect(all).not.toContain('central_disabled');
      expect(all).not.toContain('/api/simulate');
    }
  });
});

describe('docs: every docs page renders a definition', () => {
  it('has one content file per docs page', () => {
    const vuePages = readdirSync(path.join(rootDir, 'app/pages/docs')).filter(file => file.endsWith('.vue'));
    expect(vuePages).toHaveLength(PAGES.length);
  });
});
