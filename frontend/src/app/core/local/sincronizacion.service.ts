import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';
import { MAX_OPERACIONES_POR_LOTE, type RespuestaSyncDto } from '@abastos/shared';
import { TimeoutError, firstValueFrom, timeout } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { SIN_CONEXION_PREVIA, mensajeDeError } from '../errores';
import { BaseLocalService } from './base-local.service';
import { operacionDeFila } from './escrituras/cola';
import { EstadoColaService } from './escrituras/estado-cola.service';
import {
  aplicarResultados,
  guardarUltimoEnvio,
  leerLote,
  leerUltimoEnvio,
} from './escrituras/envio';
import { RelojService } from './reloj.service';

/**
 * Cómo terminó el último intento de subir (o si hay uno en curso).
 * - `inactivo`: no hay subida en curso y la última salió bien (o no ha habido).
 * - `sin-senal`: no hubo respuesta; se vuelve a intentar con señal.
 * - `sesion-vencida`: el servidor respondió 401; se sube al volver a entrar.
 * - `error`: el servidor respondió con un error; el motivo está en `error`.
 */
export type EstadoEnvio = 'inactivo' | 'subiendo' | 'sin-senal' | 'sesion-vencida' | 'error';

/**
 * Tope para una subida completa, incluidos los reintentos por 503 del
 * interceptor (cada uno puede tardar ~20 s mientras despierta el servidor).
 */
export const ESPERA_MAXIMA_ENVIO_MS = 120_000;

/**
 * Espera antes de reintentar después de fallar sin señal o con error: crece
 * con cada falla seguida y se queda en la última. Un envío que sale bien la
 * reinicia.
 */
export const ESPERAS_REINTENTO_MS = [5_000, 15_000, 30_000, 60_000, 300_000] as const;

/**
 * Sube la cola de la tablet a POST /api/sync: en lotes, en orden de captura
 * y una subida a la vez. La petición va fuera de la base (`leer` → POST →
 * `transaccion`), para que una subida lenta no detenga las ventas.
 * Reenviar es seguro: el servidor reconoce lo ya aplicado (YA_APLICADA).
 */
@Injectable({ providedIn: 'root' })
export class SincronizacionService {
  private readonly http = inject(HttpClient);
  private readonly base = inject(BaseLocalService);
  private readonly auth = inject(AuthService);
  private readonly cola = inject(EstadoColaService);
  private readonly reloj = inject(RelojService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _estado = signal<EstadoEnvio>('inactivo');
  readonly estado = this._estado.asReadonly();
  private readonly _error = signal<string | null>(null);
  readonly error = this._error.asReadonly();
  /** Último POST /api/sync que respondió bien (hora de la tablet, ISO). */
  private readonly _ultimoEnvio = signal<string | null>(null);
  readonly ultimoEnvio = this._ultimoEnvio.asReadonly();

  private enCurso: Promise<void> | null = null;
  private otraVuelta = false;
  private contactoPedido = false;

  private iniciado = false;
  private reintento: ReturnType<typeof setTimeout> | null = null;
  private fallasSeguidas = 0;

  constructor() {
    this.base
      .leer(leerUltimoEnvio)
      .then((v) => this._ultimoEnvio.set(v))
      .catch(() => undefined); // la base no abrió: el motivo se ve en Ajustes
  }

  /**
   * Envío automático; se llama una vez al arrancar la tablet. Sube:
   * - al abrir la app (con sesión) y al volver a entrar tras una sesión vencida, con contacto;
   * - al regresar a la app desde segundo plano, con contacto;
   * - cuando hay operaciones pendientes (al guardar algo);
   * - al recuperar la señal;
   * - después de una falla, con la espera de `ESPERAS_REINTENTO_MS`
   *   (solo con la app visible, para no despertar al servidor de noche).
   */
  iniciar(): void {
    if (this.iniciado) return;
    this.iniciado = true;

    effect(
      () => {
        if (this.auth.autenticado() && !this.auth.sesionVencida()) {
          untracked(() => void this.subir({ contacto: true }));
        }
      },
      { injector: this.injector },
    );
    effect(
      () => {
        const cuenta = this.cola.cuenta();
        if (cuenta && cuenta.pendientes > 0) untracked(() => void this.subir());
      },
      { injector: this.injector },
    );

    const alRecuperarSenal = () => void this.subir();
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === 'visible') void this.subir({ contacto: true });
      else this.cancelarReintento();
    };
    window.addEventListener('online', alRecuperarSenal);
    document.addEventListener('visibilitychange', alCambiarVisibilidad);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', alRecuperarSenal);
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
      this.cancelarReintento();
    });
  }

  /**
   * Sube lo pendiente. Con `contacto`, aunque no haya nada manda un lote
   * vacío para que el servidor registre el contacto de la tablet.
   * Si ya hay una subida en curso no empieza otra: al terminar da una vuelta
   * más, para lo que se haya guardado mientras tanto. Nunca lanza errores:
   * quedan en `estado` y `error`.
   */
  subir(opciones: { contacto?: boolean } = {}): Promise<void> {
    if (opciones.contacto) this.contactoPedido = true;
    if (this.enCurso) {
      this.otraVuelta = true;
      return this.enCurso;
    }
    this.cancelarReintento();
    this.enCurso = this.vueltas().finally(() => {
      this.enCurso = null;
      this.programarReintento();
    });
    return this.enCurso;
  }

  private async vueltas(): Promise<void> {
    do {
      this.otraVuelta = false;
      await this.vuelta();
    } while (this.otraVuelta && this._estado() === 'inactivo');
  }

  private async vuelta(): Promise<void> {
    if (!this.auth.autenticado()) return;
    if (this.auth.sesionVencida()) {
      this._estado.set('sesion-vencida');
      return;
    }
    this._estado.set('subiendo');
    this._error.set(null);
    let contacto = this.contactoPedido;
    this.contactoPedido = false;
    try {
      for (;;) {
        const lote = await this.base.leer((l) => leerLote(l, MAX_OPERACIONES_POR_LOTE));
        if (lote.length === 0 && !contacto) break;

        const { resultados, horaServidor } = await this.enviar(lote.map(operacionDeFila));
        // Por si el header Date no llegó (relojInterceptor); si llegó, es la misma medida.
        this.reloj.registrar(new Date(horaServidor));
        const cuando = new Date().toISOString();
        await this.base.transaccion(async (tx) => {
          await aplicarResultados(tx, lote, resultados);
          await guardarUltimoEnvio(tx, cuando);
        });
        contacto = false;
        this._ultimoEnvio.set(cuando);
        if (lote.length === 0) break;
      }
      this._estado.set('inactivo');
    } catch (e) {
      if (contacto) this.contactoPedido = true; // el contacto no llegó: va en el siguiente intento
      this.registrarFalla(e);
    }
  }

  private programarReintento(): void {
    if (!this.iniciado) return;
    const estado = this._estado();
    if (estado !== 'sin-senal' && estado !== 'error') {
      // Salió bien, o espera a que vuelvan a entrar (sesión vencida).
      this.fallasSeguidas = 0;
      return;
    }
    const espera =
      ESPERAS_REINTENTO_MS[Math.min(this.fallasSeguidas, ESPERAS_REINTENTO_MS.length - 1)];
    this.fallasSeguidas++;
    if (document.visibilityState === 'hidden') return; // al regresar a la app se intenta
    this.reintento = setTimeout(() => {
      this.reintento = null;
      void this.subir();
    }, espera);
  }

  private cancelarReintento(): void {
    if (this.reintento !== null) clearTimeout(this.reintento);
    this.reintento = null;
  }

  private enviar(operaciones: unknown[]): Promise<RespuestaSyncDto> {
    return firstValueFrom(
      this.http
        .post<RespuestaSyncDto>('/api/sync', { operaciones })
        .pipe(timeout(ESPERA_MAXIMA_ENVIO_MS)),
    );
  }

  private registrarFalla(e: unknown): void {
    if (e instanceof HttpErrorResponse && e.status === 401) {
      // authInterceptor ya marcó la sesión como vencida.
      this._estado.set('sesion-vencida');
    } else if (esSinSenal(e)) {
      this._estado.set('sin-senal');
    } else {
      this._estado.set('error');
      this._error.set(
        e instanceof HttpErrorResponse
          ? mensajeDeError(e)
          : `No se pudo actualizar la cola de la tablet: ${e instanceof Error ? e.message : e}`,
      );
    }
  }
}

function esSinSenal(e: unknown): boolean {
  if (e instanceof TimeoutError) return true;
  if (e instanceof HttpErrorResponse) {
    return (
      e.statusText === SIN_CONEXION_PREVIA ||
      e.status === 0 ||
      e.status === 504 ||
      !navigator.onLine
    );
  }
  return false;
}
