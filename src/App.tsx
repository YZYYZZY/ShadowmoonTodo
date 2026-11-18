import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PreferenceControls, useI18n } from "./lib/i18n";
import { isShell } from "./lib/format";
import { CloseIcon, MaxIcon, MinIcon, PlusIcon, TrashIcon } from "./components/icons";

interface Task {
  id: string;
  title: string;
  done: boolean;
  project: string;
  createdAt: number;
  dueAt: number;
}

interface Project {
  id: string;
  name: string;
  color: string;
}

interface Store {
  tasks: Task[];
  projects: Project[];
}

type Toast = { kind: "ok" | "bad"; text: string } | null;
type View = "today" | "all" | "done";

const COLORS = ["gold", "blue", "green", "red", "purple", "cyan"];
const COLOR_CSS: Record<string, string> = {
  gold: "#d4a53f",
  blue: "#4a9fd8",
  green: "#4ac48a",
  red: "#e05a5a",
  purple: "#a07bd8",
  cyan: "#4ac0c0",
};

const DEMO_STORE: Store = {
  projects: [
    { id: "p1", name: "工作", color: "blue" },
    { id: "p2", name: "个人", color: "green" },
  ],
  tasks: [
    { id: "t1", title: "写周报", done: false, project: "p1", createdAt: Date.now() - 3600e3, dueAt: Date.now() },
    { id: "t2", title: "回复客户邮件", done: false, project: "p1", createdAt: Date.now() - 7200e3, dueAt: 0 },
    { id: "t3", title: "健身 30 分钟", done: false, project: "p2", createdAt: Date.now() - 86400e3, dueAt: 0 },
    { id: "t4", title: "买菜", done: true, project: "p2", createdAt: Date.now() - 172800e3, dueAt: 0 },
    { id: "t5", title: "交房租", done: false, project: "", createdAt: Date.now() - 259200e3, dueAt: Date.now() - 86400e3 },
  ],
};

function isToday(ms: number): boolean {
  if (!ms) return false;
  const d = new Date(ms);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

/// 过期 = 到期时间早于「今天 0 点」（今天到期的任务当天不算过期）
function isOverdue(ms: number): boolean {
  if (!ms) return false;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return ms < todayStart;
}

export default function App() {
  const { t, td } = useI18n();
  const demo = !isShell();

  const [store, setStore] = useState<Store>(() => (demo ? DEMO_STORE : { tasks: [], projects: [] }));
  const [view, setView] = useState<View>("today");
  const [input, setInput] = useState("");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [addingProject, setAddingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [toast, setToast] = useState<Toast>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const notify = useCallback((kind: "ok" | "bad", text: string) => setToast({ kind, text }), []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  /* ---------- 加载 ---------- */
  useEffect(() => {
    if (demo) return;
    void invoke<Store>("store_load")
      .then(setStore)
      .catch((e) => notify("bad", td(String(e))));
  }, [demo, notify, td]);

  /* ---------- 增删改 ---------- */
  const addTask = useCallback(async () => {
    const title = input.trim();
    if (!title) return;
    if (demo) {
      setStore((s) => ({
        ...s,
        tasks: [
          ...s.tasks,
          { id: `t${Date.now()}`, title, done: false, project: projectFilter, createdAt: Date.now(), dueAt: 0 },
        ],
      }));
      setInput("");
      return;
    }
    try {
      await invoke("task_add", { title, project: projectFilter });
      setStore(await invoke<Store>("store_load"));
      setInput("");
      inputRef.current?.focus();
    } catch (e) {
      notify("bad", td(String(e)));
    }
  }, [demo, input, notify, projectFilter, td]);

  const toggleTask = useCallback(
    async (id: string, done: boolean) => {
      if (demo) {
        setStore((s) => ({
          ...s,
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, done } : t)),
        }));
        return;
      }
      try {
        await invoke("task_toggle", { id, done });
        setStore(await invoke<Store>("store_load"));
      } catch (e) {
        notify("bad", td(String(e)));
      }
    },
    [demo, notify, td]
  );

  const removeTask = useCallback(
    async (id: string) => {
      if (demo) {
        setStore((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
        return;
      }
      try {
        await invoke("task_remove", { id });
        setStore(await invoke<Store>("store_load"));
      } catch (e) {
        notify("bad", td(String(e)));
      }
    },
    [demo, notify, td]
  );

  const addProject = useCallback(async () => {
    const name = projectName.trim();
    if (!name) return;
    if (demo) {
      setStore((s) => ({
        ...s,
        projects: [...s.projects, { id: `p${Date.now()}`, name, color: COLORS[s.projects.length % COLORS.length] }],
      }));
      setProjectName("");
      setAddingProject(false);
      return;
    }
    try {
      await invoke("project_add", { name, color: COLORS[store.projects.length % COLORS.length] });
      setStore(await invoke<Store>("store_load"));
      setProjectName("");
      setAddingProject(false);
    } catch (e) {
      notify("bad", td(String(e)));
    }
  }, [demo, notify, projectName, store.projects.length, td]);

  const removeProject = useCallback(
    async (id: string) => {
      if (demo) {
        setStore((s) => ({
          projects: s.projects.filter((p) => p.id !== id),
          tasks: s.tasks.map((t) => (t.project === id ? { ...t, project: "" } : t)),
        }));
        return;
      }
      try {
        await invoke("project_remove", { id });
        setStore(await invoke<Store>("store_load"));
        if (projectFilter === id) setProjectFilter("");
      } catch (e) {
        notify("bad", td(String(e)));
      }
    },
    [demo, notify, projectFilter, td]
  );

  /* ---------- 快捷键 ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------- 派生 ---------- */
  const visible = useMemo(() => {
    let list = store.tasks;
    if (projectFilter) list = list.filter((t) => t.project === projectFilter);
    if (view === "today") {
      list = list.filter((t) => !t.done && (isToday(t.dueAt) || isToday(t.createdAt)));
      // 今日视图也含过期未完成
      const overdue = store.tasks.filter((t) => !t.done && isOverdue(t.dueAt));
      const set = new Set(overdue.map((o) => o.id));
      list = [...overdue, ...list.filter((t) => !set.has(t.id))];
    } else if (view === "done") {
      list = list.filter((t) => t.done);
    } else {
      list = list.filter((t) => !t.done);
    }
    // 未完成在前，按创建时间倒序
    return [...list].sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt);
  }, [store.tasks, view, projectFilter]);

  const openCount = store.tasks.filter((t) => !t.done).length;
  const doneCount = store.tasks.filter((t) => t.done).length;

  const projectOf = (id: string) => store.projects.find((p) => p.id === id);

  const winAction = useCallback(
    async (action: "minimize" | "maximize" | "close") => {
      if (!isShell()) return;
      try {
        if (action === "minimize") await invoke("win_minimize");
        else if (action === "close") await invoke("win_close");
        else await invoke("win_toggle_maximize");
      } catch (e) {
        notify("bad", t("窗口操作失败：{msg}", { msg: td(String(e)) }));
      }
    },
    [notify, t, td]
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><i />SHADOWMOON <small>TODO</small></div>
        <div className="spacer" data-tauri-drag-region />
        <PreferenceControls />
        <div className="win-controls">
          <button className="wc" aria-label={t("最小化")} onClick={() => void winAction("minimize")}><MinIcon /></button>
          <button className="wc" aria-label={t("最大化")} onClick={() => void winAction("maximize")}><MaxIcon /></button>
          <button className="wc close" aria-label={t("关闭")} onClick={() => void winAction("close")}><CloseIcon /></button>
        </div>
      </header>

      <div className="todo-body">
        {/* 侧栏：项目 */}
        <aside className="todo-side">
          <div className="side-section">
            <button
              className={`side-item${projectFilter === "" ? " on" : ""}`}
              onClick={() => setProjectFilter("")}
            >
              <span className="side-dot inbox" />
              <span className="grow">{t("收件箱")}</span>
              <span className="side-count mono">{store.tasks.filter((x) => !x.project).filter((x) => !x.done).length}</span>
            </button>
            {store.projects.map((p) => (
              <div key={p.id} className="side-item-wrap">
                <button
                  className={`side-item${projectFilter === p.id ? " on" : ""}`}
                  onClick={() => setProjectFilter(p.id)}
                >
                  <span className="side-dot" style={{ background: COLOR_CSS[p.color] }} />
                  <span className="grow">{p.name}</span>
                  <span className="side-count mono">
                    {store.tasks.filter((x) => x.project === p.id && !x.done).length}
                  </span>
                </button>
                <button className="side-del" aria-label={t("删除项目")} onClick={() => void removeProject(p.id)}>
                  <TrashIcon />
                </button>
              </div>
            ))}
          </div>
          <div className="side-add">
            {addingProject ? (
              <div className="proj-add">
                <input
                  className="proj-input"
                  value={projectName}
                  autoFocus
                  placeholder={t("项目名")}
                  onChange={(e) => setProjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void addProject();
                    if (e.key === "Escape") setAddingProject(false);
                  }}
                />
                <button className="btn primary sm" onClick={() => void addProject()}>{t("添加")}</button>
              </div>
            ) : (
              <button className="side-item ghost" onClick={() => setAddingProject(true)}>
                <PlusIcon />
                <span>{t("新建项目")}</span>
              </button>
            )}
          </div>
        </aside>

        {/* 主区 */}
        <main className="todo-main">
          <nav className="todo-tabs">
            {(["today", "all", "done"] as View[]).map((v) => (
              <button key={v} className={`tab${view === v ? " on" : ""}`} onClick={() => setView(v)}>
                {v === "today" ? t("今日") : v === "all" ? t("全部") : t("已完成")}
                {v === "done" && <span className="tab-count mono">{doneCount}</span>}
                {v === "today" && <span className="tab-count mono">{visible.length}</span>}
              </button>
            ))}
          </nav>

          <div className="capture">
            <input
              ref={inputRef}
              className="capture-input"
              value={input}
              placeholder={t("输入后回车添加")}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addTask();
              }}
            />
            <button className="btn primary" onClick={() => void addTask()} disabled={!input.trim()}>
              <PlusIcon />
              {t("添加任务")}
            </button>
          </div>

          <div className="task-list">
            {visible.length === 0 && (
              <div className="empty">
                {view === "today" ? t("今天没有任务，休息一下") : t("没有任务")}
              </div>
            )}
            {visible.map((task) => {
              const proj = projectOf(task.project);
              const overdue = isOverdue(task.dueAt);
              return (
                <div key={task.id} className={`task${task.done ? " done" : ""}`}>
                  <button
                    className="check"
                    aria-label={task.done ? t("取消完成") : t("标记完成")}
                    onClick={() => void toggleTask(task.id, !task.done)}
                  >
                    {task.done && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M4 12l5 5L20 6" /></svg>}
                  </button>
                  <span className="task-title">{task.title}</span>
                  {proj && (
                    <span className="task-proj" style={{ color: COLOR_CSS[proj.color] }}>
                      {proj.name}
                    </span>
                  )}
                  {task.dueAt > 0 && (
                    <span className={`task-due${overdue ? " overdue" : ""}`}>
                      {overdue ? t("过期") : isToday(task.dueAt) ? t("今天到期") : new Date(task.dueAt).toLocaleDateString()}
                    </span>
                  )}
                  <button className="task-del" aria-label={t("删除")} onClick={() => void removeTask(task.id)}>
                    <TrashIcon />
                  </button>
                </div>
              );
            })}
          </div>

          {openCount > 0 && (
            <footer className="todo-foot mono">
              {t("已完成 {n} / {total}", { n: doneCount, total: store.tasks.length })}
            </footer>
          )}
        </main>
      </div>

      {toast && (
        <div className={`toast ${toast.kind}`}>{toast.text}</div>
      )}
    </div>
  );
}
