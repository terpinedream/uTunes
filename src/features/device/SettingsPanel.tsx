import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "../../shared/store";
import type { SettingEntry } from "../../shared/types";
import {
  CATEGORY_ORDER,
  isHexColor,
  metaFor,
  type SettingCategory,
  type SettingControl,
} from "./settingsMeta";

type Section = SettingCategory;

/** Map a host path back to a device-absolute path. */
function hostToDevicePath(host: string, deviceRoot: string): string | null {
  const root = deviceRoot.replace(/\/+$/, "");
  if (host !== root && !host.startsWith(root + "/")) return null;
  const rel = host.slice(root.length).replace(/\\/g, "/");
  return rel === "" ? "/" : rel;
}

/** Modal viewer/editor for the player settings in /.rockbox/config.cfg. */
export function SettingsPanel() {
  const settings = useStore((s) => s.settings);
  const closeSettings = useStore((s) => s.closeSettings);
  const saveSettings = useStore((s) => s.saveSettings);
  const setNotice = useStore((s) => s.setNotice);

  const [values, setValues] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [section, setSection] = useState<Section | null>(null);

  useEffect(() => {
    setValues(Object.fromEntries(settings.map((s) => [s.key, s.value])));
  }, [settings]);

  /** Non-EQ settings grouped by category, in category order.
   * (The `eq …` keys have their own popup, opened from the header bar.) */
  const grouped = useMemo(() => {
    const byCategory = new Map<SettingCategory, SettingEntry[]>();
    for (const entry of settings) {
      if (entry.key.startsWith("eq ")) continue;
      const category = metaFor(entry.key, entry.value).category;
      const list = byCategory.get(category) ?? [];
      list.push(entry);
      byCategory.set(category, list);
    }
    return CATEGORY_ORDER.filter((c) => byCategory.has(c)).map((c) => ({
      category: c,
      entries: byCategory.get(c)!,
    }));
  }, [settings]);

  const sections = useMemo<Section[]>(
    () => grouped.map((g) => g.category),
    [grouped],
  );

  const active = section ?? sections[0] ?? "Other";

  /** With a search query, match across every category at once. */
  const searchResults = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return null;
    return settings.filter((entry) => {
      if (entry.key.startsWith("eq ")) return false;
      const label = metaFor(entry.key, entry.value).label;
      return (
        entry.key.toLowerCase().includes(q) || label.toLowerCase().includes(q)
      );
    });
  }, [settings, filter]);

  const changed = useMemo(
    () =>
      settings.filter(
        (s) => values[s.key] !== undefined && values[s.key] !== s.value,
      ),
    [settings, values],
  );

  function setValue(key: string, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  async function save() {
    const updates: SettingEntry[] = changed.map((s) => ({
      key: s.key,
      value: values[s.key],
    }));
    setSaving(true);
    try {
      await saveSettings(updates);
    } catch (err) {
      setNotice({ kind: "error", text: `Could not save settings: ${err}` });
    } finally {
      setSaving(false);
    }
  }

  const rows = (entries: SettingEntry[]) =>
    entries.map((entry) => (
      <SettingRow
        key={entry.key}
        entry={entry}
        value={values[entry.key] ?? entry.value}
        changed={
          values[entry.key] !== undefined && values[entry.key] !== entry.value
        }
        onChange={(v) => setValue(entry.key, v)}
      />
    ));

  return (
    <div className="modal-backdrop" onClick={closeSettings}>
      <div
        className="modal settings-modal"
        role="dialog"
        aria-label="Player settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pane-header">
          <h2>
            Player settings <span className="count">config.cfg</span>
          </h2>
          {settings.length > 0 && (
            <input
              type="search"
              placeholder="Search settings"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
        </div>

        {settings.length === 0 && (
          <p className="hint">
            No settings file yet — it appears after you change any setting on
            the player.
          </p>
        )}

        {settings.length > 0 && !searchResults && sections.length > 1 && (
          <nav className="pane-tabs settings-tabs">
            {sections.map((s) => (
              <button
                key={s}
                className={active === s ? "active" : ""}
                onClick={() => setSection(s)}
              >
                {s}
              </button>
            ))}
          </nav>
        )}

        {settings.length > 0 && searchResults && (
          <div className="settings-list">
            {rows(searchResults)}
            {searchResults.length === 0 && (
              <p className="hint">No settings match “{filter}”.</p>
            )}
          </div>
        )}

        {settings.length > 0 && !searchResults && (
          <div className="settings-list">
            {rows(grouped.find((g) => g.category === active)?.entries ?? [])}
          </div>
        )}

        <p className="hint">Changes take effect after the player reboots.</p>

        <div className="modal-actions">
          <button className="btn" onClick={closeSettings} disabled={saving}>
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

// ---------------------------------------------------------------------------
// Individual setting rows
// ---------------------------------------------------------------------------

function SettingRow({
  entry,
  value,
  changed,
  onChange,
}: {
  entry: SettingEntry;
  value: string;
  changed: boolean;
  onChange: (value: string) => void;
}) {
  const meta = metaFor(entry.key, entry.value);
  return (
    <div className={`settings-row ${changed ? "row-changed" : ""}`}>
      <span className="settings-key" title={entry.key}>
        {meta.label}
      </span>
      <span className="settings-value">
        <SettingInput control={meta.control} value={value} onChange={onChange} />
      </span>
    </div>
  );
}

function SettingInput({
  control,
  value,
  onChange,
}: {
  control: SettingControl;
  value: string;
  onChange: (value: string) => void;
}) {
  const device = useStore((s) => s.device);
  const setNotice = useStore((s) => s.setNotice);

  switch (control.kind) {
    case "toggle": {
      const v = value.trim().toLowerCase();
      const isTrueFalse = v === "true" || v === "false";
      const on = v === "on" || v === "true";
      return (
        <label className="switch" title={value}>
          <input
            type="checkbox"
            checked={on}
            onChange={(e) =>
              onChange(
                isTrueFalse
                  ? e.target.checked
                    ? "true"
                    : "false"
                  : e.target.checked
                    ? "on"
                    : "off",
              )
            }
          />
          <span className="switch-slider" />
          <span className="switch-label">{on ? "On" : "Off"}</span>
        </label>
      );
    }

    case "slider": {
      const num = Number(value);
      const valid = value.trim() !== "" && Number.isFinite(num);
      if (!valid) {
        // Non-numeric value (e.g. "off") — fall back to a text field.
        return (
          <input value={value} onChange={(e) => onChange(e.target.value)} />
        );
      }
      // Stretch the range if the device reports a value outside it.
      const min = Math.min(control.min, num);
      const max = Math.max(control.max, num);
      return (
        <span className="slider-control">
          <input
            type="range"
            min={min}
            max={max}
            step={control.step ?? 1}
            value={num}
            onChange={(e) => onChange(e.target.value)}
          />
          <span className="slider-readout">
            {num}
            {control.unit ?? ""}
          </span>
        </span>
      );
    }

    case "color": {
      const hex = isHexColor(value) ? value.trim() : null;
      return (
        <span className="color-control">
          {hex && (
            <label
              className="color-swatch pickable"
              style={{ background: `#${hex}` }}
              title="Pick a color"
            >
              <input
                type="color"
                value={`#${hex.toLowerCase()}`}
                onChange={(e) =>
                  onChange(e.target.value.slice(1).toUpperCase())
                }
              />
            </label>
          )}
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="color-text"
          />
        </span>
      );
    }

    case "select": {
      const options = control.options.includes(value)
        ? control.options
        : [value, ...control.options];
      return (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }

    case "file": {
      const { dir, extensions } = control;
      async function browse() {
        if (!device) return;
        const picked = await open({
          defaultPath: device.root.replace(/\/+$/, "") + dir,
          filters: [{ name: extensions.join("/"), extensions }],
        });
        if (typeof picked !== "string") return;
        const devicePath = hostToDevicePath(picked, device.root);
        if (!devicePath) {
          setNotice({
            kind: "error",
            text: "Pick a file on the player itself — themes must live on the device.",
          });
          return;
        }
        onChange(devicePath);
      }
      return (
        <span className="file-control">
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            title={value}
          />
          <button className="btn tiny" onClick={browse}>
            Browse…
          </button>
        </span>
      );
    }

    case "text":
      return <input value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}

