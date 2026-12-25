package main

import (
	"testing"
	"testing/fstest"
)

func TestSelectFrontend(t *testing.T) {
	index := func(html string) fstest.MapFS {
		return fstest.MapFS{"index.html": {Data: []byte(html)}}
	}
	placeholder := index(`<meta name="data-draw-love-placeholder">`)
	for _, disk := range []fstest.MapFS{{}, placeholder, index(" \n")} {
		if selectFrontend(placeholder, disk) != nil {
			t.Fatal("expected API only")
		}
	}
	if selectFrontend(placeholder, index("disk")) == nil {
		t.Fatal("disk build ignored")
	}
	if selectFrontend(index("embedded"), placeholder) == nil {
		t.Fatal("embedded build ignored")
	}
}
