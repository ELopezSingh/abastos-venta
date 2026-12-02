import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { MODO_BASE_LOCAL } from '../captura';
import { relojInterceptor } from './reloj.interceptor';
import { RelojService } from './reloj.service';

const AHORA_TABLET = new Date('2026-12-02T18:00:00.000Z');
/** Dos horas después de AHORA_TABLET: la tablet va atrasada. */
const DATE_SERVIDOR = 'Wed, 02 Dec 2026 20:00:00 GMT';
const DOS_HORAS = 2 * 60 * 60_000;

describe('relojInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let reloj: RelojService;

  function configurar(baseLocal: boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([relojInterceptor])),
        provideHttpClientTesting(),
        { provide: MODO_BASE_LOCAL, useValue: baseLocal },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    reloj = TestBed.inject(RelojService);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA_TABLET);
  });

  afterEach(() => {
    backend.verify();
    vi.useRealTimers();
  });

  it('mide el desfase con el header Date de una respuesta del API', async () => {
    configurar(true);
    const r = firstValueFrom(http.get('/api/trailers'));
    backend.expectOne('/api/trailers').flush([], { headers: { Date: DATE_SERVIDOR } });
    await r;
    expect(reloj.desfase()).toBe(DOS_HORAS);
    expect(reloj.nivel()).toBe('grave');
  });

  it('también con una respuesta de error', async () => {
    configurar(true);
    const r = firstValueFrom(http.post('https://ejemplo.app/api/sync', {})).catch(() => null);
    backend
      .expectOne('https://ejemplo.app/api/sync')
      .flush(
        { mensaje: 'x' },
        { status: 503, statusText: 'Error', headers: { Date: DATE_SERVIDOR } },
      );
    await r;
    expect(reloj.desfase()).toBe(DOS_HORAS);
  });

  it('sin header Date no cambia nada', async () => {
    configurar(true);
    const r = firstValueFrom(http.get('/api/trailers'));
    backend.expectOne('/api/trailers').flush([]);
    await r;
    expect(reloj.desfase()).toBeNull();
  });

  it('en la web no mide', async () => {
    configurar(false);
    const r = firstValueFrom(http.get('/api/trailers'));
    backend.expectOne('/api/trailers').flush([], { headers: { Date: DATE_SERVIDOR } });
    await r;
    expect(reloj.desfase()).toBeNull();
  });

  it('una medida nueva reemplaza la anterior (se corrigió la hora)', async () => {
    configurar(true);
    for (const fecha of [DATE_SERVIDOR, 'Wed, 02 Dec 2026 18:00:30 GMT']) {
      const r = firstValueFrom(http.get('/api/trailers'));
      backend.expectOne('/api/trailers').flush([], { headers: { Date: fecha } });
      await r;
    }
    expect(reloj.desfase()).toBe(30_000);
    expect(reloj.nivel()).toBe('bien');
  });
});
