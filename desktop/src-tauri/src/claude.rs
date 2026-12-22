// Run with Claude: sends one prompt to the Claude Code installed on this PC and returns the answer.
//
// The window shows a website, so this is kept narrow. The page can only hand over prompt text:
// it can't choose the program, its options or the folder. Only GooseOS's own address may call it
// (capabilities/main.json, checked again here), one run at a time. Claude gets no tools, no
// plugins or settings from this PC, and an empty folder. The prompt goes in over stdin.
//
// Errors are "code" or "code:detail"; js/claude-run.js turns them into messages.
use std::{
    env, fs,
    io::{Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, State, Url, WebviewWindow};

const TIMEOUT: Duration = Duration::from_secs(5 * 60);
const MAX_PROMPT: usize = 400_000;
const MAX_ANSWER: u64 = 8_000_000;
// Without the part about checking first, answer keys came back like "(D) 22 ... actually (B) 4";
// without the order rule, the right option was often (A) every time.
const SYSTEM: &str = "You write study and class material for a college student. Reply with only the document that is asked for, in markdown, with no intro or sign-off. You have no tools, files or web access here, so put the whole document in your reply. Work out and check every answer before you write anything: the document is final, so it never corrects or second-guesses itself. In multiple choice exactly one option is right and the answer key names it. Never put the right option first out of habit: list number options from smallest to largest and other options in alphabetical order.";

struct Run {
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
}
impl Run {
    fn kill(&self) {
        if let Some(c) = self.child.lock().unwrap().as_mut() {
            let _ = c.kill();
        }
    }
}

/// The run in progress, if there is one.
#[derive(Default)]
pub struct Current(Mutex<Option<Arc<Run>>>);
impl Current {
    pub fn cancel(&self) {
        if let Some(run) = self.0.lock().unwrap().as_ref() {
            run.cancelled.store(true, Ordering::SeqCst);
            run.kill();
        }
    }
}

/// The only site allowed to use these commands.
pub struct Home(pub Url);

fn from_home(window: &WebviewWindow, home: &Home) -> bool {
    window.url().map(|u| u.origin() == home.0.origin()).unwrap_or(false)
}

#[tauri::command]
pub async fn run_claude(
    window: WebviewWindow,
    home: State<'_, Home>,
    current: State<'_, Current>,
    prompt: String,
) -> Result<String, String> {
    if !from_home(&window, &home) {
        return Err("failed:not allowed here".into());
    }
    if prompt.trim().is_empty() {
        return Err("empty".into());
    }
    if prompt.len() > MAX_PROMPT {
        return Err("long".into());
    }
    let dir = window
        .path()
        .app_cache_dir()
        .map_err(|e| format!("failed:{e}"))?
        .join("claude-run");

    let run = Arc::new(Run { cancelled: AtomicBool::new(false), child: Mutex::new(None) });
    {
        let mut slot = current.0.lock().unwrap();
        if slot.is_some() {
            return Err("busy".into());
        }
        *slot = Some(run.clone());
    }
    let answer = tauri::async_runtime::spawn_blocking(move || ask(&run, prompt, dir))
        .await
        .unwrap_or_else(|e| Err(format!("failed:{e}")));
    *current.0.lock().unwrap() = None;
    answer
}

#[tauri::command]
pub fn cancel_claude(window: WebviewWindow, home: State<'_, Home>, current: State<'_, Current>) {
    if from_home(&window, &home) {
        current.cancel();
    }
}

/// Claude Code's own install folder first, then PATH. Only full paths, never the current folder.
fn find_claude() -> Option<PathBuf> {
    let own = env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".local").join("bin"));
    let path = env::var_os("PATH").unwrap_or_default();
    own.into_iter()
        .chain(env::split_paths(&path))
        .filter(|d| d.is_absolute())
        .map(|d| d.join("claude.exe"))
        .find(|p| p.is_file())
}

fn ask(run: &Run, prompt: String, dir: PathBuf) -> Result<String, String> {
    let exe = find_claude().ok_or("missing")?;
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| format!("failed:{e}"))?;

    let mut cmd = Command::new(&exe);
    cmd.args(["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands"])
        .args(["--no-session-persistence", "--output-format", "json", "--system-prompt", SYSTEM])
        .current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // use the signed-in Claude plan, never an API key or another server that happens to be set
    for (name, _) in env::vars_os() {
        let n = name.to_string_lossy().to_uppercase();
        let keep = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_GIT_BASH_PATH", "CLAUDE_CODE_OAUTH_TOKEN"];
        if n.starts_with("ANTHROPIC_") || n.starts_with("CLAUDE") && !keep.contains(&n.as_str()) {
            cmd.env_remove(&name);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }

    let mut child = cmd.spawn().map_err(|e| format!("failed:{e}"))?;
    let mut stdin = child.stdin.take().unwrap();
    thread::spawn(move || {
        let _ = stdin.write_all(prompt.as_bytes());
    });
    let out = read_all(child.stdout.take().unwrap());
    let err = read_all(child.stderr.take().unwrap());
    *run.child.lock().unwrap() = Some(child);

    let start = Instant::now();
    loop {
        // checked after the child is stored, so a cancel during startup isn't missed
        if run.cancelled.load(Ordering::SeqCst) {
            run.kill();
            return Err("cancelled".into());
        }
        if start.elapsed() > TIMEOUT {
            run.kill();
            return Err("timeout".into());
        }
        let done = run.child.lock().unwrap().as_mut().map(|c| c.try_wait());
        match done {
            Some(Ok(None)) => thread::sleep(Duration::from_millis(100)),
            Some(Err(e)) => return Err(format!("failed:{e}")),
            _ => break,
        }
    }
    if run.cancelled.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let wait = Duration::from_secs(5);
    let out = out.recv_timeout(wait).unwrap_or_default();
    let err = err.recv_timeout(wait).unwrap_or_default();
    // signing in or updating needs a command, so say where this Claude Code is (it may not be on PATH)
    read_answer(&out, &err).map_err(|e| match e.as_str() {
        "login" | "old" => format!("{e}:{}", exe.display()),
        _ => e,
    })
}

fn read_all(from: impl Read + Send + 'static) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = from.take(MAX_ANSWER).read_to_end(&mut buf);
        let _ = tx.send(String::from_utf8_lossy(&buf).into_owned());
    });
    rx
}

/// Claude Code prints one JSON object: { is_error, result, api_error_status, … }.
fn read_answer(out: &str, err: &str) -> Result<String, String> {
    let json: serde_json::Value = serde_json::from_str(out.trim()).unwrap_or_default();
    let text = json["result"].as_str().unwrap_or("").trim();
    if json["is_error"] == false {
        return if text.is_empty() { Err("empty".into()) } else { Ok(text.into()) };
    }
    let why = [text, err.trim(), out.trim()].into_iter().find(|s| !s.is_empty()).unwrap_or("no answer");
    let why: String = why.chars().take(300).collect();
    let low = why.to_lowercase();
    let status = json["api_error_status"].as_u64();
    let has = |words: &[&str]| words.iter().any(|w| low.contains(w));
    Err(if low.contains("unknown option") {
        "old".into()
    } else if status == Some(401) || has(&["authenticat", "oauth", "/login", "not logged in", "api key"]) {
        "login".into()
    } else if low.contains("limit") && (status == Some(429) || has(&["hit your", "reached", "usage limit"])) {
        format!("limit:{why}")
    } else {
        format!("failed:{why}")
    })
}

#[cfg(test)]
mod tests {
    use super::read_answer;

    #[test]
    fn answers_and_errors() {
        let code = |out: &str, err: &str| read_answer(out, err).unwrap_err().split(':').next().unwrap().to_string();
        assert_eq!(read_answer(r##"{"is_error":false,"result":"# Hi\n"}"##, ""), Ok("# Hi".into()));
        assert_eq!(code(r#"{"is_error":false,"result":" "}"#, ""), "empty");
        assert_eq!(code(r#"{"is_error":true,"api_error_status":null,"result":"Failed to authenticate: OAuth session expired and could not be refreshed"}"#, ""), "login");
        assert_eq!(code(r#"{"is_error":true,"result":"Not logged in · Please run /login"}"#, ""), "login");
        assert_eq!(code(r#"{"is_error":true,"api_error_status":429,"result":"You've hit your session limit · resets 3pm"}"#, ""), "limit");
        assert_eq!(code(r#"{"is_error":true,"api_error_status":529,"result":"Overloaded"}"#, ""), "failed");
        assert_eq!(code("", "error: unknown option '--safe-mode'"), "old");
        assert_eq!(code("", ""), "failed");
    }
}
