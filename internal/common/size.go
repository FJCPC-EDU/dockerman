package common

import (
	"fmt"
	"math"
)

// FormatBytes matches fmtBytes in web/src/lib.ts, including half-up rounding.
func FormatBytes(n int64) string {
	if n < 0 {
		return "未知"
	}
	mb := float64(n) / (1 << 20)
	if mb < 0.01 {
		return "0 MB"
	}
	return fmt.Sprintf("约 %.2f MB ≈ %.2f GB", math.Round(mb*100)/100, math.Round(mb*100/1024)/100)
}
