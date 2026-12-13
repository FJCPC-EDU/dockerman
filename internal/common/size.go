package common

import (
	"fmt"
	"math"
)

const bytesPerMiB = int64(1 << 20)

// FormatBytes displays only MiB and GiB, with a 1 MiB minimum and half-up rounding.
func FormatBytes(n int64) string {
	if n < 0 {
		return "未知"
	}
	if n < bytesPerMiB {
		return "1 MB"
	}
	mb := float64(n) / float64(bytesPerMiB)
	if n <= 1024*bytesPerMiB {
		return fmt.Sprintf("%.2f MB", math.Round(mb*100)/100)
	}
	gb := mb / 1024
	return fmt.Sprintf("%.2f GB", math.Round(gb*100)/100)
}
