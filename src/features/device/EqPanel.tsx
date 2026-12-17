import { useEffect, useMemo, useState } from "react";
import { useStore } from "../../shared/store";
import type { SettingEntry } from "../../shared/types";

/**
 * A single EQ band, in either config format:
 * - Modern Rockbox: one key per band with "cutoff, q, gain" values, e.g.
 *   `eq peak filter 1: 1800, 17, -32` (plus low/high shelf filters).
 * - Legacy Rockbox: three keys per band, `eq band 0 cutoff/q/gain`.
 */
interface EqBand {
  id: string;
  name: string;
  order: number;
  /** Combined "cutoff, q, gain" key (modern format). */
  key?: string;
  /** Separate keys (legacy format). */
  cutoffKey?: string;
  qKey?: string;
  gainKey?: string;
}

const LEGACY_BAND = /^eq band (\d+) (cutoff|q|gain)$/;
const SHELF_FILTER = /^eq (low|high) shelf filter$/;
const PEAK_FILTER = /^eq peak filter (\d+)$/;

function isBandKey(key: string): boolean {
  return LEGACY_BAND.test(key) || SHELF_FILTER.test(key) || PEAK_FILTER.test(key);
}

function parseBands(eqSettings: SettingEntry[]): EqBand[] {
  const map = new Map<string, EqBand>();
  for (const entry of eqSettings) {
    let m = entry.key.match(LEGACY_BAND);
    if (m) {
      const id = `legacy-${m[1]}`;
      const band =
        map.get(id) ?? { id, name: `Band ${m[1]}`, order: Number(m[1]) };
      if (m[2] === "cutoff") band.cutoffKey = entry.key;
      if (m[2] === "q") band.qKey = entry.key;
      if (m[2] === "gain") band.gainKey = entry.key;
      map.set(id, band);
      continue;
    }
    m = entry.key.match(SHELF_FILTER);
    if (m) {
      map.set(entry.key, {
        id: entry.key,
        key: entry.key,
        name: m[1] === "low" ? "Low shelf" : "High shelf",
        order: m[1] === "low" ? -1 : 9999,
      });
      continue;
    }
    m = entry.key.match(PEAK_FILTER);
    if (m) {
      map.set(entry.key, {
        id: entry.key,
        key: entry.key,
        name: `Peak ${m[1]}`,
        order: Number(m[1]),
      });
    }
  }
  return [...map.values()].sort((a, b) => a.order - b.order);
}

/** Split a modern "cutoff, q, gain" value into its three parts. */
function tripleParts(value: string | undefined): [string, string, string] {
  const parts = (value ?? "").split(",").map((p) => p.trim());
  return [parts[0] || "0", parts[1] || "0", parts[2] || "0"];
}

type BandPart = 0 | 1 | 2; // cutoff, q, gain

const EQ_GAIN_LIMIT = 240; // ±24 dB stored in 0.1 dB units

function formatHz(raw: string | undefined): string {
  const hz = Number(raw ?? 0);
  if (!Number.isFinite(hz) || hz <= 0) return "—";
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz % 1000 ? 1 : 0)} kHz` : `${hz} Hz`;
}

/** Standalone equalizer popup, edits the `eq …` keys of config.cfg. */
export function EqPanel() {
  const settings = useStore((s) => s.settings);
  const closeEq = useStore((s) => s.closeEq);
  const saveSettings = useStore((s) => s.saveSettings);
  const setNotice = useStore((s) => s.setNotice);

  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValues(Object.fromEntries(settings.map((s) => [s.key, s.value])));
  }, [settings]);

  const eqSettings = useMemo(
    () => settings.filter((s) => s.key.startsWith("eq ")),
    [settings],
  );
  const bands = useMemo(() => parseBands(eqSettings), [eqSettings]);
  const extras = eqSettings.filter(
    (s) => !isBandKey(s.key) && s.key !== "eq enabled" && s.key !== "eq precut",
  );

  const changed = useMemo(
    () =>
      eqSettings.filter(
        (s) => values[s.key] !== undefined && values[s.key] !== s.value,
      ),
    [eqSettings, values],
  );

  function setValue(key: string, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  const partOf = (band: EqBand, part: BandPart): string => {
    if (band.key) return tripleParts(values[band.key])[part];
    const key = [band.cutoffKey, band.qKey, band.gainKey][part];
    return key ? (values[key] ?? "") : "";
  };

  const setPart = (band: EqBand, part: BandPart, value: string) => {
    if (band.key) {
      const parts = tripleParts(values[band.key]);
      parts[part] = value;
      setValue(band.key, parts.join(", "));
      return;
    }
    const key = [band.cutoffKey, band.qKey, band.gainKey][part];
    if (key) setValue(key, value);
  };

  const gainOf = (band: EqBand) => Number(partOf(band, 2)) || 0;

  const hasEnabled = eqSettings.some((s) => s.key === "eq enabled");
  const hasPrecut = eqSettings.some((s) => s.key === "eq precut");
  const enabled = (values["eq enabled"] ?? "off") === "on";

  async function save() {
    const updates: SettingEntry[] = changed.map((s) => ({
      key: s.key,
      value: values[s.key],
    }));
    setSaving(true);
    try {
      await saveSettings(updates);
    } catch (err) {
      setNotice({ kind: "error", text: `Could not save the equalizer: ${err}` });
    } finally {
      setSaving(false);
    }
  }

  // Response preview: one point per band, gain mapped into the SVG. The
  // viewBox matches the rendered size (~850×90) so circles stay round
  // instead of stretching with the modal.
  const CURVE_W = 850;
  const CURVE_H = 90;
  const bandStep = CURVE_W / Math.max(bands.length, 1);
  const curveDots = bands.map((band, i) => {
    const x = (i + 0.5) * bandStep;
    const y = CURVE_H / 2 - (gainOf(band) / EQ_GAIN_LIMIT) * (CURVE_H / 2 - 8);
    return { id: band.id, x, y };
  });
  const curvePoints = curveDots
    .map((dot) => `${dot.x.toFixed(1)},${dot.y.toFixed(1)}`)
    .join(" ");

  return (
    <div className="modal-backdrop" onClick={closeEq}>
      <div
        className="modal eq-modal"
        role="dialog"
        aria-label="Equalizer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pane-header">
          <h2>Equalizer</h2>
          <div className="eq-header-controls">
            {hasEnabled && (
              <label className="switch">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) =>
                    setValue("eq enabled", e.target.checked ? "on" : "off")
                  }
                />
                <span className="switch-slider" />
                <span className="switch-label">{enabled ? "On" : "Off"}</span>
              </label>
            )}
          </div>
        </div>

        {eqSettings.length === 0 && (
          <p className="hint">
            No equalizer settings found on the player yet — adjust the EQ once
            on the device and they will appear here.
          </p>
        )}

        {hasPrecut && (
          <label className="eq-precut">
            <span>
              Precut {((Number(values["eq precut"] ?? 0) || 0) / 10).toFixed(1)} dB
            </span>
            <input
              type="range"
              min={0}
              max={240}
              step={5}
              value={Number(values["eq precut"] ?? 0) || 0}
              onChange={(e) => setValue("eq precut", e.target.value)}
            />
          </label>
        )}

        {bands.length > 0 && (
          <div className={`eq-board ${enabled ? "" : "eq-disabled"}`}>
            <svg
              className="eq-curve"
              viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <line
                x1="0"
                y1={CURVE_H / 2}
                x2={CURVE_W}
                y2={CURVE_H / 2}
                className="eq-zero-line"
              />
              <polyline points={curvePoints} className="eq-response" />
              {curveDots.map((dot) => (
                <circle key={dot.id} cx={dot.x} cy={dot.y} r="3.5" className="eq-dot" />
              ))}
            </svg>

            <div className="eq-bands">
              <div className="eq-scale" aria-hidden="true">
                <span>+24</span>
                <span>0</span>
                <span>−24</span>
              </div>
              {bands.map((band) => {
                const gain = gainOf(band);
                return (
                  <div key={band.id} className="eq-band">
                    <span className="eq-gain-label">
                      {(gain / 10).toFixed(1)} dB
                    </span>
                    <div className="eq-slider-track">
                      <input
                        type="range"
                        className="eq-slider"
                        min={-EQ_GAIN_LIMIT}
                        max={EQ_GAIN_LIMIT}
                        step={5}
                        value={gain}
                        onChange={(e) => setPart(band, 2, e.target.value)}
                        onDoubleClick={() => setPart(band, 2, "0")}
                        title="Drag to adjust; double-click to reset"
                      />
                    </div>
                    <span className="eq-band-name">{formatHz(partOf(band, 0))}</span>
                    <span className="eq-band-type">{band.name}</span>
                    <div className="eq-band-params">
                      <label className="eq-q" title="Center/cutoff frequency (Hz)">
                        Hz
                        <input
                          value={partOf(band, 0)}
                          onChange={(e) => setPart(band, 0, e.target.value)}
                        />
                      </label>
                      <label className="eq-q" title="Q factor (×10, e.g. 7 = 0.7)">
                        Q
                        <input
                          value={partOf(band, 1)}
                          onChange={(e) => setPart(band, 1, e.target.value)}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {extras.length > 0 && (
          <div className="eq-extras">
            {extras.map((entry) => (
              <div key={entry.key} className="settings-row">
                <span className="settings-key" title={entry.key}>
                  {entry.key}
                </span>
                <span className="settings-value">
                  <input
                    value={values[entry.key] ?? entry.value}
                    onChange={(e) => setValue(entry.key, e.target.value)}
                  />
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={closeEq} disabled={saving}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={save}
            disabled={changed.length === 0 || saving}
          >
            {saving
              ? "Saving…"
              : `Save ${changed.length || ""} change${changed.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
