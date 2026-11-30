import { HttpClient } from '@angular/common/http';
import { Injectable, inject, type Signal } from '@angular/core';
import {
  fechaCdmx,
  hoyCdmx,
  type EstadoTrailer,
  type LiquidacionTrailerDto,
  type ResumenDiaDto,
  type TicketDto,
  type TrailerDto,
  type TrailerCerradoDto
} from '@abastos/shared';
import { firstValueFrom } from 'rxjs';
import { AvisoParaUsuario } from '../../errores';
import { lectura, type Leido, type Lectura } from '../../lectura';
import { BaseLocalService, type Lector } from '../base-local.service';
import { META } from '../snapshot-local';
import {
  aLiquidacion,
  aResumenDia,
  aTicketDtos,
  aTrailerDtos,
  consultasLiquidacion,
  consultasResumenDia,
  consultasTrailers,
  consultasValesDelDia,
  type Consulta,
  type FilaTrailer,
  aTrailerCerradoDtos,
  consultaCerradosEnTablet,
  consultaIdsCompletos,
  type FilaTrailerCerrado
} from './lecturas-sql';

export const MENSAJE_SIN_DATOS =
  'La tablet todavía no tiene los datos del servidor. Se cargan solos en cuanto hay señal; ' +
  'también puedes cargarlos en Ajustes → Datos en la tablet.';

export type FuenteDelDia = 'tablet' | 'servidor' | 'sin-datos';

/**
 * De dónde se lee un día (AAAA-MM-DD):
 * - Desde el día de la última carga del snapshot, de la tablet: desde entonces
 *   tiene todo (el snapshot trae completo el día en que se carga).
 * - Los anteriores, del servidor.
 * - Sin carga todavía, hoy no se pide al servidor: las pantallas de operación
 *   no mezclan fuentes, se avisa que faltan los datos.
 */
export function fuenteDelDia(fecha: string, cargadoEn: string | null, hoy: string): FuenteDelDia {
  if (cargadoEn === null) return fecha >= hoy ? 'sin-datos' : 'servidor';
  return fecha >= fechaCdmx(cargadoEn) ? 'tablet' : 'servidor';
}

/**
 * La liquidación se lee de la tablet si el trailer está activo o se cerró
 * después de la última carga: entonces la tablet tiene todas sus ventas. Los
 * cerrados que trajo el snapshot (llegaron o vendieron hoy) pueden tener
 * ventas de otros días que no están en la tablet.
 */
export function liquidacionEsLocal(
  trailer: Pick<FilaTrailer, 'estado' | 'fecha_cierre'>,
  cargadoEn: string | null,
): boolean {
  if (trailer.estado === 'ACTIVO') return true;
  return cargadoEn !== null && trailer.fecha_cierre !== null && trailer.fecha_cierre >= cargadoEn;
}

const consultar = <T>(l: Lector, c: Consulta) => l.consultar<T>(c.sql, c.valores);

export async function leerCargadoEn(l: Lector): Promise<string | null> {
  const [fila] = await l.consultar<{ valor: string | null }>(
    'SELECT valor FROM meta WHERE clave = ?',
    [META.snapshotCargadoEn],
  );
  return fila?.valor ?? null;
}

/** Si la tablet tiene el trailer con todas sus ventas (ver `liquidacionEsLocal`). */
export async function trailerCompletoEnTablet(l: Lector, id: string): Promise<boolean> {
  const [trailer] = await l.consultar<Pick<FilaTrailer, 'estado' | 'fecha_cierre'>>(
    'SELECT estado, fecha_cierre FROM trailers WHERE id = ?',
    [id],
  );
  return !!trailer && liquidacionEsLocal(trailer, await leerCargadoEn(l));
}

/** Lo que la pestaña Cerrados toma de la tablet. */
export interface CerradosEnTablet {
  /** Cerrados después de la última carga (algunos quizá aún sin subir). */
  trailers: TrailerCerradoDto[];
  /** Trailers que la tablet tiene completos: no se repiten de la lista en línea. */
  ids: ReadonlySet<string>;
}

function sinDatos(): never {
  throw new AvisoParaUsuario(MENSAJE_SIN_DATOS);
}

/** Si el día se lee de la tablet; si no hay datos para hoy, lanza el aviso. */
async function diaEnTablet(l: Lector, fecha: string): Promise<boolean> {
  const fuente = fuenteDelDia(fecha, await leerCargadoEn(l), hoyCdmx());
  if (fuente === 'sin-datos') sinDatos();
  return fuente === 'tablet';
}

/**
 * Lecturas de la tablet: deciden si leer de la base local o del servidor y
 * devuelven los mismos DTOs que el API. Se vuelven a leer solas cuando cambia
 * la base (`BaseLocalService.version`).
 */
@Injectable({ providedIn: 'root' })
export class LecturasLocalesService {
  private readonly base = inject(BaseLocalService);
  private readonly http = inject(HttpClient);

  /** Activos de la tablet; los cerrados, del servidor (en la tablet solo están los recientes). */
  trailers(estado: Signal<EstadoTrailer>): Lectura<TrailerDto[]> {
    return lectura({
      params: () => estado(),
      leer: async (e): Promise<Leido<TrailerDto[]>> => {
        if (e !== 'ACTIVO') return this.remoto('/api/trailers', { estado: e });
        const datos = await this.base.leer(async (l) => {
          if ((await leerCargadoEn(l)) === null) sinDatos();
          const c = consultasTrailers(e);
          return aTrailerDtos(await consultar(l, c.trailers), await consultar(l, c.lineas));
        });
        return { datos };
      },
      recargarCon: this.base.version,
      defaultValue: [],
    });
  }

  /** Vales de un día (AAAA-MM-DD). */
  vales(fecha: Signal<string>): Lectura<TicketDto[]> {
    return lectura({
      params: () => fecha(),
      leer: async (f): Promise<Leido<TicketDto[]>> => {
        const datos = await this.base.leer(async (l) => {
          if (!(await diaEnTablet(l, f))) return null;
          const c = consultasValesDelDia(f);
          return aTicketDtos(await consultar(l, c.tickets), await consultar(l, c.detalles));
        });
        return datos ? { datos } : this.remoto('/api/tickets', { fecha: f });
      },
      recargarCon: this.base.version,
      defaultValue: [],
    });
  }

  /** Resumen de un día (AAAA-MM-DD). */
  resumenDelDia(fecha: Signal<string>): Lectura<ResumenDiaDto | undefined> {
    return lectura({
      params: () => fecha(),
      leer: async (f): Promise<Leido<ResumenDiaDto>> => {
        const datos = await this.base.leer(async (l) => {
          if (!(await diaEnTablet(l, f))) return null;
          const c = consultasResumenDia(f);
          const [gastos] = await consultar<{ gastos_anden: number }>(l, c.gastosAnden);
          return aResumenDia(
            f,
            await consultar(l, c.tickets),
            await consultar(l, c.detalles),
            gastos?.gastos_anden ?? 0,
          );
        });
        return datos ? { datos } : this.remoto('/api/resumen/dia', { fecha: f });
      },
      recargarCon: this.base.version,
    });
  }

  /** Liquidación de un trailer. */
  liquidacion(trailerId: Signal<string>): Lectura<LiquidacionTrailerDto | undefined> {
    return lectura({
      params: () => trailerId(),
      leer: async (id): Promise<Leido<LiquidacionTrailerDto>> => {
        const datos = await this.base.leer(async (l) => {
          const c = consultasLiquidacion(id);
          const [trailer] = await consultar<FilaTrailer>(l, c.trailer);
          if (!trailer || !liquidacionEsLocal(trailer, await leerCargadoEn(l))) return null;
          return aLiquidacion(trailer, await consultar(l, c.lineas), await consultar(l, c.ventas));
        });
        return datos ? { datos } : this.remoto(`/api/resumen/trailers/${id}`);
      },
      recargarCon: this.base.version,
    });
  }

  /**
   * Cerrados de la tablet para la pestaña Cerrados (con la misma búsqueda),
   * y los ids que hay que quitar de la lista en línea: la tablet sabe más de
   * ellos (por ejemplo, un trailer reabierto que aún no se sube).
   */
  cerradosEnTablet(q: string): Promise<CerradosEnTablet> {
    return this.base.leer(async (l) => {
      const cargadoEn = await leerCargadoEn(l);
      if (cargadoEn === null) return { trailers: [], ids: new Set<string>() };
      const filas = await consultar<FilaTrailerCerrado>(l, consultaCerradosEnTablet(q, cargadoEn));
      const ids = await consultar<{ id: string }>(l, consultaIdsCompletos(cargadoEn));
      return { trailers: aTrailerCerradoDtos(filas), ids: new Set(ids.map((f) => f.id)) };
    });
  }

  /** Lo que no está en la tablet se pide al servidor, igual que en la web. */
  private async remoto<T>(url: string, params?: Record<string, string>): Promise<Leido<T>> {
    const r = await firstValueFrom(this.http.get<T>(url, { params, observe: 'response' }));
    return { datos: r.body as T, headers: r.headers };
  }
}
