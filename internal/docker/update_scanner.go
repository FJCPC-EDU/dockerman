package docker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"dockerman/internal/store"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/image"
	"github.com/docker/docker/client"
	"github.com/docker/docker/errdefs"
)

const (
	updateScanStateKey  = "image_update_scan"
	registrySettingsKey = "registry_settings"
	maxScanRefs         = 2000
	scanWorkers         = 4
	// defaultMaxConcurrentPulls is how many independent image pulls (across different
	// Compose projects) may run at once. A scan needs the whole budget so it never compares
	// a tag another pull is replacing.
	defaultMaxConcurrentPulls = 4
	maxConcurrentPullsCeiling = 16
)

// maxConcurrentPulls reads the configurable pull budget (DOCKERMAN_MAX_CONCURRENT_PULLS).
func maxConcurrentPulls() int {
	n := defaultMaxConcurrentPulls
	if raw := strings.TrimSpace(os.Getenv("DOCKERMAN_MAX_CONCURRENT_PULLS")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 1 {
			if v > maxConcurrentPullsCeiling {
				v = maxConcurrentPullsCeiling
			}
			n = v
		}
	}
	return n
}

// errPullBudgetBusy is returned by a non-blocking gate acquisition when the budget is taken.
var errPullBudgetBusy = errors.New("image scan or pull is already running")

// weightedGate is a context-aware counting semaphore. Its capacity is the pull budget;
// a pull reserves one unit, a scan reserves the whole capacity.
type weightedGate struct {
	mu      sync.Mutex
	cap     int
	used    int
	changed chan struct{}
}

func newWeightedGate(capacity int) *weightedGate {
	if capacity < 1 {
		capacity = 1
	}
	return &weightedGate{cap: capacity, changed: make(chan struct{})}
}

func (g *weightedGate) capacity() int { return g.cap }

// acquire reserves n units. With wait=false it fails fast instead of queueing.
func (g *weightedGate) acquire(ctx context.Context, n int, wait bool) error {
	for {
		g.mu.Lock()
		if n > g.cap {
			g.mu.Unlock()
			return fmt.Errorf("requested %d gate units exceeds capacity %d", n, g.cap)
		}
		if g.used+n <= g.cap {
			g.used += n
			g.mu.Unlock()
			return nil
		}
		if !wait {
			g.mu.Unlock()
			return errPullBudgetBusy
		}
		changed := g.changed
		g.mu.Unlock()
		select {
		case <-changed:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

func (g *weightedGate) release(n int) {
	g.mu.Lock()
	g.used -= n
	if g.used < 0 {
		g.used = 0
	}
	close(g.changed)
	g.changed = make(chan struct{})
	g.mu.Unlock()
}

// keyedMutex serialises work that targets the same key (an image reference) while letting
// different keys run in parallel. Entries are reference-counted so the map does not grow.
type keyedMutex struct {
	mu sync.Mutex
	m  map[string]*keyedEntry
}

type keyedEntry struct {
	sem  chan struct{}
	refs int
}

func (k *keyedMutex) lock(ctx context.Context, key string) error {
	k.mu.Lock()
	if k.m == nil {
		k.m = map[string]*keyedEntry{}
	}
	e := k.m[key]
	if e == nil {
		e = &keyedEntry{sem: make(chan struct{}, 1)}
		k.m[key] = e
	}
	e.refs++
	k.mu.Unlock()
	select {
	case e.sem <- struct{}{}:
		return nil
	case <-ctx.Done():
		k.releaseRef(key, e)
		return ctx.Err()
	}
}

func (k *keyedMutex) unlock(key string) {
	k.mu.Lock()
	e := k.m[key]
	k.mu.Unlock()
	if e == nil {
		return
	}
	<-e.sem
	k.releaseRef(key, e)
}

func (k *keyedMutex) releaseRef(key string, e *keyedEntry) {
	k.mu.Lock()
	e.refs--
	if e.refs <= 0 && k.m[key] == e {
		delete(k.m, key)
	}
	k.mu.Unlock()
}

// activeWork tracks one in-flight scan or pull so Stop can cancel and await all of them.
type activeWork struct {
	cancel context.CancelFunc
	done   chan struct{}
}

type ImageUpdateResult struct {
	Ref             string `json:"ref"`
	ImageID         string `json:"image_id"`
	RemoteImageID   string `json:"remote_image_id"`
	UpdateAvailable *bool  `json:"update_available"`
	Status          string `json:"status"`
	Tracked         *bool  `json:"tracked"`
	CheckedAt       int64  `json:"checked_at"`
	Error           string `json:"error"`
}

type ScanSettings struct {
	Enabled         bool `json:"enabled"`
	IntervalMinutes int  `json:"interval_minutes"`
}

type UpdateScanState struct {
	Settings   ScanSettings        `json:"settings"`
	Scanning   bool                `json:"scanning"`
	StartedAt  *int64              `json:"started_at"`
	LastScanAt *int64              `json:"last_scan_at"`
	NextScanAt *int64              `json:"next_scan_at"`
	Results    []ImageUpdateResult `json:"results"`
	Error      string              `json:"error"`
}

// UpdateScanner owns its own lifecycle; it never changes daemon configuration.
// Scans and pulls share a weighted gate: a pull reserves one unit (so different projects can
// update in parallel up to the budget), a scan reserves the whole budget (so it never compares
// a tag another pull is replacing). Same-reference pulls are additionally serialised.
type UpdateScanner struct {
	dm *Manager
	db *store.DB

	mu       sync.Mutex
	state    UpdateScanState
	registry RegistrySettings
	next     time.Time
	running  bool
	stopping bool
	wake     chan struct{}
	gate     *weightedGate
	pullRefs *keyedMutex
	works    map[*activeWork]struct{}

	lifecycleMu sync.Mutex
	cancel      context.CancelFunc
	done        chan struct{}
}

func NewUpdateScanner(dm *Manager, db *store.DB) *UpdateScanner {
	s := &UpdateScanner{
		dm: dm, db: db,
		state:    UpdateScanState{Settings: ScanSettings{Enabled: true, IntervalMinutes: 60}, Results: []ImageUpdateResult{}},
		registry: RegistrySettings{DockerHubMirrors: []string{}, GHCRMirrors: []string{}},
		wake:     make(chan struct{}, 1),
		gate:     newWeightedGate(maxConcurrentPulls()),
		pullRefs: &keyedMutex{},
		works:    map[*activeWork]struct{}{},
	}
	if db == nil {
		s.state.Error = "scanner database is unavailable"
		return s
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	load := func(key string, out any) error {
		value, err := db.Setting(ctx, key)
		if err != nil || value == "" {
			return err
		}
		if len(value) > registryBodyLimit {
			return errors.New("saved scanner JSON exceeds 4 MiB")
		}
		return json.Unmarshal([]byte(value), out)
	}
	loaded := cloneUpdateScanState(s.state)
	if err := load(updateScanStateKey, &loaded); err != nil {
		s.state.Error = "load scan state: " + redactRegistryMessage(err.Error())
	} else if err := validateScanSettings(loaded.Settings); err != nil {
		s.state.Error = "saved scan settings are invalid"
	} else {
		loaded.Results = validatedStoredResults(loaded.Results)
		loaded.Scanning, loaded.StartedAt, loaded.NextScanAt = false, nil, nil
		loaded.Error = redactRegistryMessage(loaded.Error)
		s.state = loaded
	}
	settings := s.registry
	if err := load(registrySettingsKey, &settings); err != nil {
		s.state.Error = "load registry settings: " + redactRegistryMessage(err.Error())
	} else if normalized, err := normalizeRegistrySettings(settings); err != nil {
		s.state.Error = "saved registry settings are invalid"
	} else {
		s.registry = normalized
	}
	return s
}

func validateScanSettings(in ScanSettings) error {
	if in.IntervalMinutes < 1 || in.IntervalMinutes > 10080 {
		return errors.New("interval_minutes must be between 1 and 10080")
	}
	return nil
}

func cloneUpdateScanState(in UpdateScanState) UpdateScanState {
	out := in
	out.Results = append([]ImageUpdateResult{}, in.Results...)
	for i := range out.Results {
		if value := out.Results[i].Tracked; value != nil {
			copy := *value
			out.Results[i].Tracked = &copy
		}
		if value := out.Results[i].UpdateAvailable; value != nil {
			copy := *value
			out.Results[i].UpdateAvailable = &copy
		}
	}
	for _, pair := range []struct {
		in  *int64
		out **int64
	}{{in.StartedAt, &out.StartedAt}, {in.LastScanAt, &out.LastScanAt}, {in.NextScanAt, &out.NextScanAt}} {
		if pair.in != nil {
			copy := *pair.in
			*pair.out = &copy
		}
	}
	return out
}

func boundedScanResults(in []ImageUpdateResult) []ImageUpdateResult {
	sort.Slice(in, func(i, j int) bool {
		if in[i].CheckedAt != in[j].CheckedAt {
			return in[i].CheckedAt > in[j].CheckedAt
		}
		return in[i].Ref < in[j].Ref
	})
	seen := map[string]bool{}
	out := make([]ImageUpdateResult, 0, min(len(in), maxScanRefs))
	for _, result := range in {
		if seen[result.Ref] {
			continue
		}
		seen[result.Ref] = true
		out = append(out, result)
		if len(out) == maxScanRefs {
			break
		}
	}
	return out
}

func validatedStoredResults(in []ImageUpdateResult) []ImageUpdateResult {
	out := make([]ImageUpdateResult, 0, min(len(in), maxScanRefs))
	for _, result := range in {
		if validSHA256(result.Ref) {
			result.ImageID, result.RemoteImageID, result.Status, result.UpdateAvailable = result.Ref, "", "untagged", nil
		} else {
			ref, err := normalizeImageReference(result.Ref)
			if err != nil {
				continue
			}
			result.Ref = ref.ref
			if result.ImageID != "" && !validSHA256(result.ImageID) {
				result.ImageID = ""
			}
			if result.RemoteImageID != "" && !validSHA256(result.RemoteImageID) {
				result.RemoteImageID = ""
			}
			switch {
			case ref.pinned:
				result.Status, result.UpdateAvailable = "pinned", nil
			case result.Status == "current" || result.Status == "update":
				if result.ImageID == "" || result.RemoteImageID == "" || result.UpdateAvailable == nil {
					result.Status, result.UpdateAvailable = "unknown", nil
				} else {
					changed := result.ImageID != result.RemoteImageID
					result.UpdateAvailable = &changed
					result.Status = "current"
					if changed {
						result.Status = "update"
					}
				}
			default:
				result.Status, result.UpdateAvailable = "unknown", nil
			}
		}
		result.Error = redactRegistryMessage(result.Error)
		out = append(out, result)
	}
	return boundedScanResults(out)
}

func (s *UpdateScanner) State() UpdateScanState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return cloneUpdateScanState(s.state)
}

func (s *UpdateScanner) RegistrySettings() RegistrySettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.registry
	out.DockerHubMirrors = append([]string{}, out.DockerHubMirrors...)
	out.GHCRMirrors = append([]string{}, out.GHCRMirrors...)
	return out
}

func (s *UpdateScanner) SaveRegistrySettings(ctx context.Context, in RegistrySettings) error {
	normalized, err := normalizeRegistrySettings(in)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return errors.New("scanner database is unavailable")
	}
	if err := s.db.SetJSON(ctx, registrySettingsKey, normalized); err != nil {
		return errors.New("save registry settings: " + redactRegistryMessage(err.Error()))
	}
	s.registry = normalized
	return nil
}

func unixTimePointer(t time.Time) *int64 {
	if t.IsZero() {
		return nil
	}
	value := t.Unix()
	return &value
}

func (s *UpdateScanner) SaveScanSettings(ctx context.Context, in ScanSettings) error {
	if err := validateScanSettings(in); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	s.mu.Lock()
	if s.db == nil {
		s.mu.Unlock()
		return errors.New("scanner database is unavailable")
	}
	next := s.next
	if !in.Enabled || !s.running || s.stopping || s.state.Scanning {
		next = time.Time{}
	} else if !s.state.Settings.Enabled || s.state.Settings.IntervalMinutes != in.IntervalMinutes || next.IsZero() {
		next = time.Now().Add(time.Duration(in.IntervalMinutes) * time.Minute)
	}
	candidate := cloneUpdateScanState(s.state)
	candidate.Settings, candidate.NextScanAt = in, unixTimePointer(next)
	if err := s.saveStateLocked(ctx, candidate); err != nil {
		s.mu.Unlock()
		return err
	}
	s.state.Settings, s.state.NextScanAt, s.next = in, candidate.NextScanAt, next
	s.mu.Unlock()
	s.notify()
	return nil
}

func (s *UpdateScanner) saveStateLocked(ctx context.Context, state UpdateScanState) error {
	if s.db == nil {
		return errors.New("scanner database is unavailable")
	}
	state.Scanning = false // In-flight work is never replayed after process restart.
	if err := s.db.SetJSON(ctx, updateScanStateKey, state); err != nil {
		return errors.New("save scan state: " + redactRegistryMessage(err.Error()))
	}
	return nil
}

func (s *UpdateScanner) notify() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *UpdateScanner) scheduleAfterLocked(now time.Time) {
	s.next = time.Time{}
	if s.running && !s.stopping && s.state.Settings.Enabled {
		s.next = now.Add(time.Duration(s.state.Settings.IntervalMinutes) * time.Minute)
	}
	s.state.NextScanAt = unixTimePointer(s.next)
}

func (s *UpdateScanner) Start(ctx context.Context, refs func(context.Context) ([]string, error)) {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()
	if ctx.Err() != nil {
		return
	}
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return
	}
	runCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	s.cancel, s.done, s.running, s.stopping = cancel, done, true, false
	s.next = time.Time{}
	if s.state.Settings.Enabled && !s.state.Scanning {
		s.next = time.Now()
	}
	s.state.NextScanAt = unixTimePointer(s.next)
	s.mu.Unlock()
	go s.run(runCtx, done, refs)
}

func (s *UpdateScanner) Stop() {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()
	s.mu.Lock()
	s.stopping = true
	cancel, done := s.cancel, s.done
	works := make([]*activeWork, 0, len(s.works))
	for work := range s.works {
		works = append(works, work)
	}
	s.next, s.state.NextScanAt = time.Time{}, nil
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	for _, work := range works {
		work.cancel()
	}
	s.notify()
	if done != nil {
		<-done
	}
	for _, work := range works {
		<-work.done
	}
	s.mu.Lock()
	s.running, s.cancel, s.done = false, nil, nil
	s.mu.Unlock()
}

func (s *UpdateScanner) run(ctx context.Context, done chan struct{}, refs func(context.Context) ([]string, error)) {
	defer func() {
		s.mu.Lock()
		s.running, s.cancel, s.next, s.state.NextScanAt = false, nil, time.Time{}, nil
		s.mu.Unlock()
		close(done)
	}()
	for {
		s.mu.Lock()
		next := s.next
		if len(s.works) > 0 {
			next = time.Time{} // Keep the deadline. The last worker wakes us on release.
		}
		s.mu.Unlock()
		var timer *time.Timer
		var tick <-chan time.Time
		if !next.IsZero() {
			timer = time.NewTimer(time.Until(next))
			tick = timer.C
		}
		select {
		case <-ctx.Done():
			if timer != nil {
				timer.Stop()
			}
			return
		case <-s.wake:
			if timer != nil {
				timer.Stop()
			}
			continue
		case <-tick:
		}
		s.mu.Lock()
		due := !s.stopping && s.state.Settings.Enabled && !s.next.IsZero() && !s.next.After(time.Now())
		if due {
			s.next, s.state.NextScanAt = time.Time{}, nil
		}
		s.mu.Unlock()
		if !due {
			continue
		}
		var extra []string
		var err error
		if refs != nil {
			lookupCtx, cancel := context.WithTimeout(ctx, registryTimeout)
			extra, err = refs(lookupCtx)
			cancel()
		}
		if err != nil {
			s.backgroundFailure(err)
			continue
		}
		s.mu.Lock()
		allowed := s.state.Settings.Enabled && !s.stopping
		s.mu.Unlock()
		if allowed {
			_ = s.Scan(ctx, extra, nil)
		}
	}
}

func (s *UpdateScanner) backgroundFailure(err error) {
	s.mu.Lock()
	if len(s.works) > 0 {
		s.mu.Unlock()
		return // A concurrent manual scan/pull now owns the state and next deadline.
	}
	s.state.Error = "resolve Compose image references: " + redactRegistryMessage(err.Error())
	s.state.LastScanAt = unixTimePointer(time.Now())
	s.scheduleAfterLocked(time.Now())
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	if saveErr := s.saveStateLocked(ctx, s.state); saveErr != nil {
		s.state.Error += "; " + saveErr.Error()
	}
	cancel()
	s.mu.Unlock()
	s.notify()
}

func (s *UpdateScanner) beginWork(ctx context.Context, scanning, wait bool) (context.Context, func(), error) {
	need := 1
	if scanning {
		need = s.gate.capacity()
	}
	if err := s.gate.acquire(ctx, need, wait); err != nil {
		return nil, nil, err
	}
	s.mu.Lock()
	if s.stopping || ctx.Err() != nil {
		s.mu.Unlock()
		s.gate.release(need)
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		return nil, nil, errors.New("image scanner is stopped")
	}
	workCtx, cancel := context.WithCancel(ctx)
	work := &activeWork{cancel: cancel, done: make(chan struct{})}
	if s.works == nil {
		s.works = map[*activeWork]struct{}{}
	}
	s.works[work] = struct{}{}
	if scanning {
		s.state.Scanning, s.state.StartedAt, s.state.Error = true, unixTimePointer(time.Now()), ""
	}
	s.mu.Unlock()
	s.notify()
	finish := func() {
		cancel()
		s.mu.Lock()
		delete(s.works, work)
		if scanning {
			s.state.Scanning = false
		}
		s.mu.Unlock()
		close(work.done)
		s.gate.release(need)
		s.notify()
	}
	return workCtx, finish, nil
}

func (s *UpdateScanner) putResultLocked(result ImageUpdateResult) {
	for i := range s.state.Results {
		if s.state.Results[i].Ref == result.Ref {
			s.state.Results[i] = result
			return
		}
	}
	if len(s.state.Results) < maxScanRefs {
		s.state.Results = append(s.state.Results, result)
		return
	}
	oldest := 0
	for i := range s.state.Results {
		if s.state.Results[i].CheckedAt < s.state.Results[oldest].CheckedAt {
			oldest = i
		}
	}
	s.state.Results[oldest] = result
}

type imageScanTarget struct {
	key     string
	ref     imageReference
	imageID string
	status  string
	err     string
	extra   bool
}

func addContainerSource(sources map[string]map[string]bool, running map[string]map[string]bool, ref, id string, isRunning bool) {
	if sources[ref] == nil {
		sources[ref] = map[string]bool{}
	}
	sources[ref][id] = true
	if !isRunning {
		return
	}
	if running[ref] == nil {
		running[ref] = map[string]bool{}
	}
	running[ref][id] = true
}

// markUntracked flags cached results for references no Compose project declares and no local tag
// carries any more (an old registry path after a migration, a removed service). They stay in the
// history, but the panel must not count them as an update the user can act on.
func (s *UpdateScanner) markUntracked(targets []imageScanTarget) {
	if len(targets) >= maxScanRefs {
		return // truncated inventory: absence is not proof the reference is gone
	}
	live := make(map[string]bool, len(targets))
	for _, target := range targets {
		live[target.key] = target.status != "missing"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Results {
		tracked := live[s.state.Results[i].Ref]
		s.state.Results[i].Tracked = &tracked
	}
}

func (s *UpdateScanner) scanTargets(ctx context.Context, c *client.Client, extraRefs []string) ([]imageScanTarget, error) {
	if len(extraRefs) > maxScanRefs {
		return nil, errors.New("at most 2000 extra image references per scan")
	}
	images, containers, err := s.dm.imageInventory(ctx)
	if err != nil {
		return nil, errors.New("list local images: " + redactRegistryMessage(err.Error()))
	}
	targets := map[string]imageScanTarget{}
	for _, img := range images {
		validTags := 0
		for _, tag := range img.RepoTags {
			ref, err := normalizeImageReference(tag)
			if err != nil {
				continue
			}
			validTags++
			target := imageScanTarget{key: ref.ref, ref: ref, imageID: img.ID}
			if old, exists := targets[ref.ref]; exists && old.imageID != img.ID {
				target.imageID, target.err = "", "local tag maps to multiple image IDs"
			}
			targets[ref.ref] = target
		}
		if validTags == 0 && validSHA256(img.ID) {
			targets[img.ID] = imageScanTarget{key: img.ID, imageID: img.ID, status: "untagged", err: "untagged image has no comparable registry tag"}
		}
	}
	for _, raw := range extraRefs {
		ref, err := normalizeImageReference(raw)
		if err != nil {
			return nil, errors.New("invalid Compose image reference")
		}
		target := targets[ref.ref]
		target.key, target.ref, target.extra = ref.ref, ref, true
		if target.imageID == "" {
			target.status = "missing"
			target.err = "configured reference is not present in the local image inventory"
		}
		targets[ref.ref] = target
	}
	var localInspectErr error
	for key, target := range targets {
		if !target.extra || target.status != "missing" {
			continue
		}
		lookupCtx, cancel := context.WithTimeout(ctx, registryTimeout)
		local, _, inspectErr := c.ImageInspectWithRaw(lookupCtx, target.ref.ref)
		cancel()
		if inspectErr == nil && validSHA256(local.ID) {
			target.imageID, target.status, target.err = local.ID, "", ""
			targets[key] = target
			continue
		}
		if inspectErr != nil && errdefs.IsNotFound(inspectErr) {
			continue
		}
		target.status = "unknown"
		target.err = "local configured image identity is unavailable"
		targets[key] = target
		if inspectErr != nil {
			localInspectErr = errors.New("inspect configured local image: " + redactDaemonMessage(inspectErr.Error()))
		}
	}
	var containerErr error
	notFound := map[string]bool{}
	sources := map[string]map[string]bool{}
	running := map[string]map[string]bool{}
	missing := map[string]bool{}
	for key, target := range targets {
		if target.extra && target.imageID == "" {
			missing[key] = true
		}
	}
	for _, row := range containers {
		configured, refErr := normalizeImageReference(row.Image)
		// Docker replaces summary.Image with the old ID when a configured tag is moved or removed.
		needsInspect := refErr != nil && len(targets) > 0
		for key := range missing {
			wanted := targets[key].ref
			if refErr != nil || configured.pinned && configured.domain == wanted.domain && configured.repository == wanted.repository {
				needsInspect = true
				break
			}
		}
		if needsInspect {
			lookupCtx, cancel := context.WithTimeout(ctx, registryTimeout)
			actual, inspectErr := c.ContainerInspect(lookupCtx, row.ID)
			cancel()
			if errdefs.IsNotFound(inspectErr) {
				notFound[row.ID] = true
				continue
			}
			if inspectErr != nil || actual.ContainerJSONBase == nil || actual.Config == nil || actual.Image != row.ImageID {
				containerErr = errors.New("current container/image association is unavailable")
				break
			}
			if ref, err := normalizeImageReference(actual.Config.Image); err == nil {
				addContainerSource(sources, running, ref.ref, actual.Image, row.State == "running")
			}
		}
		if refErr == nil {
			addContainerSource(sources, running, configured.ref, row.ImageID, row.State == "running")
		}
	}
	// Confirm all inspect 404s in one recheck. A still-listed container with
	// unreadable config could be running an older image behind a moved tag.
	if len(notFound) > 0 && containerErr == nil {
		current, err := s.dm.ListContainers(ctx)
		containerErr = err
		for _, row := range current {
			if notFound[row.ID] {
				containerErr = errors.New("current container/image association is unavailable")
				break
			}
		}
	}
	out := make([]imageScanTarget, 0, len(targets))
	for key, target := range targets {
		ids := sources[key]
		// A stopped container still pins the old image after a redeploy (the self-update helper
		// does exactly that), so the running container alone decides which image is current.
		if len(ids) > 1 && len(running[key]) == 1 {
			ids = running[key]
		}
		if len(ids) == 1 {
			for id := range ids {
				target.imageID = id
				if target.status == "missing" && validSHA256(id) {
					target.status, target.err = "", ""
				}
				if !validSHA256(id) {
					target.imageID, target.err = "", "current container image ID is invalid"
				}
			}
		} else if len(ids) > 1 {
			target.imageID, target.err = "", "configured reference maps to multiple current container image IDs"
		}
		if containerErr != nil && target.status != "untagged" {
			target.imageID, target.err = "", "current container/image association is unavailable"
		}
		out = append(out, target)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].key < out[j].key })
	if len(out) > maxScanRefs {
		return out[:maxScanRefs], errors.New("scan limited to 2000 references; other prior results remain until cache limit")
	}
	if containerErr != nil {
		return out, errors.New("list current container associations: " + redactRegistryMessage(containerErr.Error()))
	}
	if localInspectErr != nil {
		return out, localInspectErr
	}
	return out, nil
}

func checkImageUpdate(ctx context.Context, c *client.Client, registry *registryClient, settings RegistrySettings, platform registryPlatform, platformErr error, target imageScanTarget) ImageUpdateResult {
	result := ImageUpdateResult{Ref: target.key, ImageID: target.imageID, Status: "unknown", Error: target.err}
	if !validSHA256(result.ImageID) {
		result.ImageID = ""
	}
	if target.status == "untagged" {
		result.Status, result.CheckedAt = "untagged", time.Now().Unix()
		return result
	}
	if target.status == "missing" {
		result.Status, result.CheckedAt = "missing", time.Now().Unix()
		return result
	}
	if target.status == "unknown" {
		result.Status, result.CheckedAt = "unknown", time.Now().Unix()
		return result
	}
	if !validSHA256(result.ImageID) && result.Error == "" {
		lookupCtx, cancel := context.WithTimeout(ctx, registryTimeout)
		local, _, err := c.ImageInspectWithRaw(lookupCtx, target.ref.ref)
		cancel()
		if err == nil && validSHA256(local.ID) {
			result.ImageID = local.ID // Engine resolves tags or exact RepoDigests; repository-only guesses are not used.
		} else {
			result.ImageID, result.Error = "", "local configured image identity is unavailable"
		}
	}
	if !validSHA256(result.ImageID) {
		result.CheckedAt = time.Now().Unix()
		return result // No local identity: a registry lookup cannot establish a comparable update.
	}
	if target.ref.pinned {
		result.Status, result.CheckedAt = "pinned", time.Now().Unix()
		return result
	}
	if platformErr != nil {
		result.Error, result.CheckedAt = "Docker Engine platform is unavailable: "+redactRegistryMessage(platformErr.Error()), time.Now().Unix()
		return result
	}
	identity, err := registry.resolve(ctx, target.ref, settings, platform)
	result.CheckedAt = time.Now().Unix()
	if err != nil {
		result.Error = redactRegistryMessage(err.Error())
		return result
	}
	result.RemoteImageID = identity.imageID
	if result.Error != "" || !validSHA256(result.ImageID) {
		return result
	}
	changed := result.ImageID != result.RemoteImageID
	result.UpdateAvailable, result.Status = &changed, "current"
	if changed {
		result.Status = "update"
	}
	return result
}

func (s *UpdateScanner) Scan(ctx context.Context, extraRefs []string, emit func(string)) error {
	return s.scan(ctx, extraRefs, false, emit)
}

// Recheck only this project's references after recreation, retaining other scan results.
func (s *UpdateScanner) RefreshReferences(ctx context.Context, refs []string, emit func(string)) error {
	return s.scan(ctx, refs, true, emit)
}

func (s *UpdateScanner) scan(ctx context.Context, extraRefs []string, onlyReferences bool, emit func(string)) (err error) {
	ctx, finish, err := s.beginWork(ctx, true, onlyReferences)
	if err != nil {
		return err
	}
	defer finish()
	defer func() {
		s.mu.Lock()
		s.state.LastScanAt = unixTimePointer(time.Now())
		if err != nil {
			s.state.Error = redactRegistryMessage(err.Error())
		}
		s.state.Results = boundedScanResults(s.state.Results)
		s.scheduleAfterLocked(time.Now())
		saveCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if saveErr := s.saveStateLocked(saveCtx, s.state); saveErr != nil {
			s.state.Error = saveErr.Error()
			if err == nil {
				err = saveErr
			}
		}
		cancel()
		s.mu.Unlock()
		s.notify()
	}()
	if s.dm == nil {
		return errors.New("Docker manager is unavailable")
	}
	c, err := s.dm.raw()
	if err != nil {
		return errors.New(redactRegistryMessage(err.Error()))
	}
	targets, inventoryErr := s.scanTargets(ctx, c, extraRefs)
	if targets == nil && inventoryErr != nil {
		return inventoryErr
	}
	if !onlyReferences {
		s.markUntracked(targets)
	}
	settings := s.RegistrySettings()
	registry, err := newRegistryClient(settings)
	if err != nil {
		return err
	}
	defer registry.transport.CloseIdleConnections()
	infoCtx, cancel := context.WithTimeout(ctx, registryTimeout)
	info, platformErr := c.Info(infoCtx)
	cancel()
	var platform registryPlatform
	if platformErr == nil {
		platform, platformErr = engineRegistryPlatform(info.OSType, info.Architecture)
	}
	jobs := make(chan imageScanTarget)
	var workers sync.WaitGroup
	var emitMu sync.Mutex
	for i := 0; i < scanWorkers; i++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for target := range jobs {
				result := checkImageUpdate(ctx, c, registry, settings, platform, platformErr, target)
				tracked := validSHA256(result.ImageID)
				result.Tracked = &tracked
				s.mu.Lock()
				s.putResultLocked(result)
				s.mu.Unlock()
				if emit != nil {
					emitMu.Lock()
					emit(redactRegistryMessage(result.Ref + ": " + result.Status + " " + result.Error))
					emitMu.Unlock()
				}
			}
		}()
	}
	for _, target := range targets {
		if onlyReferences && !target.extra {
			continue
		}
		select {
		case jobs <- target:
		case <-ctx.Done():
			close(jobs)
			workers.Wait()
			return ctx.Err()
		}
	}
	close(jobs)
	workers.Wait()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return inventoryErr
}

// daemonPullRoute keeps registry metadata and daemon transport separate. Docker
// daemon mirrors are configured outside DockerMan, so a Docker Hub pull must keep
// the original docker.io reference when one is available for the daemon to apply.
func daemonPullRoute(ref imageReference, route registryRoute, daemonMirrors []string) registryRoute {
	if ref.domain != "docker.io" || len(daemonMirrors) == 0 || route.original {
		return route
	}
	return registryRoute{
		base:       &url.URL{Scheme: "https", Host: "registry-1.docker.io"},
		repository: ref.repository,
		selector:   route.selector,
		original:   true,
	}
}

// temporaryLocalImageRoute creates a local rollback alias. Never pass its ref to
// ImagePull: the generated tag does not exist in the remote registry.
func temporaryLocalImageRoute(route registryRoute) registryRoute {
	route.selector = fmt.Sprintf("tmp-%x", time.Now().UnixNano())
	return route
}

func redactDaemonMessage(value string) string {
	value = redactErr(errors.New(value))
	for _, prefix := range []string{"http://", "https://", "bearer ", "basic "} {
		for {
			i := strings.Index(strings.ToLower(value), prefix)
			if i < 0 {
				break
			}
			end := i + len(prefix)
			for end < len(value) && !strings.ContainsRune(" \t\r\n\"'<>()", rune(value[end])) {
				end++
			}
			value = value[:i] + "[redacted]" + value[end:]
		}
	}
	value = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return ' '
		}
		return r
	}, value)
	if len(value) > 400 {
		value = value[:400] + "…"
	}
	return value
}

// verifyPulledIdentity compares a local image produced by a pull/load against the
// strongest identity evidence available. A verified upstream config digest is the
// strict check; when only a manifest digest or the pull result's own repository
// digest is available, those are used instead of rejecting the pull outright.
func verifyPulledIdentity(pulled types.ImageInspect, identity registryIdentity, expectedConfig string, pinned bool, pullRef, originalRef string) error {
	if !validSHA256(pulled.ID) {
		return errors.New("pulled image ID is not a valid sha256 digest")
	}
	configDigest := identity.imageID
	if configDigest == "" {
		configDigest = expectedConfig
	}
	if configDigest != "" {
		if pulled.ID != configDigest {
			return errors.New("pulled config ID differs from registry metadata")
		}
		if identity.manifestDigest != "" && len(pulled.RepoDigests) > 0 {
			for _, digest := range pulled.RepoDigests {
				if strings.HasSuffix(digest, "@"+identity.manifestDigest) {
					return nil
				}
			}
			return errors.New("pulled repository digest differs from registry metadata")
		}
		return nil
	}
	if identity.manifestDigest != "" {
		for _, digest := range pulled.RepoDigests {
			if strings.HasSuffix(digest, "@"+identity.manifestDigest) {
				return nil
			}
		}
		return errors.New("pulled repository digest differs from registry manifest digest")
	}
	// A digest-pinned pull already asks the daemon for that exact manifest, so a valid
	// local image ID is sufficient evidence when no digest record survives the load.
	if pinned {
		return nil
	}
	repositories := []string{}
	for _, raw := range []string{pullRef, originalRef} {
		if name := imageRepositoryName(raw); name != "" {
			repositories = append(repositories, name)
		}
	}
	for _, entry := range pulled.RepoDigests {
		repo, digest, found := strings.Cut(entry, "@")
		if !found || !validSHA256(digest) {
			continue
		}
		for _, want := range repositories {
			if strings.EqualFold(repo, want) {
				return nil
			}
		}
	}
	return errors.New("pulled image has no verifiable repository digest")
}

func imageRepositoryName(raw string) string {
	ref, err := normalizeImageReference(raw)
	if err != nil {
		return ""
	}
	return ref.domain + "/" + ref.repository
}

func removeTemporaryImageTag(ctx context.Context, c *client.Client, ref string) {
	_, _ = c.ImageRemove(ctx, ref, image.RemoveOptions{Force: false, PruneChildren: false})
}

func streamScannerPull(ctx context.Context, c *client.Client, ref, platform string, contextCap time.Duration, emit func(string)) error {
	request := fmt.Sprintf("Docker Engine API ImagePull ref=%q platform=%q context-cap=%s", ref, platform, contextCap)
	r, err := c.ImagePull(ctx, ref, image.PullOptions{Platform: platform})
	if err != nil {
		return fmt.Errorf("%s: %s [daemon-error-host=%s]", request, redactDaemonMessage(err.Error()), errorHost(err.Error()))
	}
	defer r.Close()
	limited := &io.LimitedReader{R: r, N: (8 << 20) + 1}
	decoder := json.NewDecoder(limited)
	last, emitted := "", 0
	for {
		var event struct {
			Status      string `json:"status"`
			ID          string `json:"id"`
			Progress    string `json:"progress"`
			Error       string `json:"error"`
			ErrorDetail struct {
				Message string `json:"message"`
			} `json:"errorDetail"`
		}
		err := decoder.Decode(&event)
		if limited.N <= 0 {
			return errors.New("daemon pull progress exceeds 8 MiB")
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return fmt.Errorf("Docker Engine pull stream ref=%q: %s [daemon-error-host=%s]", ref, redactDaemonMessage(err.Error()), errorHost(err.Error()))
		}
		if event.Error != "" || event.ErrorDetail.Message != "" {
			return fmt.Errorf("Docker Engine pull stream ref=%q: %s [daemon-error-host=%s]", ref, redactDaemonMessage(event.Error+" "+event.ErrorDetail.Message), errorHost(event.Error+" "+event.ErrorDetail.Message))
		}
		line := redactRegistryMessage(strings.TrimSpace(event.Status + " " + event.ID + " " + event.Progress))
		if line != "" && line != last && emit != nil && emitted < 256 {
			emit(line)
			last, emitted = line, emitted+1
		}
	}
}

func (s *UpdateScanner) PullImage(ctx context.Context, raw string, emit func(string)) error {
	return s.pullImage(ctx, raw, emit, false)
}

// PullImageSingle pulls through the first configured source only: one image, one source,
// no mirror-to-origin fallback. Used by Compose updates so a single service image is not
// fetched twice from two registries.
func (s *UpdateScanner) PullImageSingle(ctx context.Context, raw string, emit func(string)) error {
	return s.pullImage(ctx, raw, emit, true)
}

func (s *UpdateScanner) pullImage(ctx context.Context, raw string, emit func(string), single bool) (err error) {
	ref, err := normalizeImageReference(raw)
	if err != nil {
		return err
	}
	ctx, finish, err := s.beginWork(ctx, false, true)
	if err != nil {
		return err
	}
	defer finish()
	// Same image reference waits its turn even across different projects, so one tag is never
	// retagged by two pulls at once; different references keep running in parallel.
	if err := s.pullRefs.lock(ctx, ref.ref); err != nil {
		return err
	}
	defer s.pullRefs.unlock(ref.ref)
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	send := func(line string) {
		if emit != nil {
			emit(redactDaemonMessage(line))
		}
	}
	if s.dm == nil {
		return errors.New("Docker manager is unavailable")
	}
	c, err := s.dm.raw()
	if err != nil {
		return errors.New(redactRegistryMessage(err.Error()))
	}
	settings := s.RegistrySettings()
	registry, err := newRegistryClient(settings)
	if err != nil {
		return err
	}
	defer registry.transport.CloseIdleConnections()
	infoCtx, infoCancel := context.WithTimeout(ctx, registryTimeout)
	info, platformErr := c.Info(infoCtx)
	infoCancel()
	var platform registryPlatform
	if platformErr == nil {
		platform, platformErr = engineRegistryPlatform(info.OSType, info.Architecture)
	}
	var daemonMirrors []string
	if info.RegistryConfig != nil {
		daemonMirrors = info.RegistryConfig.Mirrors
	}
	pullDiag := []string{
		"daemon-info " + daemonPullDiag(info, daemonMirrors),
		"docker-config " + dockerConfigDiag(),
		fmt.Sprintf("docker-api-http-header-keys=%v", dockerCLIHTTPHeaderKeys()),
	}
	routes := registryRoutes(ref, settings)
	if single && len(routes) > 1 {
		send("单源拉取：只用 " + routes[0].pullRef() + "，不再回落到其它镜像源")
		routes = routes[:1]
	}
	var origin registryIdentity
	if !single && platformErr == nil {
		origin, _ = registry.resolveRoute(ctx, routes[len(routes)-1], platform)
	}
	var last error
	for i, route := range routes {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		identity := registryIdentity{}
		if platformErr == nil {
			if route.original && origin.imageID != "" {
				identity = origin
			} else {
				identity, _ = registry.resolveRoute(ctx, route, platform)
			}
		}
		pullDiag = append(pullDiag, fmt.Sprintf("source[%d] ref=%q original=%t identity=%t", i, route.pullRef(), route.original, identity.imageID != ""))
		expected := origin.imageID
		if expected == "" {
			expected = identity.imageID
		}
		if origin.imageID != "" && identity.imageID != "" && origin.imageID != identity.imageID {
			last = errors.New("mirror config differs from verified original registry; original tag was preserved")
			send(last.Error())
			continue
		}
		pullRoute := daemonPullRoute(ref, route, daemonMirrors)
		if identity.imageID == "" {
			if identity.manifestDigest != "" {
				send("registry config identity unavailable; will verify the daemon pull against the registry manifest digest")
			} else {
				send("registry config identity unavailable; proceeding with the daemon pull and will verify the repository digest from the pull result")
			}
		}
		pullRef := pullRoute.pullRef()
		backupRef, previousID := "", ""
		if !ref.pinned && pullRef == ref.ref {
			if previous, _, inspectErr := c.ImageInspectWithRaw(ctx, pullRef); inspectErr == nil && validSHA256(previous.ID) {
				previousID = previous.ID
				backupRef = temporaryLocalImageRoute(pullRoute).pullRef()
				if err := c.ImageTag(ctx, previousID, backupRef); err != nil {
					return fmt.Errorf("backup local image tag before daemon pull: %s", redactDaemonMessage(err.Error()))
				}
			}
		}
		cleanupBackup := func(restore bool) error {
			if backupRef == "" {
				return nil
			}
			if restore {
				if err := c.ImageTag(ctx, previousID, ref.ref); err != nil {
					return fmt.Errorf("restore original image tag (backup retained at %q): %s", backupRef, redactDaemonMessage(err.Error()))
				}
			}
			removeTemporaryImageTag(ctx, c, backupRef)
			return nil
		}
		pullPlatform := ""
		if platformErr == nil {
			pullPlatform = platform.pullPlatform()
		}
		pullCap := 20 * time.Minute
		if ref.domain == "docker.io" && len(daemonMirrors) > 0 && pullRoute.original {
			send(fmt.Sprintf("docker.io ref will be pulled through the daemon's configured registry mirrors (in order): %s", strings.Join(daemonMirrors, ", ")))
		}
		send(fmt.Sprintf("Docker Engine API ImagePull ref=%q platform=%q context-cap=%s registry-auth=daemon-default", pullRef, pullPlatform, pullCap))
		failPull := func(pullErr error) error {
			if restoreErr := cleanupBackup(true); restoreErr != nil {
				return fmt.Errorf("%w; %v", pullErr, restoreErr)
			}
			return pullErr
		}
		pullStarted := time.Now()
		if pullErr := streamScannerPull(ctx, c, pullRef, pullPlatform, pullCap, send); pullErr != nil {
			if !isDaemonConnectivityError(pullErr) {
				last = failPull(pullErr)
				send(last.Error())
				continue
			}
			// The daemon could not reach any registry or mirror on its own network (for
			// example a Docker Hub pull that times out inside the daemon while the DockerMan
			// host can still resolve and download the same image). Fetch it with DockerMan's
			// network and load it through the Docker API so the daemon never contacts the
			// registry itself.
			send("daemon pull failed (" + redactDaemonMessage(pullErr.Error()) + "); loading via registry download + docker load")
			loaded, loadErr := registryPullAndLoad(ctx, c, registry.transport, pullRef, pullPlatform)
			if loadErr != nil {
				last = failPull(fmt.Errorf("%v; registry download fallback failed: %s", pullErr, redactDaemonMessage(loadErr.Error())))
				send(last.Error())
				continue
			}
			// The downloaded image carries the authoritative remote digests, so record
			// them as the expected identity when registry metadata was unavailable.
			if identity.imageID == "" && loaded.ConfigDigest != "" {
				identity.imageID = loaded.ConfigDigest
			}
			send(fmt.Sprintf("daemon pull exceeded the mirror path (%s); registry download fallback completed", time.Since(pullStarted).Round(time.Millisecond)))
			if identity.manifestDigest == "" && loaded.ManifestDigest != "" {
				identity.manifestDigest = loaded.ManifestDigest
			}
			if expected == "" {
				expected = identity.imageID
			}
			send(fmt.Sprintf("registry-download-load ref=%q platform=%q loaded-image=%s config-digest=%s", pullRef, pullPlatform, loaded.ID, loaded.ConfigDigest))
		} else {
			send(fmt.Sprintf("daemon pull succeeded in %s (registry mirrors applied per daemon config)", time.Since(pullStarted).Round(time.Millisecond)))
		}
		pulled, _, err := c.ImageInspectWithRaw(ctx, pullRef)
		if err != nil {
			last = failPull(fmt.Errorf("pulled image identity is unavailable: %s", redactDaemonMessage(err.Error())))
			send(last.Error())
			continue
		}
		if err := verifyPulledIdentity(pulled, identity, expected, ref.pinned, pullRef, ref.ref); err != nil {
			last = failPull(errors.New(err.Error() + "; original tag was restored"))
			send(last.Error())
			continue
		}
		if expected != "" && pulled.ID != expected {
			last = failPull(errors.New("pulled config ID differs from registry metadata; original tag was restored"))
			send(last.Error())
			continue
		}
		if !ref.pinned {
			if err := c.ImageTag(ctx, pulled.ID, ref.ref); err != nil {
				return failPull(fmt.Errorf("update original image tag: %s", redactDaemonMessage(err.Error())))
			}
		}
		if err := cleanupBackup(false); err != nil {
			return err
		}
		result := ImageUpdateResult{Ref: ref.ref, ImageID: pulled.ID, RemoteImageID: expected, Status: "unknown", Error: "registry identity is unknown; daemon pull and local config ID were verified"}
		if ref.pinned {
			result.Status, result.Error = "pinned", ""
		} else {
			targets, associationErr := s.scanTargets(ctx, c, []string{ref.ref})
			for _, target := range targets {
				if target.key == ref.ref {
					if validSHA256(target.imageID) {
						result.ImageID = target.imageID
					}
					if target.err != "" {
						associationErr = errors.New(target.err)
						result.ImageID = ""
					}
					break
				}
			}
			if associationErr != nil {
				result.Error = "pulled image; current configured identity is unknown: " + redactRegistryMessage(associationErr.Error())
			} else if expected != "" {
				changed := result.ImageID != expected
				result.Status, result.Error, result.UpdateAvailable = "current", "", &changed
				if changed {
					result.Status = "update" // Pulling a tag does not recreate containers still using the old config ID.
				}
			}
		}
		result.CheckedAt = time.Now().Unix()
		s.mu.Lock()
		s.putResultLocked(result)
		s.state.Results = boundedScanResults(s.state.Results)
		if err := s.saveStateLocked(ctx, s.state); err != nil {
			s.state.Error = err.Error()
			s.mu.Unlock()
			return errors.New("image was pulled/tagged, but " + err.Error())
		}
		s.mu.Unlock()
		send("pulled " + ref.ref + " config=" + pulled.ID + " status=" + result.Status)
		return nil
	}
	if last == nil {
		last = errors.New("no image source succeeded")
	}
	for _, line := range pullDiag {
		send(line)
	}
	return last
}
