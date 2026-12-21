package routing

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	_ "embed"
	"encoding/gob"
	"fmt"
)

//go:generate env BUILD_MINSK_INDEX=1 go test -run ^TestGenerateMinskIndex$ -count=1 -v .
//go:embed minsk.idx.gz
var indexData []byte

// The snapshot contains directed graph paths, never GPS coordinates from users.
// Offsets from the current input are added at query time.
type pair struct {
	Mode     byte
	From, To int
}
type streetPath struct {
	Key     pair
	Cost    float64
	Walked  float32
	Reverse []int32
}
type streetIndex struct {
	Graph [32]byte
	Paths []streetPath
}

func NewLocal() (*Local, error) {
	g, err := loadGraph()
	if err != nil {
		return nil, err
	}
	r, err := gzip.NewReader(bytes.NewReader(indexData))
	if err != nil {
		return nil, err
	}
	defer r.Close()
	var idx streetIndex
	if err = gob.NewDecoder(r).Decode(&idx); err != nil {
		return nil, err
	}
	if idx.Graph != sha256.Sum256(minskGraph) {
		return nil, fmt.Errorf("Minsk graph changed: regenerate street index")
	}
	g.index = make(map[pair]*streetPath, len(idx.Paths))
	for i := range idx.Paths {
		path := &idx.Paths[i]
		g.index[path.Key] = path
	}
	return g, nil
}
