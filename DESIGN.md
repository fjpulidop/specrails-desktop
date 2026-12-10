---
name: Specrails Desktop
description: A quiet, dense dispatch desk for specs travelling down rails to delivery.
colors:
  night-ink: "hsl(240 33% 4%)"
  night-ink-deep: "hsl(240 40% 2%)"
  panel: "hsl(240 30% 8%)"
  surface: "hsl(238 28% 11%)"
  chrome: "hsl(238 22% 16%)"
  hairline: "hsl(240 25% 100% / 0.14)"
  ink: "hsl(240 20% 95%)"
  ink-muted: "hsl(240 13% 62%)"
  signal-cyan: "hsl(187 100% 44%)"
  lamp-running: "hsl(234 92% 76%)"
  lamp-done: "hsl(152 78% 48%)"
  lamp-caution: "hsl(42 92% 58%)"
  lamp-failed: "hsl(12 80% 55%)"
  lamp-review: "hsl(322 55% 72%)"
  lamp-intent: "hsl(170 78% 50%)"
  rail-violet: "hsl(280 45% 62%)"
  paper: "hsl(220 25% 99%)"
  paper-ink: "hsl(230 28% 14%)"
typography:
  display-xl:
    fontFamily: "system-ui (SF Pro / Segoe UI Variable)"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: "2.75rem"
    letterSpacing: "-0.025em"
  display:
    fontFamily: "system-ui"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: "2rem"
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "system-ui"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: "1.625rem"
    letterSpacing: "-0.015em"
  title:
    fontFamily: "system-ui"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: "1.375rem"
    letterSpacing: "-0.01em"
  strong:
    fontFamily: "system-ui"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: "1.25rem"
  body:
    fontFamily: "system-ui"
    fontSize: "0.8125rem"
    lineHeight: "1.25rem"
  label:
    fontFamily: "system-ui"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1rem"
  caption:
    fontFamily: "system-ui"
    fontSize: "0.6875rem"
    lineHeight: "1rem"
rounded:
  control: "6px"
  card: "10px"
  panel: "14px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.signal-cyan}"
    textColor: "{colors.night-ink}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "6px 12px"
  button-secondary:
    backgroundColor: "{colors.chrome}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "32px"
  card:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "16px"
  input:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "4px 12px"
  badge:
    backgroundColor: "transparent"
    textColor: "{colors.lamp-done}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

# Design System: Specrails Desktop

## Overview

**Creative North Star: "Signal box at night"**

Specrails is a dispatch desk for specs travelling down rails to delivery. The chrome is quiet, dense and precise, like a railway signal panel: hairlines instead of fills, tabular numerals, small status lamps. Colour is spent in exactly two places: on lamps (state) and on the moving spec (the brand gradient). Everything else is ink on night.

The one authored motion is rail travel: a pill decelerating along a hairline track. It means "work is moving" while things run and "arrived" when work ships. All other motion is 100 to 200 ms state feedback. The app is a native desktop tool used for long sessions, so density and calm beat spectacle; peaks are reserved for three proportionate arrivals (PR created, Intent handed off, job completed).

**Key Characteristics:**
- Dark-first, eight selectable themes sharing one token contract (see Colors); the default, `graphite`, is a neutral graphite with white type.
- Hierarchy from a role-based type scale and numerals, not from weight alone.
- Status is a lamp (dot plus label), never colour alone.
- Hairline borders and edge highlights create depth; shadows are structural, not decorative.
- The system UI sans only; monospace is for IDs, code and logs.

## Colors

A night-ink neutral base with one cyan signal, a violet rail end, and a closed set of lamp hues. Values below are the `specrails` brand theme. The default theme is `graphite` (see Theme characters); every theme redefines the same semantic tokens in `client/src/globals.css`, with JS-side palettes (terminal, charts) mirrored in `client/src/features/settings/lib/themes.ts`.

### Primary
- **Signal Cyan** (hsl(187 100% 44%)): primary actions, focus ring, the leading half of the rail pill, the active station.

### Secondary
- **Rail Violet** (hsl(280 45% 62%)): the trailing end of the rail gradient (`--color-rail-end`). Never used as a fill on its own surface.

### Tertiary (lamps)
- **Running Periwinkle** (hsl(234 92% 76%)): running and in-flight work, kept apart from the cyan primary.
- **Done Emerald** (hsl(152 78% 48%)): completed, healthy.
- **Caution Amber** (hsl(42 92% 58%)): caution and cost only. Not review, not priority.
- **Failed Tomato** (hsl(12 80% 55%)): failures and destructive actions.
- **Review Orchid** (hsl(322 55% 72%)): the review lamp, so amber stays unambiguous. Themes whose primary is violet (Dracula, Aurora Light, Obsidian Dark) use their own pink for the review lamp instead (it also stays clear of Intent teal).
- **Intent Teal** (hsl(170 78% 50%)): Intent mode identity (formerly Flow; token `--color-accent-intent`).

### Lamp canon
One state, one token, on every surface (chips, badges, pills, cards).

| Lamp | Token |
| --- | --- |
| running | `accent-info` |
| done | `accent-success` |
| caution | `accent-warning` |
| failed | `destructive` |
| review | `accent-review` |
| flow | `accent-intent` |
| primary | `primary` / `accent-primary` |

`accent-review` must sit at least 60° of hue from `accent-primary` (and 40° from `accent-secondary`) with 4.5:1 text contrast on the card in every theme; a test enforces it.

### Status vocabulary
Everything that runs or waits (jobs, rails, mission runs, PR deliveries, CI, loop steps, Intent sessions, inbox items, spec activity) speaks one vocabulary of nine states. The table lives in `client/src/components/ui/run-state/run-state.ts` (`runStateLook`); draw it with `<RunStateGlyph>`, `<RunStateDot>` or `<RunStatePill>` and name it with `common:runState.<state>` (meaning in `common:runState.hint.<state>`). Each domain maps its own status with a pure, exhaustive mapper beside its model (`jobs/lib/job-run-state.ts`, `delivery/lib/delivery-run-state.ts`, `missions/lib/mission-run-state.ts`, `rails/lib/rail-run-state.ts`, `loops/lib/loop-run-state.ts`, `intent/lib/intent-run-tone.ts`, `inbox/lib/inbox-run-state.ts`); a surface keeps its own words only when they say more than the state's name.

| State | Tone | Glyph | Dot | Means |
| --- | --- | --- | --- | --- |
| queued | `muted-foreground` | Circle | hollow, static | waiting to start, launching, pending |
| working | `accent-info` | (LiveDot) | pulsing (static when `quiet` or under reduced motion) | running, streaming, in progress, iterating, CI pending |
| needs-input | `accent-primary` | MessageCircleQuestion | ringed | an agent or run asks the person something |
| review | `accent-review` | Eye | solid | a result or decision waits for the person (on review, PR ready to decide, a mission run's decision) |
| paused | `accent-warning` | PauseCircle | static | paused, budget paused, stalled, interrupted |
| blocked | `accent-warning` | AlertTriangle | solid | cannot continue until something outside changes (provider limit, environment, partial or retryable delivery, CI not green) |
| failed | `destructive` | XCircle | solid | failed, error, zombie, implementation or PR failed |
| done | `accent-success` | CheckCircle2 | solid | completed, succeeded, no changes, merged |
| stopped | `muted-foreground` | CircleSlash | solid muted | cancelled, skipped, discarded, superseded, run stopped, closed without merge |

Rules:
- **Running is always `working`:** info plus the LiveDot. Never success or primary for running, never a spinner or `animate-pulse` for a state. `Loader2` spinning is reserved for an action the person just triggered (a busy button).
- **AlertTriangle is always warning (`blocked`); a failure is always XCircle in `destructive`.**
- **Primary is a state colour only for `needs-input`.** Selection, unread and brand uses of primary are not states.
- **Object glyphs say what the subject is and take the state's colour** (`objectIcon`): GitBranch a branch being built or reviewed, GitPullRequest an open PR (`pr_ready` is GitPullRequest in the review tone), GitMerge merged only, MessageSquareWarning changes requested, Undo2 returned to its Intent. A mode icon (Intent) stays the mode's identity and carries the state glyph as a small badge.

### Neutral
- **Night Ink** (hsl(240 33% 4%)): app background. **Deep Ink** (hsl(240 40% 2%)) for sidebars and code.
- **Panel** (hsl(240 30% 8%)) cards; **Surface** (hsl(238 28% 11%)) cards-on-card; **Chrome** (hsl(238 22% 16%)) interactive chrome and hover.
- **Hairline** (hsl(240 25% 100% / 0.14)): every border.
- **Ink** (hsl(240 20% 95%)) text; **Muted Ink** (hsl(240 13% 62%)) secondary text, at least 4.5:1 on panel.

Contrast is enforced per theme by `client/src/lib/__tests__/theme-contrast.test.ts`, which parses `globals.css`: foreground, muted foreground, destructive and every accent reach 4.5:1 on background, card and surface; primary foreground reads on primary. The same file keeps the `muted` fill visibly apart from `card` (contrast at least 1.15 in Dracula, Code Rain and Obsidian, never below 1.04 elsewhere) while text and accents stay at 4.5:1 on `muted`; when a token fails on the lighter `muted`, raise the token, never darken the surface.

### Theme characters
- **graphite** (default): the register of the big desktop AI apps. A hue-free graphite work area (hsl(0 0% 10%)) with sidebars a step darker (hsl(0 0% 8%)), white type and icons, white primary actions, and active or selected states in white rather than a hue. Colour stays for lamps and the travelling rail pill (`--color-rail-start` / `--color-rail-end`); the brand mark is flat white and area accents are monochrome. On macOS the window carries the native sidebar material and the left sidebar shows it through a graphite veil (`--sidebar-veil`, 0.55); every other plane is opaque.
- **graphite-light**: graphite by daylight, the same hue-free ladder turned over. A near-white work area (hsl(0 0% 99%)) with sidebars a step darker (hsl(0 0% 96%)), near-black type, actions and selected states, and state colours deep enough to read as text. Every plane is opaque, the macOS sidebar included.
- **specrails**: night signal box, indigo-black with cyan lamps.
- **aurora-light**: daylight drafting table, paper and ink, elevation by shadow rather than tint.
- **obsidian-dark**: graphite pro, neutral hue 220 at 8% saturation or less, a single desaturated violet accent.
- **dracula**: fidelity to the official palette is the feature; tokens only.
- **code-rain**: phosphor CRT; the only theme where monospace is the display voice, sharp radii, glowing lamps.
- **galaxy**: deep space with a blue blade; the rail pill runs blue to signal gold.

### Named Rules
**The Lamp Rule.** Colour belongs to state. If a hue is not a lamp, the gradient, or the single primary action, it is not on the screen.

**The Amber Rule.** Amber means caution or cost. Review has its own lamp; priority follows the status canon.

**The Gradient Reservation Rule.** The cyan-to-violet gradient appears only on the travelling rail pill. No gradient text, no gradient cards.

## Typography

**Display / Body / Label Font:** the platform UI sans (`system-ui`: SF Pro on macOS, Segoe UI Variable on Windows).
**Mono:** `ui-monospace`, for IDs, code, logs and terminal only (code-rain also uses it for display roles via `--font-display`).

**Character:** native and precise. Real steps in size and weight, tight tracking on large sizes, tabular numerals wherever numbers align.

### Hierarchy
Tailwind utilities `text-caption` through `text-display-xl` come from `--text-*` tokens.
- **Display XL** (600, 2.5rem/2.75rem, -0.025em): hero numerals only.
- **Display** (600, 1.75rem/2rem, -0.02em): analytics figures, mission home.
- **Headline** (600, 1.25rem/1.625rem, -0.015em): page titles.
- **Title** (600, 1rem/1.375rem, -0.01em): section and card titles.
- **Strong** (600, 0.875rem/1.25rem): emphasised rows.
- **Body** (400, 0.8125rem/1.25rem): default text; keep prose to 65 to 75ch.
- **Label** (500, 0.75rem/1rem): controls and form labels.
- **Caption** (400, 0.6875rem/1rem): metadata text and badges. 11 px is the floor; there is no smaller type role.

### Named Rules
**The Role Rule.** Pick a role token, never a raw `text-[Npx]`. Hierarchy comes from the step between roles.

**The Numerals Rule.** Counts, durations, costs and timestamps use tabular numerals.

## Layout

A dense three-zone desktop shell: projects and missions sidebar on the left, the working surface in the centre, optional detail panels on the right. Each sidebar is shown (docked, the centre reflows beside it) or hidden; none ever floats over the content. In the main window both sidebars run to the top edge: the title bar floats transparent over a 36 px band that the sidebars and the centre reserve, and on macOS the window controls sit on the left sidebar. Density is deliberate: 4 px base unit, 8 to 16 px inside controls and cards, 24 px between sections. Group tightly, separate generously, and give headings more space above than below. Project switching keeps cached data on screen while it refreshes. Layouts collapse to a single column below the tablet breakpoint (the companion and web views rely on it); no fixed-width assumptions on text.

## Elevation & Depth

A hybrid of hairlines and three structural shadows. At rest a surface is defined by a 1 px hairline and a faint top edge highlight; shadows arrive for lifted layers (popovers, dialogs). Light themes drop the edge highlight and let shadow do the separating.

### Shadow Vocabulary
- **Shadow 1** (`0 1px 2px var(--shadow-color), var(--edge-highlight)`): cards and resting panels.
- **Shadow 2** (`0 6px 16px -4px var(--shadow-color), var(--edge-highlight)`): menus, popovers, hovered cards.
- **Shadow 3** (`0 24px 64px -16px var(--shadow-color-strong), 0 0 0 1px var(--color-border)`): dialogs and floating panels.
- **Edge highlight** (`inset 0 1px 0 hsl(0 0% 100% / 0.04)`; `none` in aurora-light).

### Named Rules
**The Flat-At-Rest Rule.** Resting surfaces get hairline plus shadow 1 at most. A bigger shadow means the layer floats.

**The No-Halo Rule.** Shadows carry an offset and a soft blur; zero-offset colour halos are limited to code-rain, where glow is the theme.

## Shapes

Four radius roles, each overridable per theme: **control** 6 px (buttons, inputs, chips), **card** 10 px, **panel** 14 px (dialogs, composer, floating panels), **pill** 9999 px (badges, lamps, rail pill). Code-rain sharpens them. Legacy Tailwind radius (`rounded-sm` to `rounded-3xl`) and shadow (`shadow-sm` to `shadow-2xl`) utilities are aliased to these roles in `@theme`, so they follow the theme; `rounded-full` and `shadow-none` are untouched. The display roles (`text-headline`, `text-display`, `text-display-xl`) use `--font-display`. Borders are always one hairline; no coloured side-borders.

Motion tokens: `--ease-out` (0.16, 1, 0.3, 1), `--ease-rail` (0.22, 0.9, 0.25, 1); durations instant 100 ms, fast 150, base 200, slow 300, peak 640 (arrival moments only). All motion respects `prefers-reduced-motion`, and Settings ▸ Appearance ▸ Reduce motion (system / reduce / full) overrides the OS through `<html data-motion>` and `hooks/useReducedMotion`. The override reaches CSS too: Tailwind's `motion-safe:` / `motion-reduce:` are redefined in `globals.css` and every hand-written `@media (prefers-reduced-motion)` block is scoped with `:root:not([data-motion=...])` plus an explicit `:root[data-motion=...]` twin (guarded by `lib/__tests__/motion-override-guard.test.ts`). Density (comfortable / compact) is the `--density-*` variable set on `<html data-density>`: cards, rows and the job story read it; components never fork per density.

## Components

### Buttons
- **Shape:** control radius (6 px), 32 px high (28 px small, 40 px large).
- **Primary:** Signal Cyan fill with Night Ink text; **Secondary:** Chrome fill; **Outline** and **Ghost** use hairline and accent hover.
- **Hover / Focus:** colour shift in 150 ms; press scales to 0.98 in 100 ms; focus shows a 2 px ring in the primary.
- **Accept and deliver actions** (Accept and open a pull request, Accept into my project, Create PR, Merge) are the screen's one primary action and use **Primary**. Success green is the done lamp, a state: it never fills an action button (the Lamp Rule). A done state after the action is shown with the lamp, not by the button that caused it.

### Badges and lamps
- **Style:** pill, transparent fill, 30% tinted hairline, a 6 px leading dot in the lamp colour, caption text.
- **State:** success, running, warning, review, failed, queued, canceled. `LiveDot` adds a soft 2 s ring only while work is live; the `running` variant's lamp is that LiveDot. A run's state uses `RunStatePill` (see Status vocabulary) rather than a hand-picked variant.

### Cards / Containers
- **Corner Style:** card radius (10 px); panel radius for dialogs.
- **Background:** Panel; nested content on Surface. Never nest cards inside cards.
- **Shadow Strategy:** shadow 1 at rest.
- **Internal Padding:** 16 px.

### Inputs / Fields
- **Style:** 32 px, control radius, hairline input border on Night Ink.
- **Focus:** primary ring; placeholder in Muted Ink; disabled at 50%.

### Status bar
One skeleton in Mission and Board mode (`components/StatusBar.tsx`), 36 px like the title bar and, like it, without a rule: the band belongs to each column. Caption text, tabular numerals.
- **Left:** empty while healthy. Only a connection problem speaks: *Reconnecting…* (warning), *Offline* (destructive), *Syncing…* (info) for a moment after a reconnect.
- **Right:** anchored to the window's right edge like the title bar's tools (`.statusbar-dock`), so an open right sidebar holds them in a bottom band of its own and the terminal toggle sits under the right-sidebar toggle. Every control is a title-bar icon button: 28 × 24, a 16 px icon, grey until hovered. In order: the update offer chip (after ~30 s idle, see the startup queue), one usage ring per provider with a reading (the provider's mark inside a ring that fills with the usage; grey while fine, amber from 80 %, red from 90 %, a full red ring on a refusal; figures, every window and today's spend live in its popover), App resources (persistent icon, the work-process count as a quiet badge when measured; memory, CPU and Keep awake in its popover), Keep awake (an icon only while on), the terminal toggle.
- **Split lines:** a mission split's vertical hairline that reaches the bottom runs on through the band to the window's edge.
- **No placeholders:** a missing figure renders nothing, never a "—". Popovers speak plain language; internal names (routes, request labels) stay in logs and the problem report.

### Rail track and RailMark (signature)
- **RailTrack:** a hairline with an optional gradient pill (cyan to the theme's rail end) and station lamps (pending, active, done, failed). Indeterminate it travels with `--ease-rail`; determinate it sits at progress. It replaces spinners wherever work is in flight.
- **RailMark:** the brand glyph: a flat pill in the theme's foreground (white on the dark themes, no gradient, gloss or glow) with an arrow cut through it as a real hole, the same image as the app icon (white pill on a #121212 tile). It is the identity of Mission Control, the boot splash and the shell. `travel` sends the arrow through the pill and back to its rest in a seamless loop; `arrive` is one decelerating run into the rest; at 28 px and below it switches to a heavier geometry so the cut stays legible. The mark never carries a wordmark.
- **Theme picker:** each card previews its theme through a live mini rail (track, lamps, pill) in that theme's own palette.

## Do's and Don'ts

### Do:
- **Do** use the role tokens for type (`text-body`, `text-title`), radius (`rounded-card`) and elevation (`shadow-1/2/3`).
- **Do** express state as a lamp with a label, and reserve amber for caution and cost.
- **Do** show running work as a travelling rail pill and finish with a proportionate arrival moment.
- **Do** keep every text pair at 4.5:1 and every lamp at 3:1 in every theme. Secondary text is `text-muted-foreground`, never an alpha of it (`/70`, `/80`); `theme-contrast.test.ts` fails on a failing token pair, on an alpha on any text colour (`text-primary/60`, `placeholder-*/50`) and on `opacity-N` over a text element; a decorative, `aria-hidden` mark is the only exception.
- **Do** show one loading indicator per region: `<RailTrack running />` for a panel or region, a `LiveDot` for a status chip, and a 12 to 14 px `Loader2` only inside a busy button.
- **Do** add new copy to all eight locales and add new semantic tokens to every `[data-theme]` block.
- **Do** write UI labels, titles and buttons in sentence case; capitalise only proper nouns (Specrails, GitHub, Jira, Claude). The product is always spelled "Specrails".

### Don't:
- **Don't** introduce spinners, bouncing dots or a second ping implementation; use `LiveDot` or `RailTrack`. Exception: a 12–14 px `Loader2` inside a pending button is allowed; content-area waits use `<RailTrack running />` (indeterminate) or `Skeleton`.
- **Don't** use gradient text, glass as decoration, hard offset shadows or coloured side-borders.
- **Don't** pick random radii or `shadow-sm` to `2xl`; use the four radius and three elevation roles.
- **Don't** use monospace to look technical, and don't swap the system sans for a decorative face.
- **Don't** colour a status by hue alone; pair it with a dot and text.
