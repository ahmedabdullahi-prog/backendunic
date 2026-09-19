// backend/services/SqlLabService.js
//
// Gives every student their own isolated SQLite database per SQL question.
// One student's INSERT/UPDATE/DELETE can never affect another student's
// copy, and none of this ever touches the production MongoDB database.
//
// Requires: npm install better-sqlite3

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const DB_DIR = process.env.SQL_LAB_DIR || "/tmp/sql-labs";
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

// In-memory cache of open Database handles, keyed by studentId:questionId.
// SQLite files persist on disk too, so a server restart doesn't wipe a
// student's mid-exam changes — only resetStudentDb() does that.
const dbCache = new Map();

function keyFor(studentId, questionId) {
  return `${studentId}:${questionId}`;
}

function fileFor(key) {
  const safe = key.replace(/[^a-zA-Z0-9:_-]/g, "_");
  return path.join(DB_DIR, `${safe}.sqlite`);
}

/**
 * Get (or lazily create + seed) a student's isolated database for a question.
 * `schemaSql` is the teacher-provided CREATE TABLE / INSERT statements —
 * only applied the first time this student's db file is created.
 */
export function getStudentDb(studentId, questionId, schemaSql) {
  const key = keyFor(studentId, questionId);
  if (dbCache.has(key)) return dbCache.get(key);

  const filePath = fileFor(key);
  const isNew = !fs.existsSync(filePath);
  const db = new Database(filePath);
  db.pragma("journal_mode = WAL");

  if (isNew && schemaSql && schemaSql.trim()) {
    try {
      db.exec(schemaSql);
    } catch (err) {
      console.warn(`[SqlLabService] schema seed failed for ${key}:`, err.message);
    }
  }

  dbCache.set(key, db);
  return db;
}

function stripSqlComments(s) {
  if (!s) return "";
  return s
    .replace(/\/\*[\s\S]*?\*\//g, "") // remove block comments
    .replace(/--.*$/gm, "")           // remove line comments
    .trim();
}

/**
 * Execute one student SQL statement (or batch) against their isolated db.
 * Returns a shape the frontend ExecutionPanel already expects:
 *   SELECT-style -> { ok, type: "table", columns, rows, message }
 *   everything else -> { ok, type: "ok", message }
 *   on error -> { ok: false, output }
 */
export function runQuery(studentId, questionId, schemaSql, sql) {
  if (!sql || !sql.trim()) {
    return { ok: false, output: "No SQL provided." };
  }

  const db = getStudentDb(String(studentId), String(questionId || "default"), schemaSql);
  const trimmed = sql.trim();
  const cleanSql = stripSqlComments(sql);
  const isReadOnly = /^(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(cleanSql);

  try {
    if (isReadOnly) {
      const stmt = db.prepare(trimmed);
      const rows = stmt.all();
      const columns =
        rows.length > 0
          ? Object.keys(rows[0])
          : stmt.columns
          ? stmt.columns().map(c => c.name)
          : [];
      return {
        ok: true,
        type: "table",
        columns,
        rows: rows.map(r => columns.map(c => r[c])),
        message: `${rows.length} row(s) returned`,
      };
    }

    // DDL/DML (CREATE, INSERT, UPDATE, DELETE, etc.) — may be one statement
    // or a batch; db.exec() handles both.
    db.exec(trimmed);
    return { ok: true, type: "ok", message: "Statement executed successfully." };
  } catch (err) {
    return { ok: false, output: err.message };
  }
}

/** Wipe a student's db for a question back to the teacher's starting schema. */
export function resetStudentDb(studentId, questionId) {
  const key = keyFor(String(studentId), String(questionId || "default"));
  const cached = dbCache.get(key);
  if (cached) {
    cached.close();
    dbCache.delete(key);
  }
  try {
    fs.unlinkSync(fileFor(key));
  } catch {
    /* already gone */
  }
}

/** Close and drop every db for a student (e.g. on exam submit). */
export function clearStudentDbs(studentId) {
  const prefix = `${studentId}:`;
  for (const [key, db] of dbCache.entries()) {
    if (key.startsWith(prefix)) {
      db.close();
      dbCache.delete(key);
      try {
        fs.unlinkSync(fileFor(key));
      } catch {
        /* already gone */
      }
    }
  }
}