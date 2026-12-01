import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Línea bajo la barra superior de la tablet cuando la sesión venció (401).
 * La app sigue funcionando; lo capturado no se sube hasta volver a entrar.
 */
@Component({
  selector: 'app-aviso-sesion',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="aviso" routerLink="/login" role="status">
      <span>
        Tu sesión venció. Lo que captures se guarda en la tablet, pero no se sube hasta que vuelvas
        a entrar.
      </span>
      <span class="aviso__accion">Entrar</span>
    </a>
  `,
  styles: `
    .aviso {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.5rem 1rem;
      border-bottom: 1px solid var(--linea);
      background: #fef3c7;
      color: #78350f;
      font-size: 0.9rem;
      text-decoration: none;
    }
    .aviso__accion {
      flex-shrink: 0;
      font-weight: 600;
      text-decoration: underline;
    }
    @media print {
      .aviso {
        display: none;
      }
    }
  `,
})
export class AvisoSesion {}
