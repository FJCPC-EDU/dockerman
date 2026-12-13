package docker

// JSON-friendly shapes returned by this package / consumed by the API layer.
// Values that Docker cannot provide are left as nil / "unknown", never fabricated.

type Conn struct {
	Connected  bool   `json:"connected"`
	Version    string `json:"version"`
	APIVersion string `json:"api_version"`
	Host       string `json:"host"`
	OS         string `json:"os"`
	Arch       string `json:"arch"`
	Error      string `json:"error"`
	HostCPUs   int    `json:"host_cpus"`
	HostMemory int64  `json:"host_mem_bytes"`
}

type PortRow struct {
	ContainerID   string `json:"container_id"`
	ContainerName string `json:"container_name"`
	Project       string `json:"project"`
	Service       string `json:"service"`
	State         string `json:"state"`
	HostIP        string `json:"host_ip"`
	HostPort      uint16 `json:"host_port"`
	ContainerPort uint16 `json:"container_port"`
	Protocol      string `json:"protocol"`
	Kind          string `json:"kind"` // published | exposed | config
	Conflict      bool   `json:"conflict"`
	ConflictWith  string `json:"conflict_with"`
}

type ContainerRow struct {
	ID        string    `json:"id"`
	ShortID   string    `json:"short_id"`
	Name      string    `json:"name"`
	Image     string    `json:"image"`
	ImageID   string    `json:"image_id"`
	SizeRw    *int64    `json:"size_rw,omitempty"`
	State     string    `json:"state"`
	Status    string    `json:"status"`
	Health    string    `json:"health"`
	Created   int64     `json:"created"`
	Project   string    `json:"project"`
	Service   string    `json:"service"`
	Ports     []PortRow `json:"ports"`
	Protected bool      `json:"protected"`
}

type ContainerDetail struct {
	ID             string              `json:"id"`
	Name           string              `json:"name"`
	Image          string              `json:"image"`
	State          string              `json:"state"`
	Status         string              `json:"status"`
	Health         string              `json:"health"`
	Created        string              `json:"created"`
	Command        string              `json:"command"`
	Mounts         []map[string]any    `json:"mounts"`
	Networks       map[string]any      `json:"networks"`
	Ports          []PortRow           `json:"ports"`
	Labels         map[string]string   `json:"labels"`
	RestartPolicy  map[string]any      `json:"restart_policy"`
	Env            []map[string]string `json:"env"` // {key, value_masked}
	ComposeProject string              `json:"compose_project"`
	Protected      bool                `json:"protected"`
}

type StatsView struct {
	Available  bool     `json:"available"`
	CPUPercent *float64 `json:"cpu_percent"`
	MemBytes   *uint64  `json:"mem_bytes"`
	MemLimit   *uint64  `json:"mem_limit"`
	NetRX      uint64   `json:"net_rx"`
	NetTX      uint64   `json:"net_tx"`
	IORead     uint64   `json:"io_read"`
	IOWrite    uint64   `json:"io_write"`
}

type ImageRow struct {
	ID             string   `json:"id"`
	ShortID        string   `json:"short_id"`
	RepoTags       []string `json:"repo_tags"`
	Size           int64    `json:"size"`
	Created        int64    `json:"created"`
	Dangling       bool     `json:"dangling"`
	Used           bool     `json:"used"`
	Containers     int64    `json:"containers"`
	ContainerNames []string `json:"container_names"`
}

type VolumeRow struct {
	Name        string            `json:"name"`
	Driver      string            `json:"driver"`
	Mountpoint  string            `json:"mountpoint"`
	Created     string            `json:"created"`
	Labels      map[string]string `json:"labels"`
	RefCount    int64             `json:"ref_count"`
	Size        *int64            `json:"size"`
	SizeUnknown bool              `json:"size_unknown"`
	UsedBy      []string          `json:"used_by"`
}

type DiskView struct {
	Available        bool   `json:"available"`
	ImagesBytes      int64  `json:"images_bytes"`
	ContainersBytes  int64  `json:"containers_bytes"`
	VolumesBytes     int64  `json:"volumes_bytes"`
	BuildCacheBytes  int64  `json:"build_cache_bytes"`
	ReclaimableBytes int64  `json:"reclaimable_bytes"`
	Note             string `json:"note"`
	Error            string `json:"error"`
}

type EventRow struct {
	Time   int64  `json:"time"`
	Type   string `json:"type"`
	Action string `json:"action"`
	Name   string `json:"name"`
}

type ServiceRow struct {
	Name   string `json:"name"`
	Image  string `json:"image"`
	State  string `json:"state"`
	Status string `json:"status"`
}
