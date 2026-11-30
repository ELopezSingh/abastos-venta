import {
  aPesos,
  calcularLiquidacion,
  calcularResumenDia,
  compararLineas,
  disponiblesDeLinea,
  rangoDelDia,
  type EstadoTicket,
  type EstadoTrailer,
  type LiquidacionTrailerDto,
  type ResumenDiaDto,
  type TicketDto,
  type TrailerDto,
  type TrailerCerradoDto
} from '@abastos/shared';
import type { ValorSql } from '../motor-sqlite';

/**
 * Lecturas de la base local: las consultas SQL y la conversión de sus filas a
 * los mismos DTOs que devuelve el API, para que las pantallas no distingan de
 * dónde vienen. Los cálculos de resumen y liquidación son los de `shared`,
 * igual que en el backend. Las conversiones son funciones puras, para probarlas.
 */

/** Columnas de `trailers` tal como están en la base. */
export interface FilaTrailer {
  id: string;
  viaje: string | null;
  placa: string;
  numero: string;
  invernadero: string;
  chofer: string;
  anden: string;
  costo_anden: number;
  flete: number;
  descarga: number;
  comision_centesimas: number;
  fecha_llegada: string;
  fecha_cierre: string | null;
  estado: EstadoTrailer;
}

/** Línea del manifiesto con las cajas vendidas en vales vigentes. */
export interface FilaLineaManifiesto {
  id: string;
  trailer_id: string;
  producto: string;
  color: string | null;
  tamano: string;
  cajas: number;
  vendidas: number;
}

export interface FilaTicket {
  id: string;
  folio: number;
  fecha: string;
  cliente_nombre: string;
  total: number;
  estado: EstadoTicket;
}

export interface FilaTicketDetalle {
  id: string;
  ticket_id: string;
  manifiesto_detalle_id: string;
  trailer_id: string;
  trailer_numero: string;
  trailer_anden: string;
  producto: string;
  color: string | null;
  tamano: string;
  cajas: number;
  precio_caja: number;
  subtotal: number;
}

/** Detalle de un vale vigente con los datos de su trailer, si está en la tablet. */
export interface FilaDetalleResumen {
  ticket_id: string;
  cajas: number;
  subtotal: number;
  trailer_id: string;
  trailer_numero: string;
  viaje: string | null;
  invernadero: string | null;
}

/** Venta (vigente) de una línea del manifiesto, para la liquidación. */
export interface FilaVentaLiquidacion {
  manifiesto_detalle_id: string;
  ticket_id: string;
  folio: number;
  fecha: string;
  cliente_nombre: string;
  cajas: number;
  precio_caja: number;
  subtotal: number;
}

export interface Consulta {
  sql: string;
  valores: ValorSql[];
}

const COLUMNAS_TRAILER = `id, viaje, placa, numero, invernadero, chofer, anden, costo_anden,
  flete, descarga, comision_centesimas, fecha_llegada, fecha_cierre, estado`;

/** Cajas vendidas en vales vigentes de la línea `m`. */
const VENDIDAS_DE_LINEA = `
  COALESCE((
    SELECT SUM(d.cajas)
    FROM ticket_detalle d
    JOIN tickets t ON t.id = d.ticket_id
    WHERE d.manifiesto_detalle_id = m.id AND t.estado = 'VIGENTE'
  ), 0) AS vendidas`;

/** Rango del día en la CDMX como texto ISO UTC, igual que las fechas guardadas. */
function rangoIso(fecha: string): [string, string] {
  const { desde, hasta } = rangoDelDia(fecha);
  return [desde.toISOString(), hasta.toISOString()];
}

/** Comisión en centésimas (1250) → porcentaje (12.5). */
const aPorcentaje = (centesimas: number) => centesimas / 100;

// ---------- Trailers (Trailers activos y Vender) ----------

/** Trailers de un estado, del más reciente al más antiguo (como el API). */
export function consultasTrailers(estado: EstadoTrailer): { trailers: Consulta; lineas: Consulta } {
  return {
    trailers: {
      sql: `SELECT ${COLUMNAS_TRAILER} FROM trailers WHERE estado = ? ORDER BY fecha_llegada DESC`,
      valores: [estado],
    },
    lineas: {
      sql: `SELECT m.id, m.trailer_id, m.producto, m.color, m.tamano, m.cajas, ${VENDIDAS_DE_LINEA}
            FROM manifiesto_detalle m
            JOIN trailers tr ON tr.id = m.trailer_id
            WHERE tr.estado = ?`,
      valores: [estado],
    },
  };
}

/** Un trailer por id (con sus líneas), para devolverlo después de guardarlo. */
export function consultasTrailerPorId(id: string): { trailers: Consulta; lineas: Consulta } {
  return {
    trailers: { sql: `SELECT ${COLUMNAS_TRAILER} FROM trailers WHERE id = ?`, valores: [id] },
    lineas: {
      sql: `SELECT m.id, m.trailer_id, m.producto, m.color, m.tamano, m.cajas, ${VENDIDAS_DE_LINEA}
            FROM manifiesto_detalle m
            WHERE m.trailer_id = ?`,
      valores: [id],
    },
  };
}

/** Respeta el orden de `trailers`; las líneas se ordenan con `compararLineas`. */
export function aTrailerDtos(
  trailers: readonly FilaTrailer[],
  lineas: readonly FilaLineaManifiesto[],
): TrailerDto[] {
  const porTrailer = agrupar(lineas, (l) => l.trailer_id);
  return trailers.map((t) => {
    const manifiesto = (porTrailer.get(t.id) ?? [])
      .map((l) => ({
        id: l.id,
        producto: l.producto,
        color: l.color,
        tamano: l.tamano,
        cajas: l.cajas,
        vendidas: l.vendidas,
        disponibles: disponiblesDeLinea(l.cajas, l.vendidas),
      }))
      .sort(compararLineas);
    const suma = (campo: 'cajas' | 'vendidas' | 'disponibles') =>
      manifiesto.reduce((acc, l) => acc + l[campo], 0);

    return {
      id: t.id,
      viaje: t.viaje,
      placa: t.placa,
      numero: t.numero,
      invernadero: t.invernadero,
      chofer: t.chofer,
      anden: t.anden,
      costoAnden: aPesos(t.costo_anden),
      flete: aPesos(t.flete),
      descarga: aPesos(t.descarga),
      comisionPorcentaje: aPorcentaje(t.comision_centesimas),
      fechaLlegada: t.fecha_llegada,
      fechaCierre: t.fecha_cierre,
      estado: t.estado,
      manifiesto,
      totales: {
        cajas: suma('cajas'),
        vendidas: suma('vendidas'),
        disponibles: suma('disponibles'),
      },
    };
  });
}

// ---------- Trailers cerrados (pestaña Cerrados) ----------

export interface FilaTrailerCerrado {
  id: string;
  viaje: string | null;
  numero: string;
  invernadero: string;
  placa: string;
  fecha_llegada: string;
  fecha_cierre: string | null;
  cajas: number;
  vendidas: number;
}

/** Texto para LIKE: busca en cualquier parte y trata % y _ como letras. */
const patronLike = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Cerrados que la tablet tiene completos: los que se cerraron después de la
 * última carga. Mismo orden y búsqueda que GET /api/trailers/cerrados.
 */
export function consultaCerradosEnTablet(q: string, cargadoEn: string): Consulta {
  const busqueda = q
    ? `AND (${['viaje', 'numero', 'invernadero', 'placa']
        .map((c) => `t.${c} LIKE ? ESCAPE '\\'`)
        .join(' OR ')})`
    : '';
  return {
    sql: `SELECT t.id, t.viaje, t.numero, t.invernadero, t.placa, t.fecha_llegada, t.fecha_cierre,
            COALESCE((SELECT SUM(m.cajas) FROM manifiesto_detalle m WHERE m.trailer_id = t.id), 0)
              AS cajas,
            COALESCE((
              SELECT SUM(d.cajas)
              FROM ticket_detalle d
              JOIN tickets k ON k.id = d.ticket_id
              JOIN manifiesto_detalle m ON m.id = d.manifiesto_detalle_id
              WHERE m.trailer_id = t.id AND k.estado = 'VIGENTE'
            ), 0) AS vendidas
          FROM trailers t
          WHERE t.estado = 'CERRADO' AND t.fecha_cierre >= ? ${busqueda}
          ORDER BY t.fecha_cierre DESC, t.fecha_llegada DESC, t.id DESC`,
    valores: [cargadoEn, ...(q ? Array<string>(4).fill(patronLike(q)) : [])],
  };
}

/** Ids de los trailers que la tablet tiene completos: activos o cerrados después de la carga. */
export function consultaIdsCompletos(cargadoEn: string): Consulta {
  return {
    sql: "SELECT id FROM trailers WHERE estado = 'ACTIVO' OR fecha_cierre >= ?",
    valores: [cargadoEn],
  };
}

export function aTrailerCerradoDtos(filas: readonly FilaTrailerCerrado[]): TrailerCerradoDto[] {
  return filas.map((t) => ({
    id: t.id,
    viaje: t.viaje,
    numero: t.numero,
    invernadero: t.invernadero,
    placa: t.placa,
    fechaLlegada: t.fecha_llegada,
    fechaCierre: t.fecha_cierre,
    cajas: t.cajas,
    vendidas: t.vendidas,
  }));
}

// ---------- Vales de un día ----------

/** Vales (vigentes y cancelados) de un día AAAA-MM-DD, del folio más alto al más bajo. */
export function consultasValesDelDia(fecha: string): { tickets: Consulta; detalles: Consulta } {
  const rango = rangoIso(fecha);
  return {
    tickets: {
      sql: `SELECT id, folio, fecha, cliente_nombre, total, estado
            FROM tickets
            WHERE fecha >= ? AND fecha < ?
            ORDER BY folio DESC`,
      valores: rango,
    },
    detalles: {
      sql: `SELECT d.id, d.ticket_id, d.manifiesto_detalle_id, d.trailer_id, d.trailer_numero,
              d.trailer_anden, d.producto, d.color, d.tamano, d.cajas, d.precio_caja, d.subtotal
            FROM ticket_detalle d
            JOIN tickets t ON t.id = d.ticket_id
            WHERE t.fecha >= ? AND t.fecha < ?`,
      valores: rango,
    },
  };
}

/** Un vale por id (con su detalle), para devolverlo después de guardarlo. */
export function consultasTicketPorId(id: string): { tickets: Consulta; detalles: Consulta } {
  return {
    tickets: {
      sql: 'SELECT id, folio, fecha, cliente_nombre, total, estado FROM tickets WHERE id = ?',
      valores: [id],
    },
    detalles: {
      sql: `SELECT id, ticket_id, manifiesto_detalle_id, trailer_id, trailer_numero, trailer_anden,
              producto, color, tamano, cajas, precio_caja, subtotal
            FROM ticket_detalle
            WHERE ticket_id = ?`,
      valores: [id],
    },
  };
}

/** Respeta el orden de `tickets`; las líneas se ordenan con `compararLineas`. */
export function aTicketDtos(
  tickets: readonly FilaTicket[],
  detalles: readonly FilaTicketDetalle[],
): TicketDto[] {
  const porTicket = agrupar(detalles, (d) => d.ticket_id);
  return tickets.map((t) => {
    const lineas = (porTicket.get(t.id) ?? [])
      .map((d) => ({
        id: d.id,
        manifiestoDetalleId: d.manifiesto_detalle_id,
        trailer: { id: d.trailer_id, numero: d.trailer_numero, anden: d.trailer_anden },
        producto: d.producto,
        color: d.color,
        tamano: d.tamano,
        cajas: d.cajas,
        precioCaja: aPesos(d.precio_caja),
        subtotal: aPesos(d.subtotal),
      }))
      .sort(compararLineas);

    return {
      id: t.id,
      folio: t.folio,
      fecha: t.fecha,
      clienteNombre: t.cliente_nombre,
      estado: t.estado,
      total: aPesos(t.total),
      totalCajas: lineas.reduce((acc, l) => acc + l.cajas, 0),
      lineas,
    };
  });
}

// ---------- Resumen del día ----------

export function consultasResumenDia(fecha: string): {
  tickets: Consulta;
  detalles: Consulta;
  gastosAnden: Consulta;
} {
  const rango = rangoIso(fecha);
  return {
    tickets: {
      sql: `SELECT id, total FROM tickets
            WHERE estado = 'VIGENTE' AND fecha >= ? AND fecha < ?`,
      valores: rango,
    },
    // LEFT JOIN: el trailer de una línea podría no estar en la tablet.
    detalles: {
      sql: `SELECT d.ticket_id, d.cajas, d.subtotal, d.trailer_id, d.trailer_numero,
              tr.viaje, tr.invernadero
            FROM ticket_detalle d
            JOIN tickets t ON t.id = d.ticket_id
            LEFT JOIN trailers tr ON tr.id = d.trailer_id
            WHERE t.estado = 'VIGENTE' AND t.fecha >= ? AND t.fecha < ?`,
      valores: rango,
    },
    // Costo de andén de los trailers que llegaron ese día (activos o cerrados).
    gastosAnden: {
      sql: `SELECT COALESCE(SUM(costo_anden), 0) AS gastos_anden FROM trailers
            WHERE fecha_llegada >= ? AND fecha_llegada < ?`,
      valores: rango,
    },
  };
}

export function aResumenDia(
  fecha: string,
  tickets: readonly { id: string; total: number }[],
  detalles: readonly FilaDetalleResumen[],
  gastosAnden: number,
): ResumenDiaDto {
  const porTicket = agrupar(detalles, (d) => d.ticket_id);
  return calcularResumenDia(
    fecha,
    tickets.map((t) => ({
      total: t.total,
      detalles: (porTicket.get(t.id) ?? []).map((d) => ({
        cajas: d.cajas,
        subtotal: d.subtotal,
        // Si el trailer no está en la tablet, se muestra con lo que guarda el vale.
        trailer: {
          id: d.trailer_id,
          viaje: d.viaje,
          numero: d.trailer_numero,
          invernadero: d.invernadero ?? '',
        },
      })),
    })),
    gastosAnden,
  );
}

// ---------- Liquidación de un trailer ----------

export function consultasLiquidacion(trailerId: string): {
  trailer: Consulta;
  lineas: Consulta;
  ventas: Consulta;
} {
  return {
    trailer: {
      sql: `SELECT ${COLUMNAS_TRAILER} FROM trailers WHERE id = ?`,
      valores: [trailerId],
    },
    lineas: {
      sql: `SELECT m.id, m.trailer_id, m.producto, m.color, m.tamano, m.cajas, ${VENDIDAS_DE_LINEA}
            FROM manifiesto_detalle m
            WHERE m.trailer_id = ?`,
      valores: [trailerId],
    },
    ventas: {
      sql: `SELECT d.manifiesto_detalle_id, t.id AS ticket_id, t.folio, t.fecha, t.cliente_nombre,
              d.cajas, d.precio_caja, d.subtotal
            FROM ticket_detalle d
            JOIN tickets t ON t.id = d.ticket_id
            JOIN manifiesto_detalle m ON m.id = d.manifiesto_detalle_id
            WHERE m.trailer_id = ? AND t.estado = 'VIGENTE'`,
      valores: [trailerId],
    },
  };
}

export function aLiquidacion(
  trailer: FilaTrailer,
  lineas: readonly FilaLineaManifiesto[],
  ventas: readonly FilaVentaLiquidacion[],
): LiquidacionTrailerDto {
  const porLinea = agrupar(ventas, (v) => v.manifiesto_detalle_id);
  const calculo = calcularLiquidacion(
    lineas.map((l) => ({
      producto: l.producto,
      color: l.color,
      tamano: l.tamano,
      cajas: l.cajas,
      ventas: (porLinea.get(l.id) ?? []).map((v) => ({
        ticketId: v.ticket_id,
        folio: v.folio,
        fecha: v.fecha,
        clienteNombre: v.cliente_nombre,
        cajas: v.cajas,
        precioCaja: v.precio_caja,
        subtotal: v.subtotal,
      })),
    })),
    {
      flete: trailer.flete,
      piso: trailer.costo_anden,
      descarga: trailer.descarga,
      comisionPorcentaje: aPorcentaje(trailer.comision_centesimas),
    },
  );

  return {
    trailer: {
      id: trailer.id,
      viaje: trailer.viaje,
      numero: trailer.numero,
      placa: trailer.placa,
      invernadero: trailer.invernadero,
      chofer: trailer.chofer,
      anden: trailer.anden,
      fechaLlegada: trailer.fecha_llegada,
      fechaCierre: trailer.fecha_cierre,
      estado: trailer.estado,
    },
    ...calculo,
  };
}

// ---------- Utilidades ----------

function agrupar<T>(filas: readonly T[], llave: (fila: T) => string): Map<string, T[]> {
  const grupos = new Map<string, T[]>();
  for (const fila of filas) {
    const k = llave(fila);
    const grupo = grupos.get(k);
    if (grupo) grupo.push(fila);
    else grupos.set(k, [fila]);
  }
  return grupos;
}
