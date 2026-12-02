import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { describirDesfase, nivelDesfase } from './reloj';
import { RelojService } from './reloj.service';

/**
 * Línea bajo la barra superior de la tablet cuando su hora no coincide con
 * la del servidor: amarilla arriba de 5 min, roja arriba de 1 h. No bloquea.
 */
@Component({
  selector: 'app-aviso-reloj',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (vista(); as v) {
      <p class="aviso" [class.aviso--grave]="v.grave" role="status">{{ v.texto }}</p>
    }
  `,
  styles: `
    .aviso {
      margin: 0;
      padding: 0.5rem 1rem;
      border-bottom: 1px solid var(--linea);
      background: #fef3c7;
      color: #78350f;
      font-size: 0.9rem;
    }
    .aviso--grave {
      background: var(--peligro-fondo);
      color: var(--peligro);
      font-weight: 600;
    }
    @media print {
      .aviso {
        display: none;
      }
    }
  `,
})
export class AvisoReloj {
  private readonly reloj = inject(RelojService);

  protected readonly vista = computed(() => {
    const desfase = this.reloj.desfase();
    if (desfase === null) return null;
    const nivel = nivelDesfase(desfase);
    if (nivel === 'bien') return null;
    const hora = `La hora de la tablet está ${describirDesfase(desfase)}.`;
    const corregir = 'Corrígela en Ajustes de Android (fecha y hora automáticas).';
    return nivel === 'grave'
      ? {
          grave: true,
          texto: `${hora} Las ventas se guardan con esa hora y pueden quedar en otro día. ${corregir}`,
        }
      : { grave: false, texto: `${hora} ${corregir}` };
  });
}
