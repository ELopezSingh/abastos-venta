import { environment } from '../../environments/environment';
import { InjectionToken } from '@angular/core';

/**
 * true en el APK (la tablet captura) y false en la web (solo consulta).
 * Se fija al compilar con los environments; no cambia en tiempo de ejecución.
 */
export const CAPTURA_HABILITADA = environment.capturaHabilitada;

/** Pantalla de inicio: Vender en la tablet, Inicio en la web. */
export const RUTA_INICIO = CAPTURA_HABILITADA ? 'vender' : 'inicio';

/**
 * true en el APK y en tablet-dev: los datos viven en SQLite y se sincronizan
 * con POST /api/sync. Es independiente de CAPTURA_HABILITADA, porque hoy la
 * web también captura (directo en el servidor).
 */
export const BASE_LOCAL = environment.baseLocal;

/** BASE_LOCAL como token, para que las pruebas cubran la tablet y la web. */
export const MODO_BASE_LOCAL = new InjectionToken<boolean>('MODO_BASE_LOCAL', {
  providedIn: 'root',
  factory: () => BASE_LOCAL,
});

/** APK de staging: muestra la franja "PRUEBAS" para no confundirlo con el de producción. */
export const AMBIENTE_PRUEBAS = environment.pruebas;

/** A qué servidor habla la app; en la web y en desarrollo, el mismo origen. */
export const SERVIDOR = environment.apiUrl ? new URL(environment.apiUrl).host : 'mismo origen';
