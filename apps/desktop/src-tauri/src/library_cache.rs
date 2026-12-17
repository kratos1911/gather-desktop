use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

const UNAVAILABLE: &str = "library_cache_unavailable";
const MAX_SNAPSHOT: usize = 512 * 1024;
const MAX_CIPHERTEXT: usize = MAX_SNAPSHOT + 64 * 1024;
const MAX_AGE_SECONDS: u64 = 24 * 60 * 60;

#[derive(Serialize, Deserialize)]
struct Snapshot {
    account: String,
    saved_at: u64,
    page: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Operation {
    Read,
    Write { page: String },
    Clear,
}

fn path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    app.path()
        .app_local_data_dir()
        .map(|directory| directory.join("library-preview-v1.bin"))
        .map_err(|_| UNAVAILABLE)
}

fn remove(path: &Path) -> Result<(), &'static str> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err(UNAVAILABLE),
    }
}

pub(crate) fn clear(app: &AppHandle) -> Result<(), &'static str> {
    let path = path(app)?;
    let preview = remove(&path);
    preview.and(remove(&path.with_extension("tmp")))
}

fn clock() -> Result<u64, &'static str> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .map_err(|_| UNAVAILABLE)
}

fn crypt(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, &'static str> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // Use the current Windows user scope. DPAPI owns the output allocation.
    unsafe {
        let success = if encrypt {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        let limit = if encrypt { MAX_CIPHERTEXT } else { MAX_SNAPSHOT };
        let result = if success != 0 && !output.pbData.is_null()
            && (1..=limit).contains(&(output.cbData as usize))
        {
            Ok(std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec())
        } else {
            Err(UNAVAILABLE)
        };
        if !output.pbData.is_null() {
            LocalFree(output.pbData.cast());
        }
        result
    }
}

fn read(path: &Path, account: &str) -> Option<String> {
    let mut bytes = Vec::new();
    File::open(path).ok()?.take((MAX_CIPHERTEXT + 1) as u64).read_to_end(&mut bytes).ok()?;
    if !(1..=MAX_CIPHERTEXT).contains(&bytes.len()) {
        return None;
    }
    let snapshot: Snapshot = serde_json::from_slice(&crypt(&bytes, false).ok()?).ok()?;
    let age = clock().ok()?.checked_sub(snapshot.saved_at)?;
    (snapshot.account == account && age < MAX_AGE_SECONDS).then_some(snapshot.page)
}

fn write(path: &Path, account: String, page: String) -> Result<(), &'static str> {
    if page.len() > MAX_SNAPSHOT {
        return remove(path);
    }
    let snapshot = Snapshot {
        account,
        saved_at: clock()?,
        page,
    };
    let bytes = serde_json::to_vec(&snapshot).map_err(|_| UNAVAILABLE)?;
    if bytes.len() > MAX_SNAPSHOT {
        return remove(path);
    }
    fs::create_dir_all(path.parent().ok_or(UNAVAILABLE)?).map_err(|_| UNAVAILABLE)?;
    let temporary = path.with_extension("tmp");
    let encrypted = crypt(&bytes, true)?;
    if fs::write(&temporary, encrypted).and_then(|_| fs::rename(&temporary, path)).is_err() {
        let _ = remove(&temporary);
        return Err(UNAVAILABLE);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_is_encrypted_and_rejects_a_foreign_account_or_invalid_file() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../output/library-cache")
            .join(uuid::Uuid::new_v4().to_string());
        let path = folder.join("cache.bin");
        let first = uuid::Uuid::new_v4().to_string();
        let second = uuid::Uuid::new_v4().to_string();
        let page = r#"{"items":[{"title":"synthetic cache thumbnail"}],"next_cursor":null}"#;
        write(&path, first.clone(), page.into()).unwrap();
        let ciphertext = fs::read(&path).unwrap();
        assert!(!ciphertext.windows(page.len()).any(|bytes| bytes == page.as_bytes()));
        assert_eq!(read(&path, &first).as_deref(), Some(page));
        assert_eq!(read(&path, &second), None);
        write(&path, first.clone(), r#"{"items":[],"next_cursor":null}"#.into()).unwrap();
        assert_ne!(read(&path, &first).as_deref(), Some(page));
        let expired = Snapshot {
            account: first.clone(),
            saved_at: clock().unwrap() - MAX_AGE_SECONDS,
            page: page.into(),
        };
        fs::write(&path, crypt(&serde_json::to_vec(&expired).unwrap(), true).unwrap()).unwrap();
        assert_eq!(read(&path, &first), None);
        fs::write(&path, &ciphertext[..20]).unwrap();
        assert_eq!(read(&path, &first), None);
        remove(&path).unwrap();
        fs::remove_dir(folder).unwrap();
    }
}

#[tauri::command]
pub async fn library_cache(
    app: AppHandle,
    account: String,
    expected: String,
    operation: Operation,
) -> Result<Option<String>, &'static str> {
    let account = uuid::Uuid::parse_str(&account).map_err(|_| UNAVAILABLE)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        crate::remembered_session::with_current_token(&app, &expected, || {
            let path = path(&app)?;
            match operation {
                Operation::Read => {
                    let page = read(&path, &account);
                    if page.is_none() {
                        let _ = remove(&path);
                    }
                    Ok(page)
                }
                Operation::Write { page } => write(&path, account, page).map(|_| None),
                Operation::Clear => clear(&app).map(|_| None),
            }
        })
    }).await.map_err(|_| UNAVAILABLE)?
}
