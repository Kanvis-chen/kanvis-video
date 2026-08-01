// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * ChatPanel — 对话式编辑面板。
 * 从 EditorShell 中提取的独立组件，提供：
 * - 消息列表（支持 success/error/info 状态着色）
 * - 分类快捷指令按钮
 * - 命令帮助展示
 * - 输入框 + 发送
 *
 * Props 由 EditorShell 传入，保持单向数据流。
 */

import { useEffect, useRef, useState } from "react";
import { Send, RotateCcw, LoaderCircle, ChevronDown, ChevronUp, HelpCircle } from "lucide-react";
import { getAICommandHelp } from "./ai-commands";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
  status?: "success" | "error" | "info";
};

export type ChatPanelProps = {
  messages: ChatMessage[];
  busy: boolean;
  input: string;
  onInputChange: (v: string) => void;
  onSend: () => void;
  onQuickCommand: (cmd: string) => void;
  onClear: () => void;
  onClose: () => void;
  selectedLayerName?: string;
  sessionLabel: string;
  hasSelection: boolean;
};

const QUICK_COMMANDS = [
  { group: "编辑", commands: ["分割片段", "删除选中"] },
  { group: "导航", commands: ["跳到开头", "跳到结尾", "下一个场景", "上一个场景"] },
  { group: "播放", commands: ["播放", "暂停"] },
  { group: "视图", commands: ["放大", "缩小", "适应画面"] },
  { group: "历史", commands: ["撤销", "重做"] },
];

export function ChatPanel(props: ChatPanelProps) {
  const { messages, busy, input, onInputChange, onSend, onQuickCommand, onClear, onClose, selectedLayerName, sessionLabel, hasSelection } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showAllQuick, setShowAllQuick] = useState(false);

  // 自动滚动到底部
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // 聚焦输入框
  useEffect(() => {
    if (!busy) inputRef.current?.focus();
  }, [busy]);

  const helpGroups = getAICommandHelp();
  const visibleQuick = showAllQuick ? QUICK_COMMANDS : QUICK_COMMANDS.slice(0, 2);

  return (
    <aside className={`ai-panel ${busy ? "is-busy" : ""}`} aria-label="AI 助手">
      <header className="ai-panel-header">
        <div className="ai-panel-title">
          <Send size={14} />
          <strong>AI 助手</strong>
          <small>{sessionLabel}</small>
        </div>
        <div className="ai-panel-actions">
          <button
            aria-label="显示帮助"
            className={`ai-action-btn ${showHelp ? "active" : ""}`}
            onClick={() => setShowHelp(!showHelp)}
            title="指令帮助"
            type="button"
          >
            <HelpCircle size={12} />
          </button>
          <button
            aria-label="清空对话"
            className="ai-action-btn"
            disabled={!messages.length}
            onClick={onClear}
            title="清空对话"
            type="button"
          >
            <RotateCcw size={12} />
          </button>
          <button
            aria-label="关闭 AI 面板"
            className="ai-action-btn"
            onClick={onClose}
            title="关闭 (Esc)"
            type="button"
          >
            ✕
          </button>
        </div>
      </header>

      {/* 命令帮助面板 */}
      {showHelp ? (
        <div className="ai-help-panel">
          {helpGroups.map((g) => (
            <div key={g.group} className="ai-help-group">
              <span className="ai-help-group-title">{g.group}</span>
              <div className="ai-help-cmds">
                {g.commands.map((cmd) => (
                  <code
                    key={cmd}
                    className="ai-help-cmd"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      onInputChange(cmd);
                      inputRef.current?.focus();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onInputChange(cmd);
                        inputRef.current?.focus();
                      }
                    }}
                  >
                    {cmd}
                  </code>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* 消息列表 */}
      <div className="ai-panel-messages" ref={scrollRef}>
        {messages.length ? messages.map((msg) => (
          <div
            key={msg.id}
            className={`ai-message ai-message-${msg.role} ${msg.status ? `ai-msg-${msg.status}` : ""}`}
          >
            <span className="ai-message-role">{msg.role === "user" ? "你" : "AI"}</span>
            <span className="ai-message-text">{msg.text}</span>
          </div>
        )) : (
          <div className="ai-empty-hint">
            <span>输入指令或点击下方快捷按钮</span>
            <small>支持中文和英文自然语言</small>
          </div>
        )}
        {busy ? <div className="ai-typing"><LoaderCircle className="spin" size={12} /> 正在执行…</div> : null}
      </div>

      {/* 快捷指令 */}
      <div className="ai-quick-commands">
        {visibleQuick.map((group) =>
          group.commands.map((cmd) => {
            const needsSelection = cmd === "分割片段" || cmd === "删除选中";
            return (
              <button
                key={cmd}
                disabled={busy || (needsSelection && !hasSelection)}
                onClick={() => onQuickCommand(cmd)}
                type="button"
              >
                {cmd}
              </button>
            );
          })
        )}
        <button
          className="ai-quick-toggle"
          onClick={() => setShowAllQuick(!showAllQuick)}
          type="button"
          aria-label={showAllQuick ? "收起快捷指令" : "展开更多指令"}
        >
          {showAllQuick ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          {showAllQuick ? "收起" : "更多"}
        </button>
      </div>

      {/* 输入区 */}
      <div className="ai-panel-input">
        <textarea
          aria-label="AI 指令输入"
          className="ai-chat-input"
          disabled={busy}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSend();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder={
            hasSelection && selectedLayerName
              ? `选中了 ${selectedLayerName} · 输入指令，如"改文字：你好"`
              : "输入指令，如 分割 / 播放 / 颜色红色 / 跳到5秒"
          }
          ref={inputRef}
          rows={2}
          value={input}
        />
        <button
          aria-label="发送指令"
          className="ai-send-btn"
          disabled={busy || !input.trim()}
          onClick={onSend}
          type="button"
        >
          {busy ? <LoaderCircle className="spin" size={14} /> : <Send size={14} />}
        </button>
      </div>
      <small className="ai-panel-hint">
        Enter 发送 · Shift+Enter 换行 · Esc 关闭 · 支持：分割/删除/播放/颜色/时长/位置/跳转/撤销/导出
      </small>
    </aside>
  );
}
