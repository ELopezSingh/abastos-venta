import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { SnapshotDto } from '@abastos/shared';
import { nuevoMotor } from '../../../testing/sqlite-de-prueba';
import { ABRIR_SQLITE, BaseLocalService } from './base-local.service';
import { CargaInicialService } from './carga-inicial.service';
import { guardarSnapshot } from './snapshot-local';

const snapshot: SnapshotDto = {
  generadoEn: '2026-11-30T16:00:00.000Z',
  ultimoFolio: 100,
  trailers: [],
  tickets: [],
};

describe('CargaInicialService', () => {
  let carga: CargaInicialService;
  let base: BaseLocalService;
  let http: HttpTestingController;

  beforeEach(async () => {
    const motor = await nuevoMotor();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) },
      ],
    });
    carga = TestBed.inject(CargaInicialService);
    base = TestBed.inject(BaseLocalService);
    http = TestBed.inject(HttpTestingController);
    await guardarSnapshot(base, snapshot, new Date('2026-11-30T16:00:05.000Z'));
  });

  afterEach(() => http.verify());

  it('no vuelve a cargar si hay operaciones sin subir, ni pide el snapshot', async () => {
    await base.ejecutar(
      `INSERT INTO cola (id, tipo, creada_en, datos)
       VALUES ('op-1', 'ticket.cancelar', '2026-11-30T17:00:00.000Z', '{}')`,
    );

    await expect(carga.cargar()).rejects.toThrow(/1 operaciones sin subir/);
    expect(carga.error()).toContain('1 operaciones sin subir');
    http.expectNone('/api/sync/snapshot');
  });

  it('con la cola vacía sí vuelve a cargar', async () => {
    const promesa = carga.cargar();
    // Espera a que revise la cola y pida el snapshot.
    let peticion = http.match('/api/sync/snapshot')[0];
    for (let i = 0; i < 20 && !peticion; i++) {
      await new Promise((r) => setTimeout(r, 0));
      peticion = http.match('/api/sync/snapshot')[0];
    }
    peticion!.flush({ ...snapshot, ultimoFolio: 200 });
    await promesa;

    const [folio] = await base.consultar<{ valor: string }>(
      "SELECT valor FROM meta WHERE clave = 'ultimo_folio_servidor'",
    );
    expect(folio.valor).toBe('200');
    expect(carga.error()).toBeNull();
  });
});
