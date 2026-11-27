import { httpResource } from '@angular/common/http';
import { Injectable, Signal, inject } from '@angular/core';
import type { LiquidacionTrailerDto, ResumenDiaDto } from '@abastos/shared';
import { BASE_LOCAL } from '../core/captura';
import type { Lectura } from '../core/lectura';
import { LecturasLocalesService } from '../core/local/lecturas/lecturas-locales.service';

@Injectable({ providedIn: 'root' })
export class ResumenApi {
  /** Solo en la tablet: lee de su base. */
  private readonly local = BASE_LOCAL ? inject(LecturasLocalesService) : null;

  /** Resumen de un día (AAAA-MM-DD); se vuelve a pedir cuando cambia la fecha. */
  delDia(fecha: Signal<string>): Lectura<ResumenDiaDto | undefined> {
    if (this.local) return this.local.resumenDelDia(fecha);
    return httpResource<ResumenDiaDto>(() => ({
      url: '/api/resumen/dia',
      params: { fecha: fecha() },
    }));
  }

  /** Liquidación de un trailer (equivale a la hoja de Excel). */
  liquidacion(trailerId: Signal<string>): Lectura<LiquidacionTrailerDto | undefined> {
    if (this.local) return this.local.liquidacion(trailerId);
    return httpResource<LiquidacionTrailerDto>(() => `/api/resumen/trailers/${trailerId()}`);
  }
}
