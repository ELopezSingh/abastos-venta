import { Component, inject, signal } from '@angular/core';
import { AuthService } from '../core/auth/auth.service';
import { ConexionService } from '../core/pwa/conexion.service';
import { esErrorDeConexion } from '../core/pwa/errores-red';
import { DatosTablet } from './datos-tablet';
import { BASE_LOCAL } from '../core/captura';
import { textoOperaciones } from '../core/local/escrituras/cola';
import { EstadoColaService } from '../core/local/escrituras/estado-cola.service';
import { SubidaTablet } from './subida-tablet';

@Component({
  selector: 'app-ajustes-page',
  imports: [DatosTablet, SubidaTablet],
  templateUrl: './ajustes-page.html',
  styleUrl: './ajustes-page.scss',
})
export class AjustesPage {
  protected readonly baseLocal = BASE_LOCAL;

  protected readonly auth = inject(AuthService);
  protected readonly conexion = inject(ConexionService);
  /** Solo en la tablet: lo que falta subir, para advertir antes de cerrar sesión. */
  protected readonly cola = BASE_LOCAL ? inject(EstadoColaService) : null;
  protected readonly textoOperaciones = textoOperaciones;

  protected readonly confirmando = signal(false);
  protected readonly saliendo = signal(false);
  protected readonly error = signal<string | null>(null);

  protected cancelar() {
    this.confirmando.set(false);
    this.error.set(null);
  }

  protected async salir() {
    this.error.set(null);
    this.saliendo.set(true);
    try {
      await this.auth.cerrarSesion();
    } catch (error) {
      this.error.set(
        esErrorDeConexion(error)
          ? 'Se perdió la conexión. La sesión sigue abierta; inténtalo cuando regrese la señal.'
          : 'Ocurrió un error inesperado.',
      );
    } finally {
      this.saliendo.set(false);
    }
  }
}
