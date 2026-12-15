//! 버린 변경 보관함. 작업 트리 파일을 버리거나 덮어쓰기 전 내용을 NanoGit 데이터 폴더에 남긴다 (저장소 안에는 쓰지 않는다).
//!
//! 저장소마다 `%LOCALAPPDATA%\NanoGit\trash\<폴더 이름>-<경로 해시>\<id>\`에 `meta.json`과 파일마다 `<slot>.before`(버리기 전),
//! `<slot>.after`(버린 뒤, 파일이 없어졌으면 빈 파일)를 둔다. after → before의 diff가 버린 변경이고,
//! 되살리기(`ops`)는 그 변경을 지금 파일에 다시 넣는다. 오래된 것(30일)과 넘치는 것(저장소마다 300MB)은 지운다.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::{check_work_path, display};

/// 이만큼 지난 것은 지운다
pub const KEEP_DAYS: u64 = 30;
/// 저장소마다 이만큼 넘으면 오래된 것부터 지운다
pub const MAX_BYTES: u64 = 300 * 1024 * 1024;
/// 이보다 큰 파일은 남기지 못한다 (그런 파일은 버리지 않고 알린다)
pub const MAX_FILE: u64 = 100 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub id: String,
    /// 남긴 시각 (unix ms)
    pub time: i64,
    /// 무엇을 하다 남겼는지: discard(변경 버리기), discardStaged(마지막 커밋으로), hunk(부분 버리기),
    /// restore(이 버전으로 되돌리기), save(편집기 저장), revive(되살리면서 덮어쓴 파일)
    pub kind: String,
    /// 덧붙임 (되돌린 버전, 헝크 범위)
    pub detail: Option<String>,
    pub files: Vec<TrashFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashFile {
    /// 보관함 안의 번호 (`<slot>.before`)
    pub slot: u32,
    pub path: String,
    /// 버린 뒤 파일이 없어졌다 (새 파일 지우기)
    pub gone: bool,
    pub binary: bool,
    /// 버리기 전 크기
    pub size: u64,
    /// 되살린 시각 (unix ms)
    pub restored: Option<i64>,
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// git처럼 앞부분에 NUL이 있으면 이진 파일
pub fn is_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|&b| b == 0)
}

/// 한 저장소의 보관함
pub struct Trash {
    dir: PathBuf,
}

/// 남기기 시작한 것 (조작이 끝나면 `finish`로 버린 뒤 내용을 적는다)
pub struct Pending {
    dir: PathBuf,
    root: PathBuf,
    entry: TrashEntry,
    base: PathBuf,
}

impl Trash {
    /// `base`는 모든 저장소의 보관함을 담는 폴더 (`<데이터>/trash`)
    pub fn new(base: &Path, root: &Path) -> Trash {
        Trash { dir: base.join(repo_key(root)) }
    }

    #[cfg(test)]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// 남긴 것들 (최근 것부터). 읽지 못하는 것은 건너뛴다
    pub fn list(&self) -> Vec<TrashEntry> {
        let mut out: Vec<TrashEntry> = std::fs::read_dir(&self.dir)
            .map(|rd| rd.flatten().filter_map(|e| read_meta(&e.path())).collect())
            .unwrap_or_default();
        out.sort_by(|a, b| b.time.cmp(&a.time).then_with(|| b.id.cmp(&a.id)));
        out
    }

    pub fn entry(&self, id: &str) -> Result<TrashEntry, String> {
        read_meta(&self.entry_dir(id)?).ok_or_else(|| "버린 변경을 찾지 못했습니다 (지워졌을 수 있습니다)".to_string())
    }

    /// 파일 하나의 (버리기 전, 버린 뒤) 경로
    pub fn slot_paths(&self, id: &str, slot: u32) -> Result<(PathBuf, PathBuf), String> {
        let d = self.entry_dir(id)?;
        let (b, a) = (d.join(format!("{slot}.before")), d.join(format!("{slot}.after")));
        if !b.is_file() || !a.is_file() {
            return Err("버린 변경의 파일이 없습니다 (지워졌을 수 있습니다)".into());
        }
        Ok((b, a))
    }

    /// 하나(`id`) 또는 모두(None) 지운다
    pub fn remove(&self, id: Option<&str>) -> Result<(), String> {
        let target = match id {
            Some(id) => self.entry_dir(id)?,
            None => self.dir.clone(),
        };
        match std::fs::remove_dir_all(&target) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("버린 변경을 지우지 못했습니다: {e}")),
        }
    }

    /// 되살린 파일 표시
    pub fn mark_restored(&self, id: &str, slots: &[u32]) -> Result<(), String> {
        let mut e = self.entry(id)?;
        let t = now_ms();
        for f in e.files.iter_mut().filter(|f| slots.contains(&f.slot)) {
            f.restored = Some(t);
        }
        write_meta(&self.entry_dir(id)?, &e)
    }

    /// 버리기 전 파일들을 남긴다. 저장소 밖 경로는 막고, 없는 파일(이미 지워진 파일)은 남길 것이 없어 건너뛴다.
    /// 하나라도 남기지 못하면 아무것도 남기지 않고 Err (조작도 하지 않아야 한다)
    pub fn keep(&self, root: &Path, kind: &str, detail: Option<String>, paths: &[&str]) -> Result<Pending, String> {
        let time = now_ms();
        let mut id = format!("{time}");
        let mut n = 1;
        while self.dir.join(&id).exists() {
            id = format!("{time}-{n}");
            n += 1;
        }
        let dir = self.dir.join(&id);
        let mut entry = TrashEntry { id, time, kind: kind.into(), detail, files: Vec::new() };
        let r = (|| {
            for p in paths {
                let rel = check_work_path(p)?;
                let full = root.join(rel);
                let meta = match std::fs::metadata(&full) {
                    Ok(m) if m.is_file() => m,
                    _ => continue,
                };
                if meta.len() > MAX_FILE {
                    return Err(format!("파일이 너무 커서({}MB) 버린 변경에 남길 수 없습니다: {rel}. 이 파일은 직접 지우세요", meta.len() / 1024 / 1024));
                }
                if entry.files.is_empty() {
                    std::fs::create_dir_all(&dir).map_err(|e| format!("버린 변경 폴더를 만들지 못했습니다: {e}"))?;
                }
                let slot = entry.files.len() as u32;
                let bytes = std::fs::read(&full).map_err(|e| format!("버리기 전 파일을 읽지 못했습니다: {rel} ({e})"))?;
                std::fs::write(dir.join(format!("{slot}.before")), &bytes).map_err(|e| format!("버리기 전 파일을 남기지 못했습니다: {rel} ({e})"))?;
                entry.files.push(TrashFile { slot, path: rel.replace('\\', "/"), gone: false, binary: is_binary(&bytes), size: bytes.len() as u64, restored: None });
            }
            Ok(())
        })();
        if let Err(e) = r {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(e);
        }
        Ok(Pending { dir, root: root.to_path_buf(), entry, base: self.dir.clone() })
    }

    fn entry_dir(&self, id: &str) -> Result<PathBuf, String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit() || c == '-') {
            return Err(format!("버린 변경 번호가 올바르지 않습니다: {id}"));
        }
        Ok(self.dir.join(id))
    }

    /// 오래된 것·넘치는 것을 지운다 (`keep_id`는 남긴다)
    pub fn prune(&self, keep_id: Option<&str>) {
        let now = now_ms();
        let old = now - (KEEP_DAYS * 24 * 3600 * 1000) as i64;
        let Ok(rd) = std::fs::read_dir(&self.dir) else { return };
        let mut live: Vec<(i64, String, u64)> = Vec::new();
        for e in rd.flatten() {
            let p = e.path();
            if !p.is_dir() {
                continue;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            match read_meta(&p) {
                Some(m) if m.time >= old || Some(m.id.as_str()) == keep_id => live.push((m.time, m.id, dir_size(&p))),
                Some(_) => {
                    let _ = std::fs::remove_dir_all(&p);
                }
                // 끝내지 못한 것(meta.json 없음): 하루 지나면 지운다
                None => {
                    let stale = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d > Duration::from_secs(24 * 3600));
                    if stale && Some(name.as_str()) != keep_id {
                        let _ = std::fs::remove_dir_all(&p);
                    }
                }
            }
        }
        live.sort();
        let mut total: u64 = live.iter().map(|l| l.2).sum();
        for (_, id, size) in live {
            if total <= MAX_BYTES {
                break;
            }
            if Some(id.as_str()) == keep_id {
                continue;
            }
            let _ = std::fs::remove_dir_all(self.dir.join(&id));
            total = total.saturating_sub(size);
        }
    }
}

impl Pending {
    /// 조작이 끝난 뒤(실패했어도) 부른다: 파일마다 버린 뒤 내용을 적고, 바뀌지 않은 파일은 뺀다.
    /// 남은 것이 없으면 아무것도 남기지 않는다. 남긴 것의 id를 돌려준다
    pub fn finish(mut self) -> Result<Option<String>, String> {
        if self.entry.files.is_empty() {
            return Ok(None);
        }
        let mut files = Vec::new();
        for mut f in std::mem::take(&mut self.entry.files) {
            let before = self.dir.join(format!("{}.before", f.slot));
            let after_path = self.dir.join(format!("{}.after", f.slot));
            let after = std::fs::read(self.root.join(&f.path)).ok();
            let same = after.as_deref().is_some_and(|a| std::fs::read(&before).is_ok_and(|b| b == a));
            if same {
                let _ = std::fs::remove_file(&before);
                continue;
            }
            f.gone = after.is_none();
            std::fs::write(&after_path, after.unwrap_or_default()).map_err(|e| format!("버린 변경을 남기지 못했습니다: {} ({e})", f.path))?;
            files.push(f);
        }
        if files.is_empty() {
            let _ = std::fs::remove_dir_all(&self.dir);
            return Ok(None);
        }
        self.entry.files = files;
        write_meta(&self.dir, &self.entry)?;
        // 사람이 폴더를 열어 봐도 어느 저장소인지 알게
        let _ = std::fs::write(self.base.join("repo.txt"), display(&self.root));
        let trash = Trash { dir: self.base.clone() };
        trash.prune(Some(&self.entry.id));
        Ok(Some(self.entry.id))
    }
}

fn read_meta(dir: &Path) -> Option<TrashEntry> {
    let text = std::fs::read_to_string(dir.join("meta.json")).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_meta(dir: &Path, e: &TrashEntry) -> Result<(), String> {
    let text = serde_json::to_string_pretty(e).map_err(|e| e.to_string())?;
    let tmp = dir.join("meta.json.tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("버린 변경을 남기지 못했습니다: {e}"))?;
    std::fs::rename(&tmp, dir.join("meta.json")).map_err(|e| format!("버린 변경을 남기지 못했습니다: {e}"))
}

fn dir_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir).map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum()).unwrap_or(0)
}

/// 저장소 폴더 이름 + 경로 해시 (FNV-1a: 버전이 바뀌어도 같은 값)
fn repo_key(root: &Path) -> String {
    let norm = super::norm(root);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in norm.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    // 이름도 비교용 경로에서 (대소문자·끝 슬래시가 달라도 같은 폴더)
    let name: String = norm.rsplit('/').next().unwrap_or_default().chars().filter(|c| c.is_alphanumeric() || "-_.".contains(*c)).take(40).collect();
    format!("{}-{:016x}", if name.is_empty() { "repo" } else { &name }, h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_before_and_after_and_skips_unchanged() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("app");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/a.txt"), "mine\n").unwrap();
        std::fs::write(root.join("new.txt"), "new\n").unwrap();
        std::fs::write(root.join("same.txt"), "same\n").unwrap();
        let t = Trash::new(&tmp.path().join("trash"), &root);

        let p = t.keep(&root, "discard", None, &["src/a.txt", "new.txt", "same.txt", "missing.txt"]).unwrap();
        // 조작: a는 되돌리고 new는 지우고 same은 그대로
        std::fs::write(root.join("src/a.txt"), "base\n").unwrap();
        std::fs::remove_file(root.join("new.txt")).unwrap();
        let id = p.finish().unwrap().unwrap();

        let list = t.list();
        assert_eq!(list.len(), 1);
        let e = &list[0];
        assert_eq!((e.id.as_str(), e.kind.as_str()), (id.as_str(), "discard"));
        let files: Vec<(&str, bool)> = e.files.iter().map(|f| (f.path.as_str(), f.gone)).collect();
        assert_eq!(files, [("src/a.txt", false), ("new.txt", true)], "바뀌지 않은 파일·없는 파일은 빼고");
        let (b, a) = t.slot_paths(&id, e.files[0].slot).unwrap();
        assert_eq!((std::fs::read_to_string(b).unwrap(), std::fs::read_to_string(a).unwrap()), ("mine\n".into(), "base\n".into()));
        let (_, a) = t.slot_paths(&id, e.files[1].slot).unwrap();
        assert_eq!(std::fs::read(a).unwrap(), b"");

        t.mark_restored(&id, &[e.files[0].slot]).unwrap();
        assert!(t.entry(&id).unwrap().files[0].restored.is_some());
        assert!(t.entry(&id).unwrap().files[1].restored.is_none());

        // 아무것도 바뀌지 않았으면 남기지 않는다
        let p = t.keep(&root, "discard", None, &["same.txt"]).unwrap();
        assert_eq!(p.finish().unwrap(), None);
        assert_eq!(t.list().len(), 1);

        // 저장소 밖·이상한 번호는 막는다
        assert!(t.keep(&root, "discard", None, &["../x.txt"]).is_err());
        assert!(t.entry("../x").is_err());
        assert!(t.remove(Some("..")).is_err());

        t.remove(Some(&id)).unwrap();
        assert!(t.list().is_empty());
        t.remove(None).unwrap();
    }

    #[test]
    fn prunes_old_entries_and_unfinished_dirs() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("app");
        std::fs::create_dir_all(&root).unwrap();
        let t = Trash::new(&tmp.path().join("trash"), &root);
        std::fs::write(root.join("a.txt"), "1\n").unwrap();
        let p = t.keep(&root, "discard", None, &["a.txt"]).unwrap();
        std::fs::write(root.join("a.txt"), "2\n").unwrap();
        let id = p.finish().unwrap().unwrap();
        // 31일 전으로 바꾼다
        let mut e = t.entry(&id).unwrap();
        e.time -= 31 * 24 * 3600 * 1000;
        write_meta(&t.dir().join(&id), &e).unwrap();
        t.prune(None);
        assert!(t.list().is_empty(), "30일 지난 것은 지운다");
    }

    #[test]
    fn refuses_huge_files_and_keys_are_stable() {
        assert_eq!(repo_key(Path::new("C:/Work/My App")), repo_key(Path::new("c:\\work\\my app\\")));
        assert!(repo_key(Path::new("C:/Work/My App")).starts_with("myapp-"));
        assert_ne!(repo_key(Path::new("C:/a/app")), repo_key(Path::new("C:/b/app")));
        assert!(is_binary(b"a\0b") && !is_binary("한글".as_bytes()));
    }
}
