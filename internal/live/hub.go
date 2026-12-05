// Package live tells clients watching a document that it has changed, so
// they can fetch the new updates (ADR 0005). It carries announcements, not
// document data: the update log stays the one source of truth, and a
// client that misses an announcement only catches up a little later.
package live

import "sync"

// Event is what a subscriber is told.
type Event struct {
	// LatestSeq is the newest seq announced for the document.
	LatestSeq int64
	// Resync means announcements may have been missed, so the subscriber
	// should fetch whatever is new.
	Resync bool
}

// Hub fans announcements out to the subscribers of each document. Its
// zero value is not usable; call NewHub.
type Hub struct {
	mu     sync.Mutex
	subs   map[string]map[*Subscription]struct{}
	closed bool
}

// NewHub returns an empty hub.
func NewHub() *Hub { return &Hub{subs: make(map[string]map[*Subscription]struct{})} }

// Subscription receives a document's events on C until Close.
type Subscription struct {
	// C holds at most one pending event. Events that arrive while one is
	// pending are merged into it, so a slow reader never blocks the hub
	// and never loses the newest seq. C is closed when the hub shuts down.
	C <-chan Event

	c          chan Event
	hub        *Hub
	documentID string
}

// Subscribe starts delivering the document's events.
func (h *Hub) Subscribe(documentID string) *Subscription {
	c := make(chan Event, 1)
	s := &Subscription{C: c, c: c, hub: h, documentID: documentID}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		close(c)
		return s
	}
	if h.subs[documentID] == nil {
		h.subs[documentID] = make(map[*Subscription]struct{})
	}
	h.subs[documentID][s] = struct{}{}
	return s
}

// Close stops delivery. It is safe to call more than once.
func (s *Subscription) Close() {
	h := s.hub
	h.mu.Lock()
	defer h.mu.Unlock()
	subs := h.subs[s.documentID]
	delete(subs, s)
	if len(subs) == 0 {
		delete(h.subs, s.documentID)
	}
}

// DocumentUpdated announces a new update. It never blocks.
func (h *Hub) DocumentUpdated(documentID string, seq int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs[documentID] {
		s.offer(Event{LatestSeq: seq})
	}
}

// Resync tells every subscriber to catch up, after announcements may have
// been lost. It never blocks.
func (h *Hub) Resync() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, subs := range h.subs {
		for s := range subs {
			s.offer(Event{Resync: true})
		}
	}
}

// offer delivers e, merging it with a pending event. Callers hold h.mu, so
// offers to one subscription never race each other; the reader can only
// take the pending event, which leaves room for the merged one.
func (s *Subscription) offer(e Event) {
	select {
	case pending := <-s.c:
		e.LatestSeq = max(e.LatestSeq, pending.LatestSeq)
		e.Resync = e.Resync || pending.Resync
	default:
	}
	s.c <- e
}

// Close shuts the hub down, closing every subscription's channel, so
// connections watching documents end during a server shutdown. Later
// subscriptions start closed.
func (h *Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.closed = true
	for _, subs := range h.subs {
		for s := range subs {
			close(s.c)
		}
	}
	h.subs = make(map[string]map[*Subscription]struct{})
}

// Subscribers returns how many subscriptions are open, for metrics and tests.
func (h *Hub) Subscribers() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, subs := range h.subs {
		n += len(subs)
	}
	return n
}
