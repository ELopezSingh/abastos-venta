import {
  aLiquidacion,
  aResumenDia,
  aTicketDtos,
  aTrailerDtos,
  consultasValesDelDia,
  type FilaDetalleResumen,
  type FilaLineaManifiesto,
  type FilaTicket,
  type FilaTicketDetalle,
  type FilaTrailer,
  type FilaVentaLiquidacion,
} from './lecturas-sql';

const trailer: FilaTrailer = {
  id: 'tr-1',
  viaje: 'HORTI-01',
  placa: 'ABC-123',
  numero: 'T-46',
  invernadero: 'Invernadero',
  chofer: 'Juan',
  anden: '12',
  costo_anden: 150050,
  flete: 30000,
  descarga: 25025,
  comision_centesimas: 1250,
  fecha_llegada: '2026-11-26T14:00:00.000Z',
  fecha_cierre: null,
  estado: 'ACTIVO',
};

// Desordenadas a propósito: deben salir por producto, color y tamaño.
const lineas: FilaLineaManifiesto[] = [
  {
    id: 'li-2',
    trailer_id: 'tr-1',
    producto: 'Morrón',
    color: 'Rojo',
    tamano: 'LG',
    cajas: 50,
    vendidas: 0,
  },
  {
    id: 'li-1',
    trailer_id: 'tr-1',
    producto: 'Morrón',
    color: 'Rojo',
    tamano: 'XL',
    cajas: 100,
    vendidas: 5,
  },
  {
    id: 'li-9',
    trailer_id: 'otro',
    producto: 'Morrón',
    color: 'Rojo',
    tamano: 'XL',
    cajas: 1,
    vendidas: 0,
  },
];

describe('aTrailerDtos', () => {
  const [dto] = aTrailerDtos([trailer], lineas);

  it('convierte centavos a pesos y centésimas a porcentaje', () => {
    expect(dto.costoAnden).toBe(1500.5);
    expect(dto.flete).toBe(300);
    expect(dto.descarga).toBe(250.25);
    expect(dto.comisionPorcentaje).toBe(12.5);
  });

  it('arma el manifiesto del trailer en orden, con existencias y totales', () => {
    expect(dto.manifiesto.map((l) => [l.id, l.vendidas, l.disponibles])).toEqual([
      ['li-1', 5, 95],
      ['li-2', 0, 50],
    ]);
    expect(dto.totales).toEqual({ cajas: 150, vendidas: 5, disponibles: 145 });
  });

  it('un trailer sin líneas queda con el manifiesto vacío', () => {
    expect(aTrailerDtos([trailer], [])[0].totales).toEqual({
      cajas: 0,
      vendidas: 0,
      disponibles: 0,
    });
  });
});

describe('aTicketDtos', () => {
  const tickets: FilaTicket[] = [
    {
      id: 'tk-2',
      folio: 458,
      fecha: '2026-11-26T18:00:00.000Z',
      cliente_nombre: 'Don Pepe',
      total: 30000,
      estado: 'CANCELADO',
    },
    {
      id: 'tk-1',
      folio: 457,
      fecha: '2026-11-26T15:30:00.000Z',
      cliente_nombre: 'Lupita',
      total: 109998,
      estado: 'VIGENTE',
    },
  ];
  const detalle = (
    id: string,
    ticket: string,
    producto: string,
    cajas: number,
    precio: number,
  ): FilaTicketDetalle => ({
    id,
    ticket_id: ticket,
    manifiesto_detalle_id: 'li-1',
    trailer_id: 'tr-1',
    trailer_numero: 'T-46',
    trailer_anden: '12',
    producto,
    color: producto === 'Morrón' ? 'Rojo' : null,
    tamano: 'XL',
    cajas,
    precio_caja: precio,
    subtotal: cajas * precio,
  });
  const dtos = aTicketDtos(tickets, [
    detalle('de-1', 'tk-1', 'Morrón', 3, 33333),
    detalle('de-2', 'tk-1', 'Jalapeño', 1, 9999),
    detalle('de-3', 'tk-2', 'Morrón', 3, 10000),
  ]);

  it('respeta el orden de los vales y ordena sus líneas', () => {
    expect(dtos.map((t) => t.folio)).toEqual([458, 457]);
    expect(dtos[1].lineas.map((l) => l.producto)).toEqual(['Jalapeño', 'Morrón']);
  });

  it('convierte importes y arma el trailer de cada línea', () => {
    const vale = dtos[1];
    expect(vale.total).toBe(1099.98);
    expect(vale.totalCajas).toBe(4);
    expect(vale.clienteNombre).toBe('Lupita');
    expect(vale.lineas[1]).toEqual({
      id: 'de-1',
      manifiestoDetalleId: 'li-1',
      trailer: { id: 'tr-1', numero: 'T-46', anden: '12' },
      producto: 'Morrón',
      color: 'Rojo',
      tamano: 'XL',
      cajas: 3,
      precioCaja: 333.33,
      subtotal: 999.99,
    });
  });
});

describe('consultasValesDelDia', () => {
  it('usa el día completo de la CDMX en UTC, igual que las fechas guardadas', () => {
    expect(consultasValesDelDia('2026-11-26').tickets.valores).toEqual([
      '2026-11-26T06:00:00.000Z',
      '2026-11-27T06:00:00.000Z',
    ]);
  });
});

describe('aResumenDia', () => {
  const detalles: FilaDetalleResumen[] = [
    {
      ticket_id: 'tk-1',
      cajas: 3,
      subtotal: 99999,
      trailer_id: 'tr-1',
      trailer_numero: 'T-46',
      viaje: 'HORTI-01',
      invernadero: 'Invernadero',
    },
    // Trailer que no está en la tablet (LEFT JOIN sin datos).
    {
      ticket_id: 'tk-1',
      cajas: 2,
      subtotal: 19998,
      trailer_id: 'tr-9',
      trailer_numero: 'T-40',
      viaje: null,
      invernadero: null,
    },
  ];
  const r = aResumenDia('2026-11-26', [{ id: 'tk-1', total: 119997 }], detalles, 150050);

  it('calcula ventas, gastos de andén y ganancia en pesos', () => {
    expect(r).toMatchObject({
      fecha: '2026-11-26',
      tickets: 1,
      cajasVendidas: 5,
      ventas: 1199.97,
      gastosAnden: 1500.5,
      ganancia: -300.53,
    });
  });

  it('un trailer que no está en la tablet se muestra con lo que guarda el vale', () => {
    expect(r.porTrailer.map((t) => [t.numero, t.viaje, t.invernadero, t.venta])).toEqual([
      ['T-46', 'HORTI-01', 'Invernadero', 999.99],
      ['T-40', null, '', 199.98],
    ]);
  });

  it('un día sin vales queda en ceros', () => {
    expect(aResumenDia('2026-11-26', [], [], 0)).toMatchObject({
      tickets: 0,
      ventas: 0,
      porTrailer: [],
    });
  });
});

describe('aLiquidacion', () => {
  const ventas: FilaVentaLiquidacion[] = [
    {
      manifiesto_detalle_id: 'li-1',
      ticket_id: 'tk-2',
      folio: 458,
      fecha: '2026-11-26T18:00:00.000Z',
      cliente_nombre: 'B',
      cajas: 2,
      precio_caja: 21050,
      subtotal: 42100,
    },
    {
      manifiesto_detalle_id: 'li-1',
      ticket_id: 'tk-1',
      folio: 457,
      fecha: '2026-11-26T15:30:00.000Z',
      cliente_nombre: 'A',
      cajas: 3,
      precio_caja: 21050,
      subtotal: 63150,
    },
  ];
  const liq = aLiquidacion(trailer, lineas.slice(0, 2), ventas);

  it('calcula venta, comisión, gastos y balance con las reglas de shared', () => {
    expect(liq.venta).toBe(1052.5);
    expect(liq.cajas).toEqual({ entrada: 150, vendidas: 5, quedan: 145 });
    expect(liq.gastos).toEqual({
      flete: 300,
      piso: 1500.5,
      descarga: 250.25,
      comisionPorcentaje: 12.5,
      comision: 131.56, // 12.5 % de 1052.50 = 131.5625
      total: 2182.31,
    });
    expect(liq.balance).toBe(-1129.81);
  });

  it('pone las ventas en su línea, por folio', () => {
    const [producto] = liq.productos;
    expect(producto.producto).toBe('Morrón Rojo');
    expect(producto.ventas.map((v) => [v.folio, v.tamano, v.subtotal])).toEqual([
      [457, 'XL', 631.5],
      [458, 'XL', 421],
    ]);
  });

  it('incluye los datos del trailer', () => {
    expect(liq.trailer).toEqual({
      id: 'tr-1',
      viaje: 'HORTI-01',
      numero: 'T-46',
      placa: 'ABC-123',
      invernadero: 'Invernadero',
      chofer: 'Juan',
      anden: '12',
      fechaLlegada: '2026-11-26T14:00:00.000Z',
      fechaCierre: null,
      estado: 'ACTIVO',
    });
  });
});
