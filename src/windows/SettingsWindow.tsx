import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Eye,
  EyeOff,
  Keyboard,
  MousePointerClick,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  fetchProviderModels,
  getConfig,
  getHotkeyStatus,
  listRunningProcesses,
  saveAppConfig,
  setKeyboardRecording,
  setMouseRecording,
  suggestAvailableHotkey,
} from "../lib/commands";
import type {
  AppConfig,
  HotkeyBindResult,
  ModelConfig,
  ProviderConfig,
} from "../types/app";

type TabId = "models" | "hotkeys" | "ui";
type HotkeyField =
  | "togglePopup"
  | "mouseToggle"
  | "captureRegion"
  | "captureWindow"
  | "pinClipboard";

const PROVIDER_PRESETS = [
  {
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    modelId: "deepseek-chat",
    modelLabel: "DeepSeek Chat",
    vision: false,
  },
  {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    modelId: "google/gemini-2.5-flash",
    modelLabel: "Gemini 2.5 Flash",
    vision: true,
  },
  {
    name: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    modelId: "Qwen/Qwen2.5-72B-Instruct",
    modelLabel: "Qwen 2.5 72B",
    vision: false,
  },
  {
    name: "本地 Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    modelId: "qwen2.5:7b",
    modelLabel: "Ollama Qwen2.5",
    vision: false,
  },
];

function formatKeyboardEvent(e: KeyboardEvent): string | null {
  const ignore = new Set(["Control", "Alt", "Shift", "Meta"]);
  if (ignore.has(e.key)) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");

  let key = e.key;
  if (key === " ") key = "Space";
  else if (key === "PrintScreen" || e.code === "PrintScreen") key = "PrintScreen";
  else if (key.length === 1) key = key.toUpperCase();
  else if (key.startsWith("Arrow")) key = key.replace("Arrow", "");

  if (mods.length === 0 && !/^F\d+$/.test(key) && key !== "PrintScreen") {
    return null; // Require modifier for regular keys (allow bare F1-F12 & PrintScreen)
  }
  return [...mods, key].join("+");
}

function normalizeShortcut(raw: string): string {
  const mods: string[] = [];
  let main = "";
  for (const part of raw
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean)) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      if (!mods.includes("ctrl")) mods.push("ctrl");
    } else if (lower === "alt" || lower === "option") {
      if (!mods.includes("alt")) mods.push("alt");
    } else if (lower === "shift") {
      if (!mods.includes("shift")) mods.push("shift");
    } else if (lower === "super" || lower === "meta" || lower === "win") {
      if (!mods.includes("super")) mods.push("super");
    } else {
      main = lower;
    }
  }
  mods.sort();
  return [...mods, main].filter(Boolean).join("+");
}

function formatKeyCap(part: string): string {
  const lower = part.trim().toLowerCase();
  if (lower === "super" || lower === "meta") return "Win";
  if (lower === "printscreen") return "PrtSc";
  return part.trim();
}

const SHORTCUT_PRESETS = [
  {
    id: "btw",
    name: "BTW 原版风格",
    badge: "完整版默认",
    desc: "Alt+A 截图 · Alt+T 贴图（微信用户如冲突可切 QQ 风格）",
    captureRegion: "Alt+A",
    pinClipboard: "Alt+T",
    captureWindow: "Alt+S",
    togglePopup: "Alt+Space",
  },
  {
    id: "qq",
    name: "QQ 习惯风格",
    badge: "仿 QQ",
    desc: "Ctrl+Alt+A 截图 · Ctrl+Alt+T 贴图（避开微信 Alt+A）",
    captureRegion: "Ctrl+Alt+A",
    pinClipboard: "Ctrl+Alt+T",
    captureWindow: "Ctrl+Alt+S",
    togglePopup: "Alt+Space",
  },
  {
    id: "windows",
    name: "Windows 截图风格",
    badge: "系统习惯",
    desc: "Shift+Win+S 截图 · Shift+Win+T 贴图（如被系统占用可点自动换键）",
    captureRegion: "Shift+Super+S",
    pinClipboard: "Shift+Super+T",
    captureWindow: "Alt+S",
    togglePopup: "Alt+Space",
  },
] as const;

const MOUSE_SIDE_MODES = [
  {
    value: "XButton1/XButton2",
    title: "前、后侧键都能用",
    badge: "推荐",
    desc: "按任意侧键呼出；逛网页未选字时自动保留「后退」功能",
  },
  {
    value: "XButton2",
    title: "仅前侧键（靠指尖）",
    badge: null,
    desc: "只用靠指尖那颗侧键呼出，后侧键完全留给其他软件",
  },
  {
    value: "XButton1",
    title: "仅后侧键（靠掌心）",
    badge: null,
    desc: "只用靠掌心那颗侧键呼出",
  },
  {
    value: "",
    title: "不使用鼠标侧键",
    badge: null,
    desc: "关闭侧键响应，仅用键盘快捷键或桌面悬浮球",
  },
] as const;

const KEYBOARD_SHORTCUT_ITEMS = [
  {
    field: "captureRegion" as const,
    title: "区域截图 / 标注贴图",
    desc: "冻结当前屏幕，支持框选、标注、复制、保存、贴图或问 AI",
    defaultValue: "Alt+A",
    liteDefaultValue: "F1",
    aiOnly: false,
  },
  {
    field: "pinClipboard" as const,
    title: "贴剪贴板图片到桌面",
    desc: "将系统剪贴板里的图片一键钉在桌面上（类似 Snipaste F3）",
    defaultValue: "Alt+T",
    liteDefaultValue: "F3",
    aiOnly: false,
  },
  {
    field: "togglePopup" as const,
    title: "打开 / 收起 AI 输入框",
    desc: "随时唤醒或隐藏胶囊问答框",
    defaultValue: "Alt+Space",
    liteDefaultValue: "",
    aiOnly: true,
  },
  {
    field: "captureWindow" as const,
    title: "截取当前窗口提问",
    desc: "一键截取当前正在看的软件窗口发给 AI",
    defaultValue: "Alt+S",
    liteDefaultValue: "",
    aiOnly: true,
  },
] as const;

function formatMouseComboLabel(raw: string): string {
  if (!raw) return "未启用";
  if (raw.toLowerCase() === "xbutton1/xbutton2") {
    return "前、后侧键都能用";
  }
  return raw
    .split("+")
    .map((part) => {
      const lower = part.trim().toLowerCase();
      if (lower === "xbutton2") return "前侧键";
      if (lower === "xbutton1") return "后侧键";
      if (lower === "super") return "Win";
      return part.trim();
    })
    .join(" + ");
}

function fuzzyMatchScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;
  if (t.includes(q)) return 2;
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length ? 1 : 0;
}

function ProcessPickerSection({
  title,
  desc,
  accent = "sky",
  processes,
  runningProcs,
  onRefreshRunning,
  onAdd,
  onRemove,
}: {
  title: string;
  desc: string;
  accent?: "sky" | "rose";
  processes: string[];
  runningProcs: string[];
  onRefreshRunning: () => Promise<void>;
  onAdd: (proc: string) => void;
  onRemove: (proc: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const handleToggle = async () => {
    if (!open) {
      setRefreshing(true);
      await onRefreshRunning();
      setRefreshing(false);
    }
    setOpen((v) => !v);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await onRefreshRunning();
    setRefreshing(false);
  };

  const normalizedSet = new Set(
    processes.map((p) => p.trim().toLowerCase().replace(/\.exe$/, ""))
  );

  const filteredProcs = runningProcs
    .map((proc) => ({ proc, score: fuzzyMatchScore(query, proc) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.proc.localeCompare(b.proc));

  const submitInput = () => {
    const clean = query.trim();
    if (!clean) return;
    onAdd(clean);
    setQuery("");
  };

  const chipStyle =
    accent === "rose"
      ? "border-rose-200 bg-rose-50 text-rose-700"
      : "border-slate-200 bg-white text-slate-700";

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/90 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] text-slate-900">{title}</div>
          <div className="text-[11px] text-slate-500">{desc}</div>
        </div>
        <button
          type="button"
          onClick={() => void handleToggle()}
          className="flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs text-sky-700 transition hover:bg-sky-100"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{open ? "收起选择" : "添加软件"}</span>
        </button>
      </div>

      {processes.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {processes.map((proc) => (
            <span
              key={proc}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${chipStyle}`}
            >
              {proc}
              <button
                type="button"
                onClick={() => onRemove(proc)}
                className="text-slate-400 hover:text-rose-600"
                title="移除"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {open && (
        <div className="space-y-2 rounded-xl border border-sky-200 bg-white p-2.5 shadow-xs">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitInput();
                  }
                }}
                placeholder="输入关键词模糊匹配当前进程，或直接输入程序名回车添加"
                className="w-full rounded-lg border border-slate-300/90 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-sky-400/60 select-text"
              />
            </div>
            <button
              type="button"
              onClick={submitInput}
              className="rounded-lg bg-slate-200/80 px-3 py-1.5 text-xs text-slate-800 transition hover:bg-slate-300/80"
            >
              添加
            </button>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              title="刷新当前运行的进程列表"
              className="rounded-lg border border-slate-200 bg-slate-100 px-2 py-1.5 text-slate-600 transition hover:bg-slate-200 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
              <span>
                {query.trim()
                  ? `模糊匹配到 ${filteredProcs.length} 个运行中进程（点击直接添加）：`
                  : `点击当前正在运行的软件（共 ${runningProcs.length} 个）：`}
              </span>
            </div>
            {filteredProcs.length > 0 ? (
              <div className="glass-scroll flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {filteredProcs.map(({ proc }) => {
                  const key = proc.toLowerCase().replace(/\.exe$/, "");
                  const already = normalizedSet.has(key);
                  return (
                    <button
                      key={proc}
                      type="button"
                      disabled={already}
                      onClick={() => {
                        onAdd(proc);
                        setQuery("");
                      }}
                      className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                        already
                          ? "border-sky-200 bg-sky-50 text-sky-700 opacity-75"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700"
                      }`}
                    >
                      {already ? `✓ ${proc}` : `+ ${proc}`}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="py-1 text-[11px] text-slate-400">
                未找到匹配的运行中进程，可直接按回车或点击「添加」手动录入程序名
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
        checked ? "bg-sky-500" : "bg-slate-300 hover:bg-slate-400/80"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-[18px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

export function SettingsWindow() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [tab, setTab] = useState<TabId>("models");
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [bindResults, setBindResults] = useState<HotkeyBindResult[]>([]);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});

  // Hotkey recording state
  const [recordingField, setRecordingField] = useState<HotkeyField | null>(null);

  // App exception list UI
  const [runningProcs, setRunningProcs] = useState<string[]>([]);

  // Per-provider model auto-discovery state
  const [scanningPid, setScanningPid] = useState<string | null>(null);
  const [scannedModels, setScannedModels] = useState<
    Record<string, ModelConfig[]>
  >({});
  const [scanErrors, setScanErrors] = useState<Record<string, string>>({});
  const [modelSearchQuery, setModelSearchQuery] = useState<
    Record<string, string>
  >({});
  const [openPickerPid, setOpenPickerPid] = useState<string | null>(null);

  const showToast = (msg: string, duration = 2200) => {
    setSavedToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setSavedToast(null);
    }, duration);
  };

  const commitConfig = (next: AppConfig, toastMsg = "已自动生效") => {
    setConfig(next);
    void saveAppConfig(next).then((res) => {
      setBindResults(res);
      const hasErr = res.some((r) => !r.ok);
      showToast(hasErr ? "已保存，但存在快捷键冲突" : toastMsg);
    });
  };

  useEffect(() => {
    void getConfig().then((cfg) => {
      setConfig(cfg);
      if (!cfg.enableAi) {
        setTab((prev) => (prev === "models" ? "hotkeys" : prev));
      }
    });
    void getHotkeyStatus().then(setBindResults);
    const unlistenPromise = listen<AppConfig>("config:updated", (ev) => {
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              enableAi: ev.payload.enableAi,
              ui: {
                ...prev.ui,
                showBall: ev.payload.ui.showBall,
                autostart: ev.payload.ui.autostart,
                defaultWebSearch: ev.payload.ui.defaultWebSearch,
              },
            }
          : ev.payload
      );
      if (!ev.payload.enableAi) {
        setTab((prev) => (prev === "models" ? "hotkeys" : prev));
      }
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  // Separate mouse side-button detection vs keyboard shortcut recording
  useEffect(() => {
    const isMouseRec = recordingField === "mouseToggle";
    const isKeyboardRec = recordingField !== null && !isMouseRec;
    void setMouseRecording(isMouseRec);
    void setKeyboardRecording(isKeyboardRec);

    if (!recordingField) {
      return;
    }

    const applyCapturedBinding = (val: string, msg: string) => {
      setConfig((prev) => {
        if (!prev) return prev;
        const nextHotkeys = { ...prev.hotkeys, [recordingField]: val };
        let conflictNote = "";
        if (!isMouseRec && val.trim()) {
          const targetNorm = normalizeShortcut(val);
          const kbFields: Array<{ key: Exclude<HotkeyField, "mouseToggle">; label: string }> = [
            { key: "captureRegion", label: "区域截图" },
            { key: "pinClipboard", label: "贴剪贴板图片" },
            { key: "togglePopup", label: "AI 输入框" },
            { key: "captureWindow", label: "截取当前窗口" },
          ];
          for (const f of kbFields) {
            if (f.key === recordingField) continue;
            if (!prev.enableAi && (f.key === "togglePopup" || f.key === "captureWindow")) {
              continue;
            }
            const existing = prev.hotkeys[f.key]?.trim();
            if (existing && normalizeShortcut(existing) === targetNorm) {
              nextHotkeys[f.key] = "";
              conflictNote = `（已自动清空冲突的「${f.label}」）`;
            }
          }
        }
        const next: AppConfig = {
          ...prev,
          hotkeys: nextHotkeys,
        };
        void saveAppConfig(next).then((res) => {
          setBindResults(res);
          const hasErr = res.some((r) => !r.ok);
          showToast(
            hasErr
              ? "快捷键被其他软件占用，可点击「自动换可用键」"
              : `${msg}${conflictNote}`,
            2800
          );
        });
        return next;
      });
      setRecordingField(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setRecordingField(null);
        return;
      }
      if (isMouseRec) {
        // Allow holding Alt/Ctrl/Shift while clicking mouse side button, ignore plain key presses
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const combo = formatKeyboardEvent(e);
      if (combo) {
        applyCapturedBinding(combo, "键盘快捷键已生效");
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    const unlistenPromise = isMouseRec
      ? listen<string>("hotkey:mouse-captured", (ev) => {
          applyCapturedBinding(
            ev.payload,
            `已切换为「${formatMouseComboLabel(ev.payload)}」`
          );
        })
      : null;

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      void setMouseRecording(false);
      void setKeyboardRecording(false);
      if (unlistenPromise) {
        void unlistenPromise.then((fn) => fn());
      }
    };
  }, [recordingField]);

  const handleSave = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const res = await saveAppConfig(config);
      setBindResults(res);
      const hasErr = res.some((r) => !r.ok);
      showToast(hasErr ? "已保存，但部分快捷键冲突" : "配置已保存并生效", 2600);
    } catch (err) {
      showToast(`保存失败: ${String(err)}`, 3000);
    } finally {
      setSaving(false);
    }
  };

  const addProvider = (preset?: (typeof PROVIDER_PRESETS)[number]) => {
    if (!config) return;
    const id = `provider-${Date.now()}`;
    const nextProvider: ProviderConfig = {
      id,
      name: preset?.name ?? "自定义供应商",
      baseUrl: preset?.baseUrl ?? "https://api.openai.com/v1",
      apiKey: "",
      models: [
        {
          id: preset?.modelId ?? "gpt-4o-mini",
          label: preset?.modelLabel ?? "新模型",
          vision: preset?.vision ?? true,
          toolCalling: true,
        },
      ],
    };
    setConfig({
      ...config,
      providers: [...config.providers, nextProvider],
      activeProviderId: config.activeProviderId || id,
      activeModelId: config.activeModelId || nextProvider.models[0].id,
    });
  };

  const updateProvider = (
    pid: string,
    patch: Partial<ProviderConfig>
  ) => {
    if (!config) return;
    setConfig({
      ...config,
      providers: config.providers.map((p) =>
        p.id === pid ? { ...p, ...patch } : p
      ),
    });
  };

  const deleteProvider = (pid: string) => {
    if (!config || config.providers.length <= 1) return;
    const remaining = config.providers.filter((p) => p.id !== pid);
    const activeRemoved = config.activeProviderId === pid;
    setConfig({
      ...config,
      providers: remaining,
      activeProviderId: activeRemoved ? remaining[0].id : config.activeProviderId,
      activeModelId: activeRemoved
        ? remaining[0].models[0]?.id ?? ""
        : config.activeModelId,
    });
  };

  const addModel = (pid: string) => {
    if (!config) return;
    setConfig({
      ...config,
      providers: config.providers.map((p) =>
        p.id === pid
          ? {
              ...p,
              models: [
                ...p.models,
                {
                  id: "",
                  label: "新模型",
                  vision: false,
                  toolCalling: true,
                },
              ],
            }
          : p
      ),
    });
  };

  const scanModelsForProvider = async (
    provider: ProviderConfig,
    silentIfIncomplete = false
  ) => {
    const base = provider.baseUrl.trim();
    const key = provider.apiKey.trim();
    const isLocal =
      base.includes("127.0.0.1") || base.includes("localhost");

    if (!base || (silentIfIncomplete && !key && !isLocal)) {
      return;
    }

    setScanningPid(provider.id);
    setScanErrors((prev) => ({ ...prev, [provider.id]: "" }));

    try {
      const resp = await fetchProviderModels(base, key);
      setScannedModels((prev) => ({ ...prev, [provider.id]: resp.models }));
      setOpenPickerPid(provider.id);

      setConfig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          providers: prev.providers.map((p) => {
            if (p.id !== provider.id) return p;
            // Auto-populate directly when provider returns a small clean list (e.g. DeepSeek / Ollama)
            // or replace empty placeholder models
            const nonEmptyExisting = p.models.filter((m) => m.id.trim() !== "");
            let nextModels = nonEmptyExisting;
            if (resp.models.length <= 6 && nonEmptyExisting.length <= 1) {
              const merged = [...nonEmptyExisting];
              for (const dm of resp.models) {
                if (!merged.some((em) => em.id === dm.id)) {
                  merged.push(dm);
                }
              }
              nextModels = merged;
            } else if (nextModels.length === 0 && resp.models.length > 0) {
              nextModels = [resp.models[0]];
            }
            return {
              ...p,
              baseUrl: resp.normalizedBaseUrl || p.baseUrl,
              models: nextModels.length > 0 ? nextModels : p.models,
            };
          }),
        };
      });
    } catch (err) {
      if (!silentIfIncomplete) {
        setScanErrors((prev) => ({
          ...prev,
          [provider.id]: String(err),
        }));
      }
    } finally {
      setScanningPid((cur) => (cur === provider.id ? null : cur));
    }
  };

  const toggleScannedModel = (pid: string, dm: ModelConfig) => {
    if (!config) return;
    setConfig((prev) => {
      if (!prev) return prev;
      let nextActiveProvider = prev.activeProviderId;
      let nextActiveModel = prev.activeModelId;

      const nextProviders = prev.providers.map((p) => {
        if (p.id !== pid) return p;
        const exists = p.models.some((m) => m.id === dm.id);
        if (exists) {
          if (p.models.length <= 1) return p;
          const filtered = p.models.filter((m) => m.id !== dm.id);
          if (nextActiveProvider === pid && nextActiveModel === dm.id) {
            nextActiveModel = filtered[0]?.id ?? "";
          }
          return { ...p, models: filtered };
        } else {
          // Replace blank placeholder if present
          const cleaned = p.models.filter((m) => m.id.trim() !== "");
          if (!nextActiveModel) {
            nextActiveProvider = pid;
            nextActiveModel = dm.id;
          }
          return { ...p, models: [...cleaned, dm] };
        }
      });

      return {
        ...prev,
        providers: nextProviders,
        activeProviderId: nextActiveProvider,
        activeModelId: nextActiveModel,
      };
    });
  };

  const refreshRunningProcesses = async () => {
    const procs = await listRunningProcesses();
    setRunningProcs(procs);
  };

  const addBlacklistProcess = (procName: string) => {
    if (!config) return;
    const clean = procName.trim();
    if (!clean) return;
    const key = clean.toLowerCase().replace(/\.exe$/, "");
    const exists = config.mousePriority.blacklistProcesses.some(
      (p) => p.trim().toLowerCase().replace(/\.exe$/, "") === key
    );
    if (exists) return;
    commitConfig(
      {
        ...config,
        mousePriority: {
          ...config.mousePriority,
          blacklistProcesses: [
            ...config.mousePriority.blacklistProcesses,
            clean,
          ],
        },
      },
      `已在 ${clean} 中停用侧键`
    );
  };

  const removeBlacklistProcess = (procName: string) => {
    if (!config) return;
    commitConfig(
      {
        ...config,
        mousePriority: {
          ...config.mousePriority,
          blacklistProcesses: config.mousePriority.blacklistProcesses.filter(
            (p) => p !== procName
          ),
        },
      },
      "已移除侧键例外软件"
    );
  };

  const addDisabledProcess = (procName: string) => {
    if (!config) return;
    const clean = procName.trim();
    if (!clean) return;
    const key = clean.toLowerCase().replace(/\.exe$/, "");
    const exists = (config.mousePriority.disabledProcesses ?? []).some(
      (p) => p.trim().toLowerCase().replace(/\.exe$/, "") === key
    );
    if (exists) return;
    commitConfig(
      {
        ...config,
        mousePriority: {
          ...config.mousePriority,
          disabledProcesses: [
            ...(config.mousePriority.disabledProcesses ?? []),
            clean,
          ],
        },
      },
      `将在 ${clean} 中完全禁用 BTW-Float`
    );
  };

  const removeDisabledProcess = (procName: string) => {
    if (!config) return;
    commitConfig(
      {
        ...config,
        mousePriority: {
          ...config.mousePriority,
          disabledProcesses: (
            config.mousePriority.disabledProcesses ?? []
          ).filter((p) => p !== procName),
        },
      },
      "已移除完全禁用软件"
    );
  };

  const cardCls =
    "border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]";
  const rowCls = "border-slate-200/80 bg-slate-50/90";
  const inputCls =
    "border-slate-300/90 bg-white text-slate-900 placeholder:text-slate-400";
  const titleCls = "text-slate-900";
  const mutedCls = "text-slate-500";
  const iconAccentCls = "text-sky-600";

  if (!config) {
    return (
      <div
        style={{ colorScheme: "light" }}
        className="flex h-full items-center justify-center bg-[#f5f7fb] text-sm text-slate-600"
      >
        正在加载配置...
      </div>
    );
  }

  return (
    <div
      style={{ colorScheme: "light" }}
      className="flex h-full w-full flex-col bg-[#f5f7fb] text-slate-900"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200/90 bg-white/80 px-6 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-[15px] font-semibold leading-tight">
              BTW-Float 设置
            </h1>
            <p className={`text-[11.5px] ${mutedCls}`}>
              API Key 使用 Windows DPAPI 本地加密保存
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {savedToast && (
            <span className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs text-emerald-700">
              <Check className="h-3.5 w-3.5" />
              {savedToast}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-sky-400 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "保存中..." : "保存并生效"}</span>
          </button>
        </div>
      </div>

      {/* Main layout */}
      <div className="flex min-h-0 flex-1">
        {/* Sidebar tabs */}
        <nav className="w-44 shrink-0 space-y-1 border-r border-slate-200/90 bg-white/60 p-3">
          {[
            ...(config.enableAi
              ? [{ id: "models" as const, label: "模型与 API", icon: Sparkles }]
              : []),
            {
              id: "hotkeys" as const,
              label: config.enableAi ? "快捷键与侧键" : "快捷键与防冲突",
              icon: MousePointerClick,
            },
            { id: "ui" as const, label: "后台与交互", icon: Sliders },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] transition ${
                  active
                    ? "bg-sky-500/12 font-medium text-sky-700"
                    : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Content pane */}
        <div className="glass-scroll min-w-0 flex-1 overflow-y-auto p-6">
          {tab === "models" && config.enableAi && (
            <div className="space-y-5">
              {/* Quick presets */}
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-xs ${mutedCls}`}>快速添加模板：</span>
                {PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => addProvider(preset)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 transition hover:bg-slate-100"
                  >
                    + {preset.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => addProvider()}
                  className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs text-sky-700 transition hover:bg-sky-100"
                >
                  + 自定义
                </button>
              </div>

              {config.providers.map((provider) => (
                <div
                  key={provider.id}
                  className={`space-y-3 rounded-2xl border p-4 ${cardCls}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <input
                      type="text"
                      value={provider.name}
                      onChange={(e) =>
                        updateProvider(provider.id, { name: e.target.value })
                      }
                      className={`w-48 rounded-lg border px-2.5 py-1.5 text-sm font-medium outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                      placeholder="供应商名称"
                    />
                    {config.providers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => deleteProvider(provider.id)}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                        title="删除供应商"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={`mb-1 block text-[11.5px] ${mutedCls}`}>
                        Base URL（填完失焦自动修正 /v1 并扫描模型）
                      </label>
                      <input
                        type="text"
                        value={provider.baseUrl}
                        onChange={(e) =>
                          updateProvider(provider.id, {
                            baseUrl: e.target.value,
                          })
                        }
                        onBlur={() =>
                          void scanModelsForProvider(provider, true)
                        }
                        className={`w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                        placeholder="https://api.openai.com/v1"
                      />
                    </div>
                    <div>
                      <label className={`mb-1 block text-[11.5px] ${mutedCls}`}>
                        API Key（填完自动从接口拉取可用模型）
                      </label>
                      <div className="relative">
                        <input
                          type={showKeys[provider.id] ? "text" : "password"}
                          value={provider.apiKey}
                          onChange={(e) =>
                            updateProvider(provider.id, {
                              apiKey: e.target.value,
                            })
                          }
                          onBlur={() =>
                            void scanModelsForProvider(provider, true)
                          }
                          className={`w-full rounded-lg border py-1.5 pl-2.5 pr-8 text-xs outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                          placeholder="sk-..."
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setShowKeys((prev) => ({
                              ...prev,
                              [provider.id]: !prev[provider.id],
                            }))
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                          {showKeys[provider.id] ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Models list + Auto-discovery scanner */}
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`text-[11.5px] ${mutedCls}`}>
                          已启用模型列表
                        </span>
                        {scannedModels[provider.id] && (
                          <button
                            type="button"
                            onClick={() =>
                              setOpenPickerPid((cur) =>
                                cur === provider.id ? null : provider.id
                              )
                            }
                            className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700 transition hover:bg-emerald-100"
                          >
                            已发现 {scannedModels[provider.id].length} 个可用模型{" "}
                            {openPickerPid === provider.id ? "▲" : "▼"}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void scanModelsForProvider(provider, false)
                          }
                          disabled={scanningPid === provider.id}
                          className="flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11.5px] font-medium text-sky-700 transition hover:bg-sky-100 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${
                              scanningPid === provider.id ? "animate-spin" : ""
                            }`}
                          />
                          <span>
                            {scanningPid === provider.id
                              ? "扫描中..."
                              : "从 URL 扫描可用模型"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => addModel(provider.id)}
                          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-slate-600 transition hover:bg-slate-100"
                        >
                          <Plus className="h-3 w-3" /> 手动添加
                        </button>
                      </div>
                    </div>

                    {scanErrors[provider.id] && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 select-text">
                        {scanErrors[provider.id]}
                      </div>
                    )}

                    {/* Searchable Discovered Models Drawer */}
                    {openPickerPid === provider.id &&
                      scannedModels[provider.id] && (
                        <div className="space-y-2 rounded-xl border border-sky-200 bg-slate-50 p-3">
                          <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                              <input
                                type="text"
                                value={modelSearchQuery[provider.id] ?? ""}
                                onChange={(e) =>
                                  setModelSearchQuery((prev) => ({
                                    ...prev,
                                    [provider.id]: e.target.value,
                                  }))
                                }
                                placeholder="搜索扫描到的模型（如 deepseek / gemini / 4o / vl / qwen）..."
                                className={`w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => setOpenPickerPid(null)}
                              className="rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"
                            >
                              收起
                            </button>
                          </div>

                          <div className="glass-scroll max-h-48 space-y-1 overflow-y-auto pr-1">
                            {scannedModels[provider.id]
                              .filter((dm) => {
                                const q = (
                                  modelSearchQuery[provider.id] ?? ""
                                )
                                  .trim()
                                  .toLowerCase();
                                if (!q) return true;
                                return (
                                  dm.id.toLowerCase().includes(q) ||
                                  dm.label.toLowerCase().includes(q)
                                );
                              })
                              .map((dm) => {
                                const added = provider.models.some(
                                  (m) => m.id === dm.id
                                );
                                const isDefault =
                                  config.activeProviderId === provider.id &&
                                  config.activeModelId === dm.id;
                                return (
                                  <div
                                    key={dm.id}
                                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                                      added
                                        ? "border-sky-200/80 bg-sky-50 text-slate-900"
                                        : "border-slate-200/70 bg-white text-slate-700 hover:bg-slate-100"
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleScannedModel(provider.id, dm)
                                      }
                                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                    >
                                      <span
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                          added
                                            ? "border-sky-400 bg-sky-500 text-white"
                                            : "border-slate-300"
                                        }`}
                                      >
                                        {added && (
                                          <Check className="h-2.5 w-2.5" />
                                        )}
                                      </span>
                                      <span className="truncate font-mono">
                                        {dm.id}
                                      </span>
                                      {dm.vision && (
                                        <span className="shrink-0 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] text-violet-700">
                                          识图
                                        </span>
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!added) {
                                          toggleScannedModel(provider.id, dm);
                                        }
                                        setConfig((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                activeProviderId: provider.id,
                                                activeModelId: dm.id,
                                              }
                                            : prev
                                        );
                                      }}
                                      className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] transition ${
                                        isDefault
                                          ? "bg-sky-500 text-white"
                                          : "bg-slate-100 text-slate-600 hover:bg-sky-100 hover:text-sky-700"
                                      }`}
                                    >
                                      {isDefault ? "当前默认" : "直接选用"}
                                    </button>
                                  </div>
                                );
                              })}
                          </div>
                        </div>
                      )}

                    {/* Datalist for manual input autocomplete */}
                    {scannedModels[provider.id] && (
                      <datalist id={`models-datalist-${provider.id}`}>
                        {scannedModels[provider.id].map((dm) => (
                          <option key={dm.id} value={dm.id}>
                            {dm.label}
                          </option>
                        ))}
                      </datalist>
                    )}

                    {provider.models.map((m, idx) => {
                      const isActive =
                        config.activeProviderId === provider.id &&
                        config.activeModelId === m.id;
                      return (
                        <div
                          key={`${provider.id}-${idx}`}
                          className={`flex flex-wrap items-center gap-2 rounded-xl border p-2 ${rowCls}`}
                        >
                          <input
                            type="text"
                            list={`models-datalist-${provider.id}`}
                            value={m.id}
                            onChange={(e) => {
                              const nextModels = [...provider.models];
                              nextModels[idx] = { ...m, id: e.target.value };
                              updateProvider(provider.id, {
                                models: nextModels,
                              });
                            }}
                            placeholder="模型 ID（如 gpt-4o-mini）"
                            className={`min-w-[140px] flex-1 rounded-md border px-2 py-1 text-xs outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                          />
                          <input
                            type="text"
                            value={m.label}
                            onChange={(e) => {
                              const nextModels = [...provider.models];
                              nextModels[idx] = { ...m, label: e.target.value };
                              updateProvider(provider.id, {
                                models: nextModels,
                              });
                            }}
                            placeholder="显示名称"
                            className={`w-28 rounded-md border px-2 py-1 text-xs outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                          />
                          <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-700">
                            <input
                              type="checkbox"
                              checked={m.vision}
                              onChange={(e) => {
                                const nextModels = [...provider.models];
                                nextModels[idx] = {
                                  ...m,
                                  vision: e.target.checked,
                                };
                                updateProvider(provider.id, {
                                  models: nextModels,
                                });
                              }}
                            />
                            识图
                          </label>
                          <label
                            className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-700"
                            title="模型支持 OpenAI Function Calling（供 Agent 自主多轮联网检索）"
                          >
                            <input
                              type="checkbox"
                              checked={m.toolCalling}
                              onChange={(e) => {
                                const nextModels = [...provider.models];
                                nextModels[idx] = {
                                  ...m,
                                  toolCalling: e.target.checked,
                                };
                                updateProvider(provider.id, {
                                  models: nextModels,
                                });
                              }}
                            />
                            Agent工具
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setConfig({
                                ...config,
                                activeProviderId: provider.id,
                                activeModelId: m.id,
                              })
                            }
                            className={`rounded-md px-2 py-1 text-[11px] transition ${
                              isActive
                                ? "bg-sky-500/15 font-medium text-sky-700"
                                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            {isActive ? "默认" : "设为默认"}
                          </button>
                          {provider.models.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextModels = provider.models.filter(
                                  (_, i) => i !== idx
                                );
                                updateProvider(provider.id, {
                                  models: nextModels,
                                });
                              }}
                              className="rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === "hotkeys" && (
            <div className="space-y-5">
              {/* Section 1: Mouse Side Button (AI mode only) */}
              {config.enableAi && (
              <div className={`space-y-3.5 rounded-2xl border p-4 ${cardCls}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div
                      className={`flex items-center gap-2 text-sm font-medium ${titleCls}`}
                    >
                      <MousePointerClick className={`h-4 w-4 ${iconAccentCls}`} />
                      <span>鼠标侧键快捷问 AI</span>
                    </div>
                    <p className={`mt-0.5 text-xs ${mutedCls}`}>
                      选择用哪颗大拇指侧键呼出（点击即刻生效）
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setRecordingField(
                        recordingField === "mouseToggle" ? null : "mouseToggle"
                      )
                    }
                    className={`rounded-xl border px-3 py-1.5 text-xs transition ${
                      recordingField === "mouseToggle"
                        ? "border-sky-400 bg-sky-50 text-sky-700 animate-pulse"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {recordingField === "mouseToggle"
                      ? "请直接按一下你想用的鼠标侧键... (Esc 取消)"
                      : "分不清前/后？点此按一下侧键指定"}
                  </button>
                </div>

                {/* 2x2 Visual Mode Selector */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {MOUSE_SIDE_MODES.map((mode) => {
                    const currentRaw = config.hotkeys.mouseToggle.trim();
                    const isSelected =
                      currentRaw.toLowerCase() === mode.value.toLowerCase();
                    return (
                      <button
                        key={mode.title}
                        type="button"
                        onClick={() => {
                          setRecordingField(null);
                          commitConfig(
                            {
                              ...config,
                              hotkeys: {
                                ...config.hotkeys,
                                mouseToggle: mode.value,
                              },
                            },
                            mode.value
                              ? `已启用「${mode.title}」`
                              : "已关闭鼠标侧键触发"
                          );
                        }}
                        className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                          isSelected
                            ? "border-sky-400 bg-sky-50/90 shadow-xs"
                            : "border-slate-200 bg-slate-50/70 hover:border-slate-300 hover:bg-slate-100/80"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className={`text-[13px] font-medium ${titleCls}`}>
                              {mode.title}
                            </span>
                            {mode.badge && (
                              <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                                {mode.badge}
                              </span>
                            )}
                          </div>
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                              isSelected
                                ? "border-sky-400 bg-sky-500 text-white"
                                : "border-slate-300"
                            }`}
                          >
                            {isSelected && <Check className="h-2.5 w-2.5" />}
                          </span>
                        </div>
                        <p className={`text-[11.5px] leading-relaxed ${mutedCls}`}>
                          {mode.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Custom modifier + side-button banner if user recorded e.g. Alt+XButton1 */}
                {!MOUSE_SIDE_MODES.some(
                  (m) =>
                    m.value.toLowerCase() ===
                    config.hotkeys.mouseToggle.trim().toLowerCase()
                ) && (
                  <div className="flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-800">
                    <span>
                      当前已绑定组合侧键：
                      <strong className={`ml-1 font-semibold ${titleCls}`}>
                        {formatMouseComboLabel(config.hotkeys.mouseToggle)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        commitConfig(
                          {
                            ...config,
                            hotkeys: {
                              ...config.hotkeys,
                              mouseToggle: "XButton1/XButton2",
                            },
                          },
                          "已恢复默认双侧键模式"
                        )
                      }
                      className="text-sky-700 underline hover:text-sky-900"
                    >
                      切回默认
                    </button>
                  </div>
                )}

                {/* Clear 3-Scene Explanation + Inline Auto-Ask Switch */}
                {config.hotkeys.mouseToggle.trim() !== "" && (
                  <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/90 p-3">
                    <div className="text-[11.5px] font-medium text-slate-700">
                      按下鼠标侧键时会自动做什么？
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-2.5 py-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                            1. 选中文字后按
                          </span>
                          <span className="text-slate-700">
                            {config.ui.autoSubmitSelection
                              ? "自动提取选中词句，直接让 AI 翻译或解释"
                              : "自动提取选中词句填入输入框，等你输入问题"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[11px] ${mutedCls}`}>
                            直接解答
                          </span>
                          <ToggleSwitch
                            checked={config.ui.autoSubmitSelection}
                            onChange={(checked) =>
                              commitConfig(
                                {
                                  ...config,
                                  ui: {
                                    ...config.ui,
                                    autoSubmitSelection: checked,
                                  },
                                },
                                checked
                                  ? "划词按侧键将直接解答"
                                  : "划词按侧键将先等你输入问题"
                              )
                            }
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5">
                        <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-700">
                          2. 刚截完图后按
                        </span>
                        <span className="text-slate-600">
                          自动带上刚截好的图弹出输入框，等你提问
                        </span>
                      </div>

                      <div className="flex items-center gap-2 rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5">
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                          3. 平时直接按
                        </span>
                        <span className="text-slate-600">
                          在悬浮球旁随时打开 / 收起 AI 输入框
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Section 2: Keyboard Shortcuts & Presets */}
              <div className={`space-y-3.5 rounded-2xl border p-4 ${cardCls}`}>
                <div>
                  <div
                    className={`flex items-center gap-2 text-sm font-medium ${titleCls}`}
                  >
                    <Keyboard className={`h-4 w-4 ${iconAccentCls}`} />
                    <span>键盘快捷键方案与冲突管理</span>
                  </div>
                  <p className={`mt-0.5 text-xs ${mutedCls}`}>
                    可一键切换 BTW 原版 / QQ / Windows 截图习惯，或点击任意按键框自由录制（支持 Win 组合键、F1~F12 与 PrintScreen，按 Esc 取消）
                  </p>
                </div>

                {/* One-click shortcut style presets */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {SHORTCUT_PRESETS.map((preset) => {
                    const isActive =
                      normalizeShortcut(config.hotkeys.captureRegion) ===
                        normalizeShortcut(preset.captureRegion) &&
                      normalizeShortcut(config.hotkeys.pinClipboard) ===
                        normalizeShortcut(preset.pinClipboard);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setRecordingField(null);
                          commitConfig(
                            {
                              ...config,
                              hotkeys: {
                                ...config.hotkeys,
                                captureRegion: preset.captureRegion,
                                pinClipboard: preset.pinClipboard,
                                ...(config.enableAi
                                  ? {
                                      captureWindow: preset.captureWindow,
                                      togglePopup: preset.togglePopup,
                                    }
                                  : {}),
                              },
                            },
                            `已切换为「${preset.name}」`
                          );
                        }}
                        className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition ${
                          isActive
                            ? "border-sky-400 bg-sky-50/90 shadow-xs"
                            : "border-slate-200 bg-slate-50/70 hover:border-slate-300 hover:bg-slate-100/80"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1.5">
                          <span className={`text-xs font-medium ${titleCls}`}>
                            {preset.name}
                          </span>
                          <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                            {preset.badge}
                          </span>
                        </div>
                        <p className={`text-[11px] leading-snug ${mutedCls}`}>
                          {preset.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  {KEYBOARD_SHORTCUT_ITEMS.filter(
                    (item) => config.enableAi || !item.aiOnly
                  ).map((item) => {
                    const isRec = recordingField === item.field;
                    const rawVal = (config.hotkeys[item.field] ?? "").trim();
                    const defVal = config.enableAi
                      ? item.defaultValue
                      : item.liteDefaultValue;
                    const bindErr = bindResults.find(
                      (r) => r.action === item.field && !r.ok
                    );
                    const keys = rawVal ? rawVal.split("+") : [];
                    return (
                      <div
                        key={item.field}
                        className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
                          bindErr ? "border-rose-300 bg-rose-50/50" : rowCls
                        }`}
                      >
                        <div className="min-w-0">
                          <div className={`text-[13px] ${titleCls}`}>
                            {item.title}
                          </div>
                          <div className={`text-[11px] ${mutedCls}`}>
                            {bindErr?.error ? (
                              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                                <span className="text-rose-600">
                                  {bindErr.error}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void suggestAvailableHotkey(item.field).then(
                                      (cand) => {
                                        if (!cand) {
                                          showToast(
                                            "未探测到空闲推荐键，请手动录制其他组合键",
                                            2600
                                          );
                                          return;
                                        }
                                        commitConfig(
                                          {
                                            ...config,
                                            hotkeys: {
                                              ...config.hotkeys,
                                              [item.field]: cand,
                                            },
                                          },
                                          `已自动切换为无冲突快捷键 ${cand}`
                                        );
                                      }
                                    );
                                  }}
                                  className="rounded-md border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-700 transition hover:bg-sky-50"
                                >
                                  自动换可用键
                                </button>
                              </div>
                            ) : (
                              item.desc
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setRecordingField(isRec ? null : item.field)
                            }
                            className={`flex min-w-[136px] items-center justify-center gap-1 rounded-xl border px-3 py-1.5 text-xs transition ${
                              isRec
                                ? "border-sky-400 bg-sky-50 text-sky-700 animate-pulse"
                                : bindErr
                                ? "border-rose-300 bg-white text-rose-700 hover:bg-rose-50"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            {isRec ? (
                              <span>请按下组合键...</span>
                            ) : keys.length > 0 ? (
                              keys.map((k, i) => (
                                <span
                                  key={`${k}-${i}`}
                                  className="inline-flex items-center gap-1"
                                >
                                  {i > 0 && (
                                    <span className="text-slate-400">+</span>
                                  )}
                                  <kbd className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 shadow-2xs">
                                    {formatKeyCap(k)}
                                  </kbd>
                                </span>
                              ))
                            ) : (
                              <span className="text-slate-400">未设置</span>
                            )}
                          </button>

                          {rawVal !== defVal && (
                            <button
                              type="button"
                              onClick={() =>
                                commitConfig(
                                  {
                                    ...config,
                                    hotkeys: {
                                      ...config.hotkeys,
                                      [item.field]: defVal,
                                    },
                                  },
                                  `已恢复默认 ${defVal}`
                                )
                              }
                              title={`恢复默认 (${defVal})`}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-sky-700"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {rawVal && (
                            <button
                              type="button"
                              onClick={() =>
                                commitConfig(
                                  {
                                    ...config,
                                    hotkeys: {
                                      ...config.hotkeys,
                                      [item.field]: "",
                                    },
                                  },
                                  "已清空该快捷键"
                                )
                              }
                              title="清空此快捷键"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Section 3: Anti-conflict & App Exceptions */}
              <div className={`space-y-3 rounded-2xl border p-4 ${cardCls}`}>
                <div
                  className={`flex items-center gap-2 text-sm font-medium ${titleCls}`}
                >
                  <ShieldCheck className={`h-4 w-4 ${iconAccentCls}`} />
                  <span>游戏与软件防误触</span>
                </div>

                <div
                  className={`flex items-center justify-between gap-4 rounded-xl border px-3.5 py-2.5 ${rowCls}`}
                >
                  <div>
                    <div className={`text-[13px] ${titleCls}`}>
                      全屏游戏 / 全屏看视频时自动暂停侧键
                    </div>
                    <div className={`text-[11px] ${mutedCls}`}>
                      全屏画面下自动忽略鼠标侧键，绝不切出游戏或打断观影
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={config.mousePriority.passthroughFullscreen}
                    onChange={(checked) =>
                      commitConfig({
                        ...config,
                        mousePriority: {
                          ...config.mousePriority,
                          passthroughFullscreen: checked,
                        },
                      })
                    }
                  />
                </div>

                <ProcessPickerSection
                  title="在指定软件里完全禁用 BTW-Float（游戏免打扰）"
                  desc="切换到这些软件时自动隐藏悬浮球与悬浮窗，并暂停全部快捷键与侧键；切回其他软件后自动恢复"
                  accent="rose"
                  processes={config.mousePriority.disabledProcesses ?? []}
                  runningProcs={runningProcs}
                  onRefreshRunning={refreshRunningProcesses}
                  onAdd={addDisabledProcess}
                  onRemove={removeDisabledProcess}
                />

                <ProcessPickerSection
                  title="在指定软件里仅禁用鼠标侧键"
                  desc="若某个软件本身要用侧键，加到这里即可放行侧键，悬浮球与键盘快捷键仍可正常使用"
                  accent="sky"
                  processes={config.mousePriority.blacklistProcesses}
                  runningProcs={runningProcs}
                  onRefreshRunning={refreshRunningProcesses}
                  onAdd={addBlacklistProcess}
                  onRemove={removeBlacklistProcess}
                />
              </div>
            </div>
          )}

          {tab === "ui" && (
            <div className={`space-y-3 rounded-2xl border p-4 ${cardCls}`}>
              <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-sky-800">
                {config.enableAi
                  ? "BTW-Float 默认在后台常驻运行（任务管理器归类为「后台进程」，不占用任务栏与 Alt+Tab 列表）。关闭设置或问答框后会继续留在后台；如需彻底退出，请右键托盘图标选择「退出 BTW-Float」。"
                  : "当前处于极简截图贴图模式（无 AI 纯净态）：静默驻留系统托盘，左键点托盘图标或按快捷键即可截屏，所有 AI 入口与剪贴板监听均已关闭。"}
              </div>

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] font-medium ${titleCls}`}>
                    启用 AI 悬浮球与问答能力（enableAI）
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    关闭后自动隐藏所有「问 AI」入口、模型设置与剪贴板监听，变身为极简纯净截图贴图工具
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.enableAi}
                  onChange={(checked) => {
                    commitConfig(
                      {
                        ...config,
                        enableAi: checked,
                        ui: {
                          ...config.ui,
                          showBall: checked ? config.ui.showBall : false,
                        },
                      },
                      checked
                        ? "已开启完整 AI 悬浮球能力"
                        : "已切换为纯净截图贴图模式"
                    );
                  }}
                />
              </div>

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>显示桌面悬浮球</div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    {config.enableAi
                      ? "默认开启，可在此或点击系统托盘图标随时隐藏；隐藏后仍可通过鼠标侧键、快捷键或托盘图标呼出"
                      : "纯净模式下默认关闭以保持桌面清爽；开启后单击悬浮球可直接触发区域截图"}
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.showBall}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, showBall: checked },
                    })
                  }
                />
              </div>

              {config.ui.showBall && (
              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>悬浮球贴边半隐藏</div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    拖至屏幕左右边缘时自动收起大半，鼠标移过去再滑出
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.ballAutoHideEdge}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, ballAutoHideEdge: checked },
                    })
                  }
                />
              </div>
              )}

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>开机自动启动</div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    开机后自动在系统托盘后台静默常驻
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.autostart}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, autostart: checked },
                    })
                  }
                />
              </div>

              {config.enableAi && (
              <>
              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>
                    点击外部自动收起并清空对话
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    未点击图钉固定时，点窗口外面自动隐藏并清空本次提问
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.popupAutoHideOnBlur}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, popupAutoHideOnBlur: checked },
                    })
                  }
                />
              </div>

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>
                    划词后按侧键直接自动问 AI
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    选中文字按侧键立刻翻译/解释（关闭则先填入输入框等你提问）
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.autoSubmitSelection}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, autoSubmitSelection: checked },
                    })
                  }
                />
              </div>

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>
                    默认开启免费联网搜索
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    AI 需要查最新资料时自动联网检索并整合进回答
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.defaultWebSearch}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, defaultWebSearch: checked },
                    })
                  }
                />
              </div>

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>
                    显示联网搜索的参考网站来源
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    默认关闭以保持回答界面清爽；开启后在回答底部显示参考网页链接
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.ui.showSearchSources}
                  onChange={(checked) =>
                    commitConfig({
                      ...config,
                      ui: { ...config.ui, showSearchSources: checked },
                    })
                  }
                />
              </div>

              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${rowCls}`}
              >
                <div>
                  <div className={`text-[13px] ${titleCls}`}>
                    截图自动附带有效时间（秒）
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    刚截完图多少秒内按侧键会自动挂上这张图（每张图只自动挂一次）
                  </div>
                </div>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={config.ui.clipboardImageFreshnessSecs}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      ui: {
                        ...config.ui,
                        clipboardImageFreshnessSecs: Math.max(
                          5,
                          Number(e.target.value) || 60
                        ),
                      },
                    })
                  }
                  onBlur={() => commitConfig(config)}
                  className={`w-20 rounded-lg border px-2.5 py-1 text-center text-xs outline-none select-text ${inputCls}`}
                />
              </div>

              {/* Customizable quick suggestion prompts */}
              <div className={`space-y-2 rounded-xl border p-3.5 ${rowCls}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className={`text-[13px] ${titleCls}`}>常用快捷提问词</div>
                    <div className={`text-[11px] ${mutedCls}`}>
                      平时直接打开输入框时，在下方显示的快捷问题按钮
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig({
                        ...config,
                        ui: {
                          ...config.ui,
                          quickPrompts: [...config.ui.quickPrompts, ""],
                        },
                      })
                    }
                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-sky-600 hover:bg-sky-50"
                  >
                    <Plus className="h-3 w-3" /> 添加
                  </button>
                </div>

                <div className="space-y-1.5">
                  {config.ui.quickPrompts.map((prompt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={prompt}
                        onChange={(e) => {
                          const next = [...config.ui.quickPrompts];
                          next[idx] = e.target.value;
                          setConfig({
                            ...config,
                            ui: { ...config.ui, quickPrompts: next },
                          });
                        }}
                        placeholder="输入快捷提问..."
                        className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none focus:border-sky-400/60 select-text ${inputCls}`}
                      />
                      {config.ui.quickPrompts.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            commitConfig({
                              ...config,
                              ui: {
                                ...config.ui,
                                quickPrompts: config.ui.quickPrompts.filter(
                                  (_, i) => i !== idx
                                ),
                              },
                            })
                          }
                          className="rounded p-1 text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
