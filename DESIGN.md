---
name: Minta
description: A pocket sampler drawn as a matte black catalogue sleeve; one white hairline plot owns the field.
colors:
  ink: "#0e0e0d"
  ink-raised: "#161615"
  line: "#3a3a37"
  line-hi: "#77776f"
  bone: "#ededE8"
  mute: "#a2a29b"
  grey: "#6e6e6a"
  signal-red: "#e5322d"
  code-yellow: "#f2c230"
  code-blue: "#2f5bea"
  on-blue: "#ffffff"
typography:
  display:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "clamp(56px, 18vw, 96px)"
    fontWeight: 500
    lineHeight: 0.95
    letterSpacing: "-0.03em"
    fontVariation: "'wdth' 125"
  headline:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 125"
  numeral:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.02em"
    fontFeature: "'tnum' 1"
    fontVariation: "'wdth' 125"
  title:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.06em"
    fontVariation: "'wdth' 125"
  wordmark:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.32em"
    fontVariation: "'wdth' 125"
  body:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0em"
    fontFeature: "'tnum' 1"
  label:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.16em"
rounded:
  none: "0px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-box:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 12px"
    height: "40px"
  button-box-on:
    backgroundColor: "{colors.bone}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
  button-box-wide:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "46px"
    width: "100%"
  button-cell:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    height: "46px"
  button-cell-icon-on:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.ink}"
    size: "46px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.mute}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "9px 14px"
  chip-on:
    backgroundColor: "{colors.bone}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
  chip-hold-on:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
  pattern-box:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    rounded: "{rounded.none}"
    width: "36px"
    height: "40px"
  pattern-box-active:
    backgroundColor: "{colors.bone}"
    textColor: "{colors.ink}"
  pad:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "9px 10px"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.mute}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    height: "56px"
  tab-active:
    backgroundColor: "{colors.bone}"
    textColor: "{colors.ink}"
  status-strip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bone}"
    typography: "{typography.label}"
    padding: "10px 16px"
    width: "100%"
---

# Design System: Minta

## Overview

**Creative North Star: "The Catalogue Sleeve"**

Every sound is a catalogue entry and every pattern a numbered release. The screen is a matte black sleeve: near-black ground, white 1px hairlines, a wide grotesk for numerals and marks, tracked uppercase labels. One white hairline plot owns the field (the stacked ridge plot of all sixteen pad waveforms on the Pads view, the polar plot on Effects), and everything else is quiet boxes ruled in grey.

Colour is coded, not decorative. Four hues (red, yellow, blue, bone white) are assigned one per pad row and live as small code strips beside numbers. A hue goes full-field only when its pad is struck, and a selected ridge draws in its hue at double weight. Everything at rest is ink, bone and grey.

The interface is dense and one-handed: a sticky transport at the top, a fixed three-tab bar at the bottom, a 720px column on larger screens. It rejects the category default of grey DAW panels, pastel clip colours and rounded pads.

**Key Characteristics:**
- Matte black ground (ink) with bone hairlines; flat, no shadows, no glow.
- Sharp hairline boxes for every control except the toggle chips, which are bordered pills.
- Archivo variable: wide (wdth 125) weight-500 numerals and marks, uppercase tracked 11px labels, tabular figures everywhere.
- Four coded hues, one per pad row, shown as small strips until a pad is struck.
- English UI, product name "Minta", catalogue number MNT 001.

## Colors

A black sleeve with bone ink and a strict four-hue code; colour carries identity and state, never atmosphere.

### Primary
- **Signal Red** (signal-red): the one action hue. Primary start cell, play cell while running, record armed (blinking ink dot on red), held FX buttons, queued pattern outline, text caret. Also the code hue of pad row 1.

### Secondary
- **Code Yellow** (code-yellow): pad row 2 code strips, ridges and struck pads. Ink text on it.
- **Code Blue** (code-blue): pad row 3 code strips, ridges and struck pads. Pure white (on-blue) text on it, the only place white is used.

### Neutral
- **Ink** (ink): the ground of everything, including sheets, toast strip, select menus, and text on bone/red/yellow fills.
- **Ink Raised** (ink-raised): the pressed state of a hairline box. Never used as a resting surface.
- **Rule Grey** (line): the quiet hairline: section dividers, sequencer grid, plot frames, tab separators.
- **Rule Grey High** (line-hi): the control hairline: button borders, pad grid, range tracks, beat lines, nav top edge.
- **Bone** (bone): primary text, selected/active fills (active tab, active pattern, toggle on, chip on), the focus outline, the plot line, and the fourth pad row's code hue.
- **Mute** (mute): labels, secondary text, inactive tabs and chips.
- **Grey** (grey): empty-pad names, empty code strips, off-beat step numbers, the first code-strip swatch. Reserved for absent or inactive content, never for text the user must read.

### Named Rules
**The Coded Hue Rule.** Each pad row owns one hue (row 1 red, 2 yellow, 3 blue, 4 bone). A hue appears as a small strip (22x5px on pads, 8x4px in the sequencer, 16x6px in the wordmark code) and fills a whole box only while that pad is struck.

**The Bone Is On Rule.** "Selected" and "on" are always a bone fill with ink text. Red means live or armed, never merely selected.

## Typography

**Display Font:** Archivo variable, self-hosted (weights 100-900, width 62-125%), fallback system-ui, sans-serif.
**Body Font:** Archivo at normal width.
**Label Font:** Archivo 500, 11px, uppercase, tracked.

**Character:** One family pulled two ways: stretched wide for catalogue numerals and marks, normal width for running text, with uppercase tracked labels doing the indexing. Tabular figures on the whole body so numbers never jitter.

### Hierarchy
- **Display** (500, wdth 125, clamp(56px, 18vw, 96px), lh 0.95, -0.03em): the catalogue number on the start screen only.
- **Headline** (500, wdth 125, 34px, lh 1): the selected pad number in the editor, coloured in the pad's hue.
- **Numeral** (500, wdth 125, 24px, tabular): readouts such as BPM.
- **Title** (500, wdth 125, 18-20px, uppercase, 0.06-0.12em): pad name field and sheet headings.
- **Wordmark** (500, wdth 125, 13-15px, uppercase, 0.32em): MINTA beside its code strip.
- **Body** (400, 14px, lh 1.4): hints, sheet text, start line (max 34ch).
- **Label** (500, 11px, uppercase, 0.16em; 0.2em on tabs and cell buttons, 0.1-0.14em in tight spots): every button, chip, tab, field label and status message.

### Named Rules
**The No Italic Rule.** No italics anywhere. `font-synthesis: none` and `font-style: normal` on the body; hierarchy comes from weight, width and size only.

**The Plain Running Text Rule.** Running text is set at one weight. No inline bold inside a sentence; emphasis is a separate element (a label, a numeral, a box).

**The Wide Numeral Rule.** Numbers that identify (catalogue, pad number, pattern letter, BPM) are set wide (wdth 125) at weight 500. Never a system display face.

## Layout

A single column, max 720px, centred. Transport is sticky at the top (12px + safe area padding, bottom hairline); the tab bar is fixed at the bottom (56px plus safe area); main scrolls between them with 16px side padding and 112px bottom clearance.

Pads view: ridge plot (150px tall, 190px at 600px and up) above a 4x4 pad grid of hairline boxes (aspect 1/0.9), then the pad editor (34px number, name field, three-column meta strip, 112px waveform, action boxes, two-column knobs, chip row). Sequence view: 16-step grid with an 80px label column (96px at 600px+), 30px cells (34px at 600px+), stronger hairline every beat. Effects view: 280px XY field drawn as a polar plot, knobs, hold chips.

Spacing steps observed: 6, 8, 12, 14, 16, 20px; 12px is the default gap. At 600px and up knobs go to four columns.

## Elevation & Depth

Flat. There are no drop shadows and no glow. Depth is drawn with hairlines and fills: rules separate regions, a bone fill marks the active item, and sheets rise from the bottom over a 70% black scrim with a bone top hairline. A selected pad gets a 2px inset bone ring (a rule, not a shadow).

### Named Rules
**The No Glow Rule.** Nothing glows, blurs or casts. State changes are fills and line weights.

## Shapes

Square corners everywhere (0px) on boxes, pads, patterns, tabs, inputs, selects, the range thumb (14x22px bar) and sheets. Two exceptions are part of the world: the toggle chips are full pills (999px), and true circles mark points (the record dot, the XY cursor ring). Borders are 1px; 2px only for the selected pad ring, the XY cursor ring and selected/struck ridges.

### Named Rules
**The Two Shapes Rule.** Toggle chips (Reverse, Hold to play, Choke, Keys mode, and the FX hold buttons) are bordered rounded pills. Every other control, including the transport toggles Chain and Click, is a sharp hairline box.

## Components

### Buttons
Hairline boxes, quiet until touched.
- **Shape:** square (0px), 1px line-hi border, transparent fill, 40px tall (46px for wide sheet rows and record).
- **Label:** label type, uppercase, 0.16em.
- **Active / pressed:** ink-raised fill. Disabled: 30% opacity.
- **On / solid:** bone fill, ink text, bone border (toggle on, sheet confirm).
- **Icon box:** 40px square with a 20px SVG; 34px small variant for the menu.
- **Record:** red 10-14px dot; armed state fills the box red and blinks the dot in ink (steps(2), 0.9s; off under reduced motion).

### Catalogue Cell Button
The signature action: a 46px bone-bordered box split into an icon cell (46px, ruled off by a bone hairline) and a tracked label. The icon cell fills red for the primary start action and while playing (play icon swaps to stop).

### Chips
- **Style:** 1px line-hi border, pill (999px), 9px 14px padding, label type in mute.
- **On:** bone fill, ink text. **FX hold on:** red fill, ink text, only while held.

### Pattern Boxes
A run of 36x40px boxes (A-D) sharing hairlines, wide 15px letters. A 8x2px tick marks patterns with content. Active is bone-filled; queued is outlined and lettered in red. In the menu sheet they grow to 56px with 20px letters.

### Pads
Hairline grid cells: number (wide, 13px, mute) top-left with key hint, name (label type, two lines max) and code strip at the bottom. Selected: 2px inset bone ring and bone number. Struck: whole cell fills with the row hue, all text in the on-hue colour. Empty: grey name, outlined grey strip.

### Inputs / Fields
- **Readout:** no box, a single line-hi underline; wide 24px numeral.
- **Name field:** borderless, transparent underline that turns line-hi on focus.
- **Range:** 1px line-hi track, 14x22px bone bar thumb, square.
- **Select:** ink fill, line-hi border, square, label type.
- **Focus:** 1px bone outline, 2px offset, on every control.

### Navigation
Three equal tabs (Pads, Sequence, Effects), 56px, label type at 0.2em in mute, separated by line hairlines, line-hi top edge. Active tab is a bone fill with ink text.

### Status Strip
Messages are a full-width (to 720px) ink strip with a bone hairline edge, docked directly above the nav bar, label type in bone, 10px 16px padding. While a sheet is open the strip moves to the top edge, its hairline flips to the bottom.

### Ridge Plot
The stacked waveforms of all sixteen pads, 1px lines on ink: bone for loaded pads, grey for empty ones. The selected or struck ridge draws in its row hue at 2px. Tapping a ridge selects that pad.

## Do's and Don'ts

### Do:
- **Do** keep the ground ink and draw structure with 1px hairlines (line for regions, line-hi for controls).
- **Do** mark on/selected with a bone fill and ink text; reserve red for live, armed and held.
- **Do** give each pad row its hue (red, yellow, blue, bone) and show it as a small code strip until struck.
- **Do** set identifying numerals wide (wdth 125, weight 500) with tabular figures.
- **Do** set every control label in 11px uppercase Archivo 500 tracked 0.16em.
- **Do** use bordered pills for toggle chips (Reverse, Hold to play, Choke, Keys mode, FX hold) and sharp hairline boxes for everything else, including Chain and Click.
- **Do** dock status messages as a full-width hairline strip above the nav, or at the top edge while a sheet is open.
- **Do** write the UI in English and call the product Minta.

### Don't:
- **Don't** use italics anywhere; hierarchy is weight, width and size.
- **Don't** put bold inside running text.
- **Don't** add drop shadows, glows or blurs.
- **Don't** round boxes, pads, tabs or transport toggles.
- **Don't** fill a box with a pad hue at rest, or use the hues as decoration.
- **Don't** set text the user must read in grey; grey is for empty and inactive content.
- **Don't** use a toast card or floating bubble for messages.
