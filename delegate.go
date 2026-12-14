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
)

//go:embed config.example.json
var defaultConfig []byte

//go:embed codex-delegate/.claude-plugin/plugin.json codex-delegate/hooks/hooks.json codex-delegate/hooks/*.js
var delegateFiles embed.FS

// Only create the config once. Reinstalling updates the plugin and keeps user rules.
func installDelegate(home string, out io.Writer) error {
	path := filepath.Join(home, ".aldan", "config.json")
	if _, err := os.Lstat(path); errors.Is(err, fs.ErrNotExist) {
		if err := write(path, nil, defaultConfig, out); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	return syncDelegate(home, out, false)
}

func syncDelegate(home string, out io.Writer, remove bool) error {
	skills := filepath.Join(home, ".claude", "skills")
	err := fs.WalkDir(delegateFiles, "codex-delegate", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		path := filepath.Join(skills, name)
		data, err := delegateFiles.ReadFile(name)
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
		root := filepath.Join(skills, "codex-delegate")
		// Remove only empty directories, leaving backups and user files.
		os.Remove(filepath.Join(root, "hooks"))
		os.Remove(filepath.Join(root, ".claude-plugin"))
		os.Remove(root)
	}
	return err
}
