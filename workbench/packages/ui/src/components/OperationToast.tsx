// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * OperationToast — 操作结果反馈系统。
 * 在编辑器右下角显示 toast 通知，告知用户 AI 指令的执行结果。
 * 支持 success / error / info 三种状态，自动 3 秒消失。
 */

import { useEffect } from "react";
import { CheckCircle2, XCircle, Info, X } from "lucide-react";
import { useEditorStore } from "../store";

export function OperationToast() {
  const toasts = useEditorStore((s) => s.toasts);
  const dismissToast = useEditorStore((s) => s.dismissToast);

  // ESC 键关闭所有 toast
  useEffect(() => {
    if (!toasts.length) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && toasts.length) {
        toasts.forEach((t) => dismissToast(t.id));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [toasts, dismissToast]);

  if (!toasts.length) return null;

  return (
    <div className="toast-container" role="region" aria-label="操作通知">
      {toasts.map((toast) => {
        const Icon = toast.status === "success" ? CheckCircle2
          : toast.status === "error" ? XCircle
          : Info;
        return (
          <div
            key={toast.id}
            className={`toast toast-${toast.status}`}
            role="alert"
          >
            <Icon size={16} className="toast-icon" />
            <span className="toast-text">{toast.text}</span>
            <button
              aria-label="关闭通知"
              className="toast-close"
              onClick={() => dismissToast(toast.id)}
              type="button"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
