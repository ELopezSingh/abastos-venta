/**
 * Prueba la sincronización y el snapshot contra la base LOCAL.
 * Crea datos de prueba con ids propios y al final los borra.
 *
 * Uso (desde backend/): npx tsx scripts/probar-sync.ts
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/prisma.js';
import {
  estadoSync,
  listarRechazadas,
  sincronizar,
  snapshot,
  trailerParaTablet,
} from '../src/modules/sync/sync.service.js';

let fallas = 0;
function comprobar(ok: boolean, texto: string) {
  console.log(`${ok ? '✓' : '✗'} ${texto}`);
  if (!ok) fallas++;
}

// Como si la tablet lo hubiera hecho sin señal.
const manana = '2026-11-10T07:15:00-06:00';
const tarde = '2026-11-10T18:00:00-06:00';

const trailerId = randomUUID();
const rojo = randomUUID();
const ticketId = randomUUID();

// 6b: trailers cerrados hoy (uno llegó hoy; el otro llegó antes y vendió hoy).
const llegoHoy = randomUUID();
const lineaLlegoHoy = randomUUID();
const vendioHoy = randomUUID();
const lineaVendioHoy = randomUUID();

const opIds: string[] = [];
const op = (tipo: string, datos: unknown, creadaEn = manana) => {
  const id = randomUUID();
  opIds.push(id);
  return { id, tipo, creadaEn, datos };
};
const venta = (id: string, folio: number, cajas: number, precioCaja = 10, linea = rojo) => ({
  id,
  folio,
  clienteNombre: 'PRUEBA',
  lineas: [{ id: randomUUID(), manifiestoDetalleId: linea, cajas, precioCaja }],
});
const altaDePrueba = (id: string, linea: string, numero: string, creadaEn: string) =>
  op(
    'trailer.crear',
    {
      id,
      viaje: `PRUEBA-${numero}`,
      placa: 'PRUEBA',
      numero,
      invernadero: 'Prueba',
      chofer: 'Prueba',
      anden: '0',
      costoAnden: 100,
      manifiesto: [{ id: linea, producto: 'Morrón', color: 'Rojo', tamano: 'XL', cajas: 5 }],
    },
    creadaEn,
  );

const contactoAntes = await prisma.estadoSync.findUnique({ where: { id: 1 } });
const rechazosAntes = await prisma.operacionRechazada.count();
const { _max } = await prisma.ticket.aggregate({ _max: { folio: true } });
const folio = (_max.folio ?? 0) + 1;

try {
  // 1. Alta de trailer y venta en el mismo lote.
  const alta = op('trailer.crear', {
    id: trailerId,
    viaje: 'PRUEBA-SYNC',
    placa: 'PRUEBA',
    numero: 'PRUEBA-S',
    invernadero: 'Prueba',
    chofer: 'Prueba',
    anden: '0',
    costoAnden: 350,
    manifiesto: [{ id: rojo, producto: 'Morrón', color: 'Rojo', tamano: 'XL', cajas: 10 }],
  });
  const primera = op('ticket.crear', venta(ticketId, folio, 3, 33.33));
  let r = await sincronizar({ operaciones: [alta, primera] });
  comprobar(
    r.resultados.every((x) => x.estado === 'APLICADA'),
    'aplica el alta del trailer y la venta',
  );
  const tk = await prisma.ticket.findUnique({ where: { id: ticketId } });
  comprobar(
    tk?.folio === folio && tk.fecha.getTime() === new Date(manana).getTime(),
    `la venta conserva el folio (${folio}) y la hora de la tablet`,
  );
  comprobar(tk?.total.toFixed(2) === '99.99', 'total exacto: 99.99');

  // 2. Reenvío del mismo lote (la tablet no recibió la respuesta).
  r = await sincronizar({ operaciones: [alta, primera] });
  comprobar(
    r.resultados.every((x) => x.estado === 'YA_APLICADA'),
    'un reenvío no aplica nada dos veces',
  );
  comprobar(
    (await prisma.ticket.count({ where: { folio } })) === 1,
    'sigue habiendo un solo ticket con ese folio',
  );

  // 3. Rechazos sin detener el lote.
  const folioRepetido = op('ticket.crear', venta(randomUUID(), folio, 1));
  const deMas = op('ticket.crear', venta(randomUUID(), folio + 1, 8));
  const desconocida = op('ticket.borrar', { ticketId });
  const malFormada = { tipo: 'ticket.cancelar', datos: { ticketId } }; // sin id ni hora
  const correccion = op('linea.actualizar', { trailerId, lineaId: rojo, cambios: { cajas: 12 } });
  r = await sincronizar({
    operaciones: [folioRepetido, deMas, desconocida, malFormada, correccion],
  });
  const [a, b, c, d, e] = r.resultados;
  comprobar(
    a?.estado === 'RECHAZADA' && !!a.motivo?.includes('ya lo tiene otro ticket'),
    `folio repetido → "${a?.motivo}"`,
  );
  comprobar(
    b?.estado === 'RECHAZADA' && !!b.motivo?.includes('Solo quedan 7'),
    `sin existencias → "${b?.motivo}"`,
  );
  comprobar(
    c?.estado === 'RECHAZADA' && !!c.motivo?.includes('desconocido'),
    `tipo desconocido → "${c?.motivo}"`,
  );
  comprobar(d?.estado === 'RECHAZADA' && d.id === null, `mal formada → "${d?.motivo}"`);
  comprobar(e?.estado === 'APLICADA', 'sigue con las demás después de un rechazo');
  comprobar(
    (await prisma.operacionRechazada.count({ where: { id: { in: opIds } } })) === 3,
    'guarda en el servidor los 3 rechazos que traen id',
  );

  // 4. Un rechazo reenviado suma intentos.
  await sincronizar({ operaciones: [folioRepetido] });
  const rechazo = await prisma.operacionRechazada.findUnique({ where: { id: folioRepetido.id } });
  comprobar(rechazo?.intentos === 2, 'un rechazo reenviado suma intentos');

  // 4b. Lo que consulta la web: estado y lista de rechazos.
  let estado = await estadoSync();
  comprobar(
    estado.rechazadas === rechazosAntes + 3,
    `estado: cuenta los rechazos (${estado.rechazadas})`,
  );
  let lista = await listarRechazadas();
  const primero = lista.operaciones[0];
  comprobar(
    primero?.id === folioRepetido.id &&
      primero.intentos === 2 &&
      primero.motivo.includes('ya lo tiene otro ticket') &&
      primero.creadaEn === new Date(manana).toISOString(),
    'rechazadas: la más reciente primero, con motivo, intentos y hora de la tablet',
  );
  comprobar(lista.total === estado.rechazadas, 'rechazadas: el total coincide con el estado');

  // 4c. Una rechazada que después pasa (ya hay cajas tras la corrección) sale de la lista.
  r = await sincronizar({ operaciones: [deMas] });
  comprobar(
    r.resultados[0]?.estado === 'APLICADA',
    'reenviar una rechazada que ya cuadra la aplica',
  );
  estado = await estadoSync();
  lista = await listarRechazadas();
  comprobar(
    estado.rechazadas === rechazosAntes + 2 && !lista.operaciones.some((x) => x.id === deMas.id),
    'al aplicarse, sale de las rechazadas',
  );

  // 5. Snapshot.
  const s = await snapshot();
  comprobar(
    s.trailers.some((t) => t.id === trailerId),
    'el snapshot trae el trailer activo',
  );
  comprobar(
    s.tickets.some((t) => t.id === ticketId),
    'el snapshot trae sus tickets',
  );
  comprobar(s.ultimoFolio === folio + 1, `el snapshot trae el último folio (${s.ultimoFolio})`);

  // 6. Cancelar y cerrar con la hora de la tablet.
  r = await sincronizar({
    operaciones: [
      op('ticket.cancelar', { ticketId }),
      op('trailer.cambiarEstado', { trailerId, estado: 'CERRADO' }, tarde),
    ],
  });
  comprobar(
    r.resultados.every((x) => x.estado === 'APLICADA'),
    'cancela el ticket y cierra el trailer',
  );
  const t = await prisma.trailer.findUnique({ where: { id: trailerId } });
  comprobar(
    t?.fechaCierre?.getTime() === new Date(tarde).getTime(),
    'el cierre guarda la hora de la tablet',
  );
  const s2 = await snapshot();
  comprobar(
    !s2.trailers.some((x) => x.id === trailerId),
    'un trailer cerrado ya no viene en el snapshot',
  );

  // 6a. Un trailer cerrado se puede bajar completo para reabrirlo en la tablet.
  const completo = await trailerParaTablet(trailerId);
  comprobar(
    completo.trailer.estado === 'CERRADO' &&
      completo.tickets.some((x) => x.id === ticketId && x.estado === 'CANCELADO'),
    'trailers/:id trae el trailer cerrado con todos sus vales, también los cancelados',
  );
  comprobar(
    completo.tickets.length === 2 && completo.trailer.totales.vendidas === 8,
    `trailers/:id trae sus 2 vales y sus existencias (${completo.tickets.length} vales, ${completo.trailer.totales.vendidas} vendidas)`,
  );
  try {
    await trailerParaTablet(randomUUID());
    comprobar(false, 'trailers/:id de un trailer que no existe responde 404');
  } catch (e) {
    comprobar(
      (e as { status?: number }).status === 404,
      'trailers/:id de un trailer que no existe responde 404',
    );
  }

  // 6b. Lo de hoy viene completo aunque su trailer ya esté cerrado.
  const ahora = new Date().toISOString();
  const valeLlegoHoy = randomUUID();
  const valeVendioHoy = randomUUID();
  r = await sincronizar({
    operaciones: [
      altaDePrueba(llegoHoy, lineaLlegoHoy, 'PRUEBA-H', ahora),
      altaDePrueba(vendioHoy, lineaVendioHoy, 'PRUEBA-V', manana),
      op('ticket.crear', venta(valeLlegoHoy, folio + 2, 1, 10, lineaLlegoHoy), ahora),
      op('ticket.crear', venta(valeVendioHoy, folio + 3, 1, 10, lineaVendioHoy), ahora),
      op('trailer.cambiarEstado', { trailerId: llegoHoy, estado: 'CERRADO' }, ahora),
      op('trailer.cambiarEstado', { trailerId: vendioHoy, estado: 'CERRADO' }, ahora),
    ],
  });
  comprobar(
    r.resultados.every((x) => x.estado === 'APLICADA'),
    'vende y cierra hoy dos trailers de prueba',
  );
  const s3 = await snapshot();
  const enS3 = (id: string) => s3.trailers.find((x) => x.id === id);
  comprobar(
    enS3(llegoHoy)?.estado === 'CERRADO',
    'el snapshot trae un trailer cerrado que llegó hoy',
  );
  comprobar(
    enS3(vendioHoy)?.estado === 'CERRADO',
    'el snapshot trae un trailer cerrado que vendió hoy, aunque llegó otro día',
  );
  comprobar(
    [valeLlegoHoy, valeVendioHoy].every((id) => s3.tickets.some((x) => x.id === id)),
    'el snapshot trae los vales de hoy de trailers cerrados',
  );
  comprobar(
    !enS3(trailerId) && !s3.tickets.some((x) => x.id === ticketId),
    'lo cerrado de otros días sigue sin venir',
  );

  // 7. Un lote vacío registra el contacto.
  const antes = Date.now();
  await sincronizar({ operaciones: [] });
  const contacto = await prisma.estadoSync.findUnique({ where: { id: 1 } });
  comprobar(
    (contacto?.ultimoContacto.getTime() ?? 0) >= antes - 1000,
    'un lote vacío registra el contacto',
  );

  const { ultimoContacto } = await estadoSync();
  comprobar(
    ultimoContacto === contacto?.ultimoContacto.toISOString(),
    `estado: trae el último contacto (${ultimoContacto})`,
  );

  // 8. Más de 100 operaciones.
  try {
    await sincronizar({ operaciones: new Array(101).fill({}) });
    comprobar(false, 'rechaza lotes de más de 100 operaciones');
  } catch {
    comprobar(true, 'rechaza lotes de más de 100 operaciones');
  }
} finally {
  // ---------- Limpieza ----------
  await prisma.ticket.deleteMany({
    where: {
      detalles: {
        some: { manifiestoDetalleId: { in: [rojo, lineaLlegoHoy, lineaVendioHoy] } },
      },
    },
  });
  // Borra su manifiesto en cascada.
  await prisma.trailer.deleteMany({ where: { id: { in: [trailerId, llegoHoy, vendioHoy] } } });
  await prisma.operacionSync.deleteMany({ where: { id: { in: opIds } } });
  await prisma.operacionRechazada.deleteMany({ where: { id: { in: opIds } } });
  if (contactoAntes) {
    await prisma.estadoSync.update({
      where: { id: 1 },
      data: { ultimoContacto: contactoAntes.ultimoContacto },
    });
  } else {
    await prisma.estadoSync.deleteMany({ where: { id: 1 } });
  }
  console.log(
    fallas
      ? `\n${fallas} comprobación(es) fallaron. Los datos de prueba se borraron.`
      : '\nTodo bien. Los datos de prueba se borraron.',
  );
  process.exitCode = fallas ? 1 : 0;
  await prisma.$disconnect();
}
