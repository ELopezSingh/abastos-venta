import type { Operacion } from '@abastos/shared';
import type { Lector, Transaccion } from '../base-local.service';

/** Fila de la tabla `cola` (migración v2). */
export interface FilaCola {
  seq: number;
  id: string;
  tipo: string;
  creada_en: string;
  /** JSON de `op.datos`. */
  datos: string;
  estado: 'PENDIENTE' | 'RECHAZADA';
  motivo: string | null;
  intentos: number;
}

/** Mete la operación al final de la cola. Va en la misma transacción que la aplica. */
export async function encolar(tx: Transaccion, op: Operacion): Promise<void> {
  await tx.ejecutar('INSERT INTO cola (id, tipo, creada_en, datos) VALUES (?, ?, ?, ?)', [
    op.id,
    op.tipo,
    op.creadaEn,
    JSON.stringify(op.datos),
  ]);
}

/** La fila de la cola como la operación que se manda a POST /api/sync. */
export function operacionDeFila(fila: FilaCola): {
  id: string;
  tipo: string;
  creadaEn: string;
  datos: unknown;
} {
  return { id: fila.id, tipo: fila.tipo, creadaEn: fila.creada_en, datos: JSON.parse(fila.datos) };
}

/** "1 operación", "3 operaciones". */
export const textoOperaciones = (n: number) => `${n} ${n === 1 ? 'operación' : 'operaciones'}`;

/** Operaciones que faltan por subir (pendientes y rechazadas). */
export async function contarCola(l: Lector): Promise<{ pendientes: number; rechazadas: number }> {
  const [fila] = await l.consultar<{ pendientes: number; rechazadas: number }>(
    `SELECT
       COALESCE(SUM(estado = 'PENDIENTE'), 0) AS pendientes,
       COALESCE(SUM(estado = 'RECHAZADA'), 0) AS rechazadas
     FROM cola`,
  );
  return { pendientes: fila?.pendientes ?? 0, rechazadas: fila?.rechazadas ?? 0 };
}
