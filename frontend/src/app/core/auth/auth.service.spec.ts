import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MODO_BASE_LOCAL } from '../captura';
import { AuthService } from './auth.service';

const CLAVE_USUARIO = 'abastos.usuario';
const VENCIDA = { mensaje: 'Tu sesión expiró, vuelve a entrar' };
const opciones401 = { status: 401, statusText: 'Unauthorized' };

describe('AuthService', () => {
  let auth: AuthService;
  let http: HttpTestingController;
  let navegar: ReturnType<typeof vi.fn>;

  function configurar(baseLocal: boolean) {
    navegar = vi.fn(() => Promise.resolve(true));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Router, useValue: { navigateByUrl: navegar } },
        { provide: MODO_BASE_LOCAL, useValue: baseLocal },
      ],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  }

  async function entrar() {
    const p = auth.iniciarSesion({ usuario: 'tio', contrasena: 'x' });
    http.expectOne('api/auth/login').flush({ usuario: 'tio' });
    await p;
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  describe('en la web', () => {
    beforeEach(() => configurar(false));

    it('con un 401 olvida al usuario y manda al login', async () => {
      await entrar();
      auth.sesionExpirada();
      expect(auth.autenticado()).toBe(false);
      expect(auth.sesionVencida()).toBe(false);
      expect(localStorage.getItem(CLAVE_USUARIO)).toBeNull();
      expect(navegar).toHaveBeenCalledWith('/login');
    });
  });

  describe('en la tablet', () => {
    beforeEach(() => configurar(true));

    it('con un 401 sigue dentro, marca la sesión vencida y no navega', async () => {
      await entrar();
      auth.sesionExpirada();
      expect(auth.autenticado()).toBe(true);
      expect(auth.sesionVencida()).toBe(true);
      expect(localStorage.getItem(CLAVE_USUARIO)).toBe('tio');
      expect(navegar).not.toHaveBeenCalled();
    });

    it('al volver a entrar se quita la marca', async () => {
      await entrar();
      auth.sesionExpirada();
      await entrar();
      expect(auth.sesionVencida()).toBe(false);
    });

    it('al arrancar con usuario guardado y 401 en /yo, abre con la sesión vencida', async () => {
      localStorage.setItem(CLAVE_USUARIO, 'tio');
      const p = auth.verificarSesion();
      http.expectOne('api/auth/yo').flush(VENCIDA, opciones401);
      await p;
      expect(auth.autenticado()).toBe(true);
      expect(auth.sesionVencida()).toBe(true);
      expect(navegar).not.toHaveBeenCalled();
    });

    it('sin usuario, un 401 manda al login como en la web', () => {
      auth.sesionExpirada();
      expect(auth.autenticado()).toBe(false);
      expect(auth.sesionVencida()).toBe(false);
      expect(navegar).toHaveBeenCalledWith('/login');
    });

    it('cerrar sesión con la sesión vencida limpia todo', async () => {
      await entrar();
      auth.sesionExpirada();
      const p = auth.cerrarSesion();
      http.expectOne('api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
      await p;
      expect(auth.autenticado()).toBe(false);
      expect(auth.sesionVencida()).toBe(false);
      expect(navegar).toHaveBeenCalledWith('/login');
    });
  });
});
