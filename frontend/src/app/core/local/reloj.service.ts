import { Injectable, computed, signal } from '@angular/core';
import { nivelDesfase } from './reloj';

/**
 * Cuánto difiere la hora de la tablet de la del servidor, medida con cada
 * respuesta del API (`relojInterceptor`). Vive solo en memoria: si se corrige
 * la hora, la siguiente respuesta lo actualiza.
 */
@Injectable({ providedIn: 'root' })
export class RelojService {
  /** Hora del servidor − hora de la tablet (ms). Positivo: la tablet va atrasada. null: sin medir. */
  private readonly _desfase = signal<number | null>(null);
  readonly desfase = this._desfase.asReadonly();
  readonly nivel = computed(() => {
    const d = this._desfase();
    return d === null ? null : nivelDesfase(d);
  });

  registrar(horaServidor: Date, horaTablet = new Date()): void {
    const servidor = horaServidor.getTime();
    if (Number.isNaN(servidor)) return;
    this._desfase.set(servidor - horaTablet.getTime());
  }
}
