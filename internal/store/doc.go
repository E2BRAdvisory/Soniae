// Package store is the SQLite persistence layer of a Soniae project file
// (.soniae): pragmas, versioned migrations, repositories and FTS5 search.
//
// It uses the pure-Go driver modernc.org/sqlite (no CGO). See ADR 0002 for
// the locking and WAL strategy and ADR 0005 for the schema additions.
package store

// DriverName is the database/sql driver registered by modernc.org/sqlite.
const DriverName = "sqlite"
