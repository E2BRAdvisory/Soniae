package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"modernc.org/sqlite"

	"github.com/efremropelato/soniae/internal/domain"
)

// applicationID is stored in the SQLite header ('SONI') so that Open can tell
// a Soniae project from any other SQLite file.
const applicationID = 0x534F4E49

// timeLayout is a fixed-width UTC RFC3339 layout: lexicographic order of the
// stored text equals chronological order.
const timeLayout = "2006-01-02T15:04:05.000000000Z07:00"

// Store is an open Soniae project file. It is safe for concurrent use: the
// single SQLite connection serializes the operations.
type Store struct {
	db   *sql.DB
	g    guarded // db with cancellation detached, see guarded
	path string
	now  func() time.Time

	mu     sync.Mutex
	closed bool
}

// querier is the common subset of *sql.DB and *sql.Tx.
type querier interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// guarded wraps a *sql.DB or *sql.Tx and shields the driver from context
// cancellation. With modernc.org/sqlite a query interrupted by a cancelled
// context makes the driver report driver.ErrBadConn, and database/sql then
// throws the connection away. Even though every new connection is configured
// again (see connectionHook), losing the connection mid-operation is never
// worth it: Wails cancels the context when the frontend drops a promise, and
// a half-finished write must not be abandoned. So a context that is already
// done fails the call up front (database/sql checks it before touching any
// connection) and a live one is detached with context.WithoutCancel: the
// operation then runs to completion. Values of the context are kept.
type guarded struct{ q querier }

func detach(ctx context.Context) context.Context {
	if ctx.Err() != nil {
		return ctx // database/sql returns ctx.Err() without using a connection
	}
	return context.WithoutCancel(ctx)
}

func (g guarded) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return g.q.ExecContext(detach(ctx), query, args...)
}

func (g guarded) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	return g.q.QueryContext(detach(ctx), query, args...)
}

func (g guarded) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	return g.q.QueryRowContext(detach(ctx), query, args...)
}

// driverName is the private driver of project files: the stock "sqlite"
// driver plus connectionHook on every connection it opens.
const driverName = "soniae-sqlite"

func init() {
	d := &sqlite.Driver{}
	d.RegisterConnectionHook(connectionHook)
	sql.Register(driverName, d)
}

// connectionHook runs on EVERY connection the pool opens, not only the first:
// database/sql may discard and reopen a connection at any time. It applies
// the ADR 0002 settings in order (exclusive locking before anything touches
// the file, so no -shm is created) and takes the exclusive lock at once. A
// connection that cannot get the lock fails to open.
func connectionHook(conn sqlite.ExecQuerierContext, _ string) error {
	ctx := context.Background()
	for _, stmt := range []string{
		"PRAGMA locking_mode=EXCLUSIVE",
		"PRAGMA foreign_keys=ON",
		"PRAGMA busy_timeout=0",
		"BEGIN IMMEDIATE",
		"COMMIT",
	} {
		if _, err := conn.ExecContext(ctx, stmt, nil); err != nil {
			return fmt.Errorf("%s: %w", stmt, err)
		}
	}
	return nil
}

// Create makes a new project file at path. It fails if the file exists.
func Create(ctx context.Context, path, title string) (*Store, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return nil, fmt.Errorf("%w: project title is empty", domain.ErrInvalidInput)
	}
	abs, err := normalizePath(path)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(abs); err == nil {
		return nil, fmt.Errorf("%w: project file %q already exists", domain.ErrInvalidInput, filepath.Base(abs))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("create project: %w", err)
	}
	s, err := connect(ctx, abs, true)
	if err != nil {
		removeProjectFiles(abs)
		return nil, err
	}
	err = s.inTx(ctx, func(tx guarded) error {
		ts := s.stamp()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO project_meta (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)`,
			domain.NewID(), title, ts, ts); err != nil {
			return err
		}
		return insertSettings(ctx, tx, domain.DefaultProjectSettings())
	})
	if err != nil {
		_ = s.db.Close()
		removeProjectFiles(abs)
		return nil, fmt.Errorf("initialize project: %w", err)
	}
	return s, nil
}

// Open opens an existing Soniae project, migrating it if needed. A file
// already open in another process yields domain.ErrProjectLocked.
func Open(ctx context.Context, path string) (*Store, error) {
	abs, err := normalizePath(path)
	if err != nil {
		return nil, err
	}
	fi, err := os.Stat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("%w: project file %q", domain.ErrNotFound, filepath.Base(abs))
		}
		return nil, fmt.Errorf("open project: %w", err)
	}
	if fi.IsDir() {
		return nil, fmt.Errorf("%w: %q is a directory", domain.ErrInvalidInput, filepath.Base(abs))
	}
	return connect(ctx, abs, false)
}

func normalizePath(path string) (string, error) {
	if strings.TrimSpace(path) == "" {
		return "", fmt.Errorf("%w: project path is empty", domain.ErrInvalidInput)
	}
	// The driver would read everything after '?' as connection options.
	if strings.Contains(path, "?") {
		return "", fmt.Errorf("%w: project path must not contain '?'", domain.ErrInvalidInput)
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", fmt.Errorf("%w: bad project path: %w", domain.ErrInvalidInput, err)
	}
	return abs, nil
}

func removeProjectFiles(abs string) {
	for _, suffix := range []string{"", "-wal", "-shm", "-journal"} {
		_ = os.Remove(abs + suffix)
	}
}

// connect runs the ADR 0002 open sequence: pragmas (exclusive locking before
// WAL), identity check, WAL, immediate lock acquisition, migrations.
func connect(ctx context.Context, abs string, create bool) (*Store, error) {
	db, err := sql.Open(driverName, abs)
	if err != nil {
		return nil, fmt.Errorf("open project: %w", err)
	}
	// An exclusive lock belongs to one connection: never pool, never recycle.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(0)

	fail := func(err error) (*Store, error) {
		_ = db.Close()
		return nil, classifyOpenError(abs, err)
	}

	// Pragmas and the lock come from connectionHook: connect now, so a locked
	// or foreign file fails here.
	if err := db.PingContext(ctx); err != nil {
		return fail(err)
	}

	latest, err := latestVersion()
	if err != nil {
		return fail(err)
	}
	if !create {
		// Check identity before touching the file (no WAL on foreign files).
		var appID, userVersion int64
		if err := db.QueryRowContext(ctx, "PRAGMA application_id").Scan(&appID); err != nil {
			return fail(err)
		}
		if appID != applicationID {
			return fail(errNotProject)
		}
		if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&userVersion); err != nil {
			return fail(err)
		}
		if userVersion > int64(latest) {
			return fail(fmt.Errorf("%w (schema %d, this build supports up to %d)", ErrNewerSchema, userVersion, latest))
		}
	}

	var mode string
	if err := db.QueryRowContext(ctx, "PRAGMA journal_mode=WAL").Scan(&mode); err != nil {
		return fail(fmt.Errorf("journal_mode: %w", err))
	}
	if !strings.EqualFold(mode, "wal") {
		return fail(fmt.Errorf("journal_mode is %q, want wal", mode))
	}

	if create {
		if _, err := db.ExecContext(ctx, fmt.Sprintf("PRAGMA application_id = %d", applicationID)); err != nil {
			return fail(err)
		}
	}
	s := &Store{db: db, g: guarded{q: db}, path: abs, now: time.Now}
	if err := migrate(ctx, db, s.stamp); err != nil {
		return fail(err)
	}
	return s, nil
}

var errNotProject = errors.New("not a Soniae project")

func classifyOpenError(abs string, err error) error {
	msg := strings.ToLower(err.Error())
	switch {
	case errors.Is(err, errNotProject) || strings.Contains(msg, "not a database"):
		return fmt.Errorf("%w: %q is not a Soniae project", domain.ErrInvalidInput, filepath.Base(abs))
	case strings.Contains(msg, "locked") || strings.Contains(msg, "busy"):
		return fmt.Errorf("open %q: %w", filepath.Base(abs), domain.ErrProjectLocked)
	}
	return fmt.Errorf("open %q: %w", filepath.Base(abs), err)
}

// Path returns the absolute path of the project file.
func (s *Store) Path() string { return s.path }

// Close checkpoints the WAL (so no -wal/-shm file is left next to the
// project) and closes the database. It is idempotent.
func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil
	}
	s.closed = true
	_, cpErr := s.db.ExecContext(context.Background(), "PRAGMA wal_checkpoint(TRUNCATE)")
	clErr := s.db.Close()
	if cpErr != nil {
		cpErr = fmt.Errorf("checkpoint: %w", cpErr)
	}
	return errors.Join(cpErr, clErr)
}

// SaveCopy writes a consistent standalone copy of the project to dest with
// VACUUM INTO. dest must not exist and must differ from the open file.
func (s *Store) SaveCopy(ctx context.Context, dest string) error {
	abs, err := normalizePath(dest)
	if err != nil {
		return err
	}
	if abs == s.path {
		return fmt.Errorf("%w: copy destination is the open project", domain.ErrInvalidInput)
	}
	if _, err := os.Stat(abs); err == nil {
		return fmt.Errorf("%w: destination %q already exists", domain.ErrInvalidInput, filepath.Base(abs))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("save copy: %w", err)
	}
	// Write next to the destination and rename: no half-written copy.
	tmp := abs + ".tmp-" + domain.NewID()
	if _, err := s.g.ExecContext(ctx, "VACUUM INTO ?", tmp); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("save copy: %w", err)
	}
	if err := os.Rename(tmp, abs); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("save copy: %w", err)
	}
	return nil
}

// inTx runs fn in a transaction, rolling back on error or panic.
func (s *Store) inTx(ctx context.Context, fn func(tx guarded) error) (err error) {
	tx, err := s.db.BeginTx(detach(ctx), nil)
	if err != nil {
		return err
	}
	defer func() {
		if p := recover(); p != nil {
			_ = tx.Rollback()
			panic(p)
		}
		if err != nil {
			_ = tx.Rollback()
		}
	}()
	if err = fn(guarded{q: tx}); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) stamp() string { return s.now().UTC().Format(timeLayout) }

func parseTime(v string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, v)
	if err != nil {
		return time.Time{}, fmt.Errorf("bad stored timestamp %q: %w", v, err)
	}
	return t.UTC(), nil
}

func notFound(what, id string) error {
	return fmt.Errorf("%w: %s %s", domain.ErrNotFound, what, id)
}
