import type Database from 'better-sqlite3'

export type DbInstance = InstanceType<typeof Database>
