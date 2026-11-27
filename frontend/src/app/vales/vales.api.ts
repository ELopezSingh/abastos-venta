import { HttpClient, httpResource } from '@angular/common/http';
import { Injectable, Signal, inject } from '@angular/core';
import type { CrearTicketInput, TicketDto } from '@abastos/shared';
import { Observable, firstValueFrom } from 'rxjs';
import { BASE_LOCAL } from '../core/captura';
import type { Lectura } from '../core/lectura';
import { CargaInicialService } from '../core/local/carga-inicial.service';
import { LecturasLocalesService } from '../core/local/lecturas/lecturas-locales.service';

const URL = '/api/tickets';

/** En la app les decimos "vales"; en el API son tickets. */
@Injectable({ providedIn: 'root' })
export class ValesApi {
  private readonly http = inject(HttpClient);
  /** Solo en la tablet: lee de su base. */
  private readonly local = BASE_LOCAL ? inject(LecturasLocalesService) : null;
  /** Solo en la tablet. TEMPORAL (4b): recarga el snapshot después de guardar. */
  private readonly carga = BASE_LOCAL ? inject(CargaInicialService) : null;

  /** Vales de un día (AAAA-MM-DD); se vuelve a pedir solo cuando cambia la fecha. */
  listar(fecha: Signal<string>): Lectura<TicketDto[]> {
    if (this.local) return this.local.vales(fecha);
    return httpResource<TicketDto[]>(() => ({ url: URL, params: { fecha: fecha() } }), {
      defaultValue: [],
    });
  }

  crear(datos: CrearTicketInput): Promise<TicketDto> {
    return this.guardar(this.http.post<TicketDto>(URL, datos));
  }

  cancelar(id: string): Promise<TicketDto> {
    return this.guardar(this.http.post<TicketDto>(`${URL}/${id}/cancelar`, {}));
  }

  private async guardar<T>(peticion: Observable<T>): Promise<T> {
    const resultado = await firstValueFrom(peticion);
    await this.carga?.recargarTrasGuardar();
    return resultado;
  }
}
