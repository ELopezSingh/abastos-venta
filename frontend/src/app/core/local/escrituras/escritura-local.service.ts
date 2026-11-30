import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  operacionSchema,
  siguienteFolio,
  type CrearTicketInput,
  type CrearTrailerInput,
  type EstadoTrailer,
  type TicketDto,
  type TrailerDto,
  type TrailerParaTabletDto,
} from '@abastos/shared';
import { firstValueFrom } from 'rxjs';
import { AvisoParaUsuario, mensajeDeError } from '../../errores';
import { BaseLocalService, type Transaccion } from '../base-local.service';
import {
  aTicketDtos,
  aTrailerDtos,
  consultasTicketPorId,
  consultasTrailerPorId,
} from '../lecturas/lecturas-sql';
import { MENSAJE_SIN_DATOS, trailerCompletoEnTablet } from '../lecturas/lecturas-locales.service';
import { META, sentenciasDeTrailerParaTablet } from '../snapshot-local';
import { aplicarOperacionLocal, type OperacionLocal } from './aplicar-local';
import { encolar } from './cola';

/**
 * Lo que la tablet guarda: arma la misma operación que después se manda a
 * POST /api/sync, la aplica en su base y la encola, todo en una transacción.
 * Si una regla no se cumple (`ErrorDeRegla`) no se guarda nada.
 * Devuelve lo mismo que el API REST, para que las pantallas no cambien.
 */
@Injectable({ providedIn: 'root' })
export class EscrituraLocalService {
  private readonly base = inject(BaseLocalService);
  private readonly http = inject(HttpClient);

  crearTicket(datos: CrearTicketInput): Promise<TicketDto> {
    const id = crypto.randomUUID();
    return this.base.transaccion(async (tx) => {
      // El folio sale dentro de la transacción: dos ventas seguidas no toman el mismo.
      const folio = siguienteFolio(await folioMayor(tx));
      await guardar(tx, 'ticket.crear', {
        id,
        folio,
        clienteNombre: datos.clienteNombre,
        lineas: datos.lineas.map((l) => ({ ...l, id: crypto.randomUUID() })),
      });
      return leerTicket(tx, id);
    });
  }

  cancelarTicket(ticketId: string): Promise<TicketDto> {
    return this.base.transaccion(async (tx) => {
      await guardar(tx, 'ticket.cancelar', { ticketId });
      return leerTicket(tx, ticketId);
    });
  }

  crearTrailer(datos: CrearTrailerInput): Promise<TrailerDto> {
    const id = crypto.randomUUID();
    return this.base.transaccion(async (tx) => {
      await guardar(tx, 'trailer.crear', {
        ...datos,
        id,
        manifiesto: datos.manifiesto.map((l) => ({ ...l, id: crypto.randomUUID() })),
      });
      return leerTrailer(tx, id);
    });
  }

  /**
   * Si la tablet no tiene el trailer completo (se cerró antes de la última
   * carga), primero lo baja del servidor con todos sus vales: sin ellos sus
   * existencias y su liquidación saldrían mal. Eso requiere señal; reabrir un
   * trailer que la tablet tiene completo, no.
   */
  async reabrirTrailer(trailerId: string): Promise<TrailerDto> {
    if (await this.base.leer((l) => trailerCompletoEnTablet(l, trailerId))) {
      return this.cambiarEstadoTrailer(trailerId, 'ACTIVO');
    }
    const completo = await this.bajarTrailer(trailerId);
    return this.base.transaccion(async (tx) => {
      for (const s of sentenciasDeTrailerParaTablet(completo)) await tx.ejecutar(s.sql, s.valores);
      await guardar(tx, 'trailer.cambiarEstado', { trailerId, estado: 'ACTIVO' });
      return leerTrailer(tx, trailerId);
    });
  }

  cambiarEstadoTrailer(trailerId: string, estado: EstadoTrailer): Promise<TrailerDto> {
    return this.base.transaccion(async (tx) => {
      await guardar(tx, 'trailer.cambiarEstado', { trailerId, estado });
      return leerTrailer(tx, trailerId);
    });
  }

  private async bajarTrailer(trailerId: string): Promise<TrailerParaTabletDto> {
    try {
      return await firstValueFrom(
        this.http.get<TrailerParaTabletDto>(`/api/sync/trailers/${trailerId}`),
      );
    } catch (e) {
      // Es una consulta: si falla, no se guardó nada en ningún lado.
      const sinSenal = e instanceof HttpErrorResponse && (e.status === 0 || e.status === 504);
      throw new AvisoParaUsuario(
        sinSenal || !navigator.onLine
          ? 'Para reabrir este trailer la tablet necesita bajarlo del servidor con sus vales. ' +
              'Inténtalo cuando haya señal.'
          : mensajeDeError(e),
      );
    }
  }
}

/**
 * Arma la operación con su id y la hora de la tablet, la valida con el mismo
 * esquema que el servidor, la aplica y la encola.
 */
async function guardar(
  tx: Transaccion,
  tipo: OperacionLocal['tipo'],
  datos: OperacionLocal['datos'],
): Promise<void> {
  await exigirCarga(tx);
  const op = operacionSchema.parse({
    id: crypto.randomUUID(),
    tipo,
    creadaEn: new Date().toISOString(),
    datos,
  }) as OperacionLocal;
  await aplicarOperacionLocal(tx, op);
  await encolar(tx, op);
}

/**
 * Sin la carga inicial no se captura: no se conoce el último folio del
 * servidor y volver a cargar borraría lo capturado.
 */
async function exigirCarga(tx: Transaccion): Promise<void> {
  const filas = await tx.consultar('SELECT 1 AS si FROM meta WHERE clave = ?', [
    META.snapshotCargadoEn,
  ]);
  if (filas.length === 0) throw new AvisoParaUsuario(MENSAJE_SIN_DATOS);
}

/** El mayor entre el último folio de la tablet y el último que dijo el servidor. */
async function folioMayor(tx: Transaccion): Promise<number> {
  const [fila] = await tx.consultar<{ local: number | null; servidor: string | null }>(
    `SELECT
       (SELECT MAX(folio) FROM tickets) AS local,
       (SELECT valor FROM meta WHERE clave = ?) AS servidor`,
    [META.ultimoFolioServidor],
  );
  return Math.max(fila?.local ?? 0, Number(fila?.servidor ?? 0));
}

async function leerTicket(tx: Transaccion, id: string): Promise<TicketDto> {
  const c = consultasTicketPorId(id);
  const [ticket] = aTicketDtos(
    await tx.consultar(c.tickets.sql, c.tickets.valores),
    await tx.consultar(c.detalles.sql, c.detalles.valores),
  );
  return ticket!;
}

async function leerTrailer(tx: Transaccion, id: string): Promise<TrailerDto> {
  const c = consultasTrailerPorId(id);
  const [trailer] = aTrailerDtos(
    await tx.consultar(c.trailers.sql, c.trailers.valores),
    await tx.consultar(c.lineas.sql, c.lineas.valores),
  );
  return trailer!;
}
