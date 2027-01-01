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
type Menu = { taskId: string; kind: "project" | "due" } | null;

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

/// 当天 0 点 + n 天，用于「今天 / 明天」这类快捷到期
function dayStart(offset = 0): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime();
}

export default function App() {
  const { t, td } = useI18n();
  const demo = !isShell();

  const [store, setStore] = useState<Store>(() => (demo ? DEMO_STORE : { tasks: [], projects: [] }));
  const [view, setView] = useState<View>("today");
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [addingProject, setAddingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [confirmDel, setConfirmDel] = useState<string>("");
  const [editingId, setEditingId] = useState<string>("");
  const [editingTitle, setEditingTitle] = useState("");
  const [menu, setMenu] = useState<Menu>(null);
  const [toast, setToast] = useState<Toast>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLInputElement>(null);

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

  /// demo 模式下本地改，真实模式落盘后重读（后端是唯一真相）
  const mutate = useCallback(
    async (local: (s: Store) => Store, remote: () => Promise<void>) => {
      if (demo) {
        setStore(local);
        return;
      }
      try {
        await remote();
        setStore(await invoke<Store>("store_load"));
      } catch (e) {
        notify("bad", td(String(e)));
      }
    },
    [demo, notify, td]
  );

  /* ---------- 增删改 ---------- */
  const addTask = useCallback(async () => {
    const title = input.trim();
    if (!title) return;
    setInput("");
    await mutate(
      (s) => ({
        ...s,
        tasks: [
          ...s.tasks,
          { id: `t${Date.now()}`, title, done: false, project: projectFilter, createdAt: Date.now(), dueAt: 0 },
        ],
      }),
      async () => {
        await invoke("task_add", { title, project: projectFilter });
      }
    );
    inputRef.current?.focus();
  }, [input, mutate, projectFilter]);

  const toggleTask = useCallback(
    async (id: string, done: boolean) => {
      await mutate(
        (s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, done } : t)) }),
        async () => {
          await invoke("task_toggle", { id, done });
        }
      );
    },
    [mutate]
  );

  const removeTask = useCallback(
    async (id: string) => {
      await mutate(
        (s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }),
        async () => {
          await invoke("task_remove", { id });
        }
      );
    },
    [mutate]
  );

  /// 双击进入行内编辑，Enter 提交、Esc 取消
  const beginEdit = useCallback((task: Task) => {
    setEditingId(task.id);
    setEditingTitle(task.title);
  }, []);

  useEffect(() => {
    if (editingId) editRef.current?.select();
  }, [editingId]);

  const commitEdit = useCallback(async () => {
    const id = editingId;
    const title = editingTitle.trim();
    setEditingId("");
    if (!id || !title) return;
    const before = store.tasks.find((t) => t.id === id);
    if (before && before.title === title) return;
    await mutate(
      (s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, title } : t)) }),
      async () => {
        await invoke("task_edit", { id, title });
      }
    );
  }, [editingId, editingTitle, mutate, store.tasks]);

  const setProject = useCallback(
    async (id: string, project: string) => {
      setMenu(null);
      await mutate(
        (s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, project } : t)) }),
        async () => {
          await invoke("task_set_project", { id, project });
        }
      );
    },
    [mutate]
  );

  const setDue = useCallback(
    async (id: string, dueAt: number) => {
      setMenu(null);
      await mutate(
        (s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, dueAt } : t)) }),
        async () => {
          await invoke("task_set_due", { id, dueAt });
        }
      );
    },
    [mutate]
  );

  const addProject = useCallback(async () => {
    const name = projectName.trim();
    if (!name) return;
    setProjectName("");
    setAddingProject(false);
    await mutate(
      (s) => ({
        ...s,
        projects: [...s.projects, { id: `p${Date.now()}`, name, color: COLORS[s.projects.length % COLORS.length] }],
      }),
      async () => {
        await invoke("project_add", { name, color: COLORS[store.projects.length % COLORS.length] });
      }
    );
  }, [mutate, projectName, store.projects.length]);

  const removeProject = useCallback(
    async (id: string) => {
      if (confirmDel !== id) {
        setConfirmDel(id);
        window.setTimeout(() => setConfirmDel((v) => (v === id ? "" : v)), 3000);
        return;
      }
      setConfirmDel("");
      if (projectFilter === id) setProjectFilter("");
      await mutate(
        (s) => ({
          projects: s.projects.filter((p) => p.id !== id),
          tasks: s.tasks.map((t) => (t.project === id ? { ...t, project: "" } : t)),
        }),
        async () => {
          await invoke("project_remove", { id });
        }
      );
    },
    [confirmDel, mutate, projectFilter]
  );

  /// 清掉所有已完成任务（收尾用）
  const clearDone = useCallback(async () => {
    const ids = store.tasks.filter((t) => t.done).map((t) => t.id);
    if (ids.length === 0) return;
    await mutate(
      (s) => ({ ...s, tasks: s.tasks.filter((t) => !t.done) }),
      async () => {
        for (const id of ids) await invoke("task_remove", { id });
      }
    );
    notify("ok", t("清理了 {n} 个", { n: ids.length }));
  }, [mutate, notify, store.tasks, t]);

  /* ---------- 快捷键与菜单关闭 ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        document.getElementById("todo-search")?.focus();
      }
      if (e.key === "Escape") {
        setMenu(null);
        setConfirmDel("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest(".task-menu") && !el.closest(".tag-btn")) setMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menu]);

  /* ---------- 派生 ---------- */
  const visible = useMemo(() => {
    let list = store.tasks;
    if (projectFilter) list = list.filter((t) => t.project === projectFilter);
    if (view === "today") {
      list = list.filter((t) => !t.done && (isToday(t.dueAt) || isToday(t.createdAt)));
      const overdue = store.tasks.filter(
        (t) =>
          !t.done &&
          isOverdue(t.dueAt) &&
          (!projectFilter || t.project === projectFilter)
      );
      const set = new Set(overdue.map((o) => o.id));
      list = [...overdue, ...list.filter((t) => !set.has(t.id))];
    } else if (view === "done") {
      list = list.filter((t) => t.done);
    } else {
      list = list.filter((t) => !t.done);
    }
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((t) => t.title.toLowerCase().includes(q));
    return [...list].sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt);
  }, [store.tasks, view, projectFilter, query]);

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

  const dueLabel = (ms: number) => {
    if (!ms) return "";
    if (isOverdue(ms)) return t("过期");
    if (isToday(ms)) return t("今天到期");
    // 落在「明天 0 点 ~ 后天 0 点」区间就是明天
    if (ms >= dayStart(1) && ms < dayStart(2)) return t("明天到期");
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };

  return (
    <div className="app">
      <header className="topbar"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          const el = e.target as HTMLElement;
          if (el.closest("button, input, a, select, .pref-group")) return;
          void import("@tauri-apps/api/core")
            .then(({ invoke }) => invoke("win_start_drag"))
            .catch(() => {});
        }}
        >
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
        <aside className="todo-side">
          <div className="side-section">
            <button
              className={`side-item${projectFilter === "" ? " on" : ""}`}
              onClick={() => setProjectFilter("")}
            >
              <span className="side-dot inbox" />
              <span className="grow">{t("收件箱")}</span>
              <span className="side-count mono">
                {store.tasks.filter((x) => !x.project && !x.done).length}
              </span>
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
                <button
                  className={`side-del${confirmDel === p.id ? " confirm" : ""}`}
                  aria-label={confirmDel === p.id ? t("确认删除？") : t("删除项目")}
                  onClick={() => void removeProject(p.id)}
                >
                  {confirmDel === p.id ? <b>?</b> : <TrashIcon />}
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

        <main className="todo-main">
          <div className="main-head">
            <nav className="todo-tabs">
              {(["today", "all", "done"] as View[]).map((v) => (
                <button key={v} className={`tab${view === v ? " on" : ""}`} onClick={() => setView(v)}>
                  {v === "today" ? t("今日") : v === "all" ? t("全部") : t("已完成")}
                  {(v === "done" || v === "today") && (
                    <span className="tab-count mono">{v === "done" ? doneCount : visible.length}</span>
                  )}
                </button>
              ))}
            </nav>
            <input
              id="todo-search"
              className="search"
              value={query}
              placeholder={t("搜索")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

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
                {query.trim()
                  ? t("没有匹配的任务")
                  : view === "today"
                    ? t("今天没有任务，休息一下")
                    : view === "done"
                      ? t("还没有完成的任务")
                      : t("没有任务")}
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
                    {task.done && (
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                        <path d="M4 12l5 5L20 6" />
                      </svg>
                    )}
                  </button>

                  {editingId === task.id ? (
                    <input
                      ref={editRef}
                      className="task-edit"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onBlur={() => void commitEdit()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitEdit();
                        if (e.key === "Escape") setEditingId("");
                      }}
                    />
                  ) : (
                    <span
                      className="task-title"
                      title={t("双击修改")}
                      onDoubleClick={() => beginEdit(task)}
                    >
                      {task.title}
                    </span>
                  )}

                  <div className="tag-wrap">
                    <button
                      className={`tag-btn proj${proj ? "" : " muted"}`}
                      style={proj ? { color: COLOR_CSS[proj.color] } : undefined}
                      onClick={() => setMenu(menu?.taskId === task.id && menu.kind === "project" ? null : { taskId: task.id, kind: "project" })}
                    >
                      {proj ? proj.name : t("收件箱")}
                    </button>
                    {menu?.taskId === task.id && menu.kind === "project" && (
                      <div className="task-menu">
                        <button className="menu-item" onClick={() => void setProject(task.id, "")}>
                          <span className="side-dot inbox" />
                          {t("收件箱")}
                        </button>
                        {store.projects.map((p) => (
                          <button key={p.id} className="menu-item" onClick={() => void setProject(task.id, p.id)}>
                            <span className="side-dot" style={{ background: COLOR_CSS[p.color] }} />
                            {p.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="tag-wrap">
                    <button
                      className={`tag-btn due${task.dueAt ? "" : " muted"}${overdue ? " overdue" : ""}`}
                      onClick={() => setMenu(menu?.taskId === task.id && menu.kind === "due" ? null : { taskId: task.id, kind: "due" })}
                    >
                      {task.dueAt ? dueLabel(task.dueAt) : t("设到期")}
                    </button>
                    {menu?.taskId === task.id && menu.kind === "due" && (
                      <div className="task-menu">
                        <button className="menu-item" onClick={() => void setDue(task.id, dayStart(0))}>{t("今天")}</button>
                        <button className="menu-item" onClick={() => void setDue(task.id, dayStart(1))}>{t("明天")}</button>
                        <button className="menu-item" onClick={() => void setDue(task.id, dayStart(7))}>{t("下周")}</button>
                        {task.dueAt > 0 && (
                          <button className="menu-item danger" onClick={() => void setDue(task.id, 0)}>{t("清除到期")}</button>
                        )}
                      </div>
                    )}
                  </div>

                  <button className="task-del" aria-label={t("删除")} onClick={() => void removeTask(task.id)}>
                    <TrashIcon />
                  </button>
                </div>
              );
            })}
          </div>

          <footer className="todo-foot">
            <span className="mono">
              {t("已完成 {n} / {total}", { n: doneCount, total: store.tasks.length })}
            </span>
            {view === "done" && doneCount > 0 && (
              <button className="link" onClick={() => void clearDone()}>
                {t("清理已完成")}
              </button>
            )}
          </footer>
        </main>
      </div>

      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
