package export

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
)

type countWriter struct {
	w io.Writer
	n int64
}

func (c *countWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n += int64(n)
	return n, err
}

// ValidatePath checks a destination path: absolute, existing folder, not a
// directory. It returns the cleaned path.
func ValidatePath(path string) (string, error) {
	if strings.TrimSpace(path) == "" || strings.ContainsRune(path, 0) {
		return "", fmt.Errorf("%w: export path is empty or invalid", domain.ErrInvalidInput)
	}
	path = filepath.Clean(path)
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("%w: export path must be absolute", domain.ErrInvalidInput)
	}
	if fi, err := os.Stat(filepath.Dir(path)); err != nil || !fi.IsDir() {
		return "", fmt.Errorf("%w: destination folder does not exist", domain.ErrInvalidInput)
	}
	if fi, err := os.Stat(path); err == nil && fi.IsDir() {
		return "", fmt.Errorf("%w: destination is a folder", domain.ErrInvalidInput)
	}
	return path, nil
}

// WriteFile renders m into path atomically: the bytes go to a temporary file
// in the same folder, which is synced and then renamed over the destination.
// On any error the temporary file is removed and an existing destination is
// left untouched. An existing destination is replaced only when overwrite is
// true (otherwise domain.ErrFileExists), keeping its permission bits; a new
// file gets 0644. It returns the file size. Failures after path validation
// wrap ErrIO.
func WriteFile(path string, f Format, m Manuscript, overwrite bool) (int64, error) {
	return writeAtomic(path, overwrite, func(w io.Writer) error { return Write(w, f, m) })
}

// existingMode returns the permission bits of an existing destination, or
// 0644 for a new file; domain.ErrFileExists when it exists and overwrite is
// false.
func existingMode(path string, overwrite bool) (os.FileMode, error) {
	fi, err := os.Stat(path)
	switch {
	case err == nil && !overwrite:
		return 0, fmt.Errorf("%w: %s", domain.ErrFileExists, filepath.Base(path))
	case err == nil:
		return fi.Mode().Perm(), nil
	case errors.Is(err, fs.ErrNotExist):
		return 0o644, nil
	}
	return 0, fmt.Errorf("%w: %w", ErrIO, err)
}

func writeAtomic(path string, overwrite bool, render func(io.Writer) error) (n int64, err error) {
	path, err = ValidatePath(path)
	if err != nil {
		return 0, err
	}
	if _, err = existingMode(path, overwrite); err != nil {
		return 0, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".soniae-export-*.tmp")
	if err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	tmpName := tmp.Name()
	defer func() {
		if err != nil {
			_ = tmp.Close()
			_ = os.Remove(tmpName)
		}
	}()
	cw := &countWriter{w: tmp}
	bw := bufio.NewWriter(cw)
	if err = render(bw); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	if err = bw.Flush(); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	if err = tmp.Sync(); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	if err = tmp.Close(); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	// Checked again right before the swap: the file may have appeared while
	// rendering. The mode of a replaced file is preserved.
	mode, err := existingMode(path, overwrite)
	if err != nil {
		return 0, err
	}
	if err = os.Chmod(tmpName, mode); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	if err = os.Rename(tmpName, path); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrIO, err)
	}
	return cw.n, nil
}
