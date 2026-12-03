import { BarraEstadoPwa } from './core/pwa/barra-estado-pwa';
import { AuthService } from './core/auth/auth.service';
import { EstadoTablet } from './sincronizacion/estado-tablet';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AvisoSesion } from './core/auth/aviso-sesion';
import { IndicadorSubida } from './core/local/indicador-subida';
import { AvisoReloj } from './core/local/aviso-reloj';
import { AMBIENTE_PRUEBAS, BASE_LOCAL, CAPTURA_HABILITADA } from './core/captura';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    BarraEstadoPwa,
    EstadoTablet,
    AvisoSesion,
    IndicadorSubida,
    AvisoReloj,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** En el login no hace falta el aviso de sesión vencida: ya lo explica la pantalla. */
  protected readonly enLogin = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects.startsWith('/login')),
    ),
    { initialValue: false },
  );

  /** APK de staging. */
  protected readonly pruebas = AMBIENTE_PRUEBAS;

  /** En la tablet, cuánto falta subir. */
  protected readonly baseLocal = BASE_LOCAL;

  /** En la web se avisa cuándo sincronizó la tablet por última vez. */
  protected readonly avisoTablet = !CAPTURA_HABILITADA;

  protected readonly secciones = CAPTURA_HABILITADA
    ? [
        { ruta: '/trailers', texto: 'Trailers' },
        { ruta: '/vender', texto: 'Vender' },
        { ruta: '/vales', texto: 'Vales' },
        { ruta: '/resumen', texto: 'Resumen' },
      ]
    : [
        { ruta: '/inicio', texto: 'Inicio' },
        { ruta: '/trailers', texto: 'Trailers' },
        { ruta: '/vales', texto: 'Vales' },
        { ruta: '/resumen', texto: 'Resumen' },
      ];
}
