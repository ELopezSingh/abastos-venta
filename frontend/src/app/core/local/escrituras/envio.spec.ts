import type { Operacion, ResultadoOperacionDto } from '@abastos/shared';
import { motorMigrado } from '../../../../testing/sqlite-de-prueba';
import type { Transaccion } from '../base-local.service';
import { encolar, type FilaCola } from './cola';
import { aplicarResultados, guardarUltimoEnvio, leerLote, leerUltimoEnvio } from './envio';

const cancelar = (id: string): Operacion => ({
  id,
  tipo: 'ticket.cancelar',
  creadaEn: '2026-12-02T11:15:00-06:00',
  datos: { ticketId: `tk-${id}` },
});

const aplicada = (id: string | null): ResultadoOperacionDto => ({
  id,
  estado: 'APLICADA',
  motivo: null,
});

async function conCola(...ids: string[]): Promise<Transaccion> {
  const tx = (await motorMigrado()).comoTransaccion();
  for (const id of ids) await encolar(tx, cancelar(id));
  return tx;
}

const cola = (tx: Transaccion) =>
  tx.consultar<Pick<FilaCola, 'id' | 'estado' | 'motivo' | 'intentos'>>(
    'SELECT id, estado, motivo, intentos FROM cola ORDER BY seq',
  );

describe('envío de la cola', () => {
  it('lee las pendientes en orden de captura, sin las rechazadas y hasta el límite', async () => {
    const tx = await conCola('op-1', 'op-2', 'op-3', 'op-4');
    await tx.ejecutar(`UPDATE cola SET estado = 'RECHAZADA' WHERE id = 'op-2'`);

    expect((await leerLote(tx, 2)).map((f) => f.id)).toEqual(['op-1', 'op-3']);
    expect((await leerLote(tx, 100)).map((f) => f.id)).toEqual(['op-1', 'op-3', 'op-4']);
  });

  it('borra las aplicadas y ya aplicadas; deja las rechazadas con su motivo', async () => {
    const tx = await conCola('op-1', 'op-2', 'op-3');
    const lote = await leerLote(tx, 100);

    const resumen = await aplicarResultados(tx, lote, [
      aplicada('op-1'),
      { id: 'op-2', estado: 'RECHAZADA', motivo: 'Solo quedan 3 cajas' },
      { id: 'op-3', estado: 'YA_APLICADA', motivo: null },
    ]);

    expect(resumen).toEqual({ aplicadas: 2, rechazadas: 1 });
    expect(await cola(tx)).toEqual([
      { id: 'op-2', estado: 'RECHAZADA', motivo: 'Solo quedan 3 cajas', intentos: 1 },
    ]);
  });

  it('acepta un resultado sin id (operación mal formada) por su posición', async () => {
    const tx = await conCola('op-1');
    await aplicarResultados(tx, await leerLote(tx, 100), [
      { id: null, estado: 'RECHAZADA', motivo: 'Operación mal formada' },
    ]);
    expect((await cola(tx))[0]).toMatchObject({ estado: 'RECHAZADA' });
  });

  it('si el número de resultados no coincide, no toca la cola', async () => {
    const tx = await conCola('op-1', 'op-2');
    const lote = await leerLote(tx, 100);
    await expect(aplicarResultados(tx, lote, [aplicada('op-1')])).rejects.toThrow(
      'El servidor respondió 1 resultados para 2 operaciones',
    );
    expect(await cola(tx)).toHaveLength(2);
  });

  it('si un id no coincide, no toca la cola', async () => {
    const tx = await conCola('op-1', 'op-2');
    const lote = await leerLote(tx, 100);
    await expect(aplicarResultados(tx, lote, [aplicada('op-1'), aplicada('otra')])).rejects.toThrow(
      'no corresponde',
    );
    expect(await cola(tx)).toHaveLength(2);
  });

  it('guarda y lee la hora del último envío', async () => {
    const tx = await conCola();
    expect(await leerUltimoEnvio(tx)).toBeNull();
    await guardarUltimoEnvio(tx, '2026-12-02T17:00:00.000Z');
    await guardarUltimoEnvio(tx, '2026-12-02T17:05:00.000Z');
    expect(await leerUltimoEnvio(tx)).toBe('2026-12-02T17:05:00.000Z');
  });
});
