import { TestBed } from '@angular/core/testing';
import { ErrorDeRegla, operacionSchema, type SnapshotDto, type TrailerDto } from '@abastos/shared';
import { nuevoMotor } from '../../../../testing/sqlite-de-prueba';
import { AvisoParaUsuario } from '../../errores';
import { ABRIR_SQLITE, BaseLocalService } from '../base-local.service';
import { MENSAJE_SIN_DATOS } from '../lecturas/lecturas-locales.service';
import { guardarSnapshot } from '../snapshot-local';
import { contarCola, operacionDeFila, type FilaCola } from './cola';
import { EscrituraLocalService } from './escritura-local.service';

const trailer: TrailerDto = {
  id: '9b2f6a4e-0c1d-4e5f-8a7b-1c2d3e4f5a6b',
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
      id: '3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a',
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
const LINEA = trailer.manifiesto[0].id;

const snapshot: SnapshotDto = {
  generadoEn: '2026-11-30T16:00:00.000Z',
  ultimoFolio: 100,
  trailers: [trailer],
  tickets: [],
};

let servicio: EscrituraLocalService;
let base: BaseLocalService;

async function configurar(conCarga = true) {
  const motor = await nuevoMotor();
  TestBed.configureTestingModule({
    providers: [{ provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) }],
  });
  servicio = TestBed.inject(EscrituraLocalService);
  base = TestBed.inject(BaseLocalService);
  if (conCarga) await guardarSnapshot(base, snapshot, new Date('2026-11-30T16:00:05.000Z'));
}

const vender = (cajas: number, clienteNombre = 'Don Pepe') =>
  servicio.crearTicket({
    clienteNombre,
    lineas: [{ manifiestoDetalleId: LINEA, cajas, precioCaja: 333.33 }],
  });

const cola = () => base.consultar<FilaCola>('SELECT * FROM cola ORDER BY seq');

describe('EscrituraLocalService', () => {
  beforeEach(() => configurar());

  it('vende con el siguiente folio del servidor y devuelve el vale', async () => {
    const vale = await vender(3);
    expect(vale).toMatchObject({
      folio: 101,
      clienteNombre: 'Don Pepe',
      estado: 'VIGENTE',
      total: 999.99,
      totalCajas: 3,
    });
    expect(vale.lineas[0]).toMatchObject({
      manifiestoDetalleId: LINEA,
      trailer: { numero: 'T-46' },
    });
  });

  it('los folios siguen el mayor entre la tablet y el servidor', async () => {
    expect((await vender(1)).folio).toBe(101);
    expect((await vender(1)).folio).toBe(102);
  });

  it('encola cada operación en orden, válida para el servidor', async () => {
    const vale = await vender(3);
    await servicio.cancelarTicket(vale.id);

    const filas = await cola();
    expect(filas.map((f) => [f.tipo, f.estado])).toEqual([
      ['ticket.crear', 'PENDIENTE'],
      ['ticket.cancelar', 'PENDIENTE'],
    ]);
    for (const f of filas) {
      // Lo que se mandará a POST /api/sync pasa el mismo esquema que usa el servidor.
      expect(operacionSchema.safeParse(operacionDeFila(f)).success).toBe(true);
    }
    const crear = operacionDeFila(filas[0]).datos as { id: string; folio: number };
    expect(crear).toMatchObject({ id: vale.id, folio: 101 });
  });

  it('recorta los textos como el servidor', async () => {
    const vale = await vender(1, '  Lupita  ');
    expect(vale.clienteNombre).toBe('Lupita');
  });

  it('si una regla no se cumple no guarda nada, ni en la cola', async () => {
    await expect(vender(11)).rejects.toBeInstanceOf(ErrorDeRegla);
    expect(await base.consultar('SELECT id FROM tickets')).toEqual([]);
    expect(await cola()).toEqual([]);
  });

  it('cancela y devuelve el vale cancelado', async () => {
    const vale = await vender(3);
    expect((await servicio.cancelarTicket(vale.id)).estado).toBe('CANCELADO');
  });

  it('registra un trailer y lo devuelve con sus existencias', async () => {
    const nuevo = await servicio.crearTrailer({
      viaje: 'HORTI-02',
      placa: 'XYZ-987',
      numero: 'T-50',
      invernadero: 'Otro',
      chofer: 'Pedro',
      anden: '3',
      costoAnden: 350,
      manifiesto: [{ producto: 'Morrón', color: 'Verde', tamano: 'LG', cajas: 5 }],
    });
    expect(nuevo).toMatchObject({
      numero: 'T-50',
      estado: 'ACTIVO',
      comisionPorcentaje: 10,
      totales: { cajas: 5, vendidas: 0, disponibles: 5 },
    });
    expect((await cola()).map((f) => f.tipo)).toEqual(['trailer.crear']);
  });

  it('cierra y reabre un trailer', async () => {
    const cerrado = await servicio.cambiarEstadoTrailer(trailer.id, 'CERRADO');
    expect(cerrado.estado).toBe('CERRADO');
    expect(cerrado.fechaCierre).not.toBeNull();
    const reabierto = await servicio.cambiarEstadoTrailer(trailer.id, 'ACTIVO');
    expect(reabierto).toMatchObject({ estado: 'ACTIVO', fechaCierre: null });
    expect(await base.leer(contarCola)).toEqual({ pendientes: 2, rechazadas: 0 });
  });

  it('cada cambio guardado sube la versión de la base (las pantallas se recargan)', async () => {
    const antes = base.version();
    await vender(1);
    expect(base.version()).toBe(antes + 1);
  });
});

describe('EscrituraLocalService sin la carga inicial', () => {
  beforeEach(() => configurar(false));

  it('no deja capturar: avisa que faltan los datos del servidor', async () => {
    const error = await servicio
      .crearTrailer({
        viaje: 'HORTI-02',
        placa: 'XYZ-987',
        numero: 'T-50',
        invernadero: 'Otro',
        chofer: 'Pedro',
        anden: '3',
        costoAnden: 350,
        manifiesto: [{ producto: 'Morrón', color: 'Verde', tamano: 'LG', cajas: 5 }],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AvisoParaUsuario);
    expect((error as Error).message).toBe(MENSAJE_SIN_DATOS);
    expect(await base.consultar('SELECT id FROM trailers')).toEqual([]);
    expect(await cola()).toEqual([]);
  });
});
