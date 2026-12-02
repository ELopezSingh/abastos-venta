import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { EstadoOperacion, Operacion } from '@abastos/shared';
import { motorMigrado } from '../../../testing/sqlite-de-prueba';
import { AuthService } from '../auth/auth.service';
import { ABRIR_SQLITE, BaseLocalService } from './base-local.service';
import { contarCola, encolar } from './escrituras/cola';
import { leerUltimoEnvio } from './escrituras/envio';
import { SincronizacionService } from './sincronizacion.service';
import { ApplicationRef, signal } from '@angular/core';
import { RelojService } from './reloj.service';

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

  /** Espera a que el servicio haga el POST (antes corren los efectos y lee la base). */
  const peticion = () =>
    vi.waitFor(() => {
      TestBed.inject(ApplicationRef).tick();
      return http.expectOne('/api/sync');
    });

  /** Deja correr efectos y consultas sin que llegue a pasar el tiempo de un reintento. */
  async function dejarCorrer() {
    for (let i = 0; i < 5; i++) {
      TestBed.inject(ApplicationRef).tick();
      await Promise.resolve();
      await new Promise((r) => queueMicrotask(() => r(undefined)));
    }
  }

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

  it('mide el reloj con la hora del servidor de la respuesta', async () => {
    await encolarDel(1, 1);
    const subida = sync.subir();
    const req = await peticion();
    req.flush({
      resultados: [{ id: id(1), estado: 'APLICADA', motivo: null }],
      horaServidor: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    await subida;
    const reloj = TestBed.inject(RelojService);
    expect(reloj.nivel()).toBe('aviso');
    expect(reloj.desfase()).toBeGreaterThan(9 * 60_000);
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

  describe('envío automático', () => {
    let visibilidad: DocumentVisibilityState;

    beforeEach(() => {
      visibilidad = 'visible';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibilidad,
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      delete (document as { visibilityState?: unknown }).visibilityState;
    });

    function cambiarVisibilidad(nueva: DocumentVisibilityState) {
      visibilidad = nueva;
      document.dispatchEvent(new Event('visibilitychange'));
    }

    it('al arrancar con sesión avisa al servidor con un lote vacío', async () => {
      sync.iniciar();
      const req = await peticion();
      expect(enviadas(req)).toEqual([]);
      responder(req);
    });

    it('lo que se guarda se sube solo', async () => {
      sync.iniciar();
      responder(await peticion()); // contacto al arrancar

      await encolarDel(1, 1);
      const req = await peticion();
      expect(enviadas(req).map((o) => o.id)).toEqual([id(1)]);
      responder(req);
      await vi.waitFor(async () =>
        expect(await cuenta()).toEqual({ pendientes: 0, rechazadas: 0 }),
      );
    });

    it('sin señal reintenta con espera creciente y reinicia al salir bien', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      sync.iniciar();
      (await peticion()).error(new ProgressEvent('error'));

      await vi.advanceTimersByTimeAsync(4_000);
      http.expectNone('/api/sync');
      await vi.advanceTimersByTimeAsync(1_000);
      (await peticion()).error(new ProgressEvent('error')); // a los 5 s

      await vi.advanceTimersByTimeAsync(14_000);
      http.expectNone('/api/sync');
      await vi.advanceTimersByTimeAsync(1_000);
      responder(await peticion()); // a los 15 s; el contacto pendiente va aquí
      await dejarCorrer();
      expect(sync.estado()).toBe('inactivo');

      // Salió bien: la siguiente falla vuelve a esperar 5 s.
      await encolarDel(1, 1);
      (await peticion()).error(new ProgressEvent('error'));
      await vi.advanceTimersByTimeAsync(5_000);
      responder(await peticion());
    });

    it('en segundo plano no reintenta; al regresar manda contacto', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      sync.iniciar();
      (await peticion()).error(new ProgressEvent('error'));

      cambiarVisibilidad('hidden');
      await vi.advanceTimersByTimeAsync(600_000);
      http.expectNone('/api/sync');

      cambiarVisibilidad('visible');
      const req = await peticion();
      expect(enviadas(req)).toEqual([]);
      responder(req);
    });

    it('al recuperar la señal sube sin esperar el reintento', async () => {
      await encolarDel(1, 1);
      sync.iniciar();
      (await peticion()).error(new ProgressEvent('error'));
      await dejarCorrer();
      expect(sync.estado()).toBe('sin-senal');

      window.dispatchEvent(new Event('online'));
      const req = await peticion();
      expect(enviadas(req).map((o) => o.id)).toEqual([id(1)]);
      responder(req);
    });

    it('con la sesión vencida espera; al volver a entrar sube', async () => {
      auth.sesionVencida.set(true);
      await encolarDel(1, 1);
      sync.iniciar();
      await dejarCorrer();
      http.expectNone('/api/sync');
      expect(sync.estado()).toBe('sesion-vencida');

      auth.sesionVencida.set(false);
      const req = await peticion();
      expect(enviadas(req).map((o) => o.id)).toEqual([id(1)]);
      responder(req);
    });
  });
});
