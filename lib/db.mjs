// The database: what the service has seen, the watches, and the notices not yet told.
import { DatabaseSync } from "node:sqlite"

const SCHEMA = `
create table if not exists items (
  id text primary key,          -- pchome:<Id> or biggo:<key>
  title text not null,
  url text not null,
  store text not null,
  biggo_key text,               -- BigGo's history key for a PChome product, when seen
  last_price integer,
  seen_at text not null
);
create table if not exists snapshots (
  item_id text not null,
  at text not null,
  price integer not null
);
create index if not exists snapshots_item on snapshots (item_id, at);
create table if not exists watches (
  id integer primary key,
  item_id text not null unique,
  below integer not null,       -- report when the price is at or under this
  note text not null default '',
  armed integer not null default 1,
  failures integer not null default 0,
  last_error text,
  last_price integer,
  last_checked text,
  created_at text not null
);
create table if not exists notices (
  id integer primary key,
  kind text not null,           -- drop or failing
  watch_id integer not null,
  item_id text not null,
  title text not null,
  price integer,
  below integer not null,
  url text not null,
  detail text not null default '',
  at text not null,
  acked_at text
);
`

export function openDb(path) {
  const db = new DatabaseSync(path)
  db.exec("pragma journal_mode = wal; pragma busy_timeout = 5000;")
  db.exec(SCHEMA)
  return db
}
