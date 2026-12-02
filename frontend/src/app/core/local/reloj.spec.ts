import { DESFASE_AVISO_MS, DESFASE_GRAVE_MS, describirDesfase, nivelDesfase } from './reloj';

const MIN = 60_000;
const HORA = 60 * MIN;

describe('reloj', () => {
  it.each([
    [0, 'bien'],
    [DESFASE_AVISO_MS, 'bien'],
    [DESFASE_AVISO_MS + 1000, 'aviso'],
    [-(DESFASE_AVISO_MS + 1000), 'aviso'],
    [DESFASE_GRAVE_MS, 'aviso'],
    [DESFASE_GRAVE_MS + 1000, 'grave'],
    [-3 * 24 * HORA, 'grave'],
  ])('un desfase de %i ms es %s', (desfase, nivel) => {
    expect(nivelDesfase(desfase)).toBe(nivel);
  });

  it.each([
    [7 * MIN, 'atrasada 7 min'],
    [-(2 * HORA + 5 * MIN), 'adelantada 2 h 5 min'],
    [-45_000, 'adelantada 45 s'],
    [2 * HORA, 'atrasada 2 h'],
    [27 * HORA, 'atrasada 1 día 3 h'],
    [-3 * 24 * HORA, 'adelantada 3 días'],
    [7 * MIN + 20_000, 'atrasada 7 min'],
  ])('describe %i ms como "%s"', (desfase, texto) => {
    expect(describirDesfase(desfase)).toBe(texto);
  });
});
