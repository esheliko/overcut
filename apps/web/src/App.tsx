import { EffectClipboard } from "./effects/EffectClipboard";
import { setPictureSizes } from "./media/pictureSizes";
import { LEGACY_PROJECT_ID, currentShell, ProjectFileError, createEngine, newProject, summarize, summarizeExtra, type CapcutReport, type ProjectEntry, type SnapshotKind, type Engine, type EngineBackend, type EngineInfo, type Op, type Project } from "@app/engine-client";
import { installKeepFocus } from "./a11y/keepFocus";
import { errorText, openFailureKind } from "./openError";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { announce } from "./a11y/announcer";
import { useRovingTabindex } from "./a11y/roving";
import { buildCrashReport, importFailure, reportAppInfo, reportCapsSource } from "./errorScreen/crash";
import { usageMedia, usageReady, usageScreen, usageWait } from "./usage/capture";
import { SendReport } from "./errorScreen/ReportActions";
import { reportFatal } from "./errorScreen/ErrorScreen";
import { useI18n } from "./i18n";
import { useIncoming } from "./incoming";
import { Icon, type IconName } from "./icons";
import { PersistenceNotes, usePersistence, useUnfinishedCopies } from "./persistence";
import { useBackClose } from "./layout/backStack";
import { useKeyboardInset } from "./layout/useKeyboardInset";
import { NoticeHost } from "./layout/NoticeHost";
import { tileGate } from "./effects/tileThumbs";
import { dropNotice, notices, postNotice } from "./layout/notices";
import { Home } from "./Home";
import { capturePoster } from "./posterSource";
import { createProject, deleteProject, duplicateProject, getRegistry, loadProjects, projectBytes, setArchived } from "./projects";
import { isArchived, startScreen, autoProjectName } from "./projectsView";
import { CanvasDialog, ConfirmDialog, PrivacyDialog, AboutDialog, WrongPickDialog } from "./ProjectDialogs";
import { CollectDialog } from "./media/CollectDialog";
import { ModelsHost } from "./models/ModelsHost";
import { openModels } from "./models/manager";
import { ACTION_TOAST_MS, confirmBodyKey, toastDuration } from "./projectConfirm";
import { canvasSummary, hasPicture } from "./canvas";
import { nameOfFile, pickProjectFile, projectFileName, saveProjectBytes } from "./projectFile";
import { CapcutPickDialog, CapcutReportDialog } from "./capcut/CapcutDialogs";
import { pickCapcut } from "./capcut/pick";
import { importErrorKey } from "./capcut/words";
import { isPlaceholderName, nameFromClip } from "./projectName";
import { takeSampleName } from "./onboarding/sampleEdit";
import { PreviewPanel, sequenceView } from "./PreviewPanel";
import { ProjectStore, ProjectStoreProvider, useProjectStore } from "./store/projectStore";
import { Inspector, selectedVideoClip } from "./inspector/Inspector";
import { ticksPerFrame, ticksToFrame } from "./inspector/keyframeModel";
import { SpeedSection } from "./inspector/Speed";
import { DurationSection } from "./inspector/Duration";
import { detailsKind, pickedClips, tabFor, tabLabelKey, tabsOf, type DetailTab } from "./inspector/detailsModel";
import { useScrollCue } from "./inspector/scrollCue";
import { AudioSection } from "./inspector/AudioSection";
import { soundTarget } from "./inspector/audioModel";
import { Timeline } from "./Timeline";
import { AudioTool } from "./audio/AudioTool";
import { AccentPicker, FullQualityItem, InstallItem, LanguageItem, ScrubPrepItem } from "./AppearanceInstall";
import { CANVAS_EVENT } from "./inspector/Inspector";
import { THEME_PREFS, applyTheme, loadPref, savePref, watchSystem, type ThemePref } from "./theme/theme";
import { ThemeMenu, themeIcon } from "./ThemeMenu";
import { ExportControl } from "./export/ExportDialog";
const ShortcutsDialog = lazy(() => import("./commands/ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })));
const HelpPanel = lazy(() => import("./help/HelpPanel").then((m) => ({ default: m.HelpPanel }))); // M3 T3-07
import { Palette } from "./commands/Palette";
import { COMMAND_EVENT, PALETTE_EVENT } from "./commands/palette";
import { currentKeymap } from "./commands/keymap";
import { isTyping } from "./commands/typing";
import { useKeyNotice } from "./commands/keyNotice";
import { ariaChord, chordLabel, PANELS, resolveKey, type Command, type PanelId } from "./commands/registry";
/** The palette's first key as the user sees it (Ctrl+K, or whatever it was remapped to). */
const paletteKey = (): string => chordLabel(currentKeymap().get("app.palette")?.[0] ?? "Mod+K");
import { VersionsDialog, useAutoSnapshots } from "./Versions";
import { binMeta, type BinMeta } from "./media/binView";
import { MediaBin } from "./media/MediaBin";
import { refusalText } from "./media/formats";
import { OverlayPicker } from "./media/OverlayPicker";
import { provideEffectsEngine } from "./effects/catalog";
import { newId, offlineReason, TICKS } from "./media/plan";
import { TICKS_PER_SECOND } from "./preview/timing";
import { localLabelStorage } from "./timeline/historyLabels";
import { mediaToAdd, overlaySource } from "./timeline/addMedia";
import { buildScene } from "./timeline/scene";
import { BLANK_COLOUR_EVENT, BLANK_FILE, BLANK_SECONDS, blankFileName, blankFillPlan, blankInsertPlan, blankPicture, type BlankColourRequest, type BlankWhy } from "./timeline/blank";
import { addTrack } from "./timeline/tracks";
import { BIN_DRAG_TYPE, dragHasFiles, fromDataTransfer, fromFileList, getDesktop, pickMany, pickOne, setDesktop, setNativeMedia, type Source } from "./media/sources";
import { useShellProfile } from "./layout/useShellProfile";
import { Splitter } from "./layout/Splitter";
import { PhoneSplitter } from "./layout/PhoneSplitter";
import { MANY_TRACKS } from "./layout/split";
import { SheetHandle } from "./layout/SheetHandle";
import { ToolStrip } from "./layout/ToolStrip";
import { DETAILS_EVENT, requestDetails, takeDetailsRequest, type DetailsRequest } from "./layout/toolStrip";
import { useCollapsed } from "./layout/useCollapsed";
import type { Detent } from "./layout/sheet";
import { TrimHint } from "./layout/TrimHint";
import { Guide } from "./onboarding/Guide";
import { GapSection, usePickedGap } from "./inspector/GapSection";
import { useLanesCut } from "./layout/useLanesCut";
import { useMediaBin, type BinItem } from "./media/useMediaBin";
import { TextTool } from "./text/TextTool";
import { AutoCaptions } from "./captions/AutoCaptions";
import { MIXER_EVENT } from "./mixer/Mixer";
import { VoiceOverHost, VoiceOverPanel } from "./record/VoiceOver";
import { RECORD_EVENT } from "./record/events";
import { pressRecord, recorder, setRecordHost } from "./record/controller";
import { recoverTakes } from "./record/pending";
import { formatElapsed, takeName } from "./record/wav";
import { TextSection } from "./text/TextSection";
import { CropPanel } from "./inspector/CropPanel";
import { useCropMode } from "./preview/cropMode";
import { EffectsTool } from "./effects/EffectsTool";
import { EFFECTS_EVENT } from "./effects/effectsTool";
import { useEffectCommands } from "./effects/useEffectCommands";
import { useNestedCommands } from "./nested/useNestedCommands";
import { splitSubtitles } from "./subtitles/subtitleModel";
import { importSubtitleFiles } from "./subtitles/importSubtitles";

type EngineState = { status: "loading" } | { status: "ready"; info: EngineInfo; backend: EngineBackend; engine: Engine } | { status: "error"; message: string };

type Tool = { id: string; icon: IconName; soon?: string; /** Not a rail entry of its own: opened from another tool (Voice-over from Audio). */ inside?: string };
/** M1 ships Media only. Tools with a `soon` milestone, and the Details panel, are kept in the code for the milestone that builds them but are not shown:
 *  a first-time user must not click into empty promises. Flip `DETAILS_READY` when Details has real controls. */
const DETAILS_READY = true;
export const shown = (x: Tool): boolean => (x.soon ? false : x.id === "edit" ? DETAILS_READY : true);
/** CapCut-style tool strip: the left rail on desktop and tablet, the bottom bar on a phone. */
const TOOLS: Tool[] = [
  { id: "media", icon: "media" },
  { id: "audio", icon: "audio" },
  { id: "text", icon: "text" },
  { id: "captions", icon: "captions" },
  { id: "record", icon: "mic", inside: "audio" }, // M3 T2-05 voice-over; since the full UX pass it opens from Audio (CapCut keeps Voiceover under Audio)
  // M4 UX-2: one tool for effects, transitions and looks (they all change how a clip looks; Details shows the same sections).
  { id: "effects", icon: "effects" },
  { id: "stickers", icon: "stickers", soon: "M4" },
  { id: "edit", icon: "edit" },
];

function EmptyState({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={28} /></span>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}

type BinProps = {
  items: BinItem[];
  onImport: (s: Source[]) => void;
  onAdd: (id: string) => void;
  onAddOverlay: (id: string) => void;
  onRemove: (id: string) => void;
  onRelink: (id: string) => void;
  onAllow?: () => void;
  onRelinkAll?: () => void;
  meta: BinMeta;
  onTags: (id: string, tags: readonly string[]) => void;
  onPreview: (id: string) => Promise<File | null>;
  onDelete: (id: string) => void;
};

/** The header button that folds a docked side panel into a slim strip (tablet and up; phones use a sheet with its own close button). */
function CollapseButton({ panel, onClick }: { panel: string; onClick(): void }) {
  const { t, dir } = useI18n();
  return <button className="icon-btn panel-collapse" aria-label={t("panel.collapse", { panel })} title={t("panel.collapse", { panel })} onClick={onClick} data-testid="panel-collapse"><Icon name={dir === "rtl" ? "chevronRight" : "chevronLeft"} size={20} /></button>;
}

function Library({ tool, bin, onCollapse, onTool }: { tool: Tool; bin: BinProps; onCollapse(): void; onTool(id: string): void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const label = t(`tool.${tool.id}.label`);
  const search = t("panel.search", { tool: label.toLowerCase() });
  return (
    <>
      <header className="panel-head">
        <h2>{label}</h2>
        {tool.soon && <span className="pill">{t("panel.coming", { milestone: tool.soon })}</span>}
      </header>
      {tool.id !== "text" && tool.id !== "audio" && tool.id !== "captions" && tool.id !== "record" && tool.id !== "effects" && <label className="search">
        <Icon name="search" size={20} />
        <input dir="auto" type="search" placeholder={search} aria-label={search} disabled={!!tool.soon || (tool.id === "media" && bin.items.length === 0)} value={tool.id === "media" ? query : ""} onChange={(e) => setQuery(e.target.value)} />
      </label>}
      <div className="panel-body">
        {tool.id === "media" ? (
          <MediaBin {...bin} query={query} />
        ) : tool.id === "text" ? (
          <TextTool />
        ) : tool.id === "captions" ? (
          <AutoCaptions fileOf={bin.onPreview} onImport={bin.onImport} />
        ) : tool.id === "audio" ? (
          <AudioTool onImport={bin.onImport} onVoiceOver={() => onTool("record")} />
        ) : tool.id === "record" ? (
          <VoiceOverPanel />
        ) : tool.id === "effects" ? (
          <EffectsTool />
        ) : (
          <EmptyState icon={tool.icon} title={label} text={t(`tool.${tool.id}.blurb`)} />
        )}
      </div>
      {/* FD-7: drawn in the header's corner (CSS) but after the panel's controls in the Tab order, so Import is the panel's first stop. */}
      <CollapseButton panel={label} onClick={onCollapse} />
    </>
  );
}

/** Details tabs follow what is selected (UX r16, `inspector/detailsModel.ts`): a picture gets Video | Speed, a photo Photo | Duration, a sound Audio | Speed. */
/** The first crop field, once the panel has drawn (best effort: a collapsed group simply keeps focus where it was). */
const focusCrop = () => { setTimeout(() => document.querySelector<HTMLElement>('[data-testid="insp-crop_left"]')?.focus(), 120); };
/** M5 B0-18: the Transform keyframe control (its diamond, then the rows' previous / next key) at the top of the panel, focused. */
const focusKeyframe = () => { setTimeout(() => { const d = document.querySelector<HTMLElement>('[data-testid="insp-key-transform"]'); d?.closest(".insp-sec")?.scrollIntoView({ block: "start" }); d?.focus({ preventScroll: true }); }, 120); };
function Details({ onCollapse }: { onCollapse?: () => void }) {
  const { t, dir } = useI18n();
  const project = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const picked = useMemo(() => pickedClips(project, selection), [project, selection]);
  const gap = usePickedGap(); // M2.1-UX-13: a selected gap is named in Details
  const kind = detailsKind(picked);
  // A picture with its own sound also gets Audio (volume and fades land on its linked sound, r16 lane D).
  const withSound = kind === "video" && soundTarget(project, selection)?.picture != null;
  const tabs: readonly DetailTab[] = withSound ? ["video", "audio", "speed"] : tabsOf(kind);
  const first = useRef(takeDetailsRequest()); // a Speed or Crop request that opened this panel
  const [picks, setPicks] = useState<{ kind: string; tab: DetailTab | null }>({ kind, tab: first.current?.tab ?? null });
  // The default tab is picked per kind: a new kind of selection opens on its own first tab, never on the one the last selection left behind.
  if (picks.kind !== kind) setPicks({ kind, tab: null });
  const setTab = (tab: DetailTab) => setPicks({ kind, tab });
  // The toolbar's Speed and Crop (and the phone strip's) ask for a tab; the shell has already opened this panel.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<DetailsRequest>).detail;
      setTab(d.tab);
      takeDetailsRequest();
      if (d.focus === "crop") focusCrop();
      if (d.focus === "keyframe") focusKeyframe();
    };
    window.addEventListener(DETAILS_EVENT, on);
    return () => window.removeEventListener(DETAILS_EVENT, on);
  });
  useEffect(() => { if (first.current?.focus === "crop") focusCrop(); if (first.current?.focus === "keyframe") focusKeyframe(); first.current = null; }, []);
  const cropping = useCropMode(); // M5 B0-26: the phone's Crop shows the short Crop panel while the crop tool is on
  const cropClip = cropping ? selectedVideoClip(project, selection) : null;
  const wanted = picks.kind === kind ? picks.tab : null;
  const tab: DetailTab = wanted && tabs.includes(wanted) ? wanted : withSound ? "video" : tabFor(kind, wanted);
  const roving = useRovingTabindex(tabs.length, { rtl: dir === "rtl", onMove: (i) => setTab(tabs[i]!) });
  const body = useScrollCue<HTMLDivElement>();
  return (
    <>
      <header className="panel-head"><h2>{t("details.title")}</h2>{onCollapse && <CollapseButton panel={t("details.title")} onClick={onCollapse} />}</header>
      {/* One tab is no choice: a plain heading above is enough, the tab bar appears with the second tab (a clip is selected). */}
      {tabs.length > 1 && (
        <div className="segmented" role="tablist" aria-label={t("details.tabs")}>
          {tabs.map((id, i) => (
            <button key={id} role="tab" aria-selected={tab === id} {...roving.itemProps(i)} onClick={() => setTab(id)} data-testid={`details-tab-${id}`}>{t(tabLabelKey(kind, id))}</button>
          ))}
        </div>
      )}
      <div className="panel-body insp-body" ref={body}>
        {picked.length === 0 && gap ? <GapSection gap={gap} /> : tab === "text" ? <TextSection /> : tab === "speed" ? <SpeedSection /> : tab === "duration" ? <DurationSection /> : tab === "audio" && withSound ? <AudioSection /> : cropClip && cropClip.id === cropping && tab === "video" ? <CropPanel clip={cropClip} /> : <Inspector />}
      </div>
      <div className="insp-fade" aria-hidden="true" />
    </>
  );
}

/** The "..." menu: small, out of the way. Holds About / Diagnostics, and on small phones (`compact`) the theme toggle and engine status that
 *  no longer fit the top bar next to the project name and Export. */
function AppMenu({ compact, theme, save, project }: { compact: boolean; theme: { name: string; pref: ThemePref; onPick(p: ThemePref): void }; save: { state: string; text: string }; project: { onSaveNow(): void; onProjects(): void; onNew(): void; onOpen(): void; onSave(): void; onPrivacy(): void; onAbout(): void; onCollect(): void; onVersions(): void; onShortcuts(): void; onPalette(): void; onHelp(): void } }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false); // phone: the theme choices (and the accent swatches) show only while the one "Theme: Dark" row is open
  useEffect(() => { if (!open) setThemeOpen(false); }, [open]);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useBackClose(open, () => setOpen(false)); // r16 PHONE-2: Back closes the menu instead of leaving the app
  // A row that opens a dialog: focus goes to the menu button first, so the dialog returns focus there when it closes (the row itself is gone by then).
  const opening = (run: () => void) => () => { trigger.current?.focus({ preventScroll: true }); setOpen(false); run(); };
  // Desktop app: where projects are saved. The open project stays where it is; the new folder is used from the next start.
  const chooseFolder = async () => {
    try {
      const dir = await getDesktop()?.chooseProjectsFolder();
      if (dir) announce(t("menu.projectsFolder.set", { path: dir }), "polite");
    } catch {
      announce(t("menu.projectsFolder.failed"), "assertive");
    }
  };
  useEffect(() => {
    if (!open) return;
    const rows = () => [...(ref.current?.querySelectorAll<HTMLElement>(".menu-pop button, .menu-pop a[href]") ?? [])];
    rows()[0]?.focus({ preventScroll: true }); // keyboard users land on the first item, not on the button they came from
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); trigger.current?.focus({ preventScroll: true }); return; }
      if (e.key === "Tab" && ref.current?.contains(document.activeElement)) { e.preventDefault(); setOpen(false); trigger.current?.focus({ preventScroll: true }); return; } // Tab leaves the menu (like Esc), it does not walk into the page behind the popover
      const list = rows();
      const at = list.indexOf(document.activeElement as HTMLElement);
      const go = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
      if (go === null || list.length === 0 || !ref.current?.contains(document.activeElement)) return;
      e.preventDefault();
      list[(go + list.length) % list.length]!.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button ref={trigger} className="icon-btn" data-testid="menu-open" aria-label={t("menu.open")} title={t("menu.open")} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="more" size={20} /></button>
      {open && (
        <div className="menu-pop" role="menu" data-compact={compact || undefined}>
          {compact && (
            <>
              {/* Phone (UX r15 D8): a short menu. "Saved on this device" is the only status (no engine words); the theme is ONE row that opens its choices; the rest is a two-column grid of 44 px rows. */}
              <div className="menu-row menu-status menu-full save-row" role="presentation" data-testid="save-state-menu" data-state={save.state}><span className="dot" aria-hidden="true" data-state={save.state} /><span>{save.text}</span></div>
              <button className="menu-row" role="menuitem" aria-expanded={themeOpen} data-testid="menu-theme" onClick={() => setThemeOpen((o) => !o)}><Icon name={themeIcon(theme.pref)} size={16} className="menu-ic" /><span className="menu-grow">{t("theme.row", { theme: t(`theme.${theme.pref}`) })}</span><Icon name="chevronRight" size={16} className="menu-chev" /></button>
              <LanguageItem onDone={() => setOpen(false)} />
              {themeOpen && (
                <>
                  {THEME_PREFS.map((p) => (
                    <button key={p} className="menu-row menu-sub" role="menuitemradio" aria-checked={p === theme.pref} data-testid={`theme-${p}`} onClick={() => theme.onPick(p)}><span className="menu-check" aria-hidden="true">{p === theme.pref && <Icon name="check" size={16} />}</span><span>{t(`theme.${p}`)}</span></button>
                  ))}
                  <div className="menu-full"><AccentPicker /></div>
                </>
              )}
              <ScrubPrepItem />
              <FullQualityItem whenUsed />
            </>
          )}
          <button className="menu-row" role="menuitem" data-testid="menu-palette" onClick={opening(project.onPalette)}><Icon name="search" size={16} className="menu-ic" /><span>{t("palette.open")}</span>{!compact && <kbd className="menu-hint">{paletteKey()}</kbd>}</button>
          {!compact && <div className="menu-group" role="presentation">{t("menu.group.project")}</div>}
          <button className="menu-row" role="menuitem" data-testid="menu-projects" onClick={opening(project.onProjects)}><Icon name="archive" size={16} className="menu-ic" /><span>{t("menu.projects")}</span></button>
          <button className="menu-row" role="menuitem" data-testid="menu-new" onClick={opening(project.onNew)}><Icon name="plus" size={16} className="menu-ic" /><span>{t("menu.new")}</span></button>
          <button className="menu-row" role="menuitem" data-testid="menu-open" onClick={opening(project.onOpen)}><Icon name="upload" size={16} className="menu-ic" /><span>{t("menu.openProject")}</span></button>
          <button className="menu-row" role="menuitem" data-testid="menu-save-now" onClick={opening(project.onSaveNow)}><Icon name="check" size={16} className="menu-ic" /><span>{t("menu.save")}</span>{!compact && <kbd className="menu-hint">{chordLabel("Mod+S")}</kbd>}</button>
          <button className="menu-row" role="menuitem" data-testid="menu-save" onClick={opening(project.onSave)}><Icon name="download" size={16} className="menu-ic" /><span>{t("menu.saveProject")}</span></button>
          {/* M2-052: not on touch phones (no folder a page may write into), which also keeps the phone menu short. */}
          {!(compact && matchMedia("(pointer: coarse)").matches) && <button className="menu-row" role="menuitem" data-testid="menu-collect" onClick={opening(project.onCollect)}><Icon name="archive" size={16} className="menu-ic" /><span>{t("collect.menu")}</span></button>}
          {getDesktop() && <button className="menu-row" role="menuitem" data-testid="menu-projects-folder" onClick={() => { setOpen(false); void chooseFolder(); }}><Icon name="archive" size={16} className="menu-ic" /><span>{t("menu.projectsFolder")}</span></button>}
          <button className="menu-row" role="menuitem" data-testid="menu-versions" onClick={opening(project.onVersions)}><Icon name="history" size={16} className="menu-ic" /><span>{t("menu.versions")}</span></button>
          {/* r15 (customer: "the menu is too long and cluttered, especially View"): the accent swatches live beside the theme (the theme popover, or the
              phone theme rows above), so View keeps one switch with a one-line hint. */}
          {!compact && <><div className="menu-group" role="presentation">{t("menu.group.view")}</div><ScrubPrepItem /><FullQualityItem /><LanguageItem onDone={() => setOpen(false)} /></>}
          {!compact && <div className="menu-group" role="presentation">{t("menu.group.help")}</div>}
          <button className="menu-row" role="menuitem" data-testid="menu-help" onClick={opening(project.onHelp)}><Icon name="info" size={16} className="menu-ic" /><span>{t("menu.help")}</span>{!compact && <kbd className="menu-hint">?</kbd>}</button>
          {!(compact && matchMedia("(pointer: coarse)").matches) && <button className="menu-row" role="menuitem" data-testid="menu-shortcuts" onClick={opening(project.onShortcuts)}><Icon name="keyboard" size={16} className="menu-ic" /><span>{t("menu.shortcuts")}</span></button>} {/* a touch phone: Help > Keyboard > Change keys… (T3-07; the menu fits 60% of a 640 px screen) */}
          <button className="menu-row" role="menuitem" data-testid="menu-privacy" onClick={opening(project.onPrivacy)}><Icon name="shield" size={16} className="menu-ic" /><span>{t("menu.privacy")}</span></button>
          {/* The phone menu must fit 60% of a 640 px screen (ux-r15-d): there, AI models is reached from Privacy (and from the feature that needs one). */}
          {!compact && <button className="menu-row" role="menuitem" data-testid="menu-models" onClick={opening(() => openModels())}><Icon name="sparkle" size={16} className="menu-ic" /><span>{t("menu.models")}</span></button>}
          <InstallItem desktopApp={!!getDesktop()} onDone={() => setOpen(false)} />
          <button className="menu-row" role="menuitem" data-testid="menu-about" onClick={opening(project.onAbout)}><Icon name="film" size={16} className="menu-ic" /><span>{t("menu.about")}</span></button>
          {/* The phone menu fits 60% of a 640 px screen (ux-r15-d): there, the device check is a button in About. */}
          {!compact && <a role="menuitem" href="/diagnostics"><Icon name="activity" size={16} className="menu-ic" /><span>{t("menu.diagnostics")}</span></a>}
        </div>
      )}
    </div>
  );
}

/** The app owns one project store; every panel below reads it. */
export function App() {
  const [store] = useState(() => new ProjectStore());
  useEffect(() => installKeepFocus(), []); // a button that turns itself off (Delete, Redo, Reset) hands keyboard focus on instead of dropping it to the page
  // Test hook (`?e2e`): the store the panels read, so a test can edit through the same path the UI does (`window.__overcutStore.apply(ops)`).
  useEffect(() => { if (new URLSearchParams(location.search).has("e2e")) (window as unknown as { __overcutStore: ProjectStore }).__overcutStore = store; }, [store]);
  return <ProjectStoreProvider store={store}><Editor store={store} /></ProjectStoreProvider>;
}

function Editor({ store }: { store: ProjectStore }) {
  const { t, locale } = useI18n();
  const [themePref, setThemePref] = useState<ThemePref>(loadPref);
  const [engine, setEngine] = useState<EngineState>({ status: "loading" });
  const [core, setCore] = useState<Engine | null>(null);
  const [openId, setOpenId] = useState<string | null>(null); // the project being edited; null while the projects list shows (or is still loading)
  const [list, setList] = useState<ProjectEntry[] | null>(null); // null until the list is read
  const [lastId, setLastId] = useState<string | null>(null);
  const [homeBusy, setHomeBusy] = useState(false);
  // CapCut import (ADR 0024): the picking dialog on Projects, then the report over the imported project.
  const [capcut, setCapcut] = useState<{ busy: boolean; error: string | null } | null>(null);
  const [capcutReport, setCapcutReport] = useState<CapcutReport | null>(null);
  const persistence = usePersistence(core, openId);
  // M5 lane AM: open in another tab: nothing can be changed here until it opens (the note says why), so no edit goes into a project that is not saved.
  useEffect(() => store.setReadOnly(persistence.locked), [store, persistence.locked]);
  /** A touch tablet reserves the timeline's notice row (M2.1-UX-38, styles.css). Read per render: a pointer change re-renders through the profile. */
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const copiesRunning = useUnfinishedCopies().length > 0; // a media copy being saved: the save pill says "Saving…" (M2.1-UX-38)
  const [tool, setTool] = useState("media");
  const [sheet, setSheet] = useState(false); // phone only: tool panel open above the bottom bar
  const [detent, setDetent] = useState<Detent>("half"); // phone only: how tall that sheet is (small / half / full)
  const [libCollapsed, setLibCollapsed] = useCollapsed("library");
  const [inspCollapsed, setInspCollapsed] = useCollapsed("inspector");
  /** M4 drawer rethink: while Effects is open on a laptop its panel is wider and Details (the same clip) folds to its strip, so the picture does not
   * shrink; the strip's button brings Details back until another tool is picked. Not saved (useCollapsed keeps the person's own choice). */
  const [fxDetails, setFxDetails] = useState(false);
  const workspaceRef = useRef<HTMLElement>(null);
  const [name, setName] = useState<string | null>(null); // null = the localized default name
  const [dialog, setDialog] = useState<null | "canvas" | "privacy" | "collect" | "versions" | "shortcuts" | "help" | "helpKeys" | "about" | { title: string; body: string; confirm: string; danger: boolean; run(): Promise<void> }>(null);
  useEffect(() => { const open = (): void => setDialog("canvas"); window.addEventListener(CANVAS_EVENT, open); return () => window.removeEventListener(CANVAS_EVENT, open); }, []); // the Details panel's Canvas / Background rows (r15)
  const [offlineHidden, setOfflineHidden] = useState(false); // the "files are missing" note was dismissed for this project (it is shown whenever media is not on this device)
  const [playing, setPlaying] = useState(false);
  useEffect(() => { tileGate.paused = playing; }, [playing]); // M5A-20: effect and look tiles wait while the picture plays
  const [palette, setPalette] = useState(false); // the command palette (Ctrl/Cmd+K, the top-bar button, the app menu)
  useEffect(() => { const open = () => setPalette(true); window.addEventListener(PALETTE_EVENT, open); return () => window.removeEventListener(PALETTE_EVENT, open); }, []);
  // M2.1-UX-30: the app's toasts go through the one notice queue (layout/notices.ts), with the canvas offer, "Trim to the video" and the export note.
  const toast = useSyncExternalStore(notices.subscribe, () => notices.get()?.text ?? null, () => null);
  const setToast = useCallback((m: string | null) => { if (m) postNotice({ key: "app", text: m, ms: toastDuration(m) }); else dropNotice("app"); }, []); // 3 s; longer text a little longer, never more than 5 s
  const showToast = useCallback((m: string, act: { label: string; run(): void }) => postNotice({ key: "app", text: m, ms: ACTION_TOAST_MS, action: act }), []); // an action ("Add to timeline"): 5 s (r16 FIRST-8)
  const [overlayAt, setOverlayAt] = useState<number | null>(null); // the overlay picker is open: the tick where the chosen media goes
  const [refusals, setRefusals] = useState<string[]>([]); // phone: files refused in an import, kept on screen until dismissed (the Media sheet closes after a successful one)
  // F3: the theme is picked from a small menu (System, Dark, Light, High contrast), not cycled.
  const pickTheme = (next: ThemePref) => {
    savePref(next);
    setThemePref(next);
    const theme = applyTheme(next);
    announce(t("theme.changed", { theme: t(`theme.${next === "system" ? "system" : theme}`) }));
  };
  useEffect(() => watchSystem(() => loadPref(), () => undefined), []);
  const editorRef = useRef<HTMLDivElement>(null);
  const { profile, compact } = useShellProfile(editorRef); // compact: small phone, theme toggle and engine status live in the "..." menu
  const wide = profile === "desktop" || profile === "ultrawide"; // details panel gets its own column
  const roomy = profile === "tablet" || wide; // tablet and up: the tool panel is always docked open (phones: a sheet)
  const roomyRef = useRef(roomy);
  roomyRef.current = roomy;
  const toolRef = useRef(tool);
  toolRef.current = tool;

  useEffect(() => {
    let alive = true;
    // After the shell has painted (not inside the first frame's work): the engine's download and compile start on the next task.
    let timer = 0;
    const raf = requestAnimationFrame(() => { timer = window.setTimeout(start, 0); });
    function start() {
    createEngine()
      .then(async (e) => ({ info: await e.info(), backend: e.backend, engine: e }))
      .then(({ engine: e, ...r }) => alive && (reportAppInfo({ version: r.info.version, backend: r.backend }), usageReady(r.info.version, r.backend, performance.now(), currentShell().kind), reportCapsSource(() => e.capabilities()), setDesktop(e.desktop), setNativeMedia(e.desktop ? e.media : undefined), setEngine({ status: "ready", engine: e, ...r }), setCore(e), provideEffectsEngine(e)))
      .catch((e: unknown) => alive && (setEngine({ status: "error", message: e instanceof Error ? e.message : String(e) }), reportFatal("engine-start", e)));
    }
    return () => { alive = false; cancelAnimationFrame(raf); window.clearTimeout(timer); };
  }, []);

  const soon = useCallback((m: string) => setToast(m), []);
  // M2.1-UX-5: notices (the toast, saved-work notes) sit on the timeline's toolbar and ruler rows: under the transport, above the first lane, never
  // on the picture. The timeline's box is measured into CSS variables (--toast-top, --toast-x, --toast-max) whenever it moves, because its size
  // is the user's to change. A phone sheet that covers the timeline: the notice rides just above the sheet instead.
  const hasProject = openId !== null;
  useEffect(() => {
    const root = document.documentElement.style;
    const clear = () => { for (const v of ["--toast-top", "--toast-bottom", "--toast-x", "--toast-max"]) root.removeProperty(v); };
    if (!hasProject) { clear(); return; }
    const place = () => {
      const sheetTop = document.querySelector<HTMLElement>('.workspace:not([data-sheet]) .library[data-open="true"][data-detent]')?.offsetTop; // offsetTop: the sheet's place without its slide-in transform
      if (sheetTop && sheetTop > 0) {
        clear();
        root.setProperty("--toast-bottom", `${Math.round(window.innerHeight - sheetTop + 8)}px`);
        return;
      }
      const tl = document.querySelector<HTMLElement>(".workspace .timeline")?.getBoundingClientRect();
      if (!tl || tl.height <= 0 || tl.width <= 0) return clear();
      root.setProperty("--toast-top", `${Math.round(tl.top + 4)}px`);
      root.setProperty("--toast-bottom", "auto");
      root.setProperty("--toast-x", `${Math.round(tl.left + tl.width / 2)}px`);
      root.setProperty("--toast-max", `${Math.round(Math.max(200, tl.width - 16))}px`);
    };
    place();
    if (typeof ResizeObserver === "undefined") return clear;
    const ro = new ResizeObserver(place);
    const ws = workspaceRef.current;
    if (ws) ro.observe(ws);
    const tl = ws?.querySelector<HTMLElement>(".timeline");
    if (tl) ro.observe(tl);
    // The open phone sheet settles after the toast appears (it opens, then moves to its peek: 391 to 486 px at 390x844), so its size and the end of
    // its height transition re-place the notice; measured once it ended up over the ruler and the first lane (ux-r15-b, main red since #318).
    const lib = ws?.querySelector<HTMLElement>(".library");
    if (lib) { ro.observe(lib); lib.addEventListener("transitionend", place); }
    addEventListener("resize", place);
    return () => { ro.disconnect(); lib?.removeEventListener("transitionend", place); removeEventListener("resize", place); clear(); };
  }, [hasProject, toast, sheet]);
  // A refused file stays long enough to read (two short lines), then leaves by itself; it can be dismissed sooner.
  useEffect(() => {
    if (refusals.length === 0) return;
    const id = window.setTimeout(() => setRefusals([]), 9000);
    return () => window.clearTimeout(id);
  }, [refusals]);

  // ---- the shared project: fed by the persistence session's editing surface (autosaving), or the bare engine when storage is unavailable ----
  const editing = persistence.session?.editing ?? (persistence.problem && core ? core.editing : null);
  // A recovered session already has undo history (the replayed edits); "undo recovery" (epoch > 0) starts a fresh one.
  const replayed = useRef(0);
  replayed.current = persistence.recovered?.replayed ?? 0;
  const restored = useRef<{ canUndo: boolean; canRedo: boolean; undoSteps?: number; redoSteps?: number }>({ canUndo: false, canRedo: false }); // what the replayed log left in the history (BL-7)
  restored.current = { canUndo: persistence.recovered?.canUndo ?? false, canRedo: persistence.recovered?.canRedo ?? false, undoSteps: persistence.recovered?.undoSteps, redoSteps: persistence.recovered?.redoSteps };
  // Help (M3 T3-07): its key (`app.help`, "?" by default, remappable) anywhere in the editor except while typing in a field, and the palette's row.
  // The timeline's global key handler also resolves the key (and marks it handled), so `defaultPrevented` is not checked here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const hit = resolveKey(e, "global", currentKeymap())?.command;
      if (hit?.c !== "help" || e.repeat) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      setDialog((d) => d ?? (hit.tab === "keys" ? "helpKeys" : "help"));
    };
    const onCommand = (e: Event) => { const c = (e as CustomEvent<Command>).detail; if (c?.c === "help") setDialog((d) => d ?? (c.tab === "keys" ? "helpKeys" : "help")); };
    window.addEventListener("keydown", onKey);
    window.addEventListener(COMMAND_EVENT, onCommand);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(COMMAND_EVENT, onCommand); };
  }, []);
  useEffect(() => { store.setLabelStorage(localLabelStorage()); void store.attach(editing, persistence.epoch === 0 && replayed.current > 0 ? restored.current : {}); }, [store, editing, persistence.epoch]); // epoch: undo recovery replaced the project
  const project = useProjectStore((s) => s.project);

  // ---- media import (M1-032) ----
  /** EP-18: set while a file picked from the overlay picker (or added after a wrong relink pick) is importing; the import's result puts it where it was asked for. */
  const overlayLand = useRef<((ids: string[]) => void) | null>(null);
  /** A file picked to bring back a missing one that is a different file: the dialog that says so (Android audit 2026-12-31). */
  const [wrongPick, setWrongPick] = useState<{ id: string; source: Source } | null>(null);
  const addMediaRef = useRef<(id: string, overlay: boolean, tick: number) => void>(() => undefined);
  const blankSelect = useRef<string | null>(null);
  const media = useMediaBin(core, editing, !!persistence.session, t("app.untitled"), {
    notMedia: (n) => t("media.err.notMedia", { name: n }),
    unsupported: (n, ext, detail) => t("media.err.unsupported", { name: n, ext: ext || "?", detail }),
    failed: (n, ext) => t("media.err.failed", { name: n, ext: ext || "?" }),
    damaged: (n) => t("media.err.damaged", { name: n }),
    refusal: (e) => refusalText(e.refusal, t), // M2.1 R-06: the codec in plain words and the next step (media/formats.ts)
    // A copy with no room (M5 lane AM) has its own notice: the "imported" toast that follows must not replace it before it is read.
    note: (n) => { const m = t(n.key, n.values); announce(m); if (n.key === "keep.noRoom") postNotice({ key: "keep-no-room", text: m, ms: 8_000, testid: "keep-no-room" }); else setToast(m); },
    imported: (count) => t("media.imported", { count }),
    importLabel: (name) => t("media.importLabel", { name }),
    announce,
    refused: (m) => setRefusals((all) => (all.includes(m) ? all : [...all, m])),
    // One import rule: the file is in the bin; on an empty timeline (or a drop onto it) it is on the timeline too, else the person is told and can add it in one tap.
    result: ({ ids, placed, binOnly }) => {
      // EP-18: a file chosen in the overlay picker goes on as the overlay (not "added to the bin, tap to add").
      const land = overlayLand.current;
      if (land) { overlayLand.current = null; land(ids); return; }
      // On a phone the Media sheet makes way for the timeline once the clip is on it; a sheet opened meanwhile (Captions tapped during the import) stays (C3-3).
      // M5 lane N (M5A-14): the Audio sheet too, after Add music, so the new music track shows under the picture (it hid behind the sheet).
      if (binOnly.length === 0) { if (placed && !roomyRef.current && (toolRef.current === "media" || toolRef.current === "audio")) setSheet(false); return; }
      // Sound-only files went on the timeline (UX r16); the videos that did not are only in the bin: say so, one tap adds them (in order, each after the last picture).
      showToast(t("media.addedToBin", { count: binOnly.length }), { label: t("media.addShort"), run: () => { void (async () => { for (const id of binOnly) await mediaRef.current?.addToTimeline(id); })(); setToast(null); } });
    },
  });
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // `.srt` / `.vtt` files become a subtitle track (M3 T1-05); everything else goes to the media bin.
  const importSources = media.importSources;
  const importFiles = useCallback(async (sources: Source[], opts?: Parameters<typeof importSources>[1]): Promise<void> => {
    const { subs, rest } = splitSubtitles(sources);
    if (subs.length > 0 && core) {
      await importSubtitleFiles(core, store, subs.map((x) => x.file), {
        trackName: (n) => t("subtitles.track", { n: String(n) }),
        label: (name) => t("subtitles.importLabel", { name }),
        imported: (count, name) => t("subtitles.imported", { count, name }),
        adjusted: (count) => t("subtitles.adjusted", { count }),
        failed: (name, why) => t("subtitles.err.read", { name, why }),
        // Phone: the refusals list (kept until read); wider screens have no such list, so a toast says it.
        // W2A-2: the wide-screen toast stays 15 s (long enough to compare "expected" with "found") and has a Dismiss button.
        refused: (m) => { if (roomyRef.current) postNotice({ key: "subtitles-refused", text: m, ms: 15_000, testid: "subtitles-refused", action: { label: t("subtitles.err.dismiss"), run: () => undefined, testid: "subtitles-refused-dismiss" } }); else setRefusals((all) => (all.includes(m) ? all : [...all, m])); },
        done: (m, first) => { announce(m); setToast(m); if (first) { store.setSelection(new Set([first])); requestDetails({ tab: "text" }); } },
      });
    }
    if (rest.length > 0) await importSources(rest, opts);
  }, [core, store, t, importSources, setToast]);
  // Voice-over (M3 T2-05): the recorder lands a take through the same import (kept like any imported file), at the playhead where recording began.
  const playingRef = useRef(false);
  playingRef.current = playing;
  useEffect(() => {
    setRecordHost({
      playheadTicks: () => {
        const st = store.getState();
        const r = st.project?.sequences[0]?.frame_rate ?? { num: 30, den: 1 };
        return Math.round((st.playhead * TICKS * r.den) / r.num);
      },
      isPlaying: () => playingRef.current,
      togglePlay: () => window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: { c: "play" } })),
      mediaNames: () => store.getState().project?.media.map((m) => m.name) ?? [],
      land: (file, at) => importSources([{ file }], { at }),
      projectId: () => openIdRef.current,
    });
    return () => setRecordHost(null);
  }, [store, importSources]);
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  // M5 lane AM: a voice-over cut short (a crash, a killed tab, a flat battery) was written to the device as it recorded; it lands now, as the take
  // would have, and the person is told (`record/pending.ts`).
  const projectOpen = project !== null && persistence.ready;
  const openAt = useRef(0);
  useEffect(() => { if (projectOpen && openAt.current) { usageWait("open", performance.now() - openAt.current); openAt.current = 0; } }, [projectOpen]);
  useEffect(() => {
    if (!projectOpen || !openId || recorder.get().phase !== "idle") return;
    let alive = true;
    const names = () => store.getState().project?.media.map((m) => m.name) ?? [];
    // Closing the tab mid-take ends the take on the way out (hidden page), and that landing may have been saved before the page went: then a voice-over
    // clip already starts at the same place with about the same length, and the leftover is only forgotten, not added twice.
    const already = (take: { at: number; seconds: number }) => {
      const p = store.getState().project;
      const voice = new Set(p?.media.filter((m) => /^Voice-over \d+\.wav$/.test(m.name)).map((m) => m.id));
      return !!p?.sequences[0]?.tracks.some((tr) => tr.clips.some((c) => voice.has(c.media) && c.start === take.at && Math.abs(c.duration / TICKS - take.seconds) < 1));
    };
    void recoverTakes(openId, () => takeName(names()), async (take) => {
      if (!alive) throw new Error("left");
      if (already(take)) return false;
      await importSources([{ file: take.file }], { at: take.at });
      return true;
    }).then((list) => {
      if (!alive || list.length === 0) return;
      const text = list.length === 1 ? t("record.recovered.one", { time: formatElapsed(list[0]!.seconds * 1000) }) : t("record.recovered.many", { count: list.length });
      announce(text);
      postNotice({ key: "voice-recovered", text, ms: 12_000, testid: "record-recovered" });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [projectOpen, openId, store, importSources, t]);
  // Phone: the Media sheet covers the timeline, so it closes when an import landed on the timeline (the person sees the result); an import that only reached the bin keeps the sheet and says so (toast).
  useEffect(() => setPictureSizes(media.items), [media.items]); // the corner buttons place a picture by its own shape (audit 3, G1)
  const readyCount = media.items.filter((i) => i.status === "ready").length;
  /** "Add media at playhead" / "Add as overlay on a new track": the selected clip's media, else the newest card in the bin (T-01). */
  /** The overlay just added is the thing to size next: select it (picture and its linked sound), so its on-canvas handles and Details show at once. */
  const selectOverlay = useCallback((trackId: string) => {
    const project = store.getState().project;
    const all = project?.sequences[0]?.tracks.flatMap((tr) => tr.clips) ?? [];
    const mine = all.filter((c) => project?.sequences[0]?.tracks.find((tr) => tr.id === trackId)?.clips.some((x) => x.id === c.id));
    if (mine.length === 0) return;
    const links = new Set(mine.map((c) => c.link).filter(Boolean));
    store.setSelection(new Set(all.filter((c) => mine.includes(c) || (c.link && links.has(c.link))).map((c) => c.id)));
  }, [store]);
  /** One media item onto the timeline: on its track, or (`overlay`, not for sound) on a new video track on top. The Media card's overlay button and the timeline's command share it. */
  const addMediaItem = useCallback((id: string, overlay: boolean, tick: number) => {
    const st = store.getState();
    const done = (ok: boolean) => { if (ok) announce(t("media.added")); };
    const kind = media.items.find((i) => i.id === id)?.kind;
    if (overlay && kind !== "audio" && st.project) { // a new video track on top, then the clip on it (two undo steps: the track, then the clip)
      const track = newId();
      void store.apply(addTrack(buildScene(st.project), "video", track).ops).then(() => media.addToTimeline(id, tick, track)).then((ok) => { done(ok); if (ok) selectOverlay(track); }).catch(() => soon(t("timeline.say.failed")));
    } else void media.addToTimeline(id, tick).then(done);
  }, [store, media, soon, t, selectOverlay]);
  addMediaRef.current = addMediaItem;
  const addMediaAt = useCallback((overlay: boolean, tick: number) => {
    const st = store.getState();
    if (overlay) { // M5F-20: a picture clip selected on the main track is the media to overlay; anything else asks which media (a picker of the bin)
      const own = overlaySource(st.project, st.selection, media.items);
      if (own) addMediaItem(own, true, tick); else setOverlayAt(tick);
      return;
    }
    const id = mediaToAdd(st.project, st.selection, media.items);
    if (!id) { soon(t("timeline.addMedia.none")); return; }
    addMediaItem(id, overlay, tick);
  }, [store, media, soon, t, addMediaItem]);
  /** M5 lane AG: a black blank at the playhead (a ripple insert on the main track), or filling a gap exactly. One undo step with its picture. */
  const addBlankAt = useCallback((tick: number, gap?: { start: number; end: number }, ticks?: number) => {
    let why: BlankWhy | undefined, len = 0;
    const plan = (cur: Project, mediaId: string) => {
      const scene = buildScene(cur);
      const p = gap ? blankFillPlan(scene, gap, mediaId, newId) : blankInsertPlan(scene, tick, ticks ?? BLANK_SECONDS * TICKS_PER_SECOND, mediaId, newId);
      why = p.why;
      const ins = p.ops.find((o) => o.op === "insert_clip");
      len = ins && ins.op === "insert_clip" ? ins.clip.duration : 0;
      if (!p.why && ins && ins.op === "insert_clip") blankSelect.current = ins.clip.id;
      return p.why ? null : p.ops;
    };
    void media.addBlank(plan, t("timeline.label.blank"), blankPicture, BLANK_FILE).then((ok) => {
      if (ok) {
        const m = t(gap ? "timeline.say.blank.filled" : "timeline.say.blank.added", { seconds: Math.round((len / TICKS_PER_SECOND) * 10) / 10 });
        soon(m); announce(m);
        const id = blankSelect.current;
        if (id && !gap) store.setSelection(new Set([id])); // a new blank at the playhead is selected (its ends drag); a filled gap is left as it was
      } else soon(t(why === "locked" ? "timeline.say.blank.locked" : "timeline.say.blank.failed"));
    }).catch(() => soon(t("timeline.say.blank.failed")));
  }, [media, store, soon, t]);
  // M5 lane AG: a blank clip's colour (the Details swatches): the clip shows the blank picture of that colour (made once, then reused), one undo step.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<BlankColourRequest>).detail;
      if (!d) return;
      const plan = (_cur: Project, mediaId: string): Op[] => [{ op: "replace_media", clip: d.clip, media: mediaId, source_in: 0 }];
      void media.addBlank(plan, t("timeline.label.blankColour"), (w, h) => blankPicture(w, h, d.colour), blankFileName(d.colour))
        .then((ok) => { if (ok) announce(t("blank.colour.done", { colour: t(`blank.colour.${d.colour}`) })); else soon(t("timeline.say.blank.failed")); })
        .catch(() => soon(t("timeline.say.blank.failed")));
    };
    window.addEventListener(BLANK_COLOUR_EVENT, on);
    return () => window.removeEventListener(BLANK_COLOUR_EVENT, on);
  }, [media, t, soon]);
  /** Media card: as an overlay at the playhead. */
  const addOverlayOf = useCallback((id: string) => {
    const r = store.getState().project?.sequences[0]?.frame_rate;
    addMediaItem(id, true, r ? Math.round((store.getState().playhead * TICKS_PER_SECOND * r.den) / r.num) : 0);
  }, [store, addMediaItem]);
  // History and Timing dialogs (lazy chunks in the timeline's More menu): fetched while the browser is idle once there is something to edit, so they open at once.
  const hasMedia = readyCount > 0;
  useEffect(() => {
    if (!hasMedia) return;
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    const load = () => { void import("./timeline/EditDialogs").catch(() => undefined); void import("./commands/ShortcutsDialog").catch(() => undefined); };
    if (w.requestIdleCallback) { const h = w.requestIdleCallback(load, { timeout: 5000 }); return () => w.cancelIdleCallback?.(h); }
    const h = window.setTimeout(load, 2500);
    return () => window.clearTimeout(h);
  }, [hasMedia]);
  const [dragging, setDragging] = useState(false);
  const [tlOver, setTlOver] = useState(false);
  // The dashed drop outline must never outlive a drag: the canvas handles the drop itself (and stops it), a drag can end elsewhere or be cancelled (I-06).
  useEffect(() => {
    const clear = () => setTlOver(false);
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear, true);
    return () => { window.removeEventListener("dragend", clear); window.removeEventListener("drop", clear, true); };
  }, []);
  useEffect(() => {
    let depth = 0;
    const over = (e: DragEvent) => { if (dragHasFiles(e.dataTransfer)) e.preventDefault(); };
    const enter = (e: DragEvent) => { if (dragHasFiles(e.dataTransfer)) { depth++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (dragHasFiles(e.dataTransfer) && --depth <= 0) { depth = 0; setDragging(false); } };
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!e.dataTransfer || !dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const onTimeline = e.target instanceof Element && !!e.target.closest(".tl-drop"); // dropped on the timeline: it goes there as well as into the bin
      void fromDataTransfer(e.dataTransfer).then((s) => importFiles(s, { place: onTimeline }));
    };
    const paste = (e: ClipboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]")) return;
      const files = fromFileList(e.clipboardData?.files);
      if (files.length > 0) { e.preventDefault(); void importFiles(files); }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, [importFiles]);
  // Desktop app: files dropped from the OS arrive as paths (never copies); the window shows the same drop hint as in the browser.
  const desktopApi = engine.status === "ready" ? engine.engine.desktop : undefined;
  useEffect(() => {
    if (!desktopApi) return;
    let off: (() => void) | undefined;
    let alive = true;
    void desktopApi.onDrop((files) => void importFiles(fromFileList(files)), setDragging).then((un) => (alive ? (off = un) : un())).catch(() => undefined);
    return () => { alive = false; off?.(); };
  }, [desktopApi, importFiles]);
  const meta = useMemo(() => binMeta(project), [project]);
  const binProps: BinProps = {
    items: media.items,
    meta,
    onTags: (id, tags) => {
      const name = media.items.find((i) => i.id === id)?.name ?? "";
      void store.apply({ op: "set_media_tags", media: id, tags: [...tags] }, undefined, t("media.tags.undoLabel", { name }));
    },
    onImport: (s) => void importFiles(s),
    // Audit 6 (K6: "the + on its card appends to the END of V1, not at the playhead at 2:00"): a card's + goes in at the playhead, at the nearest cut
    // on the main track (the same place a drop there takes, round 4), like CapCut's add; at the end only when the playhead is past the last clip.
    onAdd: (id) => {
      const r = store.getState().project?.sequences[0]?.frame_rate;
      const tick = r ? Math.round((store.getState().playhead * TICKS_PER_SECOND * r.den) / r.num) : 0;
      const before = new Set(store.getState().project?.sequences[0]?.tracks.flatMap((tr) => tr.clips.map((c) => c.id)) ?? []);
      void media.addToTimeline(id, tick, undefined, true).then((ok) => {
        if (!ok) return;
        announce(t("media.added"));
        // The playhead goes to the end of what was added, so three taps on "+" still play in the order tapped (DESK-1: they butt together).
        const added = store.getState().project?.sequences[0]?.tracks.flatMap((tr) => tr.clips).find((c) => c.media === id && !before.has(c.id));
        if (added && r) store.setPlayhead(Math.round(((added.start + added.duration) * r.num) / (TICKS_PER_SECOND * r.den)));
      });
    },
    onAddOverlay: (id) => addOverlayOf(id),
    onRemove: media.remove,
    onPreview: media.fileOf,
    onDelete: (id) => {
      const name = media.items.find((i) => i.id === id)?.name ?? "";
      void store.apply({ op: "remove_media", media: id }, undefined, t("media.remove.undoLabel", { name })).then(() => announce(t("media.removed", { name }), "polite"), () => setToast(t("media.remove.used")));
    },
    onRelinkAll: () => void locate(),
    onAllow: () => void allow(),
    onRelink: (id) => void media.relinkWhy(id).then(async (first) => {
      if (first === "found") { usageMedia("relink-found"); return; }
      const picked = await pickOne(); // no stored permission: choose the file again
      if (!picked) { usageMedia("relink-cancelled"); return; } // cancelled: nothing went wrong, nothing to say
      const why = await media.relinkWhy(id, picked).catch(() => "no-file" as const);
      usageMedia(why === "found" ? "relink-found" : why === "wrong-file" ? "relink-wrong-file" : "relink-failed");
      const name = store.getState().project?.media.find((m) => m.id === id)?.name ?? "";
      if (why === "found") setToast(t("media.relinked", { name }));
      else if (why === "wrong-file") setWrongPick({ id, source: picked });
      else setToast(t("media.relinkFailed"));
    }).catch(() => { usageMedia("relink-failed"); setToast(t("media.relinkFailed")); }),
  };
  const seq = sequenceView(project);

  // ---- project lifecycle (PM-01, PM-07): canvas, new, open, save ----
  // "Unsaved" = changed since this project was loaded, opened, created or saved to a file in this window (autosave keeps the working copy either way).
  const clean = useRef<string | null>(null);
  useEffect(() => { if (project && clean.current === null) clean.current = JSON.stringify(project); }, [project]);
  const dirty = () => { const p = store.getState().project; return !!p && JSON.stringify(p) !== clean.current; };
  const markClean = () => { const p = store.getState().project; clean.current = p ? JSON.stringify(p) : null; };
  // A failure stays on screen until it is dismissed (a toast that leaves in 4 s is gone before the person has read why); successes keep the short toast.
  const [failure, setFailure] = useState<string | null>(null);
  const [failureDetails, setFailureDetails] = useState<string | null>(null); // the parser's own text, behind "Show details"
  const fail = (key: string, e: unknown) => {
    const raw = errorText(e);
    if (key !== "project.open.failed") { setFailureDetails(null); return setFailure(t(key, { why: raw })); }
    const newer = t("project.open.newer");
    setFailure(openFailureKind(raw, newer) === "newer" ? newer : t("project.open.failed.damaged"));
    setFailureDetails(raw === newer ? null : raw);
  };
  /** Swap the open project for `bytes` (a `.overcut` file): the autosaving session when there is one, else the bare engine. */
  const replaceWith = async (bytes: Uint8Array, before?: SnapshotKind): Promise<Project> => {
    let next: Project;
    // The project that is about to go is kept as a version first (PM-06); a snapshot that cannot be written must not block the user.
    if (before && persistence.session) { const s = persistence.session; await s.exportBytes().then((b) => s.snapshots.add(before, "", b)).catch(() => undefined); }
    if (persistence.session) next = await persistence.session.replaceProject(bytes);
    else {
      const opened = await core!.openProject(bytes);
      if (opened.readOnly) throw new Error(t("project.open.newer"));
      await core!.editing.open(opened.project);
      next = opened.project;
    }
    await store.reload();
    store.setPlayhead(0);
    markClean();
    return next;
  };
  const confirmThen = (what: "new" | "open", name: string, run: () => Promise<void>) => {
    if (!dirty()) return void run();
    setDialog({ title: t(`project.${what}.title`), body: t(confirmBodyKey(what, !!persistence.session), { name }), confirm: t(`project.${what}.confirm`), danger: what === "new", run });
  };
  const onNew = () => {
    if (!core) return;
    confirmThen("new", "", async () => {
      try {
        await replaceWith(await core.saveProject(newProject(t("app.untitled"))), "before-new");
        setName(null);
        setOfflineHidden(false);
        announce(t("project.new.done"));
        setToast(t("project.new.done"));
      } catch (e) { fail("project.open.failed", e); }
    });
  };
  /** Open a project file's bytes (from the picker, "Open with" or a launch): a changed project asks first. */
  const openFromFile = async (file: { name: string; bytes: Uint8Array }) => {
    if (!core) return;
    try {
      let opened;
      try { opened = await core.openProject(file.bytes); } catch (e) { return fail("project.open.failed", e); }
      if (opened.readOnly) return setToast(t("project.open.newer"));
      const label = nameOfFile(file.name) || opened.project.name;
      confirmThen("open", label, async () => {
        try {
          await replaceWith(file.bytes, "before-open");
          setName(label);
          setOfflineHidden(false);
          announce(t("project.open.done", { name: label }));
          setToast(t("project.open.done", { name: label }));
        } catch (e) { fail("project.open.failed", e); }
      });
    } catch (e) { fail("project.open.failed", e); }
  };
  const onOpen = async () => {
    if (!core) return;
    try {
      const file = await pickProjectFile();
      if (file) await openFromFile(file);
    } catch (e) { fail("project.open.failed", e); }
  };
  // "Open with", the share sheet and desktop launch files (PM-02): same doors as the picker.
  useIncoming({
    ready: !!core && !!persistence.session,
    desktop: desktopApi,
    onMedia: (sources) => void importFiles(sources),
    onProject: (s) => void s.file.arrayBuffer().then((b) => openFromFile({ name: s.file.name, bytes: new Uint8Array(b) })).catch((e) => fail("project.open.failed", e)),
  });
  // The project name is written to the library as it is typed (after a short pause), on Enter / Go and on blur: a reload right after renaming never loses it (UX r16, PHONE-6).
  const nameTimer = useRef(0);
  const commitName = (raw: string): void => {
    window.clearTimeout(nameTimer.current);
    const n = raw.trim();
    if (openId) void getRegistry().then((r) => r.update(openId, { name: n })).catch(() => undefined);
  };
  const typeName = (raw: string): void => {
    setName(raw);
    window.clearTimeout(nameTimer.current);
    nameTimer.current = window.setTimeout(() => commitName(raw), 400);
  };
  // M5P-49: a project nobody named is named when its first clip lands ("beach - 14 Dec", or the sample's own name), not left "Untitled project".
  const nameNow = useRef(name);
  nameNow.current = name;
  const commitNow = useRef(commitName);
  commitNow.current = commitName;
  useEffect(() => {
    const count = (p: Project | null) => p?.sequences[0]?.tracks.reduce((n, tr) => n + tr.clips.length, 0) ?? 0;
    let prev = { id: store.getState().project?.id, n: count(store.getState().project) };
    return store.subscribe(() => {
      const p = store.getState().project, n = count(p), was = prev;
      prev = { id: p?.id, n };
      if (!p || !openId || was.id !== p.id || was.n !== 0 || n === 0 || !isPlaceholderName(nameNow.current, t("projects.auto"), new Date(), locale)) return;
      const hint = takeSampleName();
      const main = p.sequences[0]?.tracks.find((tr) => tr.kind === "video" && tr.clips.length > 0) ?? p.sequences[0]?.tracks.find((tr) => tr.clips.length > 0);
      const firstClip = main?.clips.reduce((a, c) => (c.start < a.start ? c : a));
      const file = p.media.find((m) => m.id === firstClip?.media)?.name ?? "";
      const auto = hint ?? nameFromClip(file, new Date(), locale);
      setName(auto);
      commitNow.current(auto);
    });
  }, [store, openId, locale, t]);
  // Save now (UX r16, DESK-14): autosave keeps every edit, this makes it explicit: flush to storage, then the chip says so for a moment. Ctrl/Cmd+S, the menu row and a click on the chip.
  const [savedAt, setSavedAt] = useState(0);
  const saveNow = async (): Promise<void> => {
    const s = persistence.session;
    if (!s || !openId) return;
    try {
      await s.whenDurable();
      await s.checkpoint();
      setSavedAt(Date.now());
      announce(t("save.state.justNow"));
    } catch (e) { fail("project.save.failed", e); }
  };
  useEffect(() => {
    if (!savedAt) return;
    const h = window.setTimeout(() => setSavedAt(0), 2500);
    return () => window.clearTimeout(h);
  }, [savedAt]);
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  // "A new version is ready" (apps/web/src/update): before it reloads the page it asks every saver to flush; the project is on disk first.
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<{ wait: Promise<unknown>[] }>).detail.wait.push(saveNowRef.current());
    addEventListener("overcut:flush-save", on);
    return () => removeEventListener("overcut:flush-save", on);
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") { e.preventDefault(); void saveNowRef.current(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const onSave = async () => {
    if (!core || !project) return;
    try {
      const bytes = persistence.session ? await persistence.session.exportBytes() : await core.saveProject(store.getState().main ?? project); // as stored, not the nested view (M4 T2-03)
      const saved = await saveProjectBytes(bytes, projectFileName(name ?? project.name));
      if (!saved) return;
      markClean();
      announce(t("project.save.done", { name: saved }));
      setToast(t("project.save.done", { name: saved }));
    } catch (e) { fail("project.save.failed", e); }
  };
  // ---- the projects list (PM-06, docs/features/projects.md) ----
  const refreshList = async () => { const l = await (await getRegistry()).list(); setList(l); return l; };
  const openEntry = (e: { id: string; name: string }) => {
    openAt.current = performance.now(); // the usage log's "open" wait: until the project is loaded
    setFromEditor(false);
    setName(e.name || null);
    clean.current = null;
    setOfflineHidden(false);
    setOpenId(e.id);
    setLastId(e.id);
    void getRegistry().then((r) => r.setCurrent(e.id)).catch(() => undefined);
  };
  // First screen: the list when there are several projects, the only project when there is one, a new project when there are none.
  useEffect(() => {
    if (!core) return;
    let alive = true;
    void (async () => {
      try {
        const data = await loadProjects(core);
        const items = await (await getRegistry()).list();
        if (!alive) return;
        setLastId(data.current);
        const live = items.filter((i) => !isArchived(i)); // archived projects are tucked away: they do not count as "the only project"
        const screen = startScreen(live.length, items.length - live.length);
        if (screen === "home") setList(items);
        else if (screen === "editor") { setList(items); openEntry(live.find((i) => i.id === data.current) ?? live[0]!); }
        else if (screen === "new") {
          const e = await createProject(core, "");
          if (alive) { setList([e]); openEntry(e); }
        }
      } catch {
        // The list is unavailable (blocked storage): carry on with the one project every install has, as before the list existed. Saving says what is wrong.
        if (alive) openEntry({ id: LEGACY_PROJECT_ID, name: "" });
      }
    })();
    return () => { alive = false; };
  }, [core]);
  // Last-edited time and canvas facts of the open project: written to the list shortly after edits stop (and when leaving), never on just opening it.
  const touchBase = useRef<Project | null>(null);
  const pendingTouch = useRef<{ id: string; project: Project } | null>(null);
  const touchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPoster = useRef(0);
  /**
   * Writes the row's facts (and, at most every few seconds, a small poster of the frame at the playhead). `leaving` = the project is about to be
   * closed (the preview is still there for this one call): the poster is also taken when the row has none yet. The pagehide path never waits
   * for a poster. A poster that cannot be had (no frame, black frame, timeout) leaves the old one in place.
   */
  const flushTouch = async (mode: "idle" | "leaving" | "hide" = "idle"): Promise<void> => {
    const leaving = mode === "leaving";
    clearTimeout(touchTimer.current);
    const p = pendingTouch.current;
    pendingTouch.current = null;
    const id = p?.id ?? openId;
    const live = p?.project ?? store.getState().project;
    if (!id || !live) return;
    const needsPoster = leaving && !list?.find((x) => x.id === id)?.poster && (summarize(live).clips ?? 0) > 0;
    if (!p && !needsPoster) return;
    const poster = mode !== "hide" && (leaving || Date.now() - lastPoster.current > 4000) ? await capturePoster() : null;
    if (poster) lastPoster.current = Date.now();
    await getRegistry().then((r) => r.update(id, { ...(p ? { modified: Date.now(), ...summarize(live), ...summarizeExtra(live) } : {}), ...(poster ? { poster } : {}) })).catch(() => undefined);
  };
  useEffect(() => {
    if (!project || !openId) { touchBase.current = null; return; }
    if (touchBase.current === null) { touchBase.current = project; return; }
    if (touchBase.current === project) return;
    pendingTouch.current = { id: openId, project };
    clearTimeout(touchTimer.current);
    touchTimer.current = setTimeout(() => void flushTouch(), 1500);
  }, [project, openId]);
  useEffect(() => { const f = () => void flushTouch("hide"); addEventListener("pagehide", f); return () => removeEventListener("pagehide", f); }, []);
  const goHome = async () => {
    await flushTouch("leaving");
    try { await refreshList(); } catch (e) { return fail("projects.failed", e); }
    setToast(null); // a message about the editor ("Nothing to split here") must not follow the user to the projects list
    if (openId) { cameFrom.current = { id: openId, name: name ?? "" }; setFromEditor(true); }
    setOpenId(null);
  };
  // M2.1-UX-7: the editor is a history entry over the projects list, so the system Back (or a swipe back) returns to Projects instead of leaving
  // the app. Sheets and dialogs opened in the editor stack above it (layout/backStack.ts): Back closes them first.
  useBackClose(openId !== null, () => void goHome());
  const homeTask = async (run: () => Promise<void>) => {
    setHomeBusy(true);
    try { await run(); } catch (e) { fail("projects.failed", e); } finally { setHomeBusy(false); }
  };
  const homeNew = () => void homeTask(async () => { const e = await createProject(core!, autoProjectName((await (await getRegistry()).list()).map((x) => x.name), new Date(), locale, t("projects.auto"))); await refreshList(); openEntry(e); announce(t("project.new.done")); });
  const homeOpenFile = () => void homeTask(async () => {
    const file = await pickProjectFile();
    if (!file) return;
    let opened;
    try { opened = await core!.openProject(file.bytes); } catch (e) { return fail("project.open.failed", e); }
    if (opened.readOnly) return setToast(t("project.open.newer"));
    let label = nameOfFile(file.name) || opened.project.name;
    const taken = new Set((await (await getRegistry()).list()).map((x) => x.name));
    for (let n = 2, base = label; taken.has(label); n++) label = `${base} (${n})`; // a clashing name becomes "Name (2)"
    const e = await createProject(core!, label, file.bytes);
    await refreshList();
    openEntry(e);
    announce(t("project.open.done", { name: label }));
  });
  const uniqueName = async (wanted: string) => {
    const taken = new Set((await (await getRegistry()).list()).map((x) => x.name));
    let label = wanted;
    for (let n = 2; taken.has(label); n++) label = `${wanted} (${n})`; // a clashing name becomes "Name (2)"
    return label;
  };
  const capcutPick = (folder: boolean) => void (async () => {
    const picked = await pickCapcut(folder);
    if (!picked || !core) return;
    setCapcut({ busy: true, error: null });
    try {
      const got = await core.importCapcut(picked.bytes);
      const label = await uniqueName(got.project.name || nameOfFile(picked.name) || t("app.untitled"));
      const e = await createProject(core, label, await core.saveProject({ ...got.project, name: label }));
      await refreshList();
      setCapcut(null);
      setCapcutReport(got.report);
      openEntry(e);
      announce(t("capcut.imported", { name: label }));
    } catch (e) {
      const code = e instanceof ProjectFileError ? e.code : "unknown";
      setCapcut({ busy: false, error: t(importErrorKey(code), { why: errorText(e) }) });
    }
  })();
  const homeRename = (e: ProjectEntry, next: string) => void homeTask(async () => { await (await getRegistry()).update(e.id, { name: next }); await refreshList(); });
  const homeDuplicate = (e: ProjectEntry) => void homeTask(async () => {
    const copy = await duplicateProject(core!, e, t("app.untitled"));
    await refreshList();
    announce(t("projects.duplicated", { name: copy.name }));
    setToast(t("projects.duplicated", { name: copy.name }));
  });
  const homeArchive = (e: ProjectEntry, archived: boolean) => void homeTask(async () => { await setArchived(e, archived); await refreshList(); });
  const homeExport = (e: ProjectEntry) => void homeTask(async () => {
    const file = await saveProjectBytes(await projectBytes(core!, e), projectFileName(e.name || t("app.untitled")));
    if (file) { announce(t("projects.exported", { file })); setToast(t("projects.exported", { file })); }
  });
  const homeDelete = (e: ProjectEntry) => void homeTask(async () => {
    await deleteProject(e);
    if (lastId === e.id) setLastId(null);
    await refreshList();
    announce(t("projects.deleted", { name: e.name || t("app.untitled") }));
    setToast(t("projects.deleted", { name: e.name || t("app.untitled") }));
  });
  const showHome = openId === null && list !== null;
  const usageView = list === null ? null : showHome ? "home" : "editor";
  useEffect(() => { if (usageView) usageScreen(usageView); }, [usageView]); // the usage log, when on
  // M5 BL-2: a notice belongs to the screen that posted it. Leaving the editor for Projects takes the editor's notices away ("Canvas set to 9:16",
  // hints, "Ripple edits off"); the "deleted, Undo" notice posted on Projects itself is a new one and stays.
  const wasEditing = useRef(false);
  useEffect(() => { if (wasEditing.current && showHome) notices.clear(); wasEditing.current = !showHome; }, [showHome]);
  const lanesCut = useLanesCut(workspaceRef, project?.sequences[0]?.tracks.length ?? 0);

  const restoreVersion = async (id: string, label: string) => {
    const session = persistence.session;
    if (!session) return;
    const bytes = await session.snapshots.read(id);
    if (!bytes) throw new Error(t("versions.restoreFailed", { why: label }));
    try {
      await replaceWith(bytes, "before-restore");
      announce(t("versions.restored", { name: label }));
      setToast(t("versions.restored", { name: label }));
    } catch (e) { fail("versions.restoreFailed", e); }
  };
  useAutoSnapshots(persistence.session);
  const applyCanvas = (ops: Op[]) => {
    setDialog(null);
    void store.apply(ops, undefined, t("canvas.undoLabel")).then((out) => out?.changed && announce(t("canvas.changed", { summary: (() => { const v = sequenceView(store.getState().project); return canvasSummary(v.size, v.rate); })() })));
  };
  const offline = media.items.filter((i) => i.status === "offline" && !i.needsPermission && !i.uri?.startsWith("fixture:")).length; // a file that is not on this device ("fixture:" is the built-in sample, not a file)
  // Files from a plain file input cannot be kept across a reload (no browser allows it): they are not "missing", they only need choosing again (UX r15 D4).
  const reopen = media.items.filter((i) => i.status === "offline" && !i.needsPermission && offlineReason(i.uri) === "reopen").length;
  const waiting = media.items.filter((i) => i.status === "offline" && i.needsPermission).length; // the browser kept these: they only need "Allow access"
  const missingMedia = useMemo(() => new Map(media.items.filter((i) => i.status === "offline" && !i.uri?.startsWith("fixture:")).map((i) => [i.id, i.name] as const)), [media.items]);
  // One click, every file: the permission prompts all start inside this click handler (before any await).
  const allow = () => {
    const total = waiting;
    void media.allowAccess().then(({ done }) => { usageMedia("allow-found", done); setToast(t("project.located", { done, total })); setOfflineHidden(false); }).catch(() => { usageMedia("allow-failed"); setToast(t("media.relinkFailed")); });
  };
  const locate = async () => {
    const total = offline;
    try {
      const picked = await pickMany();
      if (picked.length === 0) { usageMedia("locate-cancelled"); return; }
      const done = await media.relinkMany(picked);
      usageMedia(done > 0 ? "locate-found" : "locate-none", done);
      setToast(t("project.located", { done, total }));
    } catch (e) { usageMedia("locate-failed"); fail("project.open.failed", e); }
  };
  // The usage log notes once per opened project that files are missing (how many, never which), after the media list settles.
  const missingNoted = useRef<string | null>(null);
  const missingKey = project ? openId : null;
  useEffect(() => {
    if (!missingKey || missingNoted.current === missingKey || (offline === 0 && waiting === 0)) return;
    const timer = window.setTimeout(() => {
      missingNoted.current = missingKey;
      if (offline > 0) usageMedia("missing", offline);
      if (waiting > 0) usageMedia("needs-permission", waiting);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [missingKey, offline, waiting]);
  const pick = (id: string) => {
    const opening = id !== tool || !sheet;
    setSheet(id === tool ? !sheet : true);
    setTool(id);
    pinnedTool.current = id !== "media" && id !== "edit";
    if (id === "edit") { setEditTab("video"); if (opening) seekIntoSelection(); }
    // Edit starts small so the picture and one lane stay in view; Media at a peek that ends under the ruler (transport and playhead visible, M2.1-UX-20).
    // Effects too (M4 UX rethink; it opened at half, where the timeline toolbar and its Undo step aside, so a look could not be undone while trying
    // looks; its tabs are now the sheet's header, so the peek goes to the clip). A drag up shows more of the catalogue.
    // Editing polish EP-12: a tool sheet opens at "half", which on a phone now covers the timeline's lower lanes, its toolbar and the tool strip from
    // under the ruler and one lane (CapCut's model: the picture stays as large as it was, the panel gets the bottom of the screen). Undo and Redo moved
    // into the player row, so they stay in view. Media keeps its peek under the ruler (M2.1-UX-20).
    if (opening) setDetent(id === "media" ? "peek" : "half");
  };
  const closeSheet = useCallback(() => setSheet(false), []);
  const [railFocus, setRailFocus] = useState<string | null>(null); // FD-7: the rail tool that holds its one Tab stop (null: the open tool)
  const [editTab, setEditTab] = useState<"video" | "speed" | "crop">("video"); // which Details tab the phone strip's button opened (it highlights that button)
  /** Edit, Speed and Crop change the picture: when the playhead is not on the selected clip the preview shows something else, so the playhead moves onto the clip (UX r15 PHONE-5). */
  const seekIntoSelection = useCallback(() => {
    const st = store.getState();
    const clip = selectedVideoClip(st.project, st.selection);
    const rate = st.project?.sequences[0]?.frame_rate;
    if (!clip || !rate) return;
    const now = st.playhead * ticksPerFrame(rate);
    if (now >= clip.start && now < clip.start + clip.duration) return;
    store.setPlayhead(Math.max(0, ticksToFrame(clip.start, rate)));
  }, [store]);
  // The toolbar's Speed and Crop and the phone strip's: show Details where this layout keeps it (the docked column, the tablet's tool panel, the phone's sheet).
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent<DetailsRequest>).detail;
      setEditTab(d?.focus === "crop" ? "crop" : d?.tab === "speed" ? "speed" : "video");
      seekIntoSelection();
      if (wide) { setInspCollapsed(false); setFxDetails(true); return; }
      setTool("edit");
      if (roomy) setLibCollapsed(false); else { setSheet(true); setDetent("half"); }
    };
    window.addEventListener(DETAILS_EVENT, open);
    return () => window.removeEventListener(DETAILS_EVENT, open);
  }, [wide, roomy, setInspCollapsed, setLibCollapsed, seekIntoSelection]);
  // The mixer (M3 AU-02): the palette's "Open the mixer" and the timeline's More menu open the Audio tool's panel (docked) or sheet (phone).
  useEffect(() => {
    const open = (e: Event) => {
      if (e.type === COMMAND_EVENT && (e as CustomEvent<Command>).detail?.c !== "mixer") return;
      setTool("audio");
      if (roomy) setLibCollapsed(false); else { setSheet(true); setDetent("half"); }
      setTimeout(() => document.querySelector<HTMLElement>('[data-testid="mixer"] input, [data-testid="mixer"] button')?.focus({ preventScroll: true }), 60);
    };
    window.addEventListener(MIXER_EVENT, open);
    window.addEventListener(COMMAND_EVENT, open);
    return () => { window.removeEventListener(MIXER_EVENT, open); window.removeEventListener(COMMAND_EVENT, open); };
  }, [roomy, setLibCollapsed]);
  // Panel keys (M3 FD-7): Alt+1..Alt+7 (`view.panel.*`, remappable) and the palette open Media, Audio, Text, Captions, Voice-over, Details or Effects and put
  // focus on the panel's first control (its header's collapse button aside), so a keyboard user does not Tab through the top bar and the rail.
  useEffect(() => {
    // Waits (up to 1.5 s) for the panel to show the asked-for tool before it moves focus: on a busy machine React can take longer than one
    // short timeout, and focus then landed on the previous tool's controls (keyboard-captions smoke, CI, 2026-12-31).
    const focusIn = (sel: string, tool?: string) => {
      const until = Date.now() + 1500;
      const tryFocus = () => {
        const late = Date.now() >= until; // then take what is there (a tool shown inside another, e.g. Voice-over inside Audio)
        const root = document.querySelector<HTMLElement>(sel);
        const shown = !!root && (!tool || root.dataset.tool === tool || late);
        const all = root && shown ? [...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex="0"]')] : [];
        const first = all.find((el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0 && !el.matches(".panel-collapse, .sheet-close, .panel-expand"));
        if (first) first.focus({ preventScroll: false });
        else if (!late) setTimeout(tryFocus, 30);
      };
      setTimeout(tryFocus, 60);
    };
    const open = (panel: PanelId) => {
      if (panel === "details" && wide) { setInspCollapsed(false); setFxDetails(true); focusIn('[data-testid="panel-inspector"]'); return; }
      setTool(panel === "details" ? "edit" : panel);
      if (panel === "details") setEditTab("video");
      if (roomy) setLibCollapsed(false); else { setSheet(true); setDetent("half"); }
      focusIn('[data-testid="panel-tool"]', panel === "details" ? "edit" : panel);
    };
    const onKey = (e: KeyboardEvent) => {
      const cmd = resolveKey(e, "global", currentKeymap())?.command;
      if (cmd?.c !== "panel" || e.repeat) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      open(cmd.panel);
    };
    const onCommand = (e: Event) => { const d = (e as CustomEvent<Command>).detail; if (d?.c === "panel" && (PANELS as readonly string[]).includes(d.panel)) open(d.panel); };
    window.addEventListener("keydown", onKey);
    window.addEventListener(COMMAND_EVENT, onCommand);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(COMMAND_EVENT, onCommand); };
  }, [wide, roomy, setInspCollapsed, setLibCollapsed]);
  // M4 UX-2: the palette, a strip button or Details' hint ask for the Effects tool (`requestEffects`): its panel (docked) or sheet (phone).
  useEffectCommands();
  useNestedCommands();
  useKeyNotice(); // M5A-25: a letter key that edits says so, with Undo
  useEffect(() => {
    const open = () => {
      setTool("effects");
      if (roomy) setLibCollapsed(false); else { setSheet(true); setDetent("half"); } // M4 UX rethink: like every tool, so Undo stays in view
    };
    window.addEventListener(EFFECTS_EVENT, open);
    return () => window.removeEventListener(EFFECTS_EVENT, open);
  }, [roomy, setLibCollapsed]);
  // Voice-over (M3 T2-05): the shortcut and the palette open the Voice-over panel (docked) or sheet (phone) and press Record (or stop the take).
  useEffect(() => {
    const go = () => {
      setTool("record");
      if (roomy) setLibCollapsed(false); else { setSheet(true); setDetent("half"); }
      void pressRecord();
    };
    window.addEventListener(RECORD_EVENT, go);
    return () => window.removeEventListener(RECORD_EVENT, go);
  }, [roomy, setLibCollapsed]);
  // WCAG 2.4.11 Focus Not Obscured: on a phone the open tool sheet is drawn over the timeline. When keyboard focus moves from the sheet to a control it
  // would cover, the sheet steps aside (closes) instead of leaving focus on something nobody can see.
  useEffect(() => {
    if (roomy || !sheet) return;
    const onFocus = (e: FocusEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (!el || el.closest(".library")) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const over = document.elementFromPoint(Math.min(Math.max(r.x + r.width / 2, 0), innerWidth - 1), Math.min(Math.max(r.y + r.height / 2, 0), innerHeight - 1));
      if (over?.closest(".library")) setSheet(false);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [roomy, sheet]);
  // Focus goes back to the tool button that opened the sheet (a closed sheet is display:none: its focused element would otherwise drop focus to the page).
  const sheetOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (roomy) return;
    const here = document.activeElement as HTMLElement | null;
    if (sheet) { if (!sheetOpener.current && here && here !== document.body && !here.closest(".library")) sheetOpener.current = here; return; }
    const back = sheetOpener.current;
    sheetOpener.current = null;
    if (back?.isConnected && (!here || here === document.body || here.closest(".library"))) back.focus({ preventScroll: true });
  }, [sheet, roomy]);
  useBackClose(!roomy && sheet, closeSheet); // phone: Back / swipe-back closes the sheet before it leaves the editor
  // Back steps out one level at a time and never drops the person out of the app mid-edit: clip selected -> deselect, sheet open -> close it, Projects -> back to the editor (UX r15 PHONE-8).
  const hasSelection = useProjectStore((s) => s.selection.size > 0);
  useBackClose(!roomy && hasSelection && openId !== null, () => store.setSelection(new Set()));
  const cameFrom = useRef<{ id: string; name: string } | null>(null); // the project the person left through "Projects": Back returns to it
  const [fromEditor, setFromEditor] = useState(false);
  useBackClose(fromEditor && openId === null, () => { const e = cameFrom.current; if (e) openEntry(e); });
  useKeyboardInset(true); // the sheet and the dialogs ride above the on-screen keyboard (--kb)
  const activeId = wide && tool === "edit" ? "media" : tool;
  const active = TOOLS.find((x) => x.id === activeId && shown(x)) ?? TOOLS[0]!;
  // M5 BL-2: the canvas offer is for the moment after the import; opening another tool is the "next action" that ends it.
  const toolSeen = useRef(activeId);
  useEffect(() => { if (toolSeen.current !== activeId) { toolSeen.current = activeId; dropNotice("canvas"); } }, [activeId]);
  const fxWide = wide && active.id === "effects" && !libCollapsed;
  const inspFolded = inspCollapsed || (fxWide && !fxDetails && profile !== "ultrawide");
  useEffect(() => { if (active.id !== "effects") setFxDetails(false); }, [active.id]);
  // EP-12: on a phone the sheet lies over the tool strip, so an Edit sheet left open when its clip is deselected (Back, a tap on empty timeline, the
  // guide) closes and gives the strip back; it had only "Nothing selected" to show and hid Text, Audio and the other global tools.
  const hadSelection = useRef(hasSelection);
  useEffect(() => {
    const had = hadSelection.current;
    hadSelection.current = hasSelection;
    if (had && !hasSelection && !roomy && sheet && active.id === "edit") setSheet(false);
  }, [hasSelection, roomy, sheet, active.id]);
  // M5 BL-5 (B0-8): on a tablet the docked panel follows the selection: tapping a clip shows its settings with no rail tap in between. A tool the person
  // picked on purpose (Text, Audio, Effects, Captions, Voice-over) stays; Media is the resting panel and gives way. Desktop has its own Details column.
  const pinnedTool = useRef(false);
  const hadSel = useRef(hasSelection);
  useEffect(() => {
    const had = hadSel.current;
    hadSel.current = hasSelection;
    if (!hasSelection) { pinnedTool.current = false; return; }
    if (!had && roomy && !wide && tool !== "edit" && !pinnedTool.current && tool === "media") { setTool("edit"); setEditTab("video"); setLibCollapsed(false); }
  }, [hasSelection, roomy, wide, tool, setLibCollapsed]);
  const activeLabel = t(`tool.${active.id}.label`);
  const rail = TOOLS.filter((x) => shown(x) && !x.inside && !(wide && x.id === "edit"));
  const railStop = rail.some((x) => x.id === railFocus) ? railFocus! : (active.inside ?? activeId);
  const railKeys = (e: ReactKeyboardEvent<HTMLElement>) => {
    const btns = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button.tool")];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const next = e.key === "ArrowDown" || e.key === "ArrowRight" ? (i + 1) % btns.length : e.key === "ArrowUp" || e.key === "ArrowLeft" ? (i - 1 + btns.length) % btns.length : e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault(); // the arrows are the timeline's keys elsewhere on the page
    btns[next]!.focus();
  };
  /** Tablet and up dock the tool panel open, so a rail with a single tool (Media, in M1) switches nothing: it is left out and its column goes to the panels. */
  const railHidden = roomy && rail.length === 1;
  const themeName = t(`theme.${themePref}`);
  // "Saved on this device" follows autosave (persistence.status); it does not claim a save before the project is open.
  // A media copy still being saved on the device shows on the save pill (M2.1-UX-38: a short copy never takes the notice slot; PersistenceNotes).
  const saveState = persistence.status === "error" ? "error" : !persistence.ready ? "opening" : copiesRunning ? "saving" : persistence.status;
  const saveLabel = savedAt > 0 && saveState === "saved" ? t("save.state.justNow") : t(`save.state.${saveState}`);

  return (
    <div className={showHome ? "editor home-mode" : "editor"} ref={editorRef} data-profile={profile} data-testid="editor">
      {/* M3 B-04 (BD-2): the first Tab stop skips the top bar and the panels straight to the timeline canvas; visible only while focused. */}
      {!showHome && <a className="skip-link" href="#timeline" data-testid="skip-timeline" onClick={(e) => { e.preventDefault(); document.querySelector<HTMLElement>("[data-testid=timeline-canvas]")?.focus(); }}>{t("a11y.skipTimeline")}</a>}
      <NoticeHost place={hasProject} />{/* first in the DOM (fixed on screen): its action is reached early in tab and reading order */}
      {showHome ? <Home entries={list} current={lastId} busy={homeBusy} onOpen={(e) => openEntry(e)} onNew={homeNew} onOpenFile={homeOpenFile} onImportCapcut={() => setCapcut({ busy: false, error: null })} onRename={homeRename} onDuplicate={homeDuplicate} onArchive={homeArchive} onExport={homeExport} onDelete={homeDelete} /> : <>
      <header className="topbar">
        <div className="brand"><img className="logo" src="/icon.svg" alt="" width={26} height={26} /><strong>{t("app.name")}</strong><span className="beta-badge beta-badge-bar" data-testid="beta-badge">{t("app.beta")}</span>
          <button type="button" className="topbar-projects" data-testid="topbar-projects" onClick={() => void goHome()} aria-label={t("menu.projects")} title={t("menu.projects")}><Icon name="chevronLeft" size={16} /><span>{t("menu.projects")}</span></button>
        </div>
        <input dir="auto" className="project-name" value={name ?? t("app.untitled")} maxLength={60} readOnly={openId === null} enterKeyHint="done" onChange={(e) => typeName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { commitName(e.currentTarget.value); e.currentTarget.blur(); } }} onBlur={(e) => { const n = e.currentTarget.value.trim() || null; setName(n); commitName(n ?? ""); }} aria-label={t("project.name")} spellCheck={false} data-testid="project-title" />
        <div className="top-actions">
          {engine.status === "error"
            ? <span className="chip" data-testid="engine" data-state="error">
                <span className="dot" aria-hidden="true" />
                <span className="chip-text"><span role="alert" data-testid="engine-error">{t("engine.failed", { message: engine.message })}</span></span>
              </span>
            // Developer detail ("Engine overcut v0.1.0 (wasm)") is not for the top bar: it lives in the app menu and on the Diagnostics page. This hidden probe is what tests wait on.
            : <span hidden data-testid="engine" data-state={engine.status} data-backend={engine.status === "ready" ? engine.backend : undefined} />}
          {/* A click saves now too (mouse convenience; the keyboard has Ctrl/Cmd+S and the menu's Save row, so this stays a status, not a second "Save" button). */}
          <span className="chip save-state" role="status" aria-label={saveLabel} data-testid="save-state" data-state={saveState} data-just={savedAt > 0 && saveState === "saved" ? "" : undefined} title={t("save.now")} onClick={() => void saveNow()}>
            <span className="dot" aria-hidden="true" />
            {saveState === "saved" && <Icon name="check" size={16} className="save-ic" aria-hidden="true" />}
            <span className="chip-text">{saveLabel}</span>
          </span>
          <button className="icon-btn palette-btn" aria-label={t("palette.open")} title={`${t("palette.open")} (${paletteKey()})`} data-testid="palette-open" onClick={() => setPalette(true)}><Icon name="search" size={20} /></button>
          <ExportControl engine={core} fileOf={media.fileOf} projectName={name} offline={{ ids: missingMedia, reconnect: waiting > 0 ? allow : () => void locate() }} />
          {!compact && <ThemeMenu pref={themePref} onPick={pickTheme} />}
          <AppMenu compact={compact} save={{ state: saveState, text: t(`save.state.${saveState}`) }} project={{ onSaveNow: () => void saveNow(), onProjects: () => void goHome(), onNew, onOpen: () => void onOpen(), onSave: () => void onSave(), onPrivacy: () => setDialog("privacy"), onAbout: () => setDialog("about"), onCollect: () => setDialog("collect"), onVersions: () => setDialog("versions"), onShortcuts: () => setDialog("shortcuts"), onPalette: () => setPalette(true), onHelp: () => setDialog("help") }} theme={{ name: themeName, pref: themePref, onPick: pickTheme }} />
        </div>
      </header>

      <main className="workspace" ref={workspaceRef} data-sheet={!roomy && sheet && active.id !== "media" ? detent : undefined} data-tracks={(project?.sequences[0]?.tracks.length ?? 0) >= MANY_TRACKS ? "many" : undefined} data-lanes-cut={lanesCut ? "" : undefined} data-notice-row={profile === "tablet" && coarse ? "" : undefined} data-inspector={wide && DETAILS_READY} data-rail={railHidden ? "none" : undefined} data-lib={roomy && libCollapsed ? "collapsed" : fxWide && inspFolded ? "wide" : undefined} data-insp={inspFolded ? "collapsed" : undefined}>
        {/* Inside the main landmark (M2.1-UX-32, axe "region"): the hidden heading and the first-clip hint (both are out of the grid's flow). */}
        <h1 className="sr-only" data-testid="editor-h1">{t("editor.heading", { name: name ?? t("app.untitled") })}</h1>
        {hasProject && <TrimHint toastUp={!!toast} />}
        {hasProject && <Guide ready={!!core && persistence.ready} onImport={importFiles} />}
        {!roomy && !showHome && <ToolStrip mediaOpen={sheet && active.id === "media"} textOpen={sheet && active.id === "text"} onText={() => pick("text")} captionsOpen={sheet && active.id === "captions"} onCaptions={() => pick("captions")} audioOpen={sheet && (active.id === "audio" || active.id === "record")} onAudio={() => pick("audio")} recordOpen={sheet && active.id === "record"} onRecord={() => pick("record")} effectsOpen={sheet && active.id === "effects"} onEffects={() => pick("effects")} editOpen={sheet && active.id === "edit"} editTab={editTab} canOverlay={openId !== null} onMedia={() => pick("media")} onEdit={() => pick("edit")} onCanvas={() => setDialog("canvas")} />}
        {hasProject && <VoiceOverHost pill={!(active.id === "record" && (roomy ? !libCollapsed : sheet))} />}
        {/* FD-7: one Tab stop (the open tool, or the last one focused); arrows, Home and End move between the tools; Alt+1..6 open them from anywhere. */}
        {roomy && !railHidden && <nav className="tools" aria-label={t("tools.nav")} onKeyDown={railKeys}>
          {rail.map((x) => (
            <button key={x.id} className="tool" aria-pressed={(activeId === x.id || active.inside === x.id) && (roomy || sheet)} tabIndex={x.id === railStop ? 0 : -1} onFocus={() => setRailFocus(x.id)} aria-keyshortcuts={ariaChord(currentKeymap().get(`view.panel.${x.id === "edit" ? "details" : x.id}`)?.[0])} onClick={() => pick(x.id)}>
              <Icon name={x.icon} size={24} />
              <span>{t(`tool.${x.id}.label`)}</span>
            </button>
          ))}
        </nav>}

        {!roomy && sheet && active.id === "media" && <div className="sheet-scrim" data-testid="sheet-scrim" aria-hidden="true" onClick={closeSheet} />}
        <section className="library" data-open={sheet} data-tool={active.id} data-detent={!roomy && sheet ? detent : undefined} data-collapsed={roomy && libCollapsed ? "true" : undefined} aria-label={activeLabel} data-testid="panel-tool">
          {!roomy && sheet && <SheetHandle detent={detent} onDetent={setDetent} onClose={closeSheet} media={active.id === "media"} tool={active.id} />}
          <button className="sheet-close icon-btn" aria-label={t("panel.close")} onClick={() => setSheet(false)} data-testid="sheet-close"><Icon name="close" size={20} /></button>
          {roomy && libCollapsed && <button className="icon-btn panel-expand" aria-label={t("panel.expand", { panel: activeLabel })} title={t("panel.expand", { panel: activeLabel })} onClick={() => setLibCollapsed(false)} data-testid="panel-expand"><Icon name="chevronRight" size={20} /><span className="panel-expand-label" aria-hidden="true">{activeLabel}</span></button>}
          {active.id === "edit" ? <Details /> : <Library tool={active} bin={binProps} onCollapse={() => setLibCollapsed(true)} onTool={setTool} />}
        </section>

        {openId !== null ? <PreviewPanel missing={missingMedia} onRelink={binProps.onRelink} posterOf={(id) => media.items.find((x) => x.id === id)?.poster} handlesOn engine={core} fileOf={media.fileOf} readyIds={media.readyIds} hasMedia={media.items.length > 0} onImport={binProps.onImport} playing={playing} onCanvas={() => setDialog("canvas")} onPlaying={setPlaying} pictureOf={(id) => { const m = media.items.find((x) => x.id === id); return m?.width && m?.height ? { width: m.width, height: m.height } : undefined; }} /> : <section className="stage" aria-label={t("preview.label")} data-testid="panel-preview"><div className="stage-view"><div className="canvas" style={{ aspectRatio: "1.78" }} /></div><div className="player-bar" /></section>}

        {wide && DETAILS_READY && (
          <section className="inspector" data-collapsed={inspFolded ? "true" : undefined} aria-label={t("details.title")} data-testid="panel-inspector">
            {inspFolded && <button className="icon-btn panel-expand" aria-label={t("panel.expand", { panel: t("details.title") })} title={t("panel.expand", { panel: t("details.title") })} onClick={() => { if (inspCollapsed) setInspCollapsed(false); else setFxDetails(true); }} data-testid="panel-expand"><Icon name="chevronLeft" size={20} /><span className="panel-expand-label" aria-hidden="true">{t("details.title")}</span></button>}
            <Details onCollapse={() => { setFxDetails(false); setInspCollapsed(true); }} />
          </section>
        )}
        {roomy && <Splitter workspace={workspaceRef} fitLanes={profile === "tablet"} desk={wide} />}
        {profile === "phone-portrait" && !showHome && openId !== null && <PhoneSplitter workspace={workspaceRef} />}

        <div className="tl-drop" id="timeline" data-over={tlOver} onDropCapture={() => setTlOver(false)} onDragOver={(e) => { if (e.dataTransfer.types.includes(BIN_DRAG_TYPE)) { e.preventDefault(); setTlOver(true); } }} onDragLeave={() => setTlOver(false)} onDrop={(e) => {
          const id = e.dataTransfer.getData(BIN_DRAG_TYPE);
          setTlOver(false);
          if (!id) return;
          e.preventDefault();
          void media.addToTimeline(id, Math.round((store.getState().playhead * TICKS * seq.rate.den) / seq.rate.num)).then((ok) => ok && announce(t("media.added")));
        }}>
          <Timeline playing={playing} fps={seq.rate.num / seq.rate.den} endFrame={seq.endFrame} onNotice={soon} onAddMedia={addMediaAt} onAddBlank={addBlankAt} onImport={(s) => void importFiles(s)} engine={core} fileOf={media.fileOf} readyIds={media.readyIds} onDropMedia={(id, tick, track) => void media.addToTimeline(id, tick, track, true).then((ok) => ok && announce(t("media.added")))} />
        </div>
      </main>

      <PersistenceNotes state={persistence} extra={(failure || waiting > 0 || (offline > 0 && !offlineHidden)) ? (<>
        {waiting > 0 && (
          <div className="persist-note" role="status" data-testid="permission-note">
            <span>{t("media.permission.note", { count: waiting })}</span>
            <button onClick={allow} data-testid="allow-access">{t("media.permission.allow")}</button>
          </div>
        )}
        {failure && (
          <div className="persist-note danger" role="alert" data-testid="failure-note">
            <span>{failure}</span>
            {failureDetails && (
              <details className="failure-details" data-testid="failure-details">
                <summary>{t("project.open.details")}</summary>
                <code>{failureDetails}</code>
                <button onClick={() => void navigator.clipboard?.writeText(failureDetails).then(() => setToast(t("project.open.details.copied"))).catch(() => undefined)} data-testid="failure-copy">{t("project.open.details.copy")}</button>
              </details>
            )}
            <button className="icon-btn" aria-label={t("persist.dismiss")} onClick={() => { setFailure(null); setFailureDetails(null); }}><Icon name="close" size={20} /></button>
          </div>
        )}
        {offline > 0 && !offlineHidden && (
        <div className="persist-note" role="status" data-testid="offline-note">
          <span>{reopen === offline ? t("media.reopen.note", { count: offline }) : reopen === 0 ? t("project.offline", { count: offline }) : t("media.reopen.mixed", { count: offline })}</span>
          <button onClick={() => void locate()} data-testid="locate-files">{t(reopen === offline ? "media.reopen.action" : "project.locate")}</button>
          <button className="icon-btn" aria-label={t("persist.dismiss")} onClick={() => setOfflineHidden(true)} data-testid="offline-dismiss"><Icon name="close" size={20} /></button>
        </div>
      )}</>) : null} />
      {capcutReport && !showHome && <CapcutReportDialog report={capcutReport} missing={offline} onChoose={() => { setCapcutReport(null); void locate(); }} onClose={() => setCapcutReport(null)} />}
      {dialog === "versions" && persistence.session && <VersionsDialog session={persistence.session} onRestore={restoreVersion} onClose={() => setDialog(null)} />}
      {dialog === "privacy" && <PrivacyDialog onClose={() => setDialog(null)} />}
      {dialog === "about" && <AboutDialog version={engine.status === "ready" ? engine.info.version : "…"} onHelp={() => setDialog("help")} onPrivacy={() => setDialog("privacy")} onClose={() => setDialog(null)} />}
      <ModelsHost />
      {dialog === "collect" && project && <CollectDialog project={project} fileOf={media.fileOf} onApply={async (ops, label) => { if (ops.length) await store.apply(ops, undefined, label); }} onClose={() => setDialog(null)} />}
      {dialog === "canvas" && project?.sequences[0] && <CanvasDialog sequence={project.sequences[0]} media={project.media} hasPicture={hasPicture(project)} onApply={applyCanvas} onClose={() => setDialog(null)} />}
      {dialog === "shortcuts" && <Suspense fallback={null}><ShortcutsDialog onClose={() => setDialog(null)} /></Suspense>}
      {(dialog === "help" || dialog === "helpKeys") && <Suspense fallback={null}><HelpPanel initialTab={dialog === "helpKeys" ? "keys" : "articles"} onClose={() => setDialog(null)} onShortcuts={() => setDialog("shortcuts")} /></Suspense>}
      {palette && <Palette onClose={() => setPalette(false)} />}
      <EffectClipboard />
      {overlayAt !== null && <OverlayPicker items={media.items} onClose={() => setOverlayAt(null)} onPick={(id) => { const at = overlayAt; setOverlayAt(null); addMediaItem(id, true, at); }}
        onFiles={(files) => {
          const at = overlayAt; setOverlayAt(null);
          // An empty timeline takes the file onto the main track by itself (the import rule): putting it on as an overlay too made two clips of one file.
          const empty = !(store.getState().project?.sequences[0]?.tracks.some((tr) => tr.clips.length > 0));
          overlayLand.current = empty ? null : (ids) => { if (ids[0]) addMediaRef.current(ids[0], true, at); };
          void importFiles(files.map((file) => ({ file }))).finally(() => { overlayLand.current = null; }); }} />}
      {wrongPick && (() => {
        const ref = project?.media.find((m) => m.id === wrongPick.id);
        const kind = ref?.kind ?? "video";
        return <WrongPickDialog wanted={ref?.name ?? ""} picked={wrongPick.source.file.name} kind={kind} onClose={() => setWrongPick(null)}
          onAgain={() => { const id = wrongPick.id; setWrongPick(null); binProps.onRelink(id); }}
          onAdd={() => {
            const source = wrongPick.source; setWrongPick(null);
            // A new clip at the playhead, like the bin's + (what the person meant to do: Android audit 2026-12-31).
            usageMedia("relink-wrong-added");
            overlayLand.current = (ids) => { if (ids[0]) binProps.onAdd(ids[0]); };
            void importFiles([source]).finally(() => { overlayLand.current = null; });
          }} />;
      })()}
      {dialog && typeof dialog === "object" && <ConfirmDialog title={dialog.title} body={dialog.body} confirm={dialog.confirm} danger={dialog.danger} onClose={() => setDialog(null)} onConfirm={() => { const run = dialog.run; setDialog(null); void run(); }} />}
      {dragging && <div className="drop-overlay" aria-hidden="true" data-testid="drop-overlay"><Icon name="upload" size={40} /><strong>{t("media.dropNow")}</strong></div>}
      </>}
      {capcut && showHome && <CapcutPickDialog busy={capcut.busy} error={capcut.error} onPick={capcutPick} onClose={() => !capcut.busy && setCapcut(null)} />}
      {refusals.length > 0 && !roomy && (
        <div className="refusal-note" data-testid="refusal-note">
          <div className="refusal-body">
            <ul>{refusals.map((m) => <li key={m}>{m}</li>)}</ul>
            {importFailure() && <SendReport compact testId="refusals-report" build={(caps) => { const f = importFailure(); return f ? buildCrashReport(f, caps) : null; }} />}
          </div>
          <button className="icon-btn" aria-label={t("media.refusalDismiss")} onClick={() => setRefusals([])} data-testid="refusal-dismiss"><Icon name="close" size={20} /></button>
        </div>
      )}
    </div>
  );
}
