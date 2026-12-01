import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  UrlTree,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
} from '@angular/router';
import { invitadoGuard } from './auth.guard';
import { AuthService } from './auth.service';

describe('invitadoGuard', () => {
  function correr(autenticado: boolean, sesionVencida: boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { autenticado: signal(autenticado), sesionVencida: signal(sesionVencida) },
        },
      ],
    });
    return TestBed.runInInjectionContext(() =>
      invitadoGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
  }

  it('sin sesión deja entrar al login', () => {
    expect(correr(false, false)).toBe(true);
  });

  it('con sesión vigente manda a inicio', () => {
    expect(correr(true, false)).toBeInstanceOf(UrlTree);
  });

  it('con la sesión vencida (tablet) deja entrar al login', () => {
    expect(correr(true, true)).toBe(true);
  });
});
