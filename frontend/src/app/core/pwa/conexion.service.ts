import { computed, Injectable, signal } from '@angular/core';
import { BASE_LOCAL } from '../captura';

@Injectable({ providedIn: 'root' })
export class ConexionService {
  readonly enLinea = signal(navigator.onLine);
  /** La tablet guarda en su base aunque no haya señal; la web necesita conexión. */
  readonly puedeGuardar = computed(() => BASE_LOCAL || this.enLinea());

  constructor() {
    window.addEventListener('online', () => this.enLinea.set(true));
    window.addEventListener('offline', () => this.enLinea.set(false));
  }
}
