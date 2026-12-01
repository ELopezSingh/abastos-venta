import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from './auth.service';
import { catchError, throwError } from 'rxjs';

/**
 * Login, logout y /yo: su 401 lo atiende quien llama (contraseña incorrecta,
 * revisión al arrancar). La URL puede venir relativa (`api/auth/login`) o ya
 * con el dominio que pone `apiBaseUrlInterceptor` en el APK.
 */
const RUTAS_AUTH = /(^|\/)api\/auth\//;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  return next(req).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 401 && !RUTAS_AUTH.test(req.url)) {
        auth.sesionExpirada();
      }
      return throwError(() => error);
    }),
  );
};
