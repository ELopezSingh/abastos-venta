import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { EstadoOperacion, Operacion } from '@abastos/shared';
import { motorMigrado } from '../../../testing/sqlite-de-prueba';
import { AuthService } from '../auth/auth.service';
import { ABRIR_SQLITE, BaseLocalService } from './base-local.service';
import { contarCola, encolar } from './escrituras/cola';
import { leerUltimoEnvio } from './escrituras/envio';
import { SincronizacionService } from './sincronizacion.service';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cancelar = (n: number): Operacion => ({
  id: id(n),
  tipo: 'ticket.cancelar',
  creadaEn: '2026-12-02T11:15:00-06:00',
  datos: { ticketId: id(1000 + n) },
});

type Enviada = { id: string };

describe('SincronizacionService', () => {
  let sync: SincronizacionService;
  let base: BaseLocalService;
  let http: HttpTestingController;
  let auth: {
    autenticado: ReturnType<typeof signal<boolean>>;
    sesionVencida: ReturnType<typeof signal<boolean>>;
  };

  beforeEach(async () => {
    const motor = await motorMigrado();
    auth = { autenticado: signal(true), sesionVencida: signal(false) };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) },
        { provide: AuthService, useValue: auth },
      ],
    });
    sync = TestBed.inject(SincronizacionService);
    base = TestBed.inject(BaseLocalService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function encolarDel(desde: number, hasta: number) {
    await base.transaccion(async (tx) => {
      for (let n = desde; n <= hasta; n++) await encolar(tx, cancelar(n));
    });
  }

  /** Espera a que el servicio haga el POST (antes lee la base). */
  const peticion = () => vi.waitFor(() => http.expectOne('/api/sync'));

  const enviadas = (req: TestRequest) =>
    (req.request.body as { operaciones: Enviada[] }).operaciones;

  function responder(req: TestRequest, estado: EstadoOperacion = 'APLICADA', motivo?: string) {
    req.flush({
      resultados: enviadas(req).map((o) => ({ id: o.id, estado, motivo: motivo ?? null })),
      horaServidor: '2026-12-02T17:00:00.000Z',
    });
  }

  const cuenta = () => base.leer(contarCola);

  it('sube en lotes de 100, en orden, y vacía la cola', async () => {
    await encolarDel(1, 150);
    const subida = sync.subir();

    const primero = await peticion();
    expect(enviadas(primero)).toHaveLength(100);
    expect(enviadas(primero)[0]).toEqual(cancelar(1));
    expect(sync.estado()).toBe('subiendo');
    responder(primero);

    const segundo = await peticion();
    expect(enviadas(segundo).map((o) => o.id)).toEqual(
      Array.from({ length: 50 }, (_, i) => id(101 + i)),
    );
    responder(segundo, 'YA_APLICADA');
    await subida;

    expect(await cuenta()).toEqual({ pendientes: 0, rechazadas: 0 });
    expect(sync.estado()).toBe('inactivo');
    expect(sync.ultimoEnvio()).not.toBeNull();
    expect(await base.leer(leerUltimoEnvio)).toBe(sync.ultimoEnvio());
  });

  it('una rechazada se queda con su motivo y no se vuelve a mandar', async () => {
    await encolarDel(1, 1);
    const subida = sync.subir();
    responder(await peticion(), 'RECHAZADA', 'Solo quedan 3 cajas');
    await subida;

    expect(await cuenta()).toEqual({ pendientes: 0, rechazadas: 1 });
    expect(sync.estado()).toBe('inactivo');
    await sync.subir(); // nada pendiente: no hace ninguna petición
  });

  it('sin señal deja la cola intacta', async () => {
    await encolarDel(1, 2);
    const subida = sync.subir();
    (await peticion()).error(new ProgressEvent('error'));
    await subida;

    expect(sync.estado()).toBe('sin-senal');
    expect(await cuenta()).toEqual({ pendientes: 2, rechazadas: 0 });
  });

  it('un 401 pausa la subida sin tocar la cola', async () => {
    await encolarDel(1, 1);
    const subida = sync.subir();
    (await peticion()).flush(
      { mensaje: 'Tu sesión expiró, vuelve a entrar' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await subida;

    expect(sync.estado()).toBe('sesion-vencida');
    expect(await cuenta()).toEqual({ pendientes: 1, rechazadas: 0 });
  });

  it('con la sesión vencida no manda nada', async () => {
    auth.sesionVencida.set(true);
    await encolarDel(1, 1);
    await sync.subir({ contacto: true });
    expect(sync.estado()).toBe('sesion-vencida');
  });

  it('sin sesión no manda nada', async () => {
    auth.autenticado.set(false);
    await encolarDel(1, 1);
    await sync.subir({ contacto: true });
    expect(sync.estado()).toBe('inactivo');
  });

  it('un error del servidor queda con su mensaje y la cola intacta', async () => {
    await encolarDel(1, 1);
    const subida = sync.subir();
    (await peticion()).flush(
      { mensaje: 'Algo falló en el servidor' },
      { status: 500, statusText: 'Error' },
    );
    await subida;

    expect(sync.estado()).toBe('error');
    expect(sync.error()).toBe('Algo falló en el servidor');
    expect(await cuenta()).toEqual({ pendientes: 1, rechazadas: 0 });
  });

  it('si la respuesta no cuadra con el lote, no toca la cola', async () => {
    await encolarDel(1, 2);
    const subida = sync.subir();
    (await peticion()).flush({ resultados: [], horaServidor: '2026-12-02T17:00:00.000Z' });
    await subida;

    expect(sync.estado()).toBe('error');
    expect(sync.error()).toContain('0 resultados para 2 operaciones');
    expect(await cuenta()).toEqual({ pendientes: 2, rechazadas: 0 });
  });

  it('con contacto manda un lote vacío aunque no haya nada que subir', async () => {
    const subida = sync.subir({ contacto: true });
    const req = await peticion();
    expect(enviadas(req)).toEqual([]);
    responder(req);
    await subida;
    expect(sync.ultimoEnvio()).not.toBeNull();
  });

  it('si el contacto no llegó, se manda en el siguiente intento', async () => {
    const fallida = sync.subir({ contacto: true });
    (await peticion()).error(new ProgressEvent('error'));
    await fallida;

    const subida = sync.subir();
    responder(await peticion());
    await subida;
    expect(sync.estado()).toBe('inactivo');
  });

  it('sin contacto y sin pendientes no manda nada', async () => {
    await sync.subir();
    expect(sync.ultimoEnvio()).toBeNull();
  });

  it('una subida a la vez; lo guardado mientras tanto sale en otra vuelta', async () => {
    await encolarDel(1, 1);
    const primera = sync.subir();
    const req1 = await peticion();

    // Se vende mientras se sube: la base no está ocupada por la subida.
    await encolarDel(2, 2);
    const segunda = sync.subir();
    expect(segunda).toBe(primera);

    responder(req1);
    const req2 = await peticion();
    expect(enviadas(req2).map((o) => o.id)).toEqual([id(2)]);
    responder(req2);
    await segunda;

    expect(await cuenta()).toEqual({ pendientes: 0, rechazadas: 0 });
  });
});
