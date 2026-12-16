import React, { useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import {
  RECOMMENDED_PLUGIN_NAMES,
  toPluginSlug,
  type GeneratedPluginFile,
  type PluginConfig,
} from '../utils/pluginTemplates';

interface PluginFilesViewProps {
  config: PluginConfig;
  files: GeneratedPluginFile[];
  onChangeConfig: (next: PluginConfig) => void;
  onDownloadZip: () => void;
}

export const PluginFilesView: React.FC<PluginFilesViewProps> = ({
  config,
  files,
  onChangeConfig,
  onDownloadZip,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path || 'orca-plugin.json');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const activeFile = files.find((f) => f.path === selectedPath) || files[0];

  const handleCopy = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      setTimeout(() => setCopiedPath(null), 1500);
    } catch {
      // Clipboard blocked in some headless contexts; ignore silently
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <aside className="lg:col-span-4 space-y-4">
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">插件身份与能力配置</h2>
            <p className="text-xs text-zinc-400 mt-0.5">修改后会实时同步到右侧 Orca 插件源码与导出包。</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="plugin-name-input" className="block text-xs font-medium text-zinc-300">
              插件名称
            </label>
            <input
              id="plugin-name-input"
              type="text"
              value={config.name}
              onChange={(e) => {
                const name = e.target.value;
                onChangeConfig({ ...config, name, slug: toPluginSlug(name) });
              }}
              className="w-full px-3 py-2 text-sm border border-zinc-700 rounded-lg bg-zinc-900 text-zinc-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <p className="text-[11px] font-mono text-zinc-500">
              manifest id: {toPluginSlug(config.slug || config.name)}
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {RECOMMENDED_PLUGIN_NAMES.map((candidate) => (
              <button
                key={candidate.slug}
                type="button"
                onClick={() =>
                  onChangeConfig({ ...config, name: candidate.name, slug: candidate.slug })
                }
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                  config.name === candidate.name
                    ? 'bg-sky-600 text-white border-sky-500'
                    : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                }`}
              >
                {candidate.name}
              </button>
            ))}
          </div>

          <div className="pt-3 border-t border-zinc-800 space-y-2.5">
            <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
              <span>对话改文件自动 Hot Reload / Restart</span>
              <input
                type="checkbox"
                checked={config.enableAutoReload}
                onChange={(e) => onChangeConfig({ ...config, enableAutoReload: e.target.checked })}
                className="rounded border-zinc-600 bg-zinc-900 text-sky-500 focus:ring-sky-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
              <span>内置 Dart MCP (DTD) 配置引导</span>
              <input
                type="checkbox"
                checked={config.enableDartMcp}
                onChange={(e) => onChangeConfig({ ...config, enableDartMcp: e.target.checked })}
                className="rounded border-zinc-600 bg-zinc-900 text-sky-500 focus:ring-sky-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
              <span>terminal.sendText 快捷发给原生终端</span>
              <input
                type="checkbox"
                checked={config.enableWidgetInspectPrompt}
                onChange={(e) =>
                  onChangeConfig({ ...config, enableWidgetInspectPrompt: e.target.checked })
                }
                className="rounded border-zinc-600 bg-zinc-900 text-sky-500 focus:ring-sky-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
              <span>VM Service 暗黑 / 字体快捷切换</span>
              <input
                type="checkbox"
                checked={config.enableEnvOverrides}
                onChange={(e) => onChangeConfig({ ...config, enableEnvOverrides: e.target.checked })}
                className="rounded border-zinc-600 bg-zinc-900 text-sky-500 focus:ring-sky-500"
              />
            </label>
          </div>
        </div>

        <div className="bg-[#141418] border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800">
            <h3 className="text-xs font-semibold text-zinc-300">生成的插件工程文件</h3>
          </div>
          <div className="p-2 space-y-1">
            {files.map((file) => (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center gap-2 transition-colors ${
                  activeFile?.path === file.path
                    ? 'bg-zinc-800 text-sky-400 font-medium'
                    : 'text-zinc-300 hover:bg-zinc-900'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono truncate">{file.path}</span>
              </button>
            ))}
          </div>
        </div>
      </aside>

      <section className="lg:col-span-8 bg-[#141418] border border-zinc-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-mono font-semibold text-zinc-100 truncate">
              {activeFile?.path}
            </p>
            <p className="text-xs text-zinc-400 truncate">{activeFile?.summary}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 text-xs font-medium border border-zinc-700 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedPath === activeFile?.path ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  复制代码
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onDownloadZip}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-500 text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              导出 ZIP
            </button>
          </div>
        </div>

        <pre className="p-4 bg-[#0B0B0E] text-zinc-200 text-xs font-mono leading-relaxed overflow-x-auto max-h-[620px]">
          <code>{activeFile?.content}</code>
        </pre>
      </section>
    </div>
  );
};
