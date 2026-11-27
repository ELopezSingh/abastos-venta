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
import { CargaInicialService } from '../core/local/carga-inicial.service';
import { LecturasLocalesService } from '../core/local/lecturas/lecturas-locales.service';

const URL = '/api/trailers';

@Injectable({ providedIn: 'root' })
export class TrailersApi {
  private readonly http = inject(HttpClient);
  /** Solo en la tablet: lee de su base. */
  private readonly local = BASE_LOCAL ? inject(LecturasLocalesService) : null;
  /** Solo en la tablet. TEMPORAL (4b): recarga el snapshot después de guardar. */
  private readonly carga = BASE_LOCAL ? inject(CargaInicialService) : null;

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

  crear(datos: CrearTrailerInput): Promise<TrailerDto> {
    return this.guardar(this.http.post<TrailerDto>(URL, datos));
  }

  cerrar(id: string): Promise<TrailerDto> {
    return this.guardar(this.http.post<TrailerDto>(`${URL}/${id}/cerrar`, {}));
  }

  reabrir(id: string): Promise<TrailerDto> {
    return this.guardar(this.http.post<TrailerDto>(`${URL}/${id}/reabrir`, {}));
  }

  private async guardar<T>(peticion: Observable<T>): Promise<T> {
    const resultado = await firstValueFrom(peticion);
    await this.carga?.recargarTrasGuardar();
    return resultado;
  }
}
