import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { nuevoMotor } from '../../../../testing/sqlite-de-prueba';
import { ABRIR_SQLITE, BaseLocalService } from '../base-local.service';
import { textoOperaciones } from './cola';
import { EstadoColaService } from './estado-cola.service';

/** Deja correr los efectos y las consultas pendientes. */
async function esperar(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    TestBed.inject(ApplicationRef).tick();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('EstadoColaService', () => {
  it('cuenta lo que falta subir y se actualiza cuando cambia la base', async () => {
    const motor = await nuevoMotor();
    TestBed.configureTestingModule({
      providers: [{ provide: ABRIR_SQLITE, useValue: () => Promise.resolve(motor) }],
    });
    const cola = TestBed.inject(EstadoColaService);
    const base = TestBed.inject(BaseLocalService);

    expect(cola.sinSubir()).toBeNull(); // todavía no se sabe
    await esperar();
    expect(cola.sinSubir()).toBe(0);

    await base.ejecutar(
      `INSERT INTO cola (id, tipo, creada_en, datos, estado) VALUES
         ('op-1', 'ticket.cancelar', '2026-11-30T17:00:00.000Z', '{}', 'PENDIENTE'),
         ('op-2', 'ticket.cancelar', '2026-11-30T17:01:00.000Z', '{}', 'RECHAZADA')`,
    );
    await esperar();
    expect(cola.cuenta()).toEqual({ pendientes: 1, rechazadas: 1 });
    expect(cola.sinSubir()).toBe(2);
  });
});

describe('textoOperaciones', () => {
  it('usa singular y plural', () => {
    expect(textoOperaciones(1)).toBe('1 operación');
    expect(textoOperaciones(3)).toBe('3 operaciones');
  });
});
