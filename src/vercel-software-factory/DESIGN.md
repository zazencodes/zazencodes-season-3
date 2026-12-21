---
name: Software Factory
description: A dark developer dashboard for running jobs and inspecting patches.
colors:
  primary: "#ededed"
  ink: "#0a0a0a"
  canvas: "#080808"
  surface: "#101010"
  control: "#191919"
  line: "#2b2b2b"
  muted: "#a1a1a1"
  focus: "#68aaff"
  blue: "#77b8ff"
  violet: "#c198ff"
  amber: "#ffc36b"
  mint: "#54dba3"
  rose: "#fe9bb8"
  success: "#68dbae"
  danger: "#ff9592"
  addition: "#a2eac1"
  addition-bg: "#10281b"
  deletion: "#ffb4b4"
  deletion-bg: "#351518"
  hunk: "#91caff"
  hunk-bg: "#112033"
typography:
  headline: {fontFamily: "'Geist Variable', sans-serif", fontSize: 21px, fontWeight: 580, lineHeight: 30px, letterSpacing: "-.035em"}
  title: {fontFamily: "'Geist Variable', sans-serif", fontSize: 15px, fontWeight: 560}
  body: {fontFamily: "'Geist Variable', sans-serif", fontSize: 14px, lineHeight: 1.5}
  label: {fontFamily: "'Geist Variable', sans-serif", fontSize: 14px, fontWeight: 520}
  code: {fontFamily: "'Geist Mono Variable', monospace", fontSize: 12px, lineHeight: 1.6}
rounded: {control: 7px, count: 8px, node: 11px, panel: 13px}
spacing: {inline: 8px, compact: 16px, field: 22px, gutter: 24px, section: 40px}
components:
  button-primary: {backgroundColor: "{colors.primary}", textColor: "{colors.ink}", rounded: "{rounded.control}", padding: "0 18px"}
  button-default: {backgroundColor: "{colors.control}", textColor: "{colors.primary}", rounded: "{rounded.control}", padding: "0 13px"}
  button-danger: {backgroundColor: "{colors.control}", textColor: "{colors.danger}", rounded: "{rounded.control}", padding: "0 13px"}
  button-quiet: {backgroundColor: transparent, textColor: "{colors.muted}", rounded: "{rounded.control}", padding: "0 8px"}
  request: {backgroundColor: "{colors.canvas}", textColor: "{colors.primary}", rounded: "{rounded.control}", padding: "10px 12px"}
  tabs: {rounded: "{rounded.control}", padding: "0 12px"}
  count: {rounded: "{rounded.count}", padding: "0 6px"}
  panel: {backgroundColor: "{colors.surface}", rounded: "{rounded.panel}"}
  node: {rounded: "{rounded.node}", size: 44px}
---

# Design System: Software Factory

## Overview

**Creative North Star: "The Graphite Workbench"**

Graphite panels frame the work. A white button marks the main action, while small colored glyphs distinguish pipeline stages.

Geist keeps labels compact. Geist Mono makes repository paths, model names and patch lines easy to compare.

**Key Characteristics:**
- Flat panels with quiet hairlines
- Connected glyphs on a dotted canvas
- Tabular numbers and monospaced evidence

## Colors

Use off-white for text and the primary action, muted gray for metadata. Blue also marks running or ready jobs, green marks acceptance and red marks errors or destructive confirmation.

**The Stage Identity Rule.** Keep the glyph tint tied to the stage. Show execution state separately with a marker and a label.

## Typography

Section headings share one size. Use 13px for timestamps and technical fields. Keep patch lines at the code size and use 13px for report text.

## Layout

Center the workspace within 1120px. Start with 40px side margins, a 1.55:1 split and a 360px minimum rail. At 900px and below, use 20px margins, a 16px gap and a 1.3:1 split with a 320px minimum rail. At 740px and below, stack panels, use 16px margins and reduce headings to 19px.

## Elevation & Depth

Use a single-pixel line around panels and recess fields to the canvas tone. Dialogs use the same surface over a translucent black backdrop (`#000a`). No drop shadows.

## Shapes

Controls have the tightest corners. Stage nodes sit between controls and panels in radius. Only status dots are circular.

## Components

- **Actions:** Primary, standard and quiet controls have minimum heights of 38, 36 and 32px. Primary buttons darken on hover; standard buttons lighten. Disabled buttons use 60% opacity.
- **Fields:** Give text fields a brighter border and a dark 2px focus outline. Other keyboard targets use a blue 2px outline with a 3px offset.
- **Stage nodes:** Mix the glyph tone into the fill at 12% and the border at 32%. The dotted canvas repeats every 16px. Disable spinner rotation for reduced motion.
- **Diagrams:** The architecture and illustrative timeline share a framed two-button switch. A job shows its own timeline without this switch. Blue bars denote model steps, gray bars denote factory work. Keep labels legible by scrolling the diagram horizontally on smaller screens.
- **Evidence:** Use a filled tab for the selected view. Pair green additions, red deletions and blue hunk headers with their matching dark backgrounds.

## Do's and Don'ts

- Do preserve patch whitespace and allow horizontal scrolling within each file.
- Do keep keyboard focus visible inside clipped lists.
- Don't use color alone to identify a job state.
- Don't truncate the patch to fit the panel.
