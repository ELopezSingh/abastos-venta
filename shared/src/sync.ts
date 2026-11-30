import { z } from 'zod';
import { idSchema } from './comun.js';
import type { TicketDto } from './ticket.js';
import type { TrailerDto } from './trailer.js';

/** Máximo de operaciones por envío; la tablet manda su cola en lotes de este tamaño. */
export const MAX_OPERACIONES_POR_LOTE = 100;

/**
 * Cuerpo de POST /api/sync. Cada operación se valida por separado en el
 * servidor, para que una mal formada no tumbe todo el lote.
 * Un lote vacío solo registra el contacto de la tablet.
 */
export const loteSyncSchema = z.object({
  operaciones: z
    .array(z.unknown())
    .max(MAX_OPERACIONES_POR_LOTE, `Máximo ${MAX_OPERACIONES_POR_LOTE} operaciones por envío`),
});

/** Campos mínimos para identificar una operación y guardar su rechazo. */
export const sobreOperacionSchema = z.object({
  id: idSchema,
  tipo: z.string().min(1),
  creadaEn: z.iso.datetime({ offset: true }),
  datos: z.unknown(),
});

export type EstadoOperacion = 'APLICADA' | 'YA_APLICADA' | 'RECHAZADA';

export interface ResultadoOperacionDto {
  /** null solo si la operación venía sin un id válido. */
  id: string | null;
  estado: EstadoOperacion;
  /** Motivo del rechazo (null si se aplicó). */
  motivo: string | null;
}

export interface RespuestaSyncDto {
  /** Un resultado por operación, en el mismo orden en que se mandaron. */
  resultados: ResultadoOperacionDto[];
  horaServidor: string;
}

/** Carga inicial de la tablet (GET /api/sync/snapshot). */
export interface SnapshotDto {
  generadoEn: string;
  /** Folio más alto registrado; la tablet sigue desde el siguiente. */
  ultimoFolio: number;
  /**
   * Trailers ACTIVO con su manifiesto y existencias, más los CERRADO que
   * llegaron hoy o tienen ventas de hoy (para el resumen del día).
   */
  trailers: TrailerDto[];
  /**
   * Tickets (vigentes y cancelados) con alguna línea de un trailer activo,
   * más todos los de hoy. "Hoy" es el día en la CDMX en que se generó.
   */
  tickets: TicketDto[];
}

/**
 * Un trailer con todos sus vales (vigentes y cancelados), para que la tablet
 * lo tenga completo (GET /api/sync/trailers/:id). Se usa al reabrir un
 * trailer cerrado que la tablet no tiene completo.
 */
export interface TrailerParaTabletDto {
  trailer: TrailerDto;
  tickets: TicketDto[];
}

// ---------- Consulta desde la web ----------

/** Estado de la sincronización (GET /api/sync/estado). */
export interface EstadoSyncDto {
  /** Último POST /api/sync de la tablet (ISO), aunque no trajera operaciones. null si nunca ha sincronizado. */
  ultimoContacto: string | null;
  /** Operaciones rechazadas pendientes de revisar. */
  rechazadas: number;
}

/** Máximo de rechazos que devuelve GET /api/sync/rechazadas (los más recientes). */
export const MAX_RECHAZADAS_LISTA = 100;

/** Una operación que el servidor rechazó, tal como la mandó la tablet. */
export interface OperacionRechazadaDto {
  id: string;
  tipo: string;
  /** Los datos de la operación tal como llegaron (sin validar si el rechazo fue por datos inválidos). */
  datos: unknown;
  /** Hora en que se hizo la acción en la tablet. */
  creadaEn: string;
  motivo: string;
  /** Cuántas veces la ha mandado la tablet. */
  intentos: number;
  primeraVez: string;
  ultimaVez: string;
}

/** Respuesta de GET /api/sync/rechazadas. */
export interface OperacionesRechazadasDto {
  /** Total de rechazos en el servidor (puede ser mayor que la lista). */
  total: number;
  /** Las más recientes primero (por último intento), hasta MAX_RECHAZADAS_LISTA. */
  operaciones: OperacionRechazadaDto[];
}
