import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef, Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  hoyCdmx,
  sumarDias,
  type SnapshotDto,
  type TicketDto,
  type TrailerDto,
} from '@abastos/shared';
import initSqlJs, { type Database } from 'sql.js';
import { ABRIR_SQLITE, BaseLocalService } from '../base-local.service';
import type { MotorSqlite, ValorSql } from '../motor-sqlite';
import { guardarSnapshot } from '../snapshot-local';
import { mensajeDeError } from '../../errores';
import type { Lectura } from '../../lectura';
import {
  LecturasLocalesService,
  MENSAJE_SIN_DATOS,
  fuenteDelDia,
  liquidacionEsLocal,
} from './lecturas-locales.service';

// Se busca desde la carpeta donde corren las pruebas (frontend/), como lo haría Node.
const rutaWasm = createRequire(`${process.cwd()}/`).resolve('sql.js/dist/sql-wasm.wasm');
const wasm = new Uint8Array(readFileSync(rutaWasm)).buffer;

/** SQLite de verdad (sql.js en memoria), para probar las consultas completas. */
class MotorSqlJs implements MotorSqlite {
  constructor(private readonly db: Database) {}
  async ejecutarScript(sql: string): Promise<void> {
    this.db.exec(sql);
  }
  async ejecutar(sql: string, valores: readonly ValorSql[]): Promise<number> {
    this.db.run(sql, [...valores]);
    return this.db.getRowsModified();
  }
  async consultar<T>(sql: string, valores: readonly ValorSql[]): Promise<T[]> {
    const st = this.db.prepare(sql);
    st.bind([...valores]);
    const filas: T[] = [];
    while (st.step()) filas.push(st.getAsObject() as T);
    st.free();
    return filas;
  }
  async iniciarTransaccion(): Promise<void> {
    this.db.exec('BEGIN');
  }
  async confirmarTransaccion(): Promise<void> {
    this.db.exec('COMMIT');
  }
  async revertirTransaccion(): Promise<void> {
    this.db.exec('ROLLBACK');
  }
  async guardar(): Promise<void> {}
}

/** TestBed con SQLite en memoria (vacía, ya migrada al abrir) y HTTP de prueba. */
async function configurar() {
  const SQL = await initSqlJs({ wasmBinary: wasm });
  const motor = new MotorSqlJs(new SQL.Database());
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) },
    ],
  });
  return {
    servicio: TestBed.inject(LecturasLocalesService),
    http: TestBed.inject(HttpTestingController),
  };
}

/** Crea la lectura como lo haría un componente (en un contexto de inyección). */
const crear = <T>(fn: () => Lectura<T>) => runInInjectionContext(TestBed.inject(Injector), fn);

/** Espera a que la lectura termine de cargar (con datos o con error). */
async function esperar<T>(l: Lectura<T>): Promise<void> {
  for (let i = 0; i < 50; i++) {
    TestBed.inject(ApplicationRef).tick();
    await new Promise((r) => setTimeout(r, 0));
    if (!l.isLoading() && l.status() !== 'idle') return;
  }
  throw new Error('La lectura no terminó');
}

/** Espera a que la lectura haga esta petición al servidor y la devuelve para responderla. */
async function peticion(url: string) {
  const http = TestBed.inject(HttpTestingController);
  for (let i = 0; i < 50; i++) {
    TestBed.inject(ApplicationRef).tick();
    await new Promise((r) => setTimeout(r, 0));
    const [p] = http.match(url);
    if (p) return p;
  }
  throw new Error(`No se pidió ${url}`);
}

const conFecha = { headers: { Date: 'Thu, 26 Nov 2026 18:00:00 GMT' } };

describe('fuenteDelDia', () => {
  // Cargado el 26 a las 23:30 de la CDMX (27 a las 05:30 UTC): cuenta como día 26.
  const cargadoEn = '2026-11-27T05:30:00.000Z';
  const hoy = '2026-11-28';

  it('el día de la carga y los siguientes salen de la tablet; los anteriores, del servidor', () => {
    expect(fuenteDelDia('2026-11-25', cargadoEn, hoy)).toBe('servidor');
    expect(fuenteDelDia('2026-11-26', cargadoEn, hoy)).toBe('tablet');
    expect(fuenteDelDia('2026-11-28', cargadoEn, hoy)).toBe('tablet');
  });

  it('sin carga, hoy no tiene datos y los días anteriores se piden al servidor', () => {
    expect(fuenteDelDia(hoy, null, hoy)).toBe('sin-datos');
    expect(fuenteDelDia('2026-11-27', null, hoy)).toBe('servidor');
  });
});

describe('liquidacionEsLocal', () => {
  const cargadoEn = '2026-11-26T18:00:00.000Z';

  it('un trailer activo siempre es local', () => {
    expect(liquidacionEsLocal({ estado: 'ACTIVO', fecha_cierre: null }, null)).toBe(true);
  });

  it('uno cerrado solo si se cerró después de la carga', () => {
    const antes = { estado: 'CERRADO' as const, fecha_cierre: '2026-11-26T17:00:00.000Z' };
    const despues = { estado: 'CERRADO' as const, fecha_cierre: '2026-11-26T19:00:00.000Z' };
    expect(liquidacionEsLocal(antes, cargadoEn)).toBe(false);
    expect(liquidacionEsLocal(despues, cargadoEn)).toBe(true);
    expect(liquidacionEsLocal(despues, null)).toBe(false);
  });
});

describe('LecturasLocalesService', () => {
  // "Hoy" para la prueba: el snapshot se carga el 26 de noviembre a mediodía en la CDMX.
  const cargadoEn = new Date('2026-11-26T18:00:00.000Z');

  const trailer: TrailerDto = {
    id: 'tr-1',
    viaje: 'HORTI-01',
    placa: 'ABC-123',
    numero: 'T-46',
    invernadero: 'Invernadero',
    chofer: 'Juan',
    anden: '12',
    costoAnden: 1500.5,
    flete: 300,
    descarga: 250.25,
    comisionPorcentaje: 12.5,
    fechaLlegada: '2026-11-26T14:00:00.000Z',
    fechaCierre: null,
    estado: 'ACTIVO',
    manifiesto: [
      {
        id: 'li-1',
        producto: 'Morrón',
        color: 'Rojo',
        tamano: 'XL',
        cajas: 100,
        vendidas: 3,
        disponibles: 97,
      },
    ],
    totales: { cajas: 100, vendidas: 3, disponibles: 97 },
  };
  // Cerrado antes de la carga; vino en el snapshot porque vendió hoy.
  const cerrado: TrailerDto = {
    ...trailer,
    id: 'tr-2',
    numero: 'T-40',
    fechaLlegada: '2026-11-20T14:00:00.000Z',
    fechaCierre: '2026-11-26T17:00:00.000Z',
    estado: 'CERRADO',
    manifiesto: [{ ...trailer.manifiesto[0], id: 'li-2', vendidas: 1, disponibles: 99 }],
    totales: { cajas: 100, vendidas: 1, disponibles: 99 },
  };
  const vale: TicketDto = {
    id: 'tk-1',
    folio: 457,
    fecha: '2026-11-26T15:30:00.000Z',
    clienteNombre: 'Don Pepe',
    estado: 'VIGENTE',
    total: 999.99,
    totalCajas: 3,
    lineas: [
      {
        id: 'de-1',
        manifiestoDetalleId: 'li-1',
        trailer: { id: 'tr-1', numero: 'T-46', anden: '12' },
        producto: 'Morrón',
        color: 'Rojo',
        tamano: 'XL',
        cajas: 3,
        precioCaja: 333.33,
        subtotal: 999.99,
      },
    ],
  };
  const snapshot: SnapshotDto = {
    generadoEn: cargadoEn.toISOString(),
    ultimoFolio: 457,
    trailers: [trailer, cerrado],
    tickets: [vale],
  };

  let servicio: LecturasLocalesService;
  let http: HttpTestingController;

  beforeEach(async () => {
    ({ servicio, http } = await configurar());
    await guardarSnapshot(TestBed.inject(BaseLocalService), snapshot, cargadoEn);
  });

  afterEach(() => http.verify());

  it('lee los trailers activos de la tablet, sin pedir nada al servidor', async () => {
    const l = crear(() => servicio.trailers(signal('ACTIVO')));
    await esperar(l);
    expect(l.value().map((t) => [t.numero, t.totales.disponibles])).toEqual([['T-46', 97]]);
    expect(l.headers()).toBeUndefined();
  });

  it('los trailers cerrados se piden al servidor', async () => {
    const l = crear(() => servicio.trailers(signal('CERRADO')));
    (await peticion('/api/trailers?estado=CERRADO')).flush([cerrado], conFecha);
    await esperar(l);
    expect(l.value()).toEqual([cerrado]);
    expect(l.headers()?.get('Date')).toBe('Thu, 26 Nov 2026 18:00:00 GMT');
  });

  it('vales y resumen del día de la carga salen de la tablet', async () => {
    const vales = crear(() => servicio.vales(signal('2026-11-26')));
    const resumen = crear(() => servicio.resumenDelDia(signal('2026-11-26')));
    await esperar(vales);
    await esperar(resumen);
    expect(vales.value().map((v) => v.folio)).toEqual([457]);
    expect(resumen.value()).toMatchObject({ tickets: 1, ventas: 999.99, gastosAnden: 1500.5 });
  });

  it('un día anterior a la carga se pide al servidor', async () => {
    const vales = crear(() => servicio.vales(signal('2026-11-25')));
    const resumen = crear(() => servicio.resumenDelDia(signal('2026-11-25')));
    (await peticion('/api/tickets?fecha=2026-11-25')).flush([vale], conFecha);
    (await peticion('/api/resumen/dia?fecha=2026-11-25')).flush({ tickets: 9 }, conFecha);
    await esperar(vales);
    await esperar(resumen);
    expect(vales.value()).toEqual([vale]);
    expect(resumen.value()).toEqual({ tickets: 9 });
    expect(vales.headers()).toBeDefined();
  });

  it('la liquidación de un activo sale de la tablet', async () => {
    const l = crear(() => servicio.liquidacion(signal('tr-1')));
    await esperar(l);
    expect(l.value()).toMatchObject({ venta: 999.99, cajas: { entrada: 100, vendidas: 3 } });
  });

  it('la de un cerrado antes de la carga, o que no está en la tablet, se pide al servidor', async () => {
    for (const id of ['tr-2', 'no-existe']) {
      const l = crear(() => servicio.liquidacion(signal(id)));
      (await peticion(`/api/resumen/trailers/${id}`)).flush({ venta: 1 }, conFecha);
      await esperar(l);
      expect(l.value()).toEqual({ venta: 1 });
    }
  });

  it('vuelve a leer sola cuando cambia la base', async () => {
    const l = crear(() => servicio.trailers(signal('ACTIVO')));
    await esperar(l);
    await TestBed.inject(BaseLocalService).ejecutar(
      "UPDATE manifiesto_detalle SET cajas = 50 WHERE id = 'li-1'",
    );
    TestBed.inject(ApplicationRef).tick();
    await esperar(l);
    expect(l.value()[0].totales).toEqual({ cajas: 50, vendidas: 3, disponibles: 47 });
  });
});

describe('LecturasLocalesService sin datos del servidor', () => {
  let servicio: LecturasLocalesService;
  let http: HttpTestingController;

  beforeEach(async () => {
    ({ servicio, http } = await configurar());
  });

  afterEach(() => http.verify());

  it('trailers activos, vales y resumen de hoy avisan que faltan los datos, sin pedir al servidor', async () => {
    const hoy = hoyCdmx();
    const lecturas: Lectura<unknown>[] = [
      crear(() => servicio.trailers(signal('ACTIVO'))),
      crear(() => servicio.vales(signal(hoy))),
      crear(() => servicio.resumenDelDia(signal(hoy))),
    ];
    for (const l of lecturas) {
      await esperar(l);
      expect(mensajeDeError(l.error())).toBe(MENSAJE_SIN_DATOS);
    }
  });

  it('un día anterior se sigue pidiendo al servidor', async () => {
    const ayer = sumarDias(hoyCdmx(), -1);
    const vales = crear(() => servicio.vales(signal(ayer)));
    (await peticion(`/api/tickets?fecha=${ayer}`)).flush([], conFecha);
    await esperar(vales);
    expect(vales.value()).toEqual([]);
  });
});
