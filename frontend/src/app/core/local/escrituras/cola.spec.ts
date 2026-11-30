import { TestBed } from '@angular/core/testing';
import type { Operacion, SnapshotDto } from '@abastos/shared';
import { motorMigrado, nuevoMotor } from '../../../../testing/sqlite-de-prueba';
import { ABRIR_SQLITE, BaseLocalService } from '../base-local.service';
import { sentenciasDeSnapshot } from '../snapshot-local';
import { contarCola, encolar, operacionDeFila, type FilaCola } from './cola';

const cancelar = (id: string, ticketId: string): Operacion => ({
  id,
  tipo: 'ticket.cancelar',
  creadaEn: '2026-11-30T11:15:00-06:00',
  datos: { ticketId },
});

describe('cola', () => {
  it('guarda las operaciones en orden y las devuelve como se mandan al servidor', async () => {
    const motor = await motorMigrado();
    const tx = motor.comoTransaccion();
    await encolar(tx, cancelar('op-1', 'tk-1'));
    await encolar(tx, cancelar('op-2', 'tk-2'));

    const filas = await tx.consultar<FilaCola>('SELECT * FROM cola ORDER BY seq');
    expect(filas.map((f) => [f.seq, f.id, f.estado, f.intentos])).toEqual([
      [1, 'op-1', 'PENDIENTE', 0],
      [2, 'op-2', 'PENDIENTE', 0],
    ]);
    expect(operacionDeFila(filas[0])).toEqual(cancelar('op-1', 'tk-1'));
    expect(await contarCola(tx)).toEqual({ pendientes: 2, rechazadas: 0 });
  });

  it('no encola dos veces la misma operación', async () => {
    const tx = (await motorMigrado()).comoTransaccion();
    await encolar(tx, cancelar('op-1', 'tk-1'));
    await expect(encolar(tx, cancelar('op-1', 'tk-1'))).rejects.toThrow();
  });

  it('cuenta en cero con la cola vacía', async () => {
    expect(await contarCola((await motorMigrado()).comoTransaccion())).toEqual({
      pendientes: 0,
      rechazadas: 0,
    });
  });
});

describe('migración v2', () => {
  it('agrega la cola a una base v1 con datos, sin perderlos', async () => {
    // Una tablet con la versión anterior de la app: esquema v1 y un snapshot cargado.
    const motor = await motorMigrado(1);
    const snapshot: SnapshotDto = {
      generadoEn: '2026-11-30T16:00:00.000Z',
      ultimoFolio: 100,
      trailers: [
        {
          id: 'tr-1',
          viaje: 'HORTI-01',
          placa: 'ABC-123',
          numero: 'T-46',
          invernadero: 'Invernadero',
          chofer: 'Juan',
          anden: '12',
          costoAnden: 1500,
          flete: 0,
          descarga: 0,
          comisionPorcentaje: 10,
          fechaLlegada: '2026-11-30T14:00:00.000Z',
          fechaCierre: null,
          estado: 'ACTIVO',
          manifiesto: [
            {
              id: 'li-1',
              producto: 'Morrón',
              color: 'Rojo',
              tamano: 'XL',
              cajas: 10,
              vendidas: 0,
              disponibles: 10,
            },
          ],
          totales: { cajas: 10, vendidas: 0, disponibles: 10 },
        },
      ],
      tickets: [],
    };
    for (const s of sentenciasDeSnapshot(snapshot, new Date('2026-11-30T16:00:05.000Z'))) {
      motor.db.run(s.sql, s.valores);
    }

    TestBed.configureTestingModule({
      providers: [{ provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) }],
    });
    const base = TestBed.inject(BaseLocalService);
    await base.abrir();

    expect(base.versionEsquema()).toBe(2);
    expect(await base.consultar('SELECT id FROM trailers')).toEqual([{ id: 'tr-1' }]);
    expect(await base.consultar('SELECT id FROM manifiesto_detalle')).toEqual([{ id: 'li-1' }]);
    expect(await base.consultar('SELECT clave FROM meta')).toHaveLength(3);
    expect(await base.consultar('SELECT * FROM cola')).toEqual([]);
  });

  it('una tablet nueva queda en la versión 2', async () => {
    const motor = await nuevoMotor();
    TestBed.configureTestingModule({
      providers: [{ provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) }],
    });
    const base = TestBed.inject(BaseLocalService);
    await base.abrir();
    expect(base.versionEsquema()).toBe(2);
  });
});
