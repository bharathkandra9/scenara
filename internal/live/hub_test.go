package live

import (
	"sync"
	"testing"
)

func TestEventsReachOnlyTheirDocument(t *testing.T) {
	h := NewHub()
	a, b := h.Subscribe("a"), h.Subscribe("b")
	defer a.Close()
	defer b.Close()
	h.DocumentUpdated("a", 3)
	if e := <-a.C; e.LatestSeq != 3 || e.Resync {
		t.Errorf("a got %+v", e)
	}
	select {
	case e := <-b.C:
		t.Errorf("b got %+v", e)
	default:
	}
}

func TestPendingEventsMerge(t *testing.T) {
	h := NewHub()
	s := h.Subscribe("a")
	defer s.Close()
	h.DocumentUpdated("a", 5)
	h.DocumentUpdated("a", 4) // out of order: the newest seq wins
	h.Resync()
	if e := <-s.C; e.LatestSeq != 5 || !e.Resync {
		t.Errorf("merged event = %+v", e)
	}
	select {
	case e := <-s.C:
		t.Errorf("a second event: %+v", e)
	default:
	}
}

func TestCloseUnsubscribes(t *testing.T) {
	h := NewHub()
	s := h.Subscribe("a")
	s.Close()
	s.Close()
	h.DocumentUpdated("a", 1)
	if n := h.Subscribers(); n != 0 {
		t.Errorf("%d subscribers left", n)
	}
	select {
	case e := <-s.C:
		t.Errorf("closed subscription got %+v", e)
	default:
	}
}

func TestConcurrentUse(t *testing.T) {
	h := NewHub()
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Go(func() {
			s := h.Subscribe("a")
			defer s.Close()
			for range 100 {
				h.DocumentUpdated("a", int64(i))
				select {
				case <-s.C:
				default:
				}
			}
		})
	}
	wg.Go(func() {
		for range 100 {
			h.Resync()
		}
	})
	wg.Wait()
	if n := h.Subscribers(); n != 0 {
		t.Errorf("%d subscribers left", n)
	}
}

func TestCloseEndsEverySubscription(t *testing.T) {
	h := NewHub()
	s := h.Subscribe("a")
	h.Close()
	h.Close()
	if _, ok := <-s.C; ok {
		t.Error("subscription still open")
	}
	h.DocumentUpdated("a", 1) // must not panic on a closed channel
	h.Resync()
	s.Close()
	if _, ok := <-h.Subscribe("b").C; ok {
		t.Error("a subscription after Close is open")
	}
}
