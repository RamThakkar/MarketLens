// Plan storage. Immutable, versioned events kept in the browser under their own key ("ml-plan-events").
// The older keys ("ml-plans", "ml-memo") are never read here, rewritten or migrated.
// Saving the same thing twice adds nothing. If the browser refuses to store, the records stay in memory and a warning is shown.
(function (root) {
  'use strict';
  const EVENTS = 'ml-plan-events', DRAFTS = 'ml-plan-drafts', SCHEMA = 1;
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const stable = o => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
  const valid = e => !!e && typeof e === 'object' && e.schemaVersion === SCHEMA && typeof e.eventId === 'string' && typeof e.planId === 'string' &&
    typeof e.type === 'string' && Number.isInteger(e.revision) && e.revision >= 1;

  function createStore(storage) {
    let events = [], drafts = {}, ok = true, warning = '';
    const note = msg => { warning = msg; };

    function write() {
      try { storage.setItem(EVENTS, JSON.stringify(events)); storage.setItem(DRAFTS, JSON.stringify(drafts)); }
      catch { ok = false; note('This browser would not save your notes. They are kept for this tab only. Export before you close it.'); }
    }
    function load() {
      try {
        const raw = storage.getItem(EVENTS);
        if (raw) {
          let arr = null;
          try { arr = JSON.parse(raw); } catch { /* damaged below */ }
          if (!Array.isArray(arr)) {
            try { storage.setItem(EVENTS + '-damaged-' + Date.now(), raw); } catch { /* nothing more to try */ }
            note('Saved plan records were damaged. A copy was kept and this session starts clean.');
            arr = [];
          }
          const seen = new Set();
          events = arr.filter(valid).filter(e => !seen.has(e.eventId) && seen.add(e.eventId));
          if (events.length !== arr.length) note('Some saved plan records were unreadable and were skipped. They were not deleted from the browser.');
        }
        const d = storage.getItem(DRAFTS);
        if (d) { try { const o = JSON.parse(d); if (o && typeof o === 'object' && !Array.isArray(o)) drafts = o; } catch { /* drafts are disposable */ } }
      } catch { ok = false; note('Browser storage is unavailable. Notes are kept for this tab only. Export before you close it.'); }
    }
    load();

    const planEvents = planId => events.filter(e => e.planId === planId);
    const revisions = planId => planEvents(planId).filter(e => e.type === 'plan').sort((a, b) => a.revision - b.revision);
    const latest = planId => revisions(planId).at(-1) || null;

    function append(ev) {
      if (events.some(e => e.eventId === ev.eventId)) return { added: false };
      events.push(Object.freeze({ ...ev })); write(); return { added: true };
    }
    /** A new plan version. Identical content to the newest version adds nothing; a change adds revision n+1 and keeps n. */
    function savePlan(planId, fields, meta) {
      const prev = latest(planId), contentKey = hash(stable(fields));
      if (prev && prev.contentKey === contentKey) return { added: false, plan: prev };
      const revision = prev ? prev.revision + 1 : 1;
      const ev = { schemaVersion: SCHEMA, eventId: planId + '#' + revision + ':plan', planId, revision, type: 'plan', contentKey, ...meta, ...fields };
      append(ev); return { added: true, plan: ev };
    }
    /** A decision, pause, review or paper fill, tied to one plan revision. `at` makes two different entries distinct; a double-submit is the same entry. */
    function record(type, planId, revision, payload, at) {
      const ev = { schemaVersion: SCHEMA, eventId: planId + '#' + revision + ':' + type + ':' + hash(stable(payload) + '|' + at), planId, revision, type, at, ...payload };
      const r = append(ev); return { ...r, event: ev };
    }
    const draft = (planKey, side) => drafts[planKey + '|' + side] || null;
    function saveDraft(planKey, side, data) { drafts[planKey + '|' + side] = data; write(); }
    function clearDrafts(planKey) { for (const k of Object.keys(drafts)) if (k.startsWith(planKey + '|')) delete drafts[k]; write(); }

    return {
      get ok() { return ok; }, get warning() { return warning; },
      all: () => events.slice(), planIds: () => [...new Set(events.map(e => e.planId))],
      eventsFor: planEvents, revisions, latest, savePlan, record, append, draft, saveDraft, clearDrafts,
      exportJSON: extra => JSON.stringify({ schemaVersion: SCHEMA, exportedAt: new Date().toISOString(), ...extra, events, drafts }, null, 2),
    };
  }

  const api = { createStore, EVENTS, DRAFTS, SCHEMA };
  if (typeof module !== 'undefined') module.exports = api; else root.PlanStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
