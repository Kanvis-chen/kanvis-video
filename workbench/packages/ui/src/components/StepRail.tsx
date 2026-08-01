import { Check, Film, Play, Send, SlidersHorizontal } from "lucide-react";

import { useEditorStore } from "../store";

const steps = [
  { label: "选择制作方式", icon: Film },
  { label: "开始制作", icon: Send },
  { label: "预览视频", icon: Play },
  { label: "调整与导出", icon: SlidersHorizontal },
];

export function StepRail() {
  const mode = useEditorStore((state) => state.mode);
  const project = useEditorStore((state) => state.project);
  const connection = useEditorStore((state) => state.connection);

  if (mode === "editor") {
    const outputs = project.jobs.filter((job) => job.type === "render" && job.status === "succeeded");
    const status = connection === "connected" ? "ready" : "demo";
    const statusLabels: Record<string, string> = {
      ready: "可以预览",
      demo: "演示模式",
      connecting: "连接中",
      error: "同步失败",
    };

    return (
      <nav className="step-rail" aria-label="项目信息">
        <span className="step-caption">项目信息</span>
        <div className="project-status-badge">
          <span className={`status-dot status-${status}`} />
          <span className="status-text">{statusLabels[status] || connection}</span>
          {outputs.length > 0 ? <span className="status-extra">· {outputs.length} 个导出</span> : null}
        </div>
        <span className="step-hint"> Kanvis Studio</span>
        <div className="rail-promo">
          <a href="https://kanvis-chen.github.io/kanvis-homepage/#services" target="_blank" rel="noopener noreferrer">
            <span>预约 Kanvis 内容诊断</span>
            <span className="promo-arrow">↗</span>
          </a>
        </div>
      </nav>
    );
  }

  return (
    <nav className="step-rail" aria-label="视频制作流程">
      <span className="step-caption">制作流程</span>
      {steps.map((step, index) => {
        const Icon = step.icon;
        return (
          <div className={`step-item ${index === 0 ? "active" : ""} ${index < 0 ? "done" : ""}`} key={step.label}>
            <span className="step-dot">{index < 0 ? <Check size={12} /> : <Icon size={13} />}</span>
            <span>{index + 1} {step.label}</span>
            {index < steps.length - 1 ? <span className="step-line" /> : null}
          </div>
        );
      })}
      <span className="step-hint">从想法到成片</span>
    </nav>
  );
}
