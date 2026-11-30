/**
 * SQLite de verdad (sql.js en memoria) para las pruebas. Solo lo importan los
 * .spec.ts; tsconfig.app.json excluye esta carpeta del build de la app.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initSqlJs, { type Database } from 'sql.js';
import { MIGRACIONES } from '../app/core/local/esquema';
import type { Transaccion } from '../app/core/local/base-local.service';
import type { MotorSqlite, ValorSql } from '../app/core/local/motor-sqlite';

// Se busca desde la carpeta donde corren las pruebas (frontend/), como lo haría Node.
const rutaWasm = createRequire(`${process.cwd()}/`).resolve('sql.js/dist/sql-wasm.wasm');
const wasm = new Uint8Array(readFileSync(rutaWasm)).buffer;

export class MotorSqlJs implements MotorSqlite {
  constructor(readonly db: Database) {}
  async ejecutarScript(sql: string): Promise<void> {
    this.db.exec(sql);
  }
  async ejecutar(sql: string, valores: readonly ValorSql[]): Promise<number> {
    this.db.run(sql, [...valores]);
    return this.db.getRowsModified();
  }
  async consultar<T>(sql: string, valores: readonly ValorSql[]): Promise<T[]> {
    const st = this.db.prepare(sql);
    st.bind([...valores]);
    const filas: T[] = [];
    while (st.step()) filas.push(st.getAsObject() as T);
    st.free();
    return filas;
  }
  async iniciarTransaccion(): Promise<void> {
    this.db.exec('BEGIN');
  }
  async confirmarTransaccion(): Promise<void> {
    this.db.exec('COMMIT');
  }
  async revertirTransaccion(): Promise<void> {
    this.db.exec('ROLLBACK');
  }
  async guardar(): Promise<void> {}

  /** Para usar el motor directo donde se espera una transacción (sin BaseLocalService). */
  comoTransaccion(): Transaccion {
    return {
      ejecutar: (sql, valores = []) => this.ejecutar(sql, valores),
      consultar: (sql, valores = []) => this.consultar(sql, valores),
    };
  }
}

/** Base vacía, sin migrar (como la de una tablet recién instalada). */
export async function nuevoMotor(): Promise<MotorSqlJs> {
  const SQL = await initSqlJs({ wasmBinary: wasm });
  return new MotorSqlJs(new SQL.Database());
}

/** Base con el esquema aplicado hasta `hasta` (por omisión, la última versión). */
export async function motorMigrado(hasta = MIGRACIONES.at(-1)?.version ?? 0): Promise<MotorSqlJs> {
  const motor = await nuevoMotor();
  motor.db.exec('PRAGMA foreign_keys = ON;');
  for (const m of MIGRACIONES.filter((m) => m.version <= hasta)) {
    motor.db.exec(m.sql);
    motor.db.exec(`PRAGMA user_version = ${m.version};`);
  }
  return motor;
}
