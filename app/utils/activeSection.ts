/**
 * Qual seção o leitor está lendo: a última cujo topo já passou da linha de leitura.
 * No fim da rolagem vale a última, porque seções curtas no fim nunca chegam à linha.
 *
 * @param tops topo de cada seção relativo ao topo da área rolável, na ordem da página.
 * @param line distância da linha de leitura até o topo da área rolável.
 */
export function pickActiveSection(ids: string[], tops: number[], line: number, atBottom: boolean): string | null {
  if (!ids.length) return null;
  if (atBottom) return ids[ids.length - 1]!;

  let active = ids[0]!;
  tops.forEach((top, index) => {
    if (top <= line) active = ids[index]!;
  });
  return active;
}
