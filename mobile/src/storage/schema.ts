export const schema = `
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS snapshots (
 scope TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL,
 PRIMARY KEY(scope,name)
);
CREATE TABLE IF NOT EXISTS photos (
 scope TEXT NOT NULL, local TEXT NOT NULL, remote TEXT, thumbnail TEXT, created INTEGER NOT NULL,
 PRIMARY KEY(scope,local), UNIQUE(scope,remote)
);
CREATE TABLE IF NOT EXISTS sync_queue (
 scope TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 retry INTEGER NOT NULL DEFAULT 0, error TEXT, PRIMARY KEY(scope,id)
);
PRAGMA user_version=1;`;
export const scopeKey = (origin:string, owner:number|null) => JSON.stringify([origin,owner]);
