import {
  HttpErrorResponse,
  HttpResponse,
  type HttpHeaders,
  type HttpInterceptorFn,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { MODO_BASE_LOCAL } from '../captura';
import { RelojService } from './reloj.service';

/**
 * Solo en la tablet: compara su hora con el header `Date` de cada respuesta
 * del API, también las de error (un 503 o un 401 también lo traen). Va al
 * final de la cadena para medir cada intento al momento de llegar.
 */
export const relojInterceptor: HttpInterceptorFn = (req, next) => {
  if (!inject(MODO_BASE_LOCAL) || !/(^|\/)api\//.test(req.url)) return next(req);
  const reloj = inject(RelojService);
  const medir = (headers: HttpHeaders | undefined) => {
    const fecha = headers?.get('Date');
    if (fecha) reloj.registrar(new Date(fecha));
  };
  return next(req).pipe(
    tap({
      next: (evento) => {
        if (evento instanceof HttpResponse) medir(evento.headers);
      },
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse) medir(error.headers);
      },
    }),
  );
};
