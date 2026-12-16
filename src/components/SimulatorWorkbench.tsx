import React, { useState } from 'react';
import {
  Bug,
  ChevronRight,
  Clock,
  Cpu,
  Eye,
  FolderGit2,
  GitBranch,
  Layers,
  Moon,
  Play,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Square,
  Sun,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  buildRestartCommand,
  classifyFileChange,
  classifyFlutterLog,
  formatAgentFixPrompt,
  type FlutterLogEntry,
} from '../utils/flutterMachine';

interface TerminalLogLine {
  id: string;
  prefix: string;
  text: string;
  tone: 'prompt' | 'agent' | 'rpc';
}

interface InspectedWidget {
  name: string;
  fileRef: string;
  constraints: string;
  size: string;
}

interface SimulatorWorkbenchProps {
  pluginName: string;
}

const WORKTREES = [
  { branch: 'feat/checkout-card', agent: 'Claude Code', task: '重构结算卡片与支付栏' },
  { branch: 'fix/profile-overflow', agent: 'Codex', task: '修复个人页列表换行' },
] as const;

const INITIAL_LOGS: FlutterLogEntry[] = [
  classifyFlutterLog(
    'A RenderFlex overflowed by 24.0 pixels on the right at lib/widgets/cart_bar.dart:88:12',
    '09:42:10',
    'log-init-overflow'
  ),
  classifyFlutterLog(
    'Flutter DevTools / VM Service listening on ws://127.0.0.1:59412/ws',
    '09:42:08',
    'log-init-vm'
  ),
];

const INITIAL_TERMINAL: TerminalLogLine[] = [
  {
    id: 't-1',
    prefix: 'claude@feat/checkout-card',
    text: '正在等待开发指令。插件可调用 terminal.sendText 直接注入修复上下文到本终端。',
    tone: 'agent',
  },
];

export const SimulatorWorkbench: React.FC<SimulatorWorkbenchProps> = ({ pluginName }) => {
  const [worktree, setWorktree] = useState<'feat/checkout-card' | 'fix/profile-overflow'>(
    'feat/checkout-card'
  );
  const [device, setDevice] = useState<'iPhone 16 Pro' | 'Pixel 9' | 'macOS'>('iPhone 16 Pro');
  const [isRunning, setIsRunning] = useState(true);
  const [isReloading, setIsReloading] = useState(false);

  // Flutter app state (persists on Hot Reload, resets on Hot Restart)
  const [itemCount, setItemCount] = useState(2);
  const [cardRadius, setCardRadius] = useState<8 | 16>(8);
  const [hasOverflowBug, setHasOverflowBug] = useState(true);

  // OrcaFlutter official panel tabs & toggles
  const [panelTab, setPanelTab] = useState<'toggles' | 'logs'>('toggles');
  const [inspectMode, setInspectMode] = useState(false);
  const [debugPaint, setDebugPaint] = useState(false);
  const [slowAnim, setSlowAnim] = useState(false);
  const [perfOverlay, setPerfOverlay] = useState(false);
  const [phoneDark, setPhoneDark] = useState(false);
  const [textScale, setTextScale] = useState<1 | 1.35>(1);
  const [phoneLocale, setPhoneLocale] = useState<'zh' | 'en'>('zh');

  const [inspectedWidget, setInspectedWidget] = useState<InspectedWidget | null>(null);
  const [logs, setLogs] = useState<FlutterLogEntry[]>(INITIAL_LOGS);
  const [logFilter, setLogFilter] = useState<'all' | 'issues' | 'reload'>('all');
  const [terminalLines, setTerminalLines] = useState<TerminalLogLine[]>(INITIAL_TERMINAL);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);

  const addLog = (raw: string) => {
    const timestamp = new Date().toLocaleTimeString('en-US', { hour12: false });
    const entry = classifyFlutterLog(
      raw,
      timestamp,
      `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    );
    setLogs((prev) => [entry, ...prev].slice(0, 60));
  };

  const triggerSyncFlash = (fullRestart: boolean, reason: string) => {
    if (!isRunning) return;
    setIsReloading(true);
    const rpc = buildRestartCommand(
      Math.floor(Math.random() * 900) + 100,
      'app-1',
      fullRestart,
      reason
    );

    setTimeout(() => {
      setIsReloading(false);
      if (fullRestart) {
        setItemCount(0);
        addLog(`Restarted application in 890ms (${rpc.method}, fullRestart: true).`);
      } else {
        addLog(`Reloaded 3 of 542 libraries in 240ms (${rpc.method}, fullRestart: false).`);
      }
    }, 220);
  };

  const handleToggleRun = () => {
    if (isRunning) {
      setIsRunning(false);
      setInspectMode(false);
      addLog('Application detached from Orca Worker.');
    } else {
      setIsRunning(true);
      setItemCount(0);
      addLog(`Launching lib/main.dart on ${device} (branch: ${worktree})...`);
    }
  };

  const runAgentTerminalAction = (
    promptText: string,
    filePath: string,
    simulatedContent: string
  ) => {
    const action = classifyFileChange(filePath, simulatedContent);
    let replyText = '';
    if (promptText.includes('Overflow') || promptText.includes('overflowed')) {
      setHasOverflowBug(false);
      replyText = `已修改 ${filePath}（使用 Flexible 约束宽度），Worker 监听到保存后自动执行 ${action}。`;
    } else if (promptText.includes('圆角') || promptText.includes('ProductSummaryCard')) {
      setCardRadius((prev) => (prev === 8 ? 16 : 8));
      replyText = `已更新 ${filePath} 圆角样式并保留状态（数量=${itemCount}），Worker 自动触发 ${action}。`;
    } else if (action === 'pub-get') {
      replyText = `检测到 pubspec.yaml 依赖变动，自动执行 flutter pub get 并升级为 hot-restart。`;
    } else if (action === 'hot-restart') {
      replyText = `检测到 initState 结构变动，自动升级为 hot-restart。`;
    } else {
      replyText = `已应用代码更改并触发 ${action}。`;
    }

    const fullRestart = action === 'hot-restart' || action === 'pub-get';
    const rpc = buildRestartCommand(42, 'app-1', fullRestart, 'agent-auto-sync');

    setTerminalLines((prev) => [
      ...prev,
      {
        id: `tp-${Date.now()}`,
        prefix: `orca.host.call('terminal.sendText')`,
        text: promptText,
        tone: 'prompt',
      },
      {
        id: `ta-${Date.now() + 1}`,
        prefix: `agent@${worktree}`,
        text: replyText,
        tone: 'agent',
      },
      {
        id: `tr-${Date.now() + 2}`,
        prefix: `${pluginName} Worker`,
        text: JSON.stringify(rpc),
        tone: 'rpc',
      },
    ]);

    setHandoffNotice('已通过 terminal.sendText 注入当前 Orca 原生 Agent 终端并自动同步。');
    setTimeout(() => setHandoffNotice(null), 2600);

    if (isRunning && action !== 'ignore') {
      triggerSyncFlash(fullRestart, `agent:${action}`);
    }
  };

  const handleInspectClick = (widget: InspectedWidget) => {
    if (!inspectMode) return;
    setInspectedWidget(widget);
  };

  const handleSendInspectedToOrcaTerminal = () => {
    if (!inspectedWidget) return;
    const text = `检查 ${inspectedWidget.fileRef} 中的 ${inspectedWidget.name}（${inspectedWidget.constraints}，尺寸 ${inspectedWidget.size}）并优化布局间距。`;
    runAgentTerminalAction(
      text,
      inspectedWidget.fileRef.split(':')[0],
      'EdgeInsets.symmetric(horizontal: 16)'
    );
    setInspectMode(false);
  };

  const handleAskAgentFixLog = (entry: FlutterLogEntry) => {
    const prompt = formatAgentFixPrompt(entry);
    runAgentTerminalAction(
      prompt,
      entry.fileRef?.split(':')[0] || 'lib/widgets/cart_bar.dart',
      'Flexible(child: Text(...))'
    );
  };

  const filteredLogs = logs.filter((item) => {
    if (logFilter === 'issues') return item.severity === 'error' || item.severity === 'warning';
    if (logFilter === 'reload') return item.severity === 'reload';
    return true;
  });

  const issueCount = logs.filter((l) => l.severity === 'error' || l.severity === 'warning').length;

  return (
    <div className="bg-[#141418] border border-zinc-800 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
      {/* Pane 1: Orca Native Worktree Sidebar + Agent Terminal Pane */}
      <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-zinc-800 flex flex-col bg-[#111115]">
        {/* Orca Worktrees Selector */}
        <div className="p-3 border-b border-zinc-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <FolderGit2 className="w-3.5 h-3.5 text-zinc-400" />
              <span>Orca 原生 Worktrees</span>
            </div>
            <span className="text-[11px] font-mono text-zinc-500">Local Mac</span>
          </div>

          <div className="space-y-1">
            {WORKTREES.map((wt) => {
              const active = worktree === wt.branch;
              return (
                <button
                  key={wt.branch}
                  type="button"
                  onClick={() => {
                    setWorktree(wt.branch);
                    addLog(`Switched bound Orca worktree to ${wt.branch}`);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-md border text-xs transition-colors ${
                    active
                      ? 'bg-zinc-800/90 border-zinc-700 text-zinc-100'
                      : 'bg-transparent border-transparent text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium flex items-center gap-1.5 truncate">
                      <GitBranch className="w-3 h-3 text-sky-400 shrink-0" />
                      {wt.branch}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500 shrink-0">{wt.agent}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-0.5 truncate">{wt.task}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Native Orca Agent Terminal Simulation (Target of terminal.sendText) */}
        <div className="px-3 py-2 border-b border-zinc-800 flex items-center justify-between gap-2 bg-[#16161B]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
            <Terminal className="w-3.5 h-3.5 text-zinc-400" />
            <span>Orca 原生 Agent 终端</span>
          </div>
          <span className="text-[11px] font-mono text-zinc-500">terminal.sendText 目标</span>
        </div>

        {/* One-Click Agent Edit Simulation Triggers */}
        <div className="px-3 py-2.5 border-b border-zinc-800 bg-[#141418] space-y-1.5">
          <p className="text-[11px] text-zinc-400">模拟 Agent 在当前分支修改代码并触发自动同步</p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                runAgentTerminalAction(
                  '将商品卡片改为 16px 圆角',
                  'lib/widgets/product_card.dart',
                  'BorderRadius.circular(16)'
                )
              }
              className="px-2.5 py-1.5 text-xs font-medium bg-zinc-900 border border-zinc-800 rounded-md text-zinc-200 hover:border-sky-500 hover:text-sky-400 text-left whitespace-nowrap truncate transition-colors"
            >
              改 UI → Hot Reload
            </button>
            <button
              type="button"
              onClick={() =>
                runAgentTerminalAction(
                  '修复底部栏 RenderFlex 溢出',
                  'lib/widgets/cart_bar.dart',
                  'Flexible(child: Text(label))'
                )
              }
              className="px-2.5 py-1.5 text-xs font-medium bg-zinc-900 border border-zinc-800 rounded-md text-zinc-200 hover:border-sky-500 hover:text-sky-400 text-left whitespace-nowrap truncate transition-colors"
            >
              修 Overflow → 重载
            </button>
            <button
              type="button"
              onClick={() =>
                runAgentTerminalAction(
                  '在 initState 初始化动画',
                  'lib/pages/checkout_page.dart',
                  'void initState() {}'
                )
              }
              className="px-2.5 py-1.5 text-xs font-medium bg-zinc-900 border border-zinc-800 rounded-md text-zinc-200 hover:border-sky-500 hover:text-sky-400 text-left whitespace-nowrap truncate transition-colors"
            >
              改 initState → Restart
            </button>
            <button
              type="button"
              onClick={() =>
                runAgentTerminalAction(
                  '在 pubspec.yaml 加依赖',
                  'pubspec.yaml',
                  'dependencies:\n  lucide_icons: ^0.257.0'
                )
              }
              className="px-2.5 py-1.5 text-xs font-medium bg-zinc-900 border border-zinc-800 rounded-md text-zinc-200 hover:border-sky-500 hover:text-sky-400 text-left whitespace-nowrap truncate transition-colors"
            >
              改依赖 → Pub Get
            </button>
          </div>
        </div>

        {/* Terminal Stream */}
        <div className="p-3 space-y-2.5 flex-1 min-h-[280px] max-h-[420px] overflow-y-auto font-mono text-xs bg-[#0B0B0E]">
          {terminalLines.map((line) => (
            <div key={line.id} className="space-y-1">
              <p
                className={`text-[11px] ${
                  line.tone === 'prompt'
                    ? 'text-sky-400'
                    : line.tone === 'rpc'
                    ? 'text-emerald-400'
                    : 'text-zinc-500'
                }`}
              >
                {line.prefix}
              </p>
              <p
                className={`leading-relaxed whitespace-pre-wrap break-words ${
                  line.tone === 'rpc'
                    ? 'text-zinc-400 bg-zinc-900/90 border border-zinc-800 p-2 rounded'
                    : 'text-zinc-200'
                }`}
              >
                {line.text}
              </p>
            </div>
          ))}
        </div>

        {handoffNotice && (
          <div className="px-3 py-2 bg-sky-950/60 border-t border-sky-800 text-xs text-sky-300">
            {handoffNotice}
          </div>
        )}
      </aside>

      {/* Pane 2: Flutter Simulator + Docked Official Toolbar */}
      <section className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-zinc-800 flex flex-col bg-[#16161A]">
        {/* Toolbar Header */}
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-zinc-100 truncate">
              {pluginName} · 模拟器工具栏
            </h2>
          </div>
          <select
            aria-label="选择目标调试设备"
            value={device}
            onChange={(e) => setDevice(e.target.value as 'iPhone 16 Pro' | 'Pixel 9' | 'macOS')}
            className="text-xs font-mono bg-zinc-900 border border-zinc-700 rounded-md px-2 py-1 text-zinc-200 focus:outline-none focus:ring-2 focus:ring-sky-500"
          >
            <option value="iPhone 16 Pro">iPhone 16 Pro</option>
            <option value="Pixel 9">Pixel 9</option>
            <option value="macOS">macOS Desktop</option>
          </select>
        </div>

        {/* Official-Style Compact Dark Debug Toolbar */}
        <div className="px-3 py-2.5 bg-[#121216] border-b border-zinc-800 space-y-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleRun}
              aria-label={isRunning ? 'Stop Flutter App' : 'Run Flutter App'}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isRunning
                  ? 'bg-red-950/70 text-red-300 border border-red-800/80 hover:bg-red-900/70'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {isRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isRunning ? 'Stop' : 'Run'}
            </button>

            <button
              type="button"
              disabled={!isRunning}
              onClick={() => triggerSyncFlash(false, 'toolbar-hot-reload')}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Zap className="w-3.5 h-3.5" />
              Hot Reload
            </button>

            <button
              type="button"
              disabled={!isRunning}
              onClick={() => triggerSyncFlash(true, 'toolbar-hot-restart')}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-900 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Hot Restart
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              disabled={!isRunning}
              aria-pressed={inspectMode}
              onClick={() => {
                setInspectMode((v) => !v);
                if (inspectMode) setInspectedWidget(null);
              }}
              className={`px-2 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                inspectMode
                  ? 'bg-sky-600 text-white'
                  : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40'
              }`}
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              Inspect
            </button>

            <button
              type="button"
              disabled={!isRunning}
              aria-pressed={debugPaint}
              onClick={() => setDebugPaint((v) => !v)}
              className={`px-2 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                debugPaint
                  ? 'bg-sky-600 text-white'
                  : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              Debug Paint
            </button>

            <button
              type="button"
              disabled={!isRunning}
              aria-pressed={slowAnim}
              onClick={() => setSlowAnim((v) => !v)}
              className={`px-2 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                slowAnim
                  ? 'bg-sky-600 text-white'
                  : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              Slow Anim
            </button>

            <button
              type="button"
              disabled={!isRunning}
              aria-pressed={perfOverlay}
              onClick={() => setPerfOverlay((v) => !v)}
              className={`px-2 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                perfOverlay
                  ? 'bg-sky-600 text-white'
                  : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              Perf
            </button>
          </div>
        </div>

        {/* Device Viewport */}
        <div className="p-5 bg-[#0D0D10] flex-1 flex flex-col items-center justify-center">
          <div
            data-testid="flutter-simulator-device"
            className={`w-full max-w-[308px] rounded-[28px] border-[5px] border-zinc-700 overflow-hidden transition-colors ${
              phoneDark ? 'bg-zinc-950 text-zinc-100' : 'bg-white text-slate-900'
            }`}
          >
            <div className="px-5 pt-2.5 pb-2 flex items-center justify-between text-[11px] font-mono opacity-75">
              <span>9:41</span>
              <span>{device}</span>
            </div>

            {!isRunning ? (
              <div className="h-[340px] flex flex-col items-center justify-center p-6 text-center">
                <p className="text-sm font-medium mb-2">Flutter 应用未运行</p>
                <p className="text-xs opacity-70 mb-4">点击上方 Run 通过 Orca Worker 启动当前 Worktree。</p>
                <button
                  type="button"
                  onClick={handleToggleRun}
                  className="px-3 py-1.5 bg-sky-600 text-white text-xs font-medium rounded-md"
                >
                  立即运行
                </button>
              </div>
            ) : (
              <div className="relative p-4 space-y-3 min-h-[340px]">
                {isReloading && (
                  <div className="absolute inset-x-3 top-2 z-20 px-3 py-1.5 rounded-md bg-sky-600 text-white text-xs font-medium flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    正在同步 Dart VM...
                  </div>
                )}

                {perfOverlay && (
                  <div className="p-2 rounded bg-zinc-900/95 text-emerald-400 text-[10px] font-mono flex items-center justify-between">
                    <span>UI: 4.2ms · 60fps</span>
                    <span>Raster: 6.1ms</span>
                  </div>
                )}

                {/* App Bar */}
                <div
                  onClick={() =>
                    handleInspectClick({
                      name: 'CheckoutAppBar',
                      fileRef: 'lib/pages/checkout_page.dart:24:10',
                      constraints: 'BoxConstraints(w=298.0, h=48.0)',
                      size: '298 x 48',
                    })
                  }
                  className={`flex items-center justify-between pb-2 border-b ${
                    phoneDark ? 'border-zinc-800' : 'border-slate-200'
                  } ${debugPaint ? 'outline outline-1 outline-cyan-500' : ''} ${
                    inspectMode ? 'cursor-crosshair hover:ring-2 hover:ring-amber-500 rounded' : ''
                  }`}
                >
                  <span style={{ fontSize: `${14 * textScale}px` }} className="font-semibold">
                    {phoneLocale === 'zh' ? '确认订单' : 'Checkout'}
                  </span>
                  <span className="text-xs font-mono opacity-60">DEBUG</span>
                </div>

                {/* Product Summary Card */}
                <div
                  onClick={() =>
                    handleInspectClick({
                      name: 'ProductSummaryCard',
                      fileRef: 'lib/widgets/product_card.dart:41:12',
                      constraints: 'BoxConstraints(0.0<=w<=270.0, unbdd)',
                      size: '270 x 118',
                    })
                  }
                  style={{ borderRadius: `${cardRadius}px` }}
                  className={`p-3.5 border transition-all ${slowAnim ? 'duration-700' : 'duration-150'} ${
                    phoneDark ? 'bg-zinc-900 border-zinc-800' : 'bg-slate-50 border-slate-200'
                  } ${debugPaint ? 'outline outline-1 outline-pink-500' : ''} ${
                    inspectMode ? 'cursor-crosshair hover:ring-2 hover:ring-amber-500' : ''
                  }`}
                >
                  <p style={{ fontSize: `${13 * textScale}px` }} className="font-semibold">
                    {phoneLocale === 'zh' ? 'Orca 机械键盘套装' : 'Orca Mechanical Kit'}
                  </p>
                  <p className="text-xs opacity-70 mt-0.5 font-mono tabular-nums">
                    ¥ 699.00 · Radius {cardRadius}px
                  </p>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-xs opacity-75 whitespace-nowrap">
                      {phoneLocale === 'zh' ? '数量（热重载保状态）' : 'Qty (State)'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="减少数量"
                        onClick={(e) => {
                          e.stopPropagation();
                          setItemCount((c) => Math.max(0, c - 1));
                        }}
                        className="w-7 h-7 rounded border border-slate-300 dark:border-zinc-700 text-xs font-mono flex items-center justify-center hover:bg-sky-600 hover:text-white transition-colors"
                      >
                        -
                      </button>
                      <span
                        data-testid="flutter-counter-value"
                        className="w-6 text-center text-sm font-mono font-semibold tabular-nums"
                      >
                        {itemCount}
                      </span>
                      <button
                        type="button"
                        aria-label="增加数量"
                        onClick={(e) => {
                          e.stopPropagation();
                          setItemCount((c) => c + 1);
                        }}
                        className="w-7 h-7 rounded border border-slate-300 dark:border-zinc-700 text-xs font-mono flex items-center justify-center hover:bg-sky-600 hover:text-white transition-colors"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {/* Cart Bar */}
                <div
                  onClick={() =>
                    handleInspectClick({
                      name: 'CartActionRow',
                      fileRef: 'lib/widgets/cart_bar.dart:88:12',
                      constraints: 'BoxConstraints(w=270.0, h=48.0)',
                      size: hasOverflowBug ? '294 x 48 (OVERFLOW)' : '270 x 48',
                    })
                  }
                  className={`p-3 rounded-lg border flex items-center justify-between gap-2 ${
                    phoneDark ? 'bg-zinc-900 border-zinc-800' : 'bg-white border-slate-200'
                  } ${debugPaint ? 'outline outline-1 outline-cyan-500' : ''} ${
                    inspectMode ? 'cursor-crosshair hover:ring-2 hover:ring-amber-500' : ''
                  }`}
                >
                  <p className="text-xs font-mono tabular-nums font-semibold truncate">
                    {phoneLocale === 'zh' ? '合计' : 'Total'}: ¥ {(itemCount * 699).toLocaleString()}
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-3 py-1.5 rounded-md bg-sky-600 text-white text-xs font-medium whitespace-nowrap">
                      {phoneLocale === 'zh' ? '立即结算' : 'Pay Now'}
                    </span>
                    {hasOverflowBug && (
                      <span
                        title="RenderFlex overflowed by 24px"
                        className="px-1.5 py-1 text-[10px] font-mono font-bold bg-amber-400 text-slate-950 rounded border border-slate-900"
                      >
                        +24px
                      </span>
                    )}
                  </div>
                </div>

                {hasOverflowBug && (
                  <p className="text-[11px] font-mono text-amber-600">
                    RenderFlex overflowed by 24px · 点右侧诊断卡片可直推终端修复
                  </p>
                )}
              </div>
            )}
          </div>

          {inspectedWidget && (
            <div className="mt-4 w-full bg-[#18181D] border border-zinc-700 rounded-lg p-3">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs font-semibold text-zinc-100 font-mono">
                  {inspectedWidget.name}
                </span>
                <span className="text-[11px] font-mono text-zinc-400">{inspectedWidget.size}</span>
              </div>
              <p className="text-[11px] font-mono text-zinc-400 mb-1">{inspectedWidget.fileRef}</p>
              <p className="text-[11px] font-mono text-zinc-500 mb-2.5">
                {inspectedWidget.constraints}
              </p>
              <button
                type="button"
                onClick={handleSendInspectedToOrcaTerminal}
                className="w-full py-1.5 px-3 bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium rounded-md flex items-center justify-center gap-1.5 transition-colors"
              >
                通过 terminal.sendText 注入 Orca 终端
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Pane 3: Orca Official Component Catalog Preview (Card / Switch / Tabs / Badge) */}
      <section className="lg:col-span-3 flex flex-col bg-[#141418]">
        <div className="px-3 py-2.5 border-b border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-zinc-900 p-0.5 rounded-md border border-zinc-800">
            <button
              type="button"
              onClick={() => setPanelTab('toggles')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                panelTab === 'toggles' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              官方面板控件
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('logs')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                panelTab === 'logs' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              诊断 ({issueCount})
            </button>
          </div>
          {panelTab === 'logs' && (
            <button
              type="button"
              aria-label="清空日志"
              onClick={() => setLogs([])}
              className="text-xs text-zinc-400 hover:text-zinc-100 flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空
            </button>
          )}
        </div>

        {panelTab === 'toggles' ? (
          <div className="p-3.5 space-y-3 flex-1">
            <p className="text-xs text-zinc-400">
              以下直接对应 <span className="font-mono text-zinc-200">from &apos;orca&apos;</span> 的官方 <span className="font-mono text-zinc-200">Card / Switch / Select</span> 原生渲染样式：
            </p>

            {/* Official Orca Card + Switch Group */}
            <div className="bg-[#18181D] border border-zinc-800 rounded-lg divide-y divide-zinc-800">
              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-zinc-200">暗黑模式覆盖</p>
                  <p className="text-[11px] font-mono text-zinc-500">brightnessOverride</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={phoneDark}
                  aria-label="暗黑模式覆盖"
                  onClick={() => setPhoneDark((d) => !d)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                    phoneDark
                      ? 'bg-sky-600 border-sky-500 text-white'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-300'
                  }`}
                >
                  {phoneDark ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
                  {phoneDark ? 'Dark' : 'Light'}
                </button>
              </div>

              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-zinc-200">无障碍字号缩放</p>
                  <p className="text-[11px] font-mono text-zinc-500">textScaleFactor</p>
                </div>
                <button
                  type="button"
                  onClick={() => setTextScale((s) => (s === 1 ? 1.35 : 1))}
                  className="px-2.5 py-1 rounded-md text-xs font-mono bg-zinc-900 border border-zinc-700 text-zinc-200 hover:border-zinc-500"
                >
                  {textScale}x
                </button>
              </div>

              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-zinc-200">本地化语言切换</p>
                  <p className="text-[11px] font-mono text-zinc-500">platformLocale</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPhoneLocale((l) => (l === 'zh' ? 'en' : 'zh'))}
                  className="px-2.5 py-1 rounded-md text-xs font-mono bg-zinc-900 border border-zinc-700 text-zinc-200 hover:border-zinc-500"
                >
                  {phoneLocale === 'zh' ? 'zh_CN' : 'en_US'}
                </button>
              </div>
            </div>

            {/* Quick Diagnostics Summary */}
            <div className="bg-[#18181D] border border-zinc-800 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-200">最新异常提示</span>
                <span className="font-mono text-amber-400">{issueCount} 项待处理</span>
              </div>
              {logs
                .filter((l) => l.severity === 'warning' || l.severity === 'error')
                .slice(0, 1)
                .map((entry) => (
                  <div key={entry.id} className="space-y-2">
                    <p className="text-[11px] font-mono text-zinc-400 break-words">
                      {entry.message}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleAskAgentFixLog(entry)}
                      className="w-full py-1.5 px-2.5 bg-zinc-900 border border-zinc-700 hover:border-sky-500 hover:text-sky-400 text-zinc-200 text-xs font-medium rounded-md transition-colors"
                    >
                      快捷发送到 Orca 终端修复
                    </button>
                  </div>
                ))}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col">
            <div className="px-3 py-2 border-b border-zinc-800 flex items-center gap-1">
              <button
                type="button"
                onClick={() => setLogFilter('all')}
                className={`px-2 py-1 text-xs font-medium rounded ${
                  logFilter === 'all' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                全部 ({logs.length})
              </button>
              <button
                type="button"
                onClick={() => setLogFilter('issues')}
                className={`px-2 py-1 text-xs font-medium rounded ${
                  logFilter === 'issues' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                异常 ({issueCount})
              </button>
              <button
                type="button"
                onClick={() => setLogFilter('reload')}
                className={`px-2 py-1 text-xs font-medium rounded ${
                  logFilter === 'reload' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                热同步
              </button>
            </div>

            <div className="p-3 space-y-2.5 flex-1 max-h-[450px] overflow-y-auto">
              {filteredLogs.length === 0 ? (
                <div className="py-10 text-center">
                  <Bug className="w-6 h-6 text-zinc-600 mx-auto mb-2" />
                  <p className="text-xs text-zinc-500">当前筛选条件下暂无日志记录</p>
                </div>
              ) : (
                filteredLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-2.5 rounded-lg border border-zinc-800 bg-[#18181D] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span
                        className={`font-semibold ${
                          entry.severity === 'error'
                            ? 'text-red-400'
                            : entry.severity === 'warning'
                            ? 'text-amber-400'
                            : entry.severity === 'reload'
                            ? 'text-sky-400'
                            : 'text-zinc-400'
                        }`}
                      >
                        {entry.category}
                      </span>
                      <span className="text-zinc-500 tabular-nums">{entry.timestamp}</span>
                    </div>
                    <p className="text-xs font-mono text-zinc-300 break-words leading-relaxed">
                      {entry.message}
                    </p>
                    {entry.fileRef && (
                      <p className="text-[11px] font-mono text-zinc-500">{entry.fileRef}</p>
                    )}
                    {(entry.severity === 'warning' || entry.severity === 'error') && (
                      <button
                        type="button"
                        onClick={() => handleAskAgentFixLog(entry)}
                        className="mt-1 w-full py-1.5 px-2.5 bg-zinc-900 border border-zinc-700 hover:border-sky-500 hover:text-sky-400 text-zinc-200 text-xs font-medium rounded-md transition-colors"
                      >
                        快捷发送到 Orca 终端修复
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
