/* Shadowmoon Todo · Rust 后端
 *
 * 待办快速捕获：任务/项目 JSON 持久化，三视图（今日/全部/已完成）交给前端过滤。
 * 接入协作总线：任务增删改后广播 todo.changed，把「今日焦点」推给其他应用（如 Island）。
 */

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Window;

/* ================= 窗口控制 ================= */

#[tauri::command]
fn win_minimize(window: Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_toggle_maximize(window: Window) -> Result<bool, String> {
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    if maximized {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn win_close(window: Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}
/// 主动开始拖动。
///
/// 为什么不让前端靠 `data-tauri-drag-region`：Tauri v2 只认「点中的那个元素本身」，
/// 顶栏 brand 里盖着 <i> 和 <small>，点上去 target 是子元素，属性就不生效了。
#[tauri::command]
fn win_start_drag(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}


/* ================= 共享偏好 ================= */

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
struct Prefs {
    theme: String,
    locale: String,
}

impl Default for Prefs {
    fn default() -> Self {
        Self { theme: "dark".into(), locale: "zh".into() }
    }
}

fn prefs_path() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("Shadowmoon").join("prefs.json")
}

#[tauri::command]
fn prefs_get() -> Option<Prefs> {
    let text = fs::read_to_string(prefs_path()).ok()?;
    serde_json::from_str::<Prefs>(text.trim_start_matches('\u{feff}')).ok()
}

#[tauri::command]
fn prefs_set(prefs: Prefs) -> Result<(), String> {
    let normalized = Prefs {
        theme: match prefs.theme.as_str() {
            "light" | "system" => prefs.theme.clone(),
            _ => "dark".into(),
        },
        locale: if prefs.locale == "en" { "en".into() } else { "zh".into() },
    };
    let path = prefs_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

/* ================= 数据模型 ================= */

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    title: String,
    #[serde(default)]
    done: bool,
    /// 项目 id（空 = 收件箱）
    #[serde(default)]
    project: String,
    /// 创建时间（毫秒时间戳）
    #[serde(default)]
    created_at: u64,
    /// 到期时间（毫秒时间戳，0 = 无）
    #[serde(default)]
    due_at: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Project {
    id: String,
    name: String,
    /// 颜色 key（交给前端映射到具体色值）
    #[serde(default)]
    color: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct Store {
    #[serde(default)]
    tasks: Vec<Task>,
    #[serde(default)]
    projects: Vec<Project>,
}

fn store_path() -> PathBuf {
    // 测试可覆盖：SHADOWMOON_DATA_DIR 优先级最高，避免污染真实数据
    if let Ok(dir) = std::env::var("SHADOWMOON_DATA_DIR") {
        return PathBuf::from(dir).join("todo.json");
    }
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("Shadowmoon").join("todo.json")
}

fn load_store() -> Store {
    let Ok(text) = fs::read_to_string(store_path()) else { return Store::default() };
    serde_json::from_str::<Store>(text.trim_start_matches('\u{feff}')).unwrap_or_default()
}

fn save_store(store: &Store) -> Result<(), String> {
    let path = store_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn new_id(prefix: &str) -> String {
    format!("{prefix}-{}", now_ms())
}

/* ================= 命令 ================= */

#[tauri::command]
fn store_load() -> Store {
    load_store()
}

#[tauri::command]
fn task_add(title: String, project: String) -> Result<Task, String> {
    let mut store = load_store();
    let task = Task {
        id: new_id("t"),
        title: title.trim().to_string(),
        done: false,
        project,
        created_at: now_ms(),
        due_at: 0,
    };
    if task.title.is_empty() {
        return Err("标题为空".into());
    }
    store.tasks.push(task.clone());
    save_store(&store)?;
    broadcast_change();
    Ok(task)
}

#[tauri::command]
fn task_toggle(id: String, done: bool) -> Result<(), String> {
    let mut store = load_store();
    let Some(t) = store.tasks.iter_mut().find(|t| t.id == id) else {
        return Err("未找到任务".into());
    };
    t.done = done;
    save_store(&store)?;
    broadcast_change();
    Ok(())
}

#[tauri::command]
fn task_edit(id: String, title: String) -> Result<(), String> {
    let mut store = load_store();
    let Some(t) = store.tasks.iter_mut().find(|t| t.id == id) else {
        return Err("未找到任务".into());
    };
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("标题为空".into());
    }
    t.title = title;
    save_store(&store)?;
    broadcast_change();
    Ok(())
}

#[tauri::command]
fn task_set_project(id: String, project: String) -> Result<(), String> {
    let mut store = load_store();
    let Some(t) = store.tasks.iter_mut().find(|t| t.id == id) else {
        return Err("未找到任务".into());
    };
    t.project = project;
    save_store(&store)?;
    broadcast_change();
    Ok(())
}

#[tauri::command]
fn task_set_due(id: String, due_at: u64) -> Result<(), String> {
    let mut store = load_store();
    let Some(t) = store.tasks.iter_mut().find(|t| t.id == id) else {
        return Err("未找到任务".into());
    };
    t.due_at = due_at;
    save_store(&store)?;
    broadcast_change();
    Ok(())
}

#[tauri::command]
fn task_remove(id: String) -> Result<(), String> {
    let mut store = load_store();
    let before = store.tasks.len();
    store.tasks.retain(|t| t.id != id);
    if store.tasks.len() == before {
        return Err("未找到任务".into());
    }
    save_store(&store)?;
    broadcast_change();
    Ok(())
}

#[tauri::command]
fn project_add(name: String, color: String) -> Result<Project, String> {
    let mut store = load_store();
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("名称为空".into());
    }
    let project = Project { id: new_id("p"), name, color };
    store.projects.push(project.clone());
    save_store(&store)?;
    broadcast_change();
    Ok(project)
}

#[tauri::command]
fn project_remove(id: String) -> Result<(), String> {
    let mut store = load_store();
    store.projects.retain(|p| p.id != id);
    // 该项目的任务退回收件箱
    for t in store.tasks.iter_mut() {
        if t.project == id {
            t.project = String::new();
        }
    }
    save_store(&store)?;
    broadcast_change();
    Ok(())
}

/* ================= 总线 ================= */

/// 任务/项目变化后广播，让 Island 等订阅方刷新「今日焦点」。
fn broadcast_change() {
    let client = shadowmoon_bus::Client::new("todo", "Todo", &["todo"]);
    let _ = client.publish("todo.changed", serde_json::json!({ "v": 1 }));
}

#[tauri::command]
fn bus_ping() -> serde_json::Value {
    serde_json::json!({ "pong": true })
}

/* ================= 入口 ================= */

/* ---------------- 年度整活契约 ---------------- */
// 状态存在 %LOCALAPPDATA%\Shadowmoon\covenant.json，15 个应用共用一份。
// crate 零依赖，这里用一个 view 结构补上 serde 序列化。

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CovenantView {
    launches: u32,
    answered: bool,
    accepted: bool,
    never_ask: bool,
    should_ask: bool,
    first_seen: String,
}

impl From<shadowmoon_covenant::Covenant> for CovenantView {
    fn from(c: shadowmoon_covenant::Covenant) -> Self {
        Self {
            launches: c.launches,
            answered: c.answered,
            accepted: c.accepted,
            never_ask: c.never_ask,
            should_ask: c.should_ask(),
            first_seen: c.first_seen,
        }
    }
}

#[tauri::command]
fn covenant_launch() -> CovenantView {
    shadowmoon_covenant::bump_launch().into()
}

#[tauri::command]
fn covenant_answer(accepted: bool, never: bool) -> CovenantView {
    shadowmoon_covenant::answer(accepted, never).into()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            // 协作总线：注册 + 心跳 + 应答 ping；不在时静默降级
            let client = shadowmoon_bus::Client::new("todo", "Todo", &["todo"]);
            std::thread::spawn(move || {
                let _ = client.hello();
                let _ = client.publish("todo.ready", serde_json::json!({ "v": 1 }));
                let mut since = 0u64;
                loop {
                    let (events, next) = client.poll_with(since, 10_000);
                    since = next.max(since);
                    for ev in events {
                        if ev.topic == "cmd.todo" {
                            if let (Some(cmd), Some(reply_to), Some(request)) = (
                                ev.data.get("cmd").and_then(|v| v.as_str()),
                                ev.data.get("replyTo").and_then(|v| v.as_str()),
                                ev.data.get("requestId").and_then(|v| v.as_u64()),
                            ) {
                                if cmd == "ping" {
                                    let _ = client.reply(reply_to, request, true,
                                        serde_json::json!({ "pong": true }));
                                }
                            }
                        }
                    }
                    if !client.hello() {
                        break;
                    }
                }
            });
            let _ = app.handle();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_start_drag,
            prefs_get,
            prefs_set,
            store_load,
            task_add,
            task_toggle,
            task_edit,
            task_set_project,
            task_set_due,
            task_remove,
            project_add,
            project_remove,
            bus_ping,
            covenant_launch,
            covenant_answer
        
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shadowmoon Todo");
}

/* ================= 单元测试 ================= */

#[cfg(test)]
mod tests {
    use super::*;

    /// 测试串行锁：SHADOWMOON_DATA_DIR 是进程级环境变量，并行跑会互相踩。
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    /// 测试用独立存储目录，避免污染真实数据。
    fn temp_store(tag: &str) -> (std::sync::MutexGuard<'static, ()>, PathBuf) {
        let guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join(".test-tmp")
            .join(format!("{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        std::env::set_var("SHADOWMOON_DATA_DIR", &dir);
        (guard, dir)
    }

    #[test]
    fn roundtrips_store() {
        let (_g, dir) = temp_store("roundtrip");
        let store = Store {
            tasks: vec![Task {
                id: "t-1".into(),
                title: "写周报".into(),
                done: false,
                project: "p-1".into(),
                created_at: 1000,
                due_at: 0,
            }],
            projects: vec![Project {
                id: "p-1".into(),
                name: "工作".into(),
                color: "blue".into(),
            }],
        };
        save_store(&store).unwrap();
        let loaded = load_store();
        assert_eq!(loaded.tasks.len(), 1);
        assert_eq!(loaded.tasks[0].title, "写周报");
        assert_eq!(loaded.projects[0].name, "工作");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn add_and_toggle_task() {
        let (_g, dir) = temp_store("add");
        let t = task_add("买菜".into(), String::new()).unwrap();
        assert!(!t.done);
        assert!(t.id.starts_with("t-"));

        task_toggle(t.id.clone(), true).unwrap();
        let store = load_store();
        assert!(store.tasks[0].done);

        // 空标题应报错
        assert!(task_add("   ".into(), String::new()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn project_remove_reassigns_tasks() {
        let (_g, dir) = temp_store("proj");
        let p = project_add("个人".into(), "green".into()).unwrap();
        let t = task_add("健身".into(), p.id.clone()).unwrap();

        project_remove(p.id.clone()).unwrap();
        let store = load_store();
        assert!(store.projects.is_empty());
        assert_eq!(store.tasks[0].id, t.id);
        assert_eq!(store.tasks[0].project, "", "任务应退回收件箱");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remove_missing_task_errors() {
        let (_g, dir) = temp_store("missing");
        assert!(task_remove("不存在的".into()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
