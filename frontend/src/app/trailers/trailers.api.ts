import { HttpClient, httpResource } from '@angular/common/http';
import { Injectable, Signal, inject } from '@angular/core';
import type {
  CrearTrailerInput,
  EstadoTrailer,
  PaginaTrailersCerradosDto,
  TrailerDto,
} from '@abastos/shared';
import { Observable, firstValueFrom } from 'rxjs';
import { BASE_LOCAL } from '../core/captura';
import type { Lectura } from '../core/lectura';
import { EscrituraLocalService } from '../core/local/escrituras/escritura-local.service';
import {
  LecturasLocalesService,
  type CerradosEnTablet,
} from '../core/local/lecturas/lecturas-locales.service';

const URL = '/api/trailers';

@Injectable({ providedIn: 'root' })
export class TrailersApi {
  private readonly http = inject(HttpClient);
  /** Solo en la tablet: lee de su base. */
  private readonly local = BASE_LOCAL ? inject(LecturasLocalesService) : null;
  /** Solo en la tablet: guarda en su base y encola para subir al servidor. */
  private readonly escritura = BASE_LOCAL ? inject(EscrituraLocalService) : null;

  /** Lista reactiva: se vuelve a pedir sola cuando cambia el estado. */
  listar(estado: Signal<EstadoTrailer>): Lectura<TrailerDto[]> {
    if (this.local) return this.local.trailers(estado);
    return httpResource<TrailerDto[]>(() => ({ url: URL, params: { estado: estado() } }), {
      defaultValue: [],
    });
  }

  /** Una página de trailers cerrados; "desde" sale de la respuesta anterior. */
  cerrados(q: string, desde: number): Observable<PaginaTrailersCerradosDto> {
    return this.http.get<PaginaTrailersCerradosDto>(`${URL}/cerrados`, {
      params: { desde, ...(q && { q }) },
    });
  }

  /**
   * Solo en la tablet: los cerrados que tiene completos y los ids que no se
   * deben repetir de la lista en línea. En la web, nada.
   */
  cerradosEnTablet(q: string): Promise<CerradosEnTablet> {
    if (this.local) return this.local.cerradosEnTablet(q);
    return Promise.resolve({ trailers: [], ids: new Set() });
  }

  crear(datos: CrearTrailerInput): Promise<TrailerDto> {
    if (this.escritura) return this.escritura.crearTrailer(datos);
    return firstValueFrom(this.http.post<TrailerDto>(URL, datos));
  }

  cerrar(id: string): Promise<TrailerDto> {
    if (this.escritura) return this.escritura.cambiarEstadoTrailer(id, 'CERRADO');
    return firstValueFrom(this.http.post<TrailerDto>(`${URL}/${id}/cerrar`, {}));
  }

  reabrir(id: string): Promise<TrailerDto> {
        if (this.escritura) return this.escritura.reabrirTrailer(id);
    return firstValueFrom(this.http.post<TrailerDto>(`${URL}/${id}/reabrir`, {}));
  }
}
