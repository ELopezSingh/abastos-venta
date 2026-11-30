import { ErrorDeRegla, type SnapshotDto, type TrailerDto } from '@abastos/shared';
import { motorMigrado, type MotorSqlJs } from '../../../../testing/sqlite-de-prueba';
import type { Transaccion } from '../base-local.service';
import {
  aTicketDtos,
  aTrailerDtos,
  consultasTrailers,
  consultasValesDelDia,
} from '../lecturas/lecturas-sql';
import { sentenciasDeSnapshot } from '../snapshot-local';
import { aplicarOperacionLocal, type OperacionLocal } from './aplicar-local';

const activo: TrailerDto = {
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
};
const cerrado: TrailerDto = {
  ...activo,
  id: 'tr-2',
  numero: 'T-40',
  estado: 'CERRADO',
  fechaCierre: '2026-11-30T15:00:00.000Z',
  manifiesto: [{ ...activo.manifiesto[0], id: 'li-2' }],
};
const snapshot: SnapshotDto = {
  generadoEn: '2026-11-30T16:00:00.000Z',
  ultimoFolio: 100,
  trailers: [activo, cerrado],
  tickets: [],
};

// Hora de la tablet con zona; se guarda en UTC.
const HORA = '2026-11-30T11:15:00-06:00';
const HORA_UTC = '2026-11-30T17:15:00.000Z';

const venta = (
  id: string,
  folio: number,
  lineas: { linea: string; cajas: number; precio?: number }[],
): OperacionLocal => ({
  id: `op-${id}`,
  tipo: 'ticket.crear',
  creadaEn: HORA,
  datos: {
    id,
    folio,
    clienteNombre: 'Don Pepe',
    lineas: lineas.map((l, i) => ({
      id: `${id}-d${i}`,
      manifiestoDetalleId: l.linea,
      cajas: l.cajas,
      precioCaja: l.precio ?? 333.33,
    })),
  },
});

let motor: MotorSqlJs;
let tx: Transaccion;

beforeEach(async () => {
  motor = await motorMigrado();
  tx = motor.comoTransaccion();
  for (const s of sentenciasDeSnapshot(snapshot, new Date('2026-11-30T16:00:05.000Z'))) {
    await tx.ejecutar(s.sql, s.valores);
  }
});

const aplicar = (op: OperacionLocal) => aplicarOperacionLocal(tx, op);

async function activos(): Promise<TrailerDto[]> {
  const c = consultasTrailers('ACTIVO');
  return aTrailerDtos(
    await tx.consultar(c.trailers.sql, c.trailers.valores),
    await tx.consultar(c.lineas.sql, c.lineas.valores),
  );
}

async function valesDelDia(fecha = '2026-11-30') {
  const c = consultasValesDelDia(fecha);
  return aTicketDtos(
    await tx.consultar(c.tickets.sql, c.tickets.valores),
    await tx.consultar(c.detalles.sql, c.detalles.valores),
  );
}

/** Que lance un ErrorDeRegla con ese tipo y un mensaje que contenga `texto`. */
async function rechaza(promesa: Promise<unknown>, tipo: string, texto: string) {
  const error = await promesa.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ErrorDeRegla);
  expect((error as ErrorDeRegla).tipo).toBe(tipo);
  expect((error as ErrorDeRegla).message).toContain(texto);
}

describe('ticket.crear', () => {
  it('guarda el vale con su folio, la hora de la tablet en UTC y los importes', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 3 }]));

    const [vale] = await valesDelDia();
    expect(vale).toMatchObject({
      id: 'tk-1',
      folio: 101,
      fecha: HORA_UTC,
      clienteNombre: 'Don Pepe',
      estado: 'VIGENTE',
      total: 999.99,
      totalCajas: 3,
    });
    // El detalle copia los datos del trailer y de la línea.
    expect(vale.lineas[0]).toMatchObject({
      id: 'tk-1-d0',
      trailer: { id: 'tr-1', numero: 'T-46', anden: '12' },
      producto: 'Morrón',
      color: 'Rojo',
      tamano: 'XL',
      precioCaja: 333.33,
      subtotal: 999.99,
    });
  });

  it('baja las existencias del trailer', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 3 }]));
    expect((await activos())[0].totales).toEqual({ cajas: 10, vendidas: 3, disponibles: 7 });
  });

  it('no deja vender más de lo que queda, contando lo ya vendido', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 3 }]));
    await rechaza(
      aplicar(venta('tk-2', 102, [{ linea: 'li-1', cajas: 8 }])),
      'CONFLICTO',
      'Solo quedan 7 cajas',
    );
    expect(await valesDelDia()).toHaveLength(1);
  });

  it('suma las cajas si la misma línea viene dos veces', async () => {
    await rechaza(
      aplicar(
        venta('tk-1', 101, [
          { linea: 'li-1', cajas: 6 },
          { linea: 'li-1', cajas: 5 },
        ]),
      ),
      'CONFLICTO',
      'se pidieron 11',
    );
  });

  it('no deja vender de un trailer cerrado', async () => {
    await rechaza(
      aplicar(venta('tk-1', 101, [{ linea: 'li-2', cajas: 1 }])),
      'CONFLICTO',
      'está cerrado',
    );
  });

  it('rechaza una línea que no existe en la tablet', async () => {
    await rechaza(
      aplicar(venta('tk-1', 101, [{ linea: 'no-existe', cajas: 1 }])),
      'NO_ENCONTRADO',
      'ya no existe',
    );
  });

  it('no repite el folio ni el vale', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 1 }]));
    await rechaza(
      aplicar(venta('tk-2', 101, [{ linea: 'li-1', cajas: 1 }])),
      'CONFLICTO',
      'El folio 00101 ya lo tiene otro ticket',
    );
    await rechaza(
      aplicar(venta('tk-1', 102, [{ linea: 'li-1', cajas: 1 }])),
      'CONFLICTO',
      'ya está registrado',
    );
  });
});

describe('ticket.cancelar', () => {
  const cancelar = (ticketId: string): OperacionLocal => ({
    id: `op-cancelar-${ticketId}`,
    tipo: 'ticket.cancelar',
    creadaEn: HORA,
    datos: { ticketId },
  });

  it('cancela el vale y devuelve las cajas al trailer', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 3 }]));
    await aplicar(cancelar('tk-1'));

    expect((await valesDelDia())[0].estado).toBe('CANCELADO');
    expect((await activos())[0].totales.disponibles).toBe(10);
  });

  it('las cajas de un vale cancelado se pueden volver a vender', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 3 }]));
    await aplicar(cancelar('tk-1'));
    await aplicar(venta('tk-2', 102, [{ linea: 'li-1', cajas: 10 }]));
    expect((await activos())[0].totales.disponibles).toBe(0);
  });

  it('no cancela dos veces ni un vale que no existe', async () => {
    await aplicar(venta('tk-1', 101, [{ linea: 'li-1', cajas: 3 }]));
    await aplicar(cancelar('tk-1'));
    await rechaza(aplicar(cancelar('tk-1')), 'CONFLICTO', 'ya estaba cancelado');
    await rechaza(aplicar(cancelar('no-existe')), 'NO_ENCONTRADO', 'No existe ese ticket');
  });
});

describe('trailer.crear', () => {
  const alta = (id: string, extra: Record<string, unknown> = {}): OperacionLocal => ({
    id: `op-${id}`,
    tipo: 'trailer.crear',
    creadaEn: HORA,
    datos: {
      id,
      viaje: 'HORTI-02',
      placa: 'XYZ-987',
      numero: 'T-50',
      invernadero: 'Otro',
      chofer: 'Pedro',
      anden: '3',
      costoAnden: 350.5,
      manifiesto: [
        { id: `${id}-l1`, producto: 'Morrón', color: 'Amarillo', tamano: 'XL', cajas: 20 },
        { id: `${id}-l2`, producto: 'Morrón', color: 'Verde', tamano: 'LG', cajas: 5 },
      ],
      ...extra,
    },
  });

  it('lo da de alta activo, con los valores por defecto y la hora de llegada de la tablet', async () => {
    await aplicar(alta('tr-3'));
    const nuevo = (await activos()).find((t) => t.id === 'tr-3')!;

    expect(nuevo).toMatchObject({
      numero: 'T-50',
      costoAnden: 350.5,
      flete: 0,
      descarga: 0,
      comisionPorcentaje: 10,
      fechaLlegada: HORA_UTC,
      fechaCierre: null,
      estado: 'ACTIVO',
      totales: { cajas: 25, vendidas: 0, disponibles: 25 },
    });
    expect(nuevo.manifiesto.map((l) => [l.id, l.color, l.tamano])).toEqual([
      ['tr-3-l1', 'Amarillo', 'XL'],
      ['tr-3-l2', 'Verde', 'LG'],
    ]);
  });

  it('respeta flete, descarga y comisión cuando vienen', async () => {
    await aplicar(alta('tr-3', { flete: 1200, descarga: 80.25, comisionPorcentaje: 12.5 }));
    const nuevo = (await activos()).find((t) => t.id === 'tr-3')!;
    expect(nuevo).toMatchObject({ flete: 1200, descarga: 80.25, comisionPorcentaje: 12.5 });
  });

  it('no lo registra dos veces', async () => {
    await aplicar(alta('tr-3'));
    await rechaza(aplicar(alta('tr-3')), 'CONFLICTO', 'Ese trailer ya está registrado');
  });
});

describe('trailer.cambiarEstado', () => {
  const estado = (trailerId: string, e: 'ACTIVO' | 'CERRADO'): OperacionLocal => ({
    id: `op-${trailerId}-${e}`,
    tipo: 'trailer.cambiarEstado',
    creadaEn: HORA,
    datos: { trailerId, estado: e },
  });

  it('al cerrar guarda la hora de la tablet; al reabrir la borra', async () => {
    await aplicar(estado('tr-1', 'CERRADO'));
    const [fila] = await tx.consultar<{ estado: string; fecha_cierre: string | null }>(
      "SELECT estado, fecha_cierre FROM trailers WHERE id = 'tr-1'",
    );
    expect(fila).toEqual({ estado: 'CERRADO', fecha_cierre: HORA_UTC });
    expect(await activos()).toEqual([]);

    await aplicar(estado('tr-2', 'ACTIVO'));
    expect((await activos()).map((t) => [t.id, t.fechaCierre])).toEqual([['tr-2', null]]);
  });

  it('rechaza un trailer que no está en la tablet', async () => {
    await rechaza(
      aplicar(estado('no-existe', 'CERRADO')),
      'NO_ENCONTRADO',
      'No existe ese trailer',
    );
  });
});
