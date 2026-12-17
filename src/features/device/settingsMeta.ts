/**
 * Presentation metadata for Rockbox config.cfg settings: how each known key
 * should be grouped, labeled, and edited. Unknown keys fall back to control
 * inference (on/off values become toggles, 6-digit hex values become color
 * pickers, everything else is a text field) in the "Other" category.
 *
 * Ranges follow the Rockbox manual; they are display hints only — if a
 * device reports a value outside the range, the slider stretches to fit it,
 * and values are always written back verbatim.
 */

export type SettingCategory =
  | "Sound"
  | "Playback"
  | "Display"
  | "Theme"
  | "System"
  | "Other";

export const CATEGORY_ORDER: SettingCategory[] = [
  "Sound",
  "Playback",
  "Display",
  "Theme",
  "System",
  "Other",
];

export type SettingControl =
  | { kind: "slider"; min: number; max: number; step?: number; unit?: string }
  | { kind: "toggle" }
  | { kind: "color" }
  | { kind: "select"; options: string[] }
  | { kind: "file"; dir: string; extensions: string[] }
  | { kind: "text" };

export interface SettingMeta {
  category: SettingCategory;
  /** Friendly display name; the raw key is shown as a tooltip. */
  label?: string;
  control?: SettingControl;
}

const slider = (
  min: number,
  max: number,
  unit?: string,
  step = 1,
): SettingControl => ({ kind: "slider", min, max, step, unit });

const select = (...options: string[]): SettingControl => ({
  kind: "select",
  options,
});

const file = (dir: string, ...extensions: string[]): SettingControl => ({
  kind: "file",
  dir,
  extensions,
});

export const SETTINGS_META: Record<string, SettingMeta> = {
  // ----- Sound ------------------------------------------------------------
  volume: { category: "Sound", label: "Volume", control: slider(-80, 6, " dB") },
  "volume limit": {
    category: "Sound",
    label: "Volume limit",
    control: slider(-80, 6, " dB"),
  },
  bass: { category: "Sound", label: "Bass", control: slider(-24, 24, " dB") },
  treble: { category: "Sound", label: "Treble", control: slider(-24, 24, " dB") },
  balance: {
    category: "Sound",
    label: "Balance (left/right)",
    control: slider(-100, 100, "%"),
  },
  channels: {
    category: "Sound",
    label: "Channel mode",
    control: select("stereo", "mono", "custom", "mono left", "mono right", "karaoke"),
  },
  "stereo width": {
    category: "Sound",
    label: "Stereo width",
    control: slider(0, 250, "%"),
  },
  "replaygain type": {
    category: "Sound",
    label: "ReplayGain mode",
    control: select("track", "album", "track shuffle", "off"),
  },
  "replaygain noclip": { category: "Sound", label: "ReplayGain clipping prevention" },
  "replaygain preamp": {
    category: "Sound",
    label: "ReplayGain pre-amp",
    control: slider(-120, 120, " dB ×10", 5),
  },

  // ----- Playback ---------------------------------------------------------
  shuffle: { category: "Playback", label: "Shuffle" },
  repeat: {
    category: "Playback",
    label: "Repeat",
    control: select("off", "all", "one", "shuffle", "ab"),
  },
  "party mode": { category: "Playback", label: "Party mode" },
  crossfade: {
    category: "Playback",
    label: "Crossfade",
    control: select("off", "auto track change", "manual track skip", "shuffle", "always"),
  },
  "crossfade fade in delay": {
    category: "Playback",
    label: "Crossfade fade-in delay",
    control: slider(0, 7, " s"),
  },
  "crossfade fade in duration": {
    category: "Playback",
    label: "Crossfade fade-in duration",
    control: slider(0, 15, " s"),
  },
  "crossfade fade out delay": {
    category: "Playback",
    label: "Crossfade fade-out delay",
    control: slider(0, 7, " s"),
  },
  "crossfade fade out duration": {
    category: "Playback",
    label: "Crossfade fade-out duration",
    control: slider(0, 15, " s"),
  },
  "crossfade fade out mode": {
    category: "Playback",
    label: "Crossfade fade-out mode",
    control: select("crossfade", "mix"),
  },
  "fade on stop": { category: "Playback", label: "Fade on stop/pause" },
  "resume rewind": {
    category: "Playback",
    label: "Rewind on resume",
    control: slider(0, 60, " s"),
  },
  antiskip: {
    category: "Playback",
    label: "Anti-skip buffer",
    control: slider(0, 10, " s"),
  },
  "skip length": { category: "Playback", label: "Skip length" },
  "prevent track skip": { category: "Playback", label: "Prevent track skipping" },
  "play frequency": {
    category: "Playback",
    label: "Playback frequency",
    control: select("44", "48"),
  },
  "pause on headphone unplug": {
    category: "Playback",
    label: "Pause when headphones unplug",
    control: select("off", "pause", "pause and resume"),
  },

  // ----- Display ----------------------------------------------------------
  brightness: { category: "Display", label: "Brightness", control: slider(0, 63) },
  contrast: { category: "Display", label: "Contrast", control: slider(0, 63) },
  "backlight timeout": {
    category: "Display",
    label: "Backlight timeout (s, or off/on)",
  },
  "backlight timeout plugged": {
    category: "Display",
    label: "Backlight timeout when plugged (s, or off/on)",
  },
  "backlight on button hold": {
    category: "Display",
    label: "Backlight on button hold",
    control: select("normal", "off", "on"),
  },
  "caption backlight": { category: "Display", label: "Caption backlight" },
  "scroll speed": {
    category: "Display",
    label: "Text scroll speed",
    control: slider(0, 17),
  },
  "scroll delay": {
    category: "Display",
    label: "Scroll start delay",
    control: slider(0, 2500, " ms", 50),
  },
  "bidir limit": {
    category: "Display",
    label: "Bidirectional scroll limit",
    control: slider(0, 200, "%"),
  },
  "scroll paginated": { category: "Display", label: "Paged scrolling" },
  "list wraparound": { category: "Display", label: "Wrap around lists" },
  "peak meter release": {
    category: "Display",
    label: "Peak meter release",
    control: slider(1, 126),
  },
  "peak meter hold": { category: "Display", label: "Peak meter hold" },
  "peak meter busy": { category: "Display", label: "Peak meter (busy)" },

  // ----- Theme ------------------------------------------------------------
  font: {
    category: "Theme",
    label: "Font",
    control: file("/.rockbox/fonts", "fnt"),
  },
  wps: {
    category: "Theme",
    label: "While-playing screen (WPS)",
    control: file("/.rockbox/wps", "wps"),
  },
  sbs: {
    category: "Theme",
    label: "Base skin (SBS)",
    control: file("/.rockbox/wps", "sbs"),
  },
  rwps: {
    category: "Theme",
    label: "Remote WPS",
    control: file("/.rockbox/wps", "rwps"),
  },
  backdrop: {
    category: "Theme",
    label: "Backdrop image",
    control: file("/.rockbox/backdrops", "bmp"),
  },
  iconset: {
    category: "Theme",
    label: "Icon set",
    control: file("/.rockbox/icons", "bmp"),
  },
  "viewers iconset": {
    category: "Theme",
    label: "Viewer icon set",
    control: file("/.rockbox/icons", "bmp"),
  },
  "filetype colours": {
    category: "Theme",
    label: "File type colours",
    control: file("/.rockbox/themes", "colours"),
  },
  statusbar: {
    category: "Theme",
    label: "Status bar",
    control: select("off", "top", "bottom"),
  },
  "foreground color": { category: "Theme", label: "Text color" },
  "background color": { category: "Theme", label: "Background color" },
  "line selector start color": {
    category: "Theme",
    label: "Selector gradient start",
  },
  "line selector end color": { category: "Theme", label: "Selector gradient end" },
  "line selector text color": { category: "Theme", label: "Selector text color" },
  "show icons": { category: "Theme", label: "Show icons" },

  // ----- System -----------------------------------------------------------
  "idle poweroff": {
    category: "System",
    label: "Idle power-off",
    control: slider(0, 60, " min"),
  },
  "sleeptimer duration": {
    category: "System",
    label: "Sleep timer duration",
    control: slider(5, 300, " min", 5),
  },
  "sleeptimer on startup": { category: "System", label: "Sleep timer on startup" },
  "battery capacity": { category: "System", label: "Battery capacity (mAh)" },
  "disk spindown": {
    category: "System",
    label: "Disk spin-down",
    control: slider(3, 254, " s"),
  },
  "max files in playlist": { category: "System", label: "Max songs per playlist" },
  "max files in dir": { category: "System", label: "Max files per folder" },
  "car adapter mode": { category: "System", label: "Car adapter mode" },
  "hold_lr_for_scroll_in_list": {
    category: "System",
    label: "Hold L/R to scroll lists",
  },
  "show files": {
    category: "System",
    label: "File view filter",
    control: select("all", "supported", "music", "playlists"),
  },
  "sort files": {
    category: "System",
    label: "Sort files by",
    control: select("alpha", "oldest", "newest", "type"),
  },
  "sort dirs": {
    category: "System",
    label: "Sort folders by",
    control: select("alpha", "oldest", "newest"),
  },
  "tagcache_autoupdate": { category: "System", label: "Auto-update database" },
  "warn when erasing dynamic playlist": {
    category: "System",
    label: "Warn before erasing playlist",
  },
};

const HEX_COLOR = /^[0-9a-fA-F]{6}$/;

export function isHexColor(value: string): boolean {
  return HEX_COLOR.test(value.trim());
}

export function isToggleValue(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v === "on" || v === "off" || v === "true" || v === "false";
}

/** Full metadata for a key, inferring the control from the current value
 * when the key is unknown or has no explicit control. */
export function metaFor(key: string, value: string): Required<SettingMeta> {
  const known = SETTINGS_META[key];
  let control = known?.control;
  if (!control) {
    if (isToggleValue(value)) control = { kind: "toggle" };
    else if (isHexColor(value)) control = { kind: "color" };
    else control = { kind: "text" };
  }
  return {
    category: known?.category ?? "Other",
    label: known?.label ?? key,
    control,
  };
}
