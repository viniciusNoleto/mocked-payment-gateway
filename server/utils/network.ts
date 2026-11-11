import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Destinos que um webhook nunca pode alcançar. O gateway é uma ferramenta local: loopback e redes privadas
 * continuam liberados, porque o sistema do cliente costuma rodar na mesma máquina (`localhost`,
 * `host.docker.internal`). O que fica de fora é o que só serve para ataque (SSRF): link-local, onde moram
 * os serviços de metadado de nuvem (`169.254.169.254`), endereço não especificado e multicast.
 */
export function isBlockedAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '');

  // IPv4 mapeado em IPv6 (::ffff:169.254.169.254) é avaliado como IPv4.
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedAddress(mapped[1]!);

  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 0 || (a === 169 && b === 254) || (a >= 224 && a <= 239) || ip === '255.255.255.255';
  }

  if (isIP(ip) === 6) {
    return ip === '::' || /^fe[89ab]/.test(ip) || ip.startsWith('ff');
  }

  return false;
}

/** Hostname de uma URL é um IP literal bloqueado? Usado na validação, antes de gravar a URL. */
export function isBlockedUrl(url: string): boolean {
  try {
    return isBlockedAddress(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Resolve o host da URL e diz se algum endereço é bloqueado. Feito antes de cada entrega, porque um nome
 * pode passar a apontar para outro lugar depois de cadastrado.
 *
 * Limite conhecido: o `fetch` resolve o nome de novo ao conectar, então um DNS que muda entre as duas
 * consultas (DNS rebinding) escapa. Fechar isso exige conectar no IP já validado (um `dispatcher` próprio);
 * para uma ferramenta local, a checagem dupla (cadastro + entrega) basta.
 */
export async function resolvesToBlockedAddress(url: string): Promise<boolean> {
  const { hostname } = new URL(url);
  if (isIP(hostname.replace(/^\[|\]$/g, ''))) return isBlockedAddress(hostname);

  try {
    const addresses = await lookup(hostname, { all: true });
    return addresses.some(({ address }) => isBlockedAddress(address));
  } catch {
    // Nome que não resolve: o fetch falha sozinho e a entrega segue a política de retentativas.
    return false;
  }
}
