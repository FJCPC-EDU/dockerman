package auth

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
)

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func decode(r *http.Request, out any) error {
	defer r.Body.Close()
	d := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	if err := d.Decode(out); err != nil {
		return err
	}
	if d.Decode(&struct{}{}) == nil {
		return errors.New("请求体只能包含一个 JSON 对象")
	}
	return nil
}

func osReadFile(p string) ([]byte, error)            { return os.ReadFile(p) }
func osWriteFile(p string, b []byte, _ uint32) error { return os.WriteFile(p, b, 0600) }
func osRemove(p string) error                        { return os.Remove(p) }
