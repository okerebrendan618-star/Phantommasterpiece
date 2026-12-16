# Project memory

## Product intent & audience

- Project is a Vite + React + TypeScript app (Tailwind, lucide-react, `@/` alias per `.bolt/prompt`).
- Current focus: "Version 2" preview — a rebuild of existing checkpoint code without modifying files; user is iterating on a previously evolved architecture and wants diagnostics-first behavior.
- App involves video/media analysis: includes a `VideoPanel` component using a `<canvas>`, plus an event log system (`useEventLog`) and multiple "engines"/panels; Version 2 shifts toward a two-panel layout replacing an older single-panel layout.

## Brand personality & voice

- Engineering-diagnostic tone expected: report exact build errors, no speculative changes, minimal action until user approves.
- User values checkpoints and explicit consent before mutations.

## Visual design & UX direction

- Version 2 layout intent: two-panel layout (engines already written for it); legacy App.tsx still wires a single-panel layout — wiring not yet migrated.
- Existing components: `src/components/VideoPanel.tsx` (canvas overlay over video, video ref pattern established), event log via `src/lib/useEventLog.ts`.

## Decisions, constraints & rationale

- No Supabase dependency: `src/lib/supabase` was deliberately deleted (event log was being moved away from the database), but `useEventLog.ts` still imports it — half-finished migration state.
- No package installs or architecture changes without request; preview rebuilds must not consume additional dev steps.
- User explicitly authorized read-only diagnosis (typecheck/build) only; any fix requires approval.
- Known blockers (verified, unfixed by user instruction):
  1. `vite:load-fallback` — `useEventLog.ts` imports deleted `@/lib/supabase` (ENOENT).
  2. `VideoPanel.tsx:77` — canvas ref typed `RefObject<HTMLCanvasElement | null>` not accepted by React canvas ref prop; needs mutable ref type (same pattern as existing video ref fix).
- Agreed minimal repair path (pending approval): recreate local-only event log (no Supabase), fix canvas ref type, switch App.tsx to two-panel layout. Alternative: restore pre-Supabase-removal checkpoint via Version History.

## Open questions & assumptions

- Assume user prefers local-only event logging over reinstating Supabase — unconfirmed.
- Unconfirmed whether the two-panel layout's exact composition/panels are finalized beyond what engines expect.
- Unknown whether other checkpoint code depends on the removed Supabase module beyond `useEventLog.ts`.