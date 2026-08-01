import { ArrowRight, BookOpen, BriefcaseBusiness, Layers3, Sparkles } from "lucide-react";

import {
  KANVIS_COURSE_URL,
  KANVIS_ENTERPRISE_URL,
  KANVIS_PERSONAL_SYSTEM_URL,
  KANVIS_WORKFLOWS_URL,
} from "../website";

const routes = [
  {
    action: "查看工作流与案例",
    description: "寻找新的成片方式、实战案例和可复用 Skill。适合已经完成第一条视频，准备继续探索。",
    eyebrow: "继续探索",
    href: KANVIS_WORKFLOWS_URL,
    icon: Layers3,
    tone: "mint",
    title: "更多工作流与案例",
  },
  {
    action: "了解系统学习",
    description: "系统学习 Codex、Agent、知识库和 Skill。适合还没有跑通基础工作流的用户。",
    eyebrow: "第一次使用",
    href: KANVIS_COURSE_URL,
    icon: BookOpen,
    tone: "violet",
    title: "从入门到独立完成",
  },
  {
    action: "申请内容系统共创",
    description: "接入你的内容库、数字人、声音和品牌视觉，形成稳定运行的个人内容生产线。",
    eyebrow: "已经跑通一条",
    href: KANVIS_PERSONAL_SYSTEM_URL,
    icon: Sparkles,
    tone: "amber",
    title: "接入我的内容与品牌",
  },
  {
    action: "提交团队合作需求",
    description: "围绕团队流程、权限、培训和私有化进行评估，按真实业务场景确定合作范围。",
    eyebrow: "团队与企业",
    href: KANVIS_ENTERPRISE_URL,
    icon: BriefcaseBusiness,
    tone: "blue",
    title: "搭建团队生产系统",
  },
] as const;

export function WizardView() {
  return (
    <main className="service-hub">
      <header className="service-hub-hero">
        <span>Kanvis · 工作流与服务</span>
        <h1>把一次剪辑，变成可重复的内容生产线</h1>
        <p>你不需要因为已经会导出视频而重复学习。请选择最符合当前阶段的下一步。</p>
      </header>
      <section aria-label="工作流与服务选项" className="service-route-grid">
        {routes.map((route, index) => {
          const Icon = route.icon;
          return <article className={`service-route-card ${route.tone}`} key={route.title}>
            <div className="service-route-meta"><span>0{index + 1}</span><em>{route.eyebrow}</em></div>
            <div className="service-route-icon"><Icon size={22} /></div>
            <h2>{route.title}</h2>
            <p>{route.description}</p>
            <a href={route.href} rel="noopener noreferrer" target="_blank">{route.action}<ArrowRight size={14} /></a>
          </article>;
        })}
      </section>
      <aside className="service-hub-note">
        <div><strong>当前视频工程会一直保留</strong><p>所有资源与服务页面都在新标签打开，不会打断剪辑或覆盖项目。</p></div>
        <span>先获得结果，再选择是否需要下一步支持。</span>
      </aside>
    </main>
  );
}
