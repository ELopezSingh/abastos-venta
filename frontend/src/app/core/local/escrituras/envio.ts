import type { ResultadoOperacionDto } from '@abastos/shared';
import type { Lector, Transaccion } from '../base-local.service';
import type { FilaCola } from './cola';

/** Clave de `meta`: hora (de la tablet, ISO) del último POST /api/sync que respondió bien. */
export const META_ULTIMO_ENVIO = 'ultimo_envio';

/** Las siguientes operaciones por subir, en orden de captura. Las rechazadas no se mandan. */
export function leerLote(l: Lector, limite: number): Promise<FilaCola[]> {
  return l.consultar<FilaCola>(
    `SELECT seq, id, tipo, creada_en, datos, estado, motivo, intentos
     FROM cola
     WHERE estado = 'PENDIENTE'
     ORDER BY seq
     LIMIT ?`,
    [limite],
  );
}

/**
 * Lo que respondió el servidor para un lote: las aplicadas (o ya aplicadas
 * en un envío anterior) salen de la cola; las rechazadas se quedan con su
 * motivo. Los resultados vienen en el mismo orden que el lote; si no cuadran
 * no se toca nada, para no borrar una operación que no se subió.
 */
export async function aplicarResultados(
  tx: Transaccion,
  lote: readonly FilaCola[],
  resultados: readonly ResultadoOperacionDto[],
): Promise<{ aplicadas: number; rechazadas: number }> {
  if (resultados.length !== lote.length) {
    throw new Error(
      `El servidor respondió ${resultados.length} resultados para ${lote.length} operaciones`,
    );
  }
  lote.forEach((fila, i) => {
    // id null: el servidor no pudo leer el id (operación mal formada); vale la posición.
    const id = resultados[i]!.id;
    if (id !== null && id !== fila.id) {
      throw new Error(`El resultado ${i + 1} del servidor no corresponde a la operación enviada`);
    }
  });

  let aplicadas = 0;
  let rechazadas = 0;
  for (const [i, fila] of lote.entries()) {
    const r = resultados[i]!;
    // `AND estado = 'PENDIENTE'`: si algo la cambió mientras se subía, se respeta.
    if (r.estado === 'RECHAZADA') {
      await tx.ejecutar(
        `UPDATE cola SET estado = 'RECHAZADA', motivo = ?, intentos = intentos + 1
         WHERE id = ? AND estado = 'PENDIENTE'`,
        [r.motivo ?? 'El servidor no indicó el motivo', fila.id],
      );
      rechazadas++;
    } else {
      await tx.ejecutar(`DELETE FROM cola WHERE id = ? AND estado = 'PENDIENTE'`, [fila.id]);
      aplicadas++;
    }
  }
  return { aplicadas, rechazadas };
}

export async function guardarUltimoEnvio(tx: Transaccion, cuando: string): Promise<void> {
  await tx.ejecutar('INSERT OR REPLACE INTO meta (clave, valor) VALUES (?, ?)', [
    META_ULTIMO_ENVIO,
    cuando,
  ]);
}

export async function leerUltimoEnvio(l: Lector): Promise<string | null> {
  const [fila] = await l.consultar<{ valor: string | null }>(
    'SELECT valor FROM meta WHERE clave = ?',
    [META_ULTIMO_ENVIO],
  );
  return fila?.valor ?? null;
}
