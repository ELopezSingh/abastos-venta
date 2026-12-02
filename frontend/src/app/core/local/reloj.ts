/**
 * Diferencia entre la hora de la tablet y la del servidor. Las ventas se
 * guardan con la hora de la tablet: un reloj mal puesto las manda a otro
 * día. Se avisa, pero no se bloquea nada.
 */

/** Arriba de esto se avisa en amarillo. */
export const DESFASE_AVISO_MS = 5 * 60_000;
/** Arriba de esto se avisa en rojo. */
export const DESFASE_GRAVE_MS = 60 * 60_000;

export type NivelReloj = 'bien' | 'aviso' | 'grave';

/** `desfaseMs` = hora del servidor − hora de la tablet. */
export function nivelDesfase(desfaseMs: number): NivelReloj {
  const diferencia = Math.abs(desfaseMs);
  if (diferencia > DESFASE_GRAVE_MS) return 'grave';
  if (diferencia > DESFASE_AVISO_MS) return 'aviso';
  return 'bien';
}

/** "45 s", "7 min", "2 h 5 min", "1 día 3 h". */
export function textoDuracion(ms: number): string {
  const segundos = Math.round(Math.abs(ms) / 1000);
  if (segundos < 60) return `${segundos} s`;
  const minutos = Math.round(segundos / 60);
  const dias = Math.floor(minutos / 1440);
  const horas = Math.floor((minutos % 1440) / 60);
  const resto = minutos % 60;
  const partes: string[] = [];
  if (dias) partes.push(`${dias} ${dias === 1 ? 'día' : 'días'}`);
  if (horas) partes.push(`${horas} h`);
  if (resto) partes.push(`${resto} min`);
  return partes.join(' ');
}

/** "adelantada 7 min" (la tablet marca más tarde que el servidor) o "atrasada 2 h". */
export function describirDesfase(desfaseMs: number): string {
  return `${desfaseMs < 0 ? 'adelantada' : 'atrasada'} ${textoDuracion(desfaseMs)}`;
}
