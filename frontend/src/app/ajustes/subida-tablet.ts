import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SincronizacionService } from '../core/local/sincronizacion.service';
import { describirDesfase } from '../core/local/reloj';
import { RelojService } from '../core/local/reloj.service';
import { SERVIDOR } from '../core/captura';

/** Ajustes → "Subida al servidor": cómo va el envío de la cola y botón para subir ya. */
@Component({
  selector: 'app-subida-tablet',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 id="titulo-subida-tablet">Subida al servidor</h2>
    @if (situacion(); as texto) {
      <p class="aviso" role="status">{{ texto }}</p>
    }
    @if (sync.error(); as mensaje) {
      <p class="error" role="alert">{{ mensaje }}</p>
    }
    @if (sync.ultimoEnvio(); as cuando) {
      <p class="aviso">
        Último contacto con el servidor: {{ cuando | date: "d 'de' MMMM, HH:mm" }}
      </p>
    } @else {
      <p class="aviso">La tablet todavía no ha subido nada al servidor.</p>
    }
    <p class="aviso">Servidor: {{ servidor }}</p>
    @if (horaTablet(); as texto) {
      <p class="aviso">Hora de la tablet: {{ texto }}</p>
    }
    <button
      type="button"
      class="boton boton--secundario boton--ancho"
      [disabled]="subiendo()"
      (click)="subir()"
    >
      {{ subiendo() ? 'Subiendo…' : 'Subir ahora' }}
    </button>
  `,
  styles: `
    :host {
      display: grid;
      gap: 0.75rem;
      margin-top: 1rem;
      padding: 1rem;
      background: var(--superficie);
      border: 1px solid var(--linea);
      border-radius: var(--radio);
    }
    h2,
    p {
      margin: 0;
    }
    .aviso {
      color: var(--tinta-suave);
    }
    .error {
      padding: 0.75rem;
      border-radius: var(--radio-chico);
      background: var(--peligro-fondo);
      color: var(--peligro);
    }
  `,
  host: { role: 'region', 'aria-labelledby': 'titulo-subida-tablet' },
})
export class SubidaTablet {
  protected readonly sync = inject(SincronizacionService);
  private readonly reloj = inject(RelojService);
  protected readonly servidor = SERVIDOR;

  /** Lo que se midió en la última respuesta del servidor (null si aún no hay). */
  protected readonly horaTablet = computed(() => {
    const d = this.reloj.desfase();
    if (d === null) return null;
    // El header Date viene en segundos y la respuesta tarda: menos de 1 min es "correcta".
    return Math.abs(d) < 60_000 ? 'correcta' : `${describirDesfase(d)} respecto al servidor`;
  });

  protected readonly subiendo = computed(() => this.sync.estado() === 'subiendo');

  protected readonly situacion = computed(() => {
    switch (this.sync.estado()) {
      case 'subiendo':
        return 'Subiendo al servidor…';
      case 'sin-senal':
        return 'Sin señal: no se pudo subir. Lo capturado sigue guardado en la tablet.';
      case 'sesion-vencida':
        return 'La sesión venció: se sube cuando vuelvas a entrar.';
      case 'error':
        return 'No se pudo subir. Lo capturado sigue guardado en la tablet.';
      default:
        return null;
    }
  });

  /** Con la cola vacía también sirve: el servidor registra el contacto de la tablet. */
  protected subir(): void {
    void this.sync.subir({ contacto: true });
  }
}
