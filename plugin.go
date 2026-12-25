package main

import (
	"bytes"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

//go:embed config.example.json
var defaultConfig []byte

//go:embed plugin/.claude-plugin/plugin.json plugin/hooks/hooks.json plugin/hooks/*.js
var pluginFiles embed.FS

// Only create the config once. Reinstalling updates the plugin and keeps user rules.
func installPlugin(home string, out io.Writer) error {
	path := filepath.Join(home, ".aldan", "config.json")
	if _, err := os.Lstat(path); errors.Is(err, fs.ErrNotExist) {
		if err := write(path, nil, defaultConfig, out); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	// The plugin was called codex-delegate when it held only delegation.
	old := filepath.Join(home, ".claude", "skills", "codex-delegate")
	if _, err := os.Stat(old); err == nil {
		if err := os.RemoveAll(old); err != nil {
			return err
		}
		fmt.Fprintln(out, "removed", old)
	}
	return syncPlugin(home, out, false)
}

func syncPlugin(home string, out io.Writer, remove bool) error {
	root := filepath.Join(home, ".claude", "skills", "aldan")
	err := fs.WalkDir(pluginFiles, "plugin", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		path := filepath.Join(root, strings.TrimPrefix(name, "plugin/"))
		data, err := pluginFiles.ReadFile(name)
		if err != nil {
			return err
		}
		old, err := os.ReadFile(path)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if !bytes.Equal(old, data) {
			if remove {
				return nil // Leave locally edited files alone.
			}
			return write(path, old, data, out)
		}
		if remove {
			if err := os.Remove(path); err != nil {
				return err
			}
			fmt.Fprintln(out, "removed", path)
		}
		return nil
	})
	if remove && err == nil {
		// Remove only empty directories, leaving backups and user files.
		os.Remove(filepath.Join(root, "hooks"))
		os.Remove(filepath.Join(root, ".claude-plugin"))
		os.Remove(root)
	}
	return err
}
