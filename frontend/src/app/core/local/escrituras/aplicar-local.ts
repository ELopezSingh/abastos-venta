import {
  aCentavos,
  cajasPedidasPorLinea,
  ErrorDeRegla,
  fechaCierrePara,
  formatearFolio,
  normalizarColor,
  prepararTicket,
  validarCancelacion,
  VALORES_POR_DEFECTO_TRAILER,
  type DatosCrearTicket,
  type DatosCrearTrailer,
  type EstadoTicket,
  type EstadoTrailer,
  type LineaManifiestoParaVenta,
  type Operacion,
} from '@abastos/shared';
import type { Transaccion } from '../base-local.service';
import { aCentesimas } from '../snapshot-local';

/**
 * Operaciones que la tablet aplica en su base: las que tienen pantalla.
 * `trailer.actualizar` y `linea.*` las acepta el servidor, pero la tablet
 * todavía no las crea (se agregan cuando tengan pantalla).
 */
export type OperacionLocal = Extract<
  Operacion,
  { tipo: 'ticket.crear' | 'ticket.cancelar' | 'trailer.crear' | 'trailer.cambiarEstado' }
>;

/**
 * Aplica una operación en la base de la tablet, con las mismas reglas que el
 * servidor (las de `shared`). Si una regla no se cumple lanza `ErrorDeRegla`
 * antes de escribir nada. Va dentro de la transacción que también la encola.
 *
 * `op` debe venir validada con `operacionSchema` (textos recortados, etc.).
 */
export async function aplicarOperacionLocal(tx: Transaccion, op: OperacionLocal): Promise<void> {
  // La hora de la tablet: la venta, la llegada o el cierre cuentan para ese momento.
  const hora = new Date(op.creadaEn);
  switch (op.tipo) {
    case 'ticket.crear':
      return crearTicket(tx, op.datos, hora);
    case 'ticket.cancelar':
      return cancelarTicket(tx, op.datos.ticketId);
    case 'trailer.crear':
      return crearTrailer(tx, op.datos, hora);
    case 'trailer.cambiarEstado':
      return cambiarEstado(tx, op.datos.trailerId, op.datos.estado, hora);
    default: {
      // Si se agrega un tipo y falta aquí, TypeScript marca error.
      const sinManejar: never = op;
      throw new Error(`Operación sin manejar: ${JSON.stringify(sinManejar)}`);
    }
  }
}

/** "?, ?, ?" para un IN con `n` valores. */
const marcas = (n: number) => Array(n).fill('?').join(', ');

async function existe(tx: Transaccion, tabla: string, id: string): Promise<boolean> {
  const filas = await tx.consultar(`SELECT 1 AS si FROM ${tabla} WHERE id = ?`, [id]);
  return filas.length > 0;
}

// ---------- Vales ----------

interface FilaLineaVenta {
  id: string;
  producto: string;
  color: string | null;
  tamano: string;
  cajas: number;
  trailer_id: string;
  trailer_numero: string;
  trailer_anden: string;
  trailer_estado: EstadoTrailer;
}

async function crearTicket(tx: Transaccion, d: DatosCrearTicket, hora: Date): Promise<void> {
  const ids = [...cajasPedidasPorLinea(d.lineas).keys()];

  // 1. Las líneas del manifiesto con su trailer, y lo ya vendido (solo vales vigentes).
  const lineas = await tx.consultar<FilaLineaVenta>(
    `SELECT m.id, m.producto, m.color, m.tamano, m.cajas, t.id AS trailer_id,
       t.numero AS trailer_numero, t.anden AS trailer_anden, t.estado AS trailer_estado
     FROM manifiesto_detalle m
     JOIN trailers t ON t.id = m.trailer_id
     WHERE m.id IN (${marcas(ids.length)})`,
    ids,
  );
  const vendidas = await tx.consultar<{ id: string; vendidas: number }>(
    `SELECT d.manifiesto_detalle_id AS id, SUM(d.cajas) AS vendidas
     FROM ticket_detalle d
     JOIN tickets t ON t.id = d.ticket_id
     WHERE t.estado = 'VIGENTE' AND d.manifiesto_detalle_id IN (${marcas(ids.length)})
     GROUP BY d.manifiesto_detalle_id`,
    ids,
  );
  const porId = new Map(lineas.map((l) => [l.id, l]));

  // 2. Reglas compartidas: existencia, trailer activo, existencias e importes.
  const { detalles, total } = prepararTicket(
    d.lineas,
    new Map<string, LineaManifiestoParaVenta>(
      lineas.map((l) => [
        l.id,
        { ...l, trailer: { numero: l.trailer_numero, estado: l.trailer_estado } },
      ]),
    ),
    new Map(vendidas.map((v) => [v.id, v.vendidas])),
  );

  // 3. Que no se repitan el vale ni su folio (mismos mensajes que el servidor).
  if (await existe(tx, 'tickets', d.id)) {
    throw new ErrorDeRegla('CONFLICTO', 'Ese ticket ya está registrado');
  }
  const conFolio = await tx.consultar('SELECT 1 AS si FROM tickets WHERE folio = ?', [d.folio]);
  if (conFolio.length > 0) {
    throw new ErrorDeRegla(
      'CONFLICTO',
      `El folio ${formatearFolio(d.folio)} ya lo tiene otro ticket`,
    );
  }

  // 4. Guardar. El detalle copia trailer, producto, color y tamaño de la línea.
  await tx.ejecutar(
    `INSERT INTO tickets (id, folio, fecha, cliente_nombre, total, estado)
     VALUES (?, ?, ?, ?, ?, 'VIGENTE')`,
    [d.id, d.folio, hora.toISOString(), d.clienteNombre, total],
  );
  for (const [i, det] of detalles.entries()) {
    const linea = porId.get(det.manifiestoDetalleId)!;
    await tx.ejecutar(
      `INSERT INTO ticket_detalle (id, ticket_id, manifiesto_detalle_id, trailer_id,
         trailer_numero, trailer_anden, producto, color, tamano, cajas, precio_caja, subtotal)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.lineas[i]!.id,
        d.id,
        det.manifiestoDetalleId,
        linea.trailer_id,
        linea.trailer_numero,
        linea.trailer_anden,
        linea.producto,
        linea.color,
        linea.tamano,
        det.cajas,
        det.precioCaja,
        det.subtotal,
      ],
    );
  }
}

async function cancelarTicket(tx: Transaccion, id: string): Promise<void> {
  const [ticket] = await tx.consultar<{ estado: EstadoTicket; folio: number }>(
    'SELECT estado, folio FROM tickets WHERE id = ?',
    [id],
  );
  if (!ticket) throw new ErrorDeRegla('NO_ENCONTRADO', 'No existe ese ticket');
  validarCancelacion(ticket);
  await tx.ejecutar("UPDATE tickets SET estado = 'CANCELADO' WHERE id = ?", [id]);
}

// ---------- Trailers ----------

async function crearTrailer(tx: Transaccion, d: DatosCrearTrailer, hora: Date): Promise<void> {
  if (await existe(tx, 'trailers', d.id)) {
    throw new ErrorDeRegla('CONFLICTO', 'Ese trailer ya está registrado');
  }
  const porDefecto = VALORES_POR_DEFECTO_TRAILER;
  await tx.ejecutar(
    `INSERT INTO trailers (id, viaje, placa, numero, invernadero, chofer, anden, costo_anden,
       flete, descarga, comision_centesimas, fecha_llegada, fecha_cierre, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'ACTIVO')`,
    [
      d.id,
      d.viaje,
      d.placa,
      d.numero,
      d.invernadero,
      d.chofer,
      d.anden,
      aCentavos(d.costoAnden),
      aCentavos(d.flete ?? porDefecto.flete),
      aCentavos(d.descarga ?? porDefecto.descarga),
      aCentesimas(d.comisionPorcentaje ?? porDefecto.comisionPorcentaje),
      hora.toISOString(),
    ],
  );
  for (const l of d.manifiesto) {
    if (await existe(tx, 'manifiesto_detalle', l.id)) {
      throw new ErrorDeRegla('CONFLICTO', 'Esa línea del manifiesto ya está registrada');
    }
    await tx.ejecutar(
      `INSERT INTO manifiesto_detalle (id, trailer_id, producto, color, tamano, cajas)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [l.id, d.id, l.producto, normalizarColor(l.color), l.tamano, l.cajas],
    );
  }
}

async function cambiarEstado(
  tx: Transaccion,
  id: string,
  estado: EstadoTrailer,
  hora: Date,
): Promise<void> {
  if (!(await existe(tx, 'trailers', id))) {
    throw new ErrorDeRegla('NO_ENCONTRADO', 'No existe ese trailer');
  }
  const cierre = fechaCierrePara(estado, hora);
  await tx.ejecutar('UPDATE trailers SET estado = ?, fecha_cierre = ? WHERE id = ?', [
    estado,
    cierre ? cierre.toISOString() : null,
    id,
  ]);
}
