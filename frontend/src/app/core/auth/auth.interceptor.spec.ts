import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

describe('authInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  const sesionExpirada = vi.fn();

  beforeEach(() => {
    sesionExpirada.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { sesionExpirada } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  /** Hace la petición, responde con `status` y devuelve el error que llega a quien llamó. */
  async function responder(url: string, status: number): Promise<HttpErrorResponse> {
    const respuesta = firstValueFrom(http.get(url)).catch((e: unknown) => e);
    backend.expectOne(url).flush({ mensaje: 'x' }, { status, statusText: 'Error' });
    return (await respuesta) as HttpErrorResponse;
  }

  it('avisa a AuthService con un 401 del API y deja pasar el error', async () => {
    const error = await responder('/api/trailers', 401);
    expect(sesionExpirada).toHaveBeenCalledTimes(1);
    expect(error.status).toBe(401);
  });

  it('también con la URL completa del APK', async () => {
    await responder('https://ejemplo.app/api/tickets', 401);
    expect(sesionExpirada).toHaveBeenCalledTimes(1);
  });

  it.each([
    'api/auth/login',
    '/api/auth/login',
    'https://ejemplo.app/api/auth/login',
    'https://ejemplo.app/api/auth/yo',
  ])('no avisa con un 401 de %s (lo atiende quien llama)', async (url) => {
    const error = await responder(url, 401);
    expect(sesionExpirada).not.toHaveBeenCalled();
    expect(error.status).toBe(401);
  });

  it('no avisa con otros errores', async () => {
    await responder('/api/trailers', 500);
    expect(sesionExpirada).not.toHaveBeenCalled();
  });
});
