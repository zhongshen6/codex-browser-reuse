# Window Resize Performance

Date: 2026-10-28
Browser: isolated visible Edge through CDP at `127.0.0.1:52146`
Page: long Codex conversation on backend `4387`

## What Was Classified

Window and sidebar changes were split into these independently measurable
stages:

1. Input and event delivery: resize events, pointer events, and browser window
   bounds updates.
2. JavaScript work: event handlers, `requestAnimationFrame` callbacks, and
   long tasks.
3. Style recalculation: matching selectors and resolving computed styles after
   a width or height change.
4. Layout: calculating element geometry, text wrapping, scroll ranges, and
   footer placement.
5. Pre-paint and paint: building display lists and repainting changed pixels.
6. Layerization and compositing: updating GPU layers and presenting the frame.
7. Application observers: `ResizeObserver`, virtualized turns, navigation
   rails, and overlap measurements triggered by geometry changes.

The following change classes were measured separately or can be measured
separately: width only, height only, width plus height, sidebar open or close,
sidebar scroll, message growth, and a blank new conversation. The current
controlled resize harness changes the Edge window through CDP. This is a
repeatable proxy for OS border dragging, but it is not identical to manually
dragging the native window border.

## Reliable Measurements

The reliable comparison uses either no tracing or the light timeline trace.
The sequence contains 42 height changes with a 45 ms pause between changes.
The numbers below are totals for that sequence unless marked as a frame gap.

| Mode | Elapsed | Resize events | RAF callbacks | RAF gap P95 | Max RAF gap | Long tasks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No trace, run 1 | 2884 ms | 40 | 338 | 9.4 ms | 58.6 ms | 0 |
| Light trace, run 1 | 2819 ms | 40 | 339 | 9.6 ms | 16.7 ms | 0 |
| No trace, run 2 | 2827 ms | 40 | 337 | 9.2 ms | 29.2 ms | 0 |
| Light trace, run 2 | 2861 ms | 40 | 342 | 9.5 ms | 22.6 ms | 0 |

The light trace reported approximately 134 to 144 ms of `UpdateLayoutTree`,
20 ms of `Layout`, 32 to 35 ms of `Paint`, 76 to 84 ms of `Layerize`, and
87 to 89 ms of `FunctionCall` across the sequence. These are not one-frame
latencies; they are accumulated trace durations.

The no-trace performance counters reported approximately 0.013 seconds of
layout work, 0.139 seconds of style recalculation, 0.617 seconds of task time,
and 80 layout passes for the first run. The second run had the same overall
shape. This does not show a stable multi-second main-thread block during the
controlled resize sequence.

## Important Measurement Correction

An earlier detailed trace showed very large `Commit` and `UpdateLayer` values,
including frame gaps near one second. Repeating the same sequence with the
detailed categories enabled produced only 11 resize events, 97 animation
frames, a 357.9 ms frame-gap P95, and a 682 ms long task. The light and no-trace
runs did not reproduce this behavior.

Therefore the detailed trace was perturbing the page enough to become part of
the problem. Its large layer timings cannot be treated as the official page's
normal resize cost. The earlier claim that one sidebar layer was proven to be
the root cause is withdrawn.

## What Can Be Separated

Fast and slow work can be separated only when the browser does not need the
slow result to calculate the fast result.

- Opacity and transform animations can often stay on the compositor.
- Text wrapping, element geometry, scroll ranges, and footer placement require
  main-thread style and layout work for the DOM.
- A `ResizeObserver` callback runs after layout. Deferring it can reduce repeat
  work, but it cannot make the required layout itself disappear.
- A worker cannot directly lay out the existing DOM. The practical options are
  reducing the invalidation scope with containment, avoiding synchronous
  geometry reads after writes, virtualizing off-screen content, or rendering a
  separate lightweight surface.
- If a slow main-thread task is active, DOM updates and JavaScript-driven frame
  work wait behind it. Compositor-only work may continue, but it cannot fix a
  geometry update that is still waiting on layout.

This means “fast footer” and “slow message layout” cannot simply be put into
two independent queues while both depend on the same changing viewport. They
can be decoupled only by making the footer independent of the expensive
content geometry, for example with a stable bottom-anchored layout context.

## Current Conclusion

The controlled data currently proves these points:

- Height changes are more expensive than width-only changes because they affect
  vertical layout, text flow, scroll ranges, and bottom anchoring.
- Long conversations increase the affected layout surface; a blank new
  conversation does not reproduce the same visible cost.
- The page's real measured resize path is not showing a persistent multi-second
  JavaScript long task under light instrumentation.
- The detailed trace's multi-second results were not reliable because the
  profiler changed the workload.
- The experimental ResizeObserver coalescing code was not sufficiently proven
  and has been removed from the formal plugin.
- The verified fade invalidation rule is now part of the
  `sidebar-performance` plugin, which is enabled in `extensions/config.json`.
  The Nahida theme remains disabled.

## Source Audit

The exported `thread-scroll-layout` module shows why a long conversation is
more sensitive than a blank one:

- The scroll container is a reversed flex layout and owns the message content,
  the scroll padding spacer, and the absolute footer.
- One `ResizeObserver` watches the scroll container and its first child. It
  reads `clientHeight` and `scrollHeight`, then invokes scroll-position
  compensation when either changes.
- A second observer watches the transcript content and adjusts the distance
  from the bottom when message height changes.
- The header-overlap helper observes the main surface, the thread layout, and
  the header. Its animation-frame callback reads `getBoundingClientRect()` for
  the main region and every header obstacle.
- The virtualized turn module measures rendered turn heights with
  `ResizeObserver` and additional `getBoundingClientRect()` calls. The current
  long conversation exposed four large turns, so the measured units were few
  but individually tall.
- The official markup already uses `content-visibility:auto` on the thread
  activity root, while rendered virtualized turn content is explicitly made
  visible. Adding another `content-visibility:auto` rule to turn wrappers was
  tested and did not produce a stable improvement.

This is a dependency chain, not a collection of independent animations:

`viewport size -> scroll container geometry -> message height and scroll
compensation -> footer and header calculations`.

## Rejected Probes

Two reversible probes were compared against the same controlled sequence:

- Fixed footer: height-only max frame gap changed from 78.1 ms to 76.6 ms in
  one repeat, but width-only changed from 23.7 ms to 208.8 ms. The result is
  not stable enough to publish as a general optimization.
- Additional turn `content-visibility:auto`: height-only max frame gap was
  75.9 ms and combined width-height was 78.7 ms. This is within normal run
  variation and did not prove a benefit.

The fixed-footer idea was also packaged as a temporary opt-in plugin and run
against the live independent Edge page. With the plugin active, height-only
changes measured an 80.9 ms maximum frame gap and combined changes 78.5 ms;
the baseline repeats were 78.1 ms and 88.7 ms respectively. The result was
not consistently better, and the plugin was deleted after the test rather
than left as an unverified production switch.

Both probes were removed after measurement. They remain rejected because they
change layout ownership without reducing the reliable frame-gap percentile.

A third probe temporarily wrapped `ResizeObserver` and deferred only the
`data-thread-user-message-navigation-content` observer during a resize burst.
Its first repeat measured maximum frame gaps of 77.0 ms, 21.6 ms, and 76.2 ms
for height, width, and combined changes. A second repeat measured 79.2 ms,
200.6 ms, and 108.4 ms. The reversal proves that this observer isolation is
not a stable page optimization; it was deleted after testing.

## Confirmed Bottleneck And Fix

The independent Edge page was tested with a visible, focused long conversation.
Each run generated 49 confirmed resize events while the native window stayed
visible. The measurements used light tracing and the browser Performance
metrics; detailed tracing was not used for the comparison because it changes
the workload.

The main height-related cost was the official sidebar scroll mask. Its
`edge-fade` scroll-driven animation writes `--top-fade` and `--bottom-fade`,
then derives `--sidebar-scroll-footer-fade-distance`,
`--sidebar-scroll-footer-fade-start`, and `--sidebar-scroll-mask-image`.
Those derived custom properties were inheritable, so every sidebar descendant
was considered during style recalculation even though only the mask element
uses them.

The fix is the verified fade-invalidation part of the `sidebar-performance`
plugin. It registers the three derived properties with `inherits: false`.
The official mask, animation, colors, and layout remain unchanged; only the
invalidation scope is reduced.

| Mode | Official style recalculation | Isolated style recalculation | Official layout | Isolated layout |
| --- | ---: | ---: | ---: | ---: |
| Height only | 1.1177 s | 0.1333 s | 37.8 ms | 38.5 ms |
| Width only | 277.4 ms | 287.1 ms | 34.2 ms | 35.5 ms |
| Width plus height | 1.2949 s | 307.5 ms | 44.2 ms | 43.0 ms |

The height test also reduced `UpdateLayoutTree` from about 1.08 s to 133 ms.
The width-only result is effectively unchanged, which is expected because the
tested sidebar animation is vertical. The plugin does not claim to remove the
remaining width-layout work or the native Windows border-drag cost.

This is a browser-side style invalidation optimization, not a bridge-layer
change. Rebuilding the frontend is sufficient; the HTTP backend reads the new
manifest without a restart.

## Remaining Work

The remaining resize cost is distributed across official viewport-unit style
invalidation, text flow, layout, paint, and long tasks during width changes.
The next useful optimization must target those separately; changing the
sidebar fade cannot be expected to make width-only resize reach 60 FPS.

## Verification

- The formal plugin no longer contains the unverified resize-burst coalescing
  experiment.
- The independent Edge page remains available for further testing.
- Focused extension tests and the three resize modes pass.
- Temporary probes are not enabled in the production configuration.
