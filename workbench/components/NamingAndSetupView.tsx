import React from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { RECOMMENDED_PLUGIN_NAMES, type PluginConfig } from '../utils/pluginTemplates';

interface NamingViewProps {
  config: PluginConfig;
  onSelectName: (name: string, slug: string) => void;
}

const ORCA_CATALOG_COMPONENTS = [
  {
    group: '布局与容器',
    items: 'Stack · Row · Box · Card',
    usage: '对齐工具栏按钮、分块展示设备状态卡片，自动继承 Orca 暗/亮色边框与间距。',
  },
  {
    group: '交互与表单',
    items: 'Button · Select · Switch · Input · Tabs',
    usage: '设备切换下拉、Debug Paint / Slow Anim 开关、面板视图 Tabs，受控不丢焦点。',
  },
  {
    group: '状态与反馈',
    items: 'Text · Badge',
    usage: '运行状态标记（running / idle）、错误严重度标签、文件行号与时间显示。',
  },
];

export const NamingView: React.FC<NamingViewProps> = ({ config, onSelectName }) => {
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Orca 官方 Declarative UI 组件库一览</h2>
          <p className="text-sm text-zinc-400 mt-1">
            在 manifest 设置 <span className="font-mono text-zinc-200">&quot;ui&quot;: &quot;components&quot;</span> 后，直接从 <span className="font-mono text-zinc-200">from &apos;orca&apos;</span> 导入下列宿主原生组件，无需自己手写 HTML/CSS：
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ORCA_CATALOG_COMPONENTS.map((item) => (
            <div
              key={item.group}
              className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-1.5"
            >
              <p className="text-xs font-medium text-sky-400">{item.group}</p>
              <p className="text-sm font-mono font-semibold text-zinc-100">{item.items}</p>
              <p className="text-xs text-zinc-400 leading-relaxed">{item.usage}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">插件命名方案</h2>
          <p className="text-sm text-zinc-400 mt-1">
            当前已选用 <span className="font-mono text-zinc-200">{config.name}</span>，也可以随时切换为其它命名并同步导出工程。
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {RECOMMENDED_PLUGIN_NAMES.map((item) => {
            const isSelected = config.name === item.name;
            return (
              <div
                key={item.slug}
                className={`bg-[#141418] border rounded-xl p-5 flex flex-col justify-between transition-colors ${
                  isSelected ? 'border-sky-500 ring-1 ring-sky-500' : 'border-zinc-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h3 className="text-base font-semibold text-zinc-100">{item.name}</h3>
                    <span className="text-xs font-mono text-zinc-500">{item.slug}</span>
                  </div>
                  <p className="text-xs font-medium text-sky-400 mb-2">{item.positioning}</p>
                  <p className="text-xs font-mono text-zinc-500 mb-3">{item.tagline}</p>
                  <p className="text-sm text-zinc-400 leading-relaxed">{item.reason}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectName(item.name, item.slug)}
                  className={`mt-5 w-full py-2 px-4 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    isSelected
                      ? 'bg-sky-600 text-white'
                      : 'bg-zinc-900 border border-zinc-700 hover:border-sky-500 hover:text-sky-400 text-zinc-200'
                  }`}
                >
                  {isSelected ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      当前已选名称
                    </>
                  ) : (
                    <>
                      使用这个名字并生成代码
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface SetupViewProps {
  slug: string;
}

export const SetupView: React.FC<SetupViewProps> = ({ slug }) => {
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-zinc-100">本地校验与 Orca 安装步骤</h2>
        <p className="text-sm text-zinc-400 mt-1">
          当前项目目录下已生成完整的 Orca 插件源码，你可以直接导出 ZIP 或使用本地目录在 Orca 中加载调试。
        </p>
      </div>

      <div className="bg-[#141418] border border-zinc-800 rounded-xl divide-y divide-zinc-800">
        <div className="p-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-100">01. 推送 GitHub 或解压后直接选择根目录安装</h3>
          <p className="text-xs text-zinc-400">
            仓库根目录已直接放置 <span className="font-mono text-zinc-200">orca-plugin.json</span>：推送到 GitHub 后可直接在 Orca 中填写仓库地址安装；若下载 <span className="font-mono text-zinc-200">{slug}.zip</span>，解压后直接选择包含 <span className="font-mono text-zinc-200">orca-plugin.json</span> 的文件夹即可。
          </p>
          <pre className="p-3 bg-[#0B0B0E] text-zinc-200 border border-zinc-800 rounded-lg text-xs font-mono overflow-x-auto">
{`# 仓库结构：orca-plugin.json + src/panel.tsx + src/worker.ts
unzip ${slug}.zip -d ${slug}
cd ${slug} && ls orca-plugin.json`}
          </pre>
        </div>

        <div className="p-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-100">02. 生成宿主类型并静态检查组件树</h3>
          <p className="text-xs text-zinc-400">
            在克隆后的插件根目录先生成 Orca 运行时类型定义，再用官方 CLI 检查组件标签与属性是否符合宿主目录规范。
          </p>
          <pre className="p-3 bg-[#0B0B0E] text-zinc-200 border border-zinc-800 rounded-lg text-xs font-mono overflow-x-auto">
{`npm run plugin:types
npm run plugin:typecheck
npm run plugin:check
npm run plugin:test`}
          </pre>
        </div>

        <div className="p-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-100">03. 在对话模式启用 Dart 官方 MCP（可选增强）</h3>
          <p className="text-xs text-zinc-400">
            如果你使用 Dart 3.9+，推荐同时挂载官方 MCP Server，让 Agent 除了被动文件监听外，也能主动调用 get_widget_tree 和 hot_reload。
          </p>
          <pre className="p-3 bg-[#0B0B0E] text-zinc-200 border border-zinc-800 rounded-lg text-xs font-mono overflow-x-auto">
{`{
  "mcpServers": {
    "dart": {
      "command": "dart",
      "args": ["mcp-server", "--force-roots-fallback"]
    }
  }
}`}
          </pre>
        </div>

        <div className="p-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-100">04. 构建插件产物（可选）</h3>
          <p className="text-xs text-zinc-400">
            构建时务必把 orca 与 orca/* 设为 external，由 Orca 桌面端在运行时提供。
          </p>
          <pre className="p-3 bg-[#0B0B0E] text-zinc-200 border border-zinc-800 rounded-lg text-xs font-mono overflow-x-auto">
{`npm run plugin:build`}
          </pre>
        </div>
      </div>
    </div>
  );
};
