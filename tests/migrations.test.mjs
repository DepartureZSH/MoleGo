import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {migrateSchema} from '../services/migrations.mjs';

test('ordered migrations upgrade a legacy table atomically and repeated startup preserves data and the original migration checksums',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE entries(id TEXT PRIMARY KEY,body TEXT); INSERT INTO entries VALUES('saved','v1')");
  const steps=['CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,body TEXT,UNIQUE(id,body));','ALTER TABLE entries ADD COLUMN version INTEGER NOT NULL DEFAULT 1;'];
  migrateSchema(db,'private-accounts',steps);migrateSchema(db,'private-accounts',steps);
  assert.equal(db.prepare('SELECT version FROM entries').get().version,1);assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n,2);
  assert.throws(()=>migrateSchema(db,'private-accounts',[steps[0]+' CREATE TABLE changed(id TEXT);',steps[1]]),/迁移发生变化/);
  assert.equal(db.prepare('SELECT body FROM entries').get().body,'v1');assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='changed'").get().n,0);
});
test('a failed upgrade leaves neither partial schema nor a completed-version marker',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  assert.throws(()=>migrateSchema(db,'private-accounts',['CREATE TABLE IF NOT EXISTS pending(id TEXT);','ALTER TABLE missing ADD COLUMN x TEXT;']));
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('pending','schema_versions','schema_migrations')").get().n,0);
});
test('future schema versions and incompatible legacy layouts fail before they can be silently downgraded or marked migrated',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE schema_versions(name TEXT PRIMARY KEY,version INTEGER); INSERT INTO schema_versions VALUES('notifications',9)");
  assert.throws(()=>migrateSchema(db,'core',['CREATE TABLE IF NOT EXISTS orders(id TEXT);']),/拒绝降级/);assert.equal(db.prepare('SELECT version FROM schema_versions').get().version,9);
  db.exec("DELETE FROM schema_versions; CREATE TABLE orders(wrong TEXT)");assert.throws(()=>migrateSchema(db,'core',['CREATE TABLE IF NOT EXISTS orders(id TEXT);']),/缺少预期字段/);assert.equal(db.prepare('SELECT count(*) AS n FROM schema_versions').get().n,0);
});
