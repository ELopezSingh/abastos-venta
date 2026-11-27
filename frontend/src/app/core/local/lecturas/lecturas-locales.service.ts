import { HttpClient } from '@angular/common/http';
import { Injectable, inject, type Signal } from '@angular/core';
import {
  fechaCdmx,
  type EstadoTrailer,
  type LiquidacionTrailerDto,
  type ResumenDiaDto,
  type TicketDto,
  type TrailerDto,
} from '@abastos/shared';
import { firstValueFrom } from 'rxjs';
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
} from './lecturas-sql';

/**
 * Un día se lee de la tablet si es el de la última carga del snapshot o
 * posterior: desde entonces la tablet tiene todo (el snapshot trae completo
 * el día en que se carga). Los anteriores se consultan en línea.
 */
export function diaEsLocal(fecha: string, cargadoEn: string | null): boolean {
  return cargadoEn !== null && fecha >= fechaCdmx(cargadoEn);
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

async function leerCargadoEn(l: Lector): Promise<string | null> {
  const [fila] = await l.consultar<{ valor: string | null }>(
    'SELECT valor FROM meta WHERE clave = ?',
    [META.snapshotCargadoEn],
  );
  return fila?.valor ?? null;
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
          if (!diaEsLocal(f, await leerCargadoEn(l))) return null;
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
          if (!diaEsLocal(f, await leerCargadoEn(l))) return null;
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

  /** Lo que no está en la tablet se pide al servidor, igual que en la web. */
  private async remoto<T>(url: string, params?: Record<string, string>): Promise<Leido<T>> {
    const r = await firstValueFrom(this.http.get<T>(url, { params, observe: 'response' }));
    return { datos: r.body as T, headers: r.headers };
  }
}
