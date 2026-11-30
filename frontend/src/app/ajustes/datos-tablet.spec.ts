import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { nuevoMotor } from '../../testing/sqlite-de-prueba';
import { ABRIR_SQLITE, BaseLocalService } from '../core/local/base-local.service';
import { guardarSnapshot } from '../core/local/snapshot-local';
import { DatosTablet } from './datos-tablet';

describe('DatosTablet', () => {
  async function mostrar(conPendientes: boolean) {
    const motor = await nuevoMotor();
    TestBed.configureTestingModule({
      imports: [DatosTablet],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) },
      ],
    });
    const base = TestBed.inject(BaseLocalService);
    await guardarSnapshot(
      base,
      { generadoEn: '2026-11-30T16:00:00.000Z', ultimoFolio: 100, trailers: [], tickets: [] },
      new Date('2026-11-30T16:00:05.000Z'),
    );
    if (conPendientes) {
      await base.ejecutar(
        `INSERT INTO cola (id, tipo, creada_en, datos) VALUES
           ('op-1', 'ticket.cancelar', '2026-11-30T17:00:00.000Z', '{}'),
           ('op-2', 'ticket.cancelar', '2026-11-30T17:01:00.000Z', '{}')`,
      );
    }
    const fixture = TestBed.createComponent(DatosTablet);
    for (let i = 0; i < 10; i++) {
      fixture.detectChanges();
      await new Promise((r) => setTimeout(r, 0));
    }
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return {
      texto: el.textContent ?? '',
      boton: [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('cargar'))!,
    };
  }

  it('con operaciones pendientes avisa y no deja volver a cargar', async () => {
    const { texto, boton } = await mostrar(true);
    expect(texto).toContain('2 operaciones sin subir al servidor');
    expect(texto).toContain('No desinstales la app');
    expect(boton.disabled).toBe(true);
  });

  it('sin pendientes dice que todo está subido', async () => {
    const { texto } = await mostrar(false);
    expect(texto).toContain('Todo lo capturado en la tablet está subido al servidor');
    expect(texto).not.toContain('sin subir');
  });
});
