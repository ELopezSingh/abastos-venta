import type { HttpHeaders } from '@angular/common/http';
import { effect, resource, signal, untracked, type Resource, type Signal } from '@angular/core';

/**
 * Lo que las pantallas usan de una consulta. Lo cumplen `httpResource` (web) y
 * `lectura()` (tablet, que lee de su base o del servidor según el caso), así las
 * pantallas no cambian.
 */
export interface Lectura<T> extends Resource<T> {
  hasValue(this: T extends undefined ? this : never): this is Lectura<Exclude<T, undefined>>;
  hasValue(): boolean;
  reload(): boolean;
  /** Headers de la respuesta del servidor; undefined si los datos salieron de la tablet. */
  readonly headers: Signal<HttpHeaders | undefined>;
}

/** Datos leídos y, si vinieron del servidor, los headers de su respuesta. */
export interface Leido<T> {
  datos: T;
  headers?: HttpHeaders;
}

export interface OpcionesLectura<P, T> {
  /** Qué leer (por ejemplo, el día); si cambia, se vuelve a leer. */
  params: () => P;
  leer: (params: P) => Promise<Leido<T>>;
  /** Cuando cambia, se vuelve a leer sin borrar lo que se ve (por ejemplo, la versión de la base). */
  recargarCon?: Signal<unknown>;
  defaultValue?: T;
}

/**
 * Como `httpResource`, pero con una función que decide de dónde leer.
 * Debe llamarse en un contexto de inyección (al crear el componente).
 */
export function lectura<P, T>(opciones: OpcionesLectura<P, T> & { defaultValue: T }): Lectura<T>;
export function lectura<P, T>(opciones: OpcionesLectura<P, T>): Lectura<T | undefined>;
export function lectura<P, T>(opciones: OpcionesLectura<P, T>): Lectura<T | undefined> {
  const headers = signal<HttpHeaders | undefined>(undefined);
  const ref = resource<T | undefined, P>({
    params: opciones.params,
    defaultValue: opciones.defaultValue,
    loader: async ({ params, abortSignal }) => {
      const leido = await opciones.leer(params);
      // Si mientras tanto cambiaron los params, esta respuesta ya no se muestra.
      if (!abortSignal.aborted) headers.set(leido.headers);
      return leido.datos;
    },
  });

  const recargarCon = opciones.recargarCon;
  if (recargarCon) {
    let primera = true;
    effect(() => {
      recargarCon();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => ref.reload());
    });
  }

  // Es el mismo ResourceRef con `headers`; TypeScript no relaciona solo su `hasValue`.
  return Object.assign(ref, { headers: headers.asReadonly() }) as unknown as Lectura<T | undefined>;
}
