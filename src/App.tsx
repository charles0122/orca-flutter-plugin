import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { NamingView, SetupView } from './components/NamingAndSetupView';
import { PluginFilesView } from './components/PluginFilesView';
import { SimulatorWorkbench } from './components/SimulatorWorkbench';
import {
  generateOrcaPluginFiles,
  toPluginSlug,
  type PluginConfig,
} from './utils/pluginTemplates';
import { buildZipBytes } from './utils/zipBuilder';

type ActiveTab = 'simulator' | 'files' | 'naming' | 'setup';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [config, setConfig] = useState<PluginConfig>({
    name: 'OrcaFlutter',
    slug: 'orca-flutter',
    enableAutoReload: true,
    enableDartMcp: true,
    enableWidgetInspectPrompt: true,
    enableEnvOverrides: true,
  });

  const generatedFiles = useMemo(() => generateOrcaPluginFiles(config), [config]);
  const currentSlug = toPluginSlug(config.slug || config.name);

  const handleDownloadZip = () => {
    const zipBytes = buildZipBytes(
      generatedFiles.map((file) => ({
        path: `${currentSlug}/${file.path}`,
        content: file.content,
      }))
    );
    const copy = new Uint8Array(zipBytes.length);
    copy.set(zipBytes);
    const blob = new Blob([copy.buffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${currentSlug}-orca-plugin.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#0F0F12] text-zinc-100 flex flex-col">
      {/* Three-Zone Top Bar Contract */}
      <header className="bg-[#141418] border-b border-zinc-800 px-4 md:px-6 py-3.5 flex items-center justify-between gap-3 md:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('simulator');
          }}
          className="text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0"
        >
          {config.name || 'OrcaFlutter'}
        </a>

        <nav className="hidden md:flex items-center gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('simulator')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'simulator'
                ? 'text-sky-400 underline underline-offset-8 decoration-2'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Orca 工作台
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('files')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'files'
                ? 'text-sky-400 underline underline-offset-8 decoration-2'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            插件源码
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('naming')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'naming'
                ? 'text-sky-400 underline underline-offset-8 decoration-2'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            组件与命名
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('setup')}
            className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'setup'
                ? 'text-sky-400 underline underline-offset-8 decoration-2'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            安装指引
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleDownloadZip}
            className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            下载插件包
          </button>
        </div>
      </header>

      {/* Mobile View Navigation */}
      <nav
        aria-label="移动端视图导航"
        className="md:hidden bg-[#141418] border-b border-zinc-800 px-4 py-2 flex items-center justify-between gap-2"
      >
        <button
          type="button"
          onClick={() => setActiveTab('simulator')}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
            activeTab === 'simulator' ? 'bg-zinc-800 text-sky-400' : 'text-zinc-400'
          }`}
        >
          工作台
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('files')}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
            activeTab === 'files' ? 'bg-zinc-800 text-sky-400' : 'text-zinc-400'
          }`}
        >
          源码
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('naming')}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
            activeTab === 'naming' ? 'bg-zinc-800 text-sky-400' : 'text-zinc-400'
          }`}
        >
          组件与命名
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('setup')}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
            activeTab === 'setup' ? 'bg-zinc-800 text-sky-400' : 'text-zinc-400'
          }`}
        >
          安装
        </button>
      </nav>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 md:px-6 py-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-xl md:text-2xl font-semibold tracking-wide text-zinc-100">
              {activeTab === 'simulator' && 'Orca 桌面端插件体验 · 原生终端直连与 Debug Toolbar'}
              {activeTab === 'files' && 'OrcaFlutter 官方组件库源码与配置'}
              {activeTab === 'naming' && 'Orca 官方 Declarative UI 组件库与命名方案'}
              {activeTab === 'setup' && 'Orca 插件本地验证与安装'}
            </h1>
            <p className="text-xs md:text-sm text-zinc-400 mt-1">
              <span>{config.name}</span>
              <span aria-hidden="true" className="mx-2">·</span>
              <span className="font-mono text-xs text-zinc-300">{currentSlug}</span>
              <span aria-hidden="true" className="mx-2">·</span>
              <span>Declarative UI Catalog (Card / Switch / Select / Tabs / Badge)</span>
            </p>
          </div>
        </div>

        {activeTab === 'simulator' && <SimulatorWorkbench pluginName={config.name} />}
        {activeTab === 'files' && (
          <PluginFilesView
            config={config}
            files={generatedFiles}
            onChangeConfig={setConfig}
            onDownloadZip={handleDownloadZip}
          />
        )}
        {activeTab === 'naming' && (
          <NamingView
            config={config}
            onSelectName={(name, slug) => {
              setConfig((prev) => ({ ...prev, name, slug }));
              setActiveTab('files');
            }}
          />
        )}
        {activeTab === 'setup' && <SetupView slug={currentSlug} />}
      </main>
    </div>
  );
}
