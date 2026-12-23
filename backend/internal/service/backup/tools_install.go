package serviceBackup

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/samber/lo"
)

// toolManifestJSON pins every downloadable tool: DBO-hosted HTTPS source, exact
// size, SHA-256 and Ed25519 signature per OS and architecture. Nothing outside
// it is ever fetched, and nothing is fetched without an explicit install request.
//
//go:embed tools_manifest.json
var toolManifestJSON []byte

const (
	toolDownloadTimeout = 15 * time.Minute
	// maxToolFileSize caps a single extracted file (zip-bomb guard).
	maxToolFileSize  = 1 << 30
	toolHostPrefix   = "https://dbo-studio.com/releases/tools/"
	toolPublicKeyB64 = "Pb4AG4hE84eCs20LcejYVlJu8da8H6kg6wR3wuamrJA="
)

var (
	ErrToolNotInManifest = errors.New("no pinned download for this tool on this platform")
	ErrToolChecksum      = errors.New("downloaded file failed checksum verification")
	ErrToolSignature     = errors.New("downloaded file failed signature verification")
	ErrToolUnsupported   = errors.New("unsupported tool archive")

	pathSegmentPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
)

type toolManifestEntry struct {
	Driver    string   `json:"driver"`
	Version   string   `json:"version"`
	OS        string   `json:"os"`
	Arch      string   `json:"arch"`
	URL       string   `json:"url"`
	SHA256    string   `json:"sha256"`
	Size      int64    `json:"size"`
	Archive   string   `json:"archive"`
	Tools     []string `json:"tools"`
	Signature string   `json:"signature"`
}

func loadManifest() ([]toolManifestEntry, error) {
	var entries []toolManifestEntry
	if err := json.Unmarshal(toolManifestJSON, &entries); err != nil {
		return nil, fmt.Errorf("invalid tool manifest: %w", err)
	}

	return entries, nil
}

// manifestForHost returns the entries that match this OS and architecture.
func manifestForHost() ([]toolManifestEntry, error) {
	entries, err := loadManifest()
	if err != nil {
		return nil, err
	}

	return lo.Filter(entries, func(e toolManifestEntry, _ int) bool {
		return e.OS == runtime.GOOS && e.Arch == runtime.GOARCH
	}), nil
}

// ToolDownloads lists what can be downloaded on this host, with source URL and
// size so the user sees both before agreeing.
func ToolDownloads() ([]dto.BackupToolDownload, error) {
	entries, err := manifestForHost()
	if err != nil {
		return nil, err
	}

	return lo.Map(entries, func(e toolManifestEntry, _ int) dto.BackupToolDownload {
		return dto.BackupToolDownload{
			Driver:    e.Driver,
			Version:   e.Version,
			Tools:     e.Tools,
			URL:       e.URL,
			Size:      e.Size,
			Installed: installedDir(e) != "",
		}
	}), nil
}

// installedDir returns the install directory when the entry is installed.
func installedDir(e toolManifestEntry) string {
	dir := toolDir(e.Driver, e.Version)

	for _, name := range e.Tools {
		if _, err := os.Stat(installedToolPath(dir, name)); err != nil {
			return ""
		}
	}

	return dir
}

func toolDir(driver, version string) string {
	return filepath.Join(helper.ToolsDir, driver, version)
}

func toolFileName(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}

	return name
}

func installedToolPath(dir, name string) string {
	flat := filepath.Join(dir, toolFileName(name))
	if _, err := os.Stat(flat); err == nil {
		return flat
	}

	return filepath.Join(dir, "bin", toolFileName(name))
}

// InstallTool downloads one pinned tool, verifies size, checksum and signature,
// extracts the client files into data/tools/<driver>/<version>/ and confirms
// they run. A failed install leaves nothing behind.
func InstallTool(ctx context.Context, driver, version string, progress func(percent int, message string)) error {
	entries, err := manifestForHost()
	if err != nil {
		return err
	}

	entry, ok := lo.Find(entries, func(e toolManifestEntry) bool {
		return e.Driver == driver && e.Version == version
	})
	if !ok {
		return ErrToolNotInManifest
	}

	if !strings.HasPrefix(entry.URL, toolHostPrefix) {
		return fmt.Errorf("%w: download must use DBO hosting", ErrToolUnsupported)
	}

	root := filepath.Join(helper.ToolsDir, ".staging")
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}

	staging, err := os.MkdirTemp(root, driver+"-")
	if err != nil {
		return err
	}

	defer func() { _ = os.RemoveAll(staging) }()

	archivePath := filepath.Join(staging, "archive")

	progress(0, progressMessage("download", 0, entry.Size, 0))

	if err := downloadVerified(ctx, entry, archivePath, progress); err != nil {
		return err
	}

	progress(85, progressMessage("verify", entry.Size, entry.Size, 0))

	if err := verifyToolSignature(archivePath, entry.Signature); err != nil {
		return err
	}

	extracted := filepath.Join(staging, "out")
	if err := os.MkdirAll(extracted, 0o755); err != nil {
		return err
	}

	switch entry.Archive {
	case "zip":
		err = extractZip(archivePath, extracted, entry.Tools)
	case "tgz":
		err = extractTgz(archivePath, extracted, entry.Tools)
	default:
		err = ErrToolUnsupported
	}

	if err != nil {
		return err
	}

	for _, name := range entry.Tools {
		if probe := probeTool(ctx, driver, name, installedToolPath(extracted, name), ToolSourceManaged); probe.Error != "" {
			return fmt.Errorf("%s did not run after install: %s", name, probe.Error)
		}
	}

	dest := toolDir(driver, version)
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}

	if err := os.RemoveAll(dest); err != nil {
		return err
	}

	progress(98, progressMessage("install", entry.Size, entry.Size, 0))

	return os.Rename(extracted, dest)
}

func downloadVerified(ctx context.Context, entry toolManifestEntry, dest string, progress func(percent int, message string)) error {
	ctx, cancel := context.WithTimeout(ctx, toolDownloadTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, entry.URL, nil)
	if err != nil {
		return err
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("download failed: %w", err)
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download failed: %s", resp.Status)
	}

	f, err := os.Create(dest)
	if err != nil {
		return err
	}

	defer func() { _ = f.Close() }()

	h := sha256.New()

	// Read one byte past the pinned size so a longer body is caught.
	meter := &progressWriter{total: entry.Size, start: time.Now(), report: progress}

	n, err := io.Copy(io.MultiWriter(f, h, meter), io.LimitReader(resp.Body, entry.Size+1))
	if err != nil {
		return fmt.Errorf("download failed: %w", err)
	}

	if n != entry.Size || hex.EncodeToString(h.Sum(nil)) != entry.SHA256 {
		return ErrToolChecksum
	}

	return nil
}

func verifyToolSignature(path, signatureB64 string) error {
	publicKey, err := base64.StdEncoding.DecodeString(toolPublicKeyB64)
	if err != nil || len(publicKey) != ed25519.PublicKeySize {
		return fmt.Errorf("%w: invalid public key", ErrToolSignature)
	}

	signature, err := base64.StdEncoding.DecodeString(strings.TrimSpace(signatureB64))
	if err != nil || len(signature) != ed25519.SignatureSize {
		return ErrToolSignature
	}

	payload, err := os.ReadFile(path)
	if err != nil {
		return err
	}

	if !ed25519.Verify(publicKey, payload, signature) {
		return ErrToolSignature
	}

	return nil
}

// extractZip writes a client bundle with bin/ and lib/, or the wanted tool
// binaries flattened into dest. Flattened extracts never use archive names as
// paths. Bundled extracts keep relative paths after rejecting traversal.
func extractZip(archivePath, dest string, tools []string) error {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return err
	}

	defer func() { _ = zr.Close() }()

	if zipHasBundledTools(zr.File, tools) {
		return extractBundledZip(zr.File, dest, tools)
	}

	want := lo.SliceToMap(tools, func(t string) (string, bool) { return toolFileName(t), true })
	found := 0

	for _, f := range zr.File {
		base := filepath.Base(f.Name)
		if f.FileInfo().IsDir() || !want[base] {
			continue
		}

		if err := extractZipFile(f, filepath.Join(dest, base)); err != nil {
			return err
		}

		found++
	}

	if found != len(tools) {
		return fmt.Errorf("%w: expected %d tool(s), found %d", ErrToolUnsupported, len(tools), found)
	}

	return nil
}

func zipHasBundledTools(files []*zip.File, tools []string) bool {
	want := lo.SliceToMap(tools, func(t string) (string, bool) { return toolFileName(t), true })

	for _, f := range files {
		name := strings.ReplaceAll(f.Name, "\\", "/")
		if want[path.Base(name)] && (strings.HasPrefix(name, "bin/") || strings.Contains(name, "/bin/")) {
			return true
		}
	}

	return false
}

func extractBundledZip(files []*zip.File, dest string, tools []string) error {
	for _, f := range files {
		if f.FileInfo().IsDir() {
			continue
		}

		target, err := safeExtractPath(dest, f.Name)
		if err != nil {
			return err
		}

		if err := extractZipFile(f, target); err != nil {
			return err
		}
	}

	for _, name := range tools {
		if _, err := os.Stat(installedToolPath(dest, name)); err != nil {
			return fmt.Errorf("%w: missing %s", ErrToolUnsupported, name)
		}
	}

	return nil
}

func safeExtractPath(dest, name string) (string, error) {
	name = strings.ReplaceAll(name, "\\", "/")
	if name == "" || strings.HasPrefix(name, "/") || strings.Contains(name, ":") {
		return "", fmt.Errorf("%w: invalid archive path", ErrToolUnsupported)
	}

	clean := path.Clean(name)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", fmt.Errorf("%w: invalid archive path", ErrToolUnsupported)
	}

	target := filepath.Join(dest, filepath.FromSlash(clean))

	rel, err := filepath.Rel(dest, target)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("%w: invalid archive path", ErrToolUnsupported)
	}

	return target, nil
}

// extractTgz is extractZip for a gzipped tar: only the wanted regular files, flattened into dest.
func extractTgz(archivePath, dest string, tools []string) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}

	defer func() { _ = f.Close() }()

	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}

	defer func() { _ = gz.Close() }()

	want := lo.SliceToMap(tools, func(t string) (string, bool) { return toolFileName(t), true })
	found := 0
	tr := tar.NewReader(gz)

	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}

		if err != nil {
			return err
		}

		base := filepath.Base(hdr.Name)
		if hdr.Typeflag != tar.TypeReg || !want[base] {
			continue
		}

		if err := writeToolFile(tr, filepath.Join(dest, base)); err != nil {
			return err
		}

		found++
	}

	if found != len(tools) {
		return fmt.Errorf("%w: expected %d tool(s), found %d", ErrToolUnsupported, len(tools), found)
	}

	return nil
}

func extractZipFile(f *zip.File, dest string) error {
	rc, err := f.Open()
	if err != nil {
		return err
	}

	defer func() { _ = rc.Close() }()

	return writeToolFile(rc, dest)
}

// writeToolFile copies one extracted tool binary to dest, refusing a file larger than maxToolFileSize.
func writeToolFile(in io.Reader, dest string) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}

	out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}

	n, err := io.Copy(out, io.LimitReader(in, maxToolFileSize+1))
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}

	if err != nil {
		return err
	}

	if n > maxToolFileSize {
		return fmt.Errorf("%w: file too large", ErrToolUnsupported)
	}

	return nil
}

// RemoveTool deletes one managed install. Driver and version must be plain
// path segments so the request can never leave the tool directory.
func RemoveTool(driver, version string) error {
	if !pathSegmentPattern.MatchString(driver) || !pathSegmentPattern.MatchString(version) {
		return ErrToolNotInManifest
	}

	dir := toolDir(driver, version)
	if _, err := os.Stat(dir); err != nil {
		return ErrToolNotInManifest
	}

	return os.RemoveAll(dir)
}

// progressWriter counts downloaded bytes and reports them at most every 150ms.
// Download fills 0-80% of the job; verify, extract and install take the rest.
type progressWriter struct {
	total  int64
	done   int64
	start  time.Time
	last   time.Time
	report func(percent int, message string)
}

func (w *progressWriter) Write(p []byte) (int, error) {
	w.done += int64(len(p))

	if now := time.Now(); now.Sub(w.last) >= 150*time.Millisecond {
		w.last = now

		var speed int64
		if secs := now.Sub(w.start).Seconds(); secs > 0 {
			speed = int64(float64(w.done) / secs)
		}

		percent := 0
		if w.total > 0 {
			percent = int(w.done * 80 / w.total)
		}

		w.report(min(percent, 80), progressMessage("download", w.done, w.total, speed))
	}

	return len(p), nil
}

// progressMessage is the job message for tool installs. The UI parses it to
// draw a byte-level progress bar; plain-text messages still render as text.
func progressMessage(phase string, done, total, speed int64) string {
	data, _ := json.Marshal(map[string]any{"phase": phase, "done": done, "total": total, "speed": speed})

	return string(data)
}
