import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EstadoColaService } from './escrituras/estado-cola.service';
import { SincronizacionService } from './sincronizacion.service';

/**
 * En la barra superior de la tablet: si todo está subido, cuánto falta o si
 * hay rechazadas. Lleva a Ajustes, donde está el detalle.
 */
@Component({
  selector: 'app-indicador-subida',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (vista(); as v) {
      <a
        class="indicador"
        [class.indicador--pendiente]="v.tono === 'pendiente'"
        [class.indicador--rechazo]="v.tono === 'rechazo'"
        routerLink="/ajustes"
        [attr.aria-label]="v.etiqueta"
      >
        {{ v.texto }}
      </a>
    }
  `,
  styles: `
    :host {
      margin-left: auto;
    }
    .indicador {
      display: inline-block;
      padding: 0.25rem 0.625rem;
      border-radius: 999px;
      color: var(--tinta-suave);
      font-size: 0.85rem;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
    }
    .indicador--pendiente {
      background: #fef3c7;
      color: #78350f;
    }
    .indicador--rechazo {
      background: var(--peligro-fondo);
      color: var(--peligro);
    }
  `,
})
export class IndicadorSubida {
  private readonly cola = inject(EstadoColaService);
  private readonly sync = inject(SincronizacionService);

  protected readonly vista = computed(() => {
    const cuenta = this.cola.cuenta();
    if (!cuenta) return null; // todavía no se sabe
    const { pendientes, rechazadas } = cuenta;
    if (rechazadas > 0) {
      const texto = `${rechazadas} ${rechazadas === 1 ? 'rechazada' : 'rechazadas'}`;
      return { tono: 'rechazo', texto, etiqueta: `${texto} por el servidor` };
    }
    if (pendientes > 0) {
      const sinSenal = this.sync.estado() === 'sin-senal';
      const texto = this.sync.estado() === 'subiendo' ? 'Subiendo…' : `↑ ${pendientes}`;
      return {
        tono: 'pendiente',
        texto,
        etiqueta: `${pendientes} por subir${sinSenal ? ', sin señal' : ''}`,
      };
    }
    return { tono: 'ok', texto: '✓ Al día', etiqueta: 'Todo está subido al servidor' };
  });
}
