import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { BaseLocalService } from '../base-local.service';
import { contarCola } from './cola';

/**
 * Cuántas operaciones tiene la tablet sin subir. Se vuelve a contar cada vez
 * que cambia la base; mientras no se sabe, vale null (no 0, para no decir
 * "todo subido" antes de tiempo).
 */
@Injectable({ providedIn: 'root' })
export class EstadoColaService {
  private readonly base = inject(BaseLocalService);

  private readonly _cuenta = signal<{ pendientes: number; rechazadas: number } | null>(null);
  readonly cuenta = this._cuenta.asReadonly();
  /** Pendientes más rechazadas: lo que se perdería si se borraran los datos de la tablet. */
  readonly sinSubir = computed(() => {
    const c = this._cuenta();
    return c ? c.pendientes + c.rechazadas : null;
  });

  constructor() {
    effect(() => {
      this.base.version();
      untracked(() => void this.contar());
    });
  }

  private async contar(): Promise<void> {
    try {
      this._cuenta.set(await this.base.leer(contarCola));
    } catch {
      // La base no abrió: el motivo se ve en Ajustes.
    }
  }
}
