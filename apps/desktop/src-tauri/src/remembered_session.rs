use std::ptr::{null, null_mut};
use tauri::AppHandle;
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_NOT_FOUND, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::Credentials::{
    CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
    CRED_TYPE_GENERIC,
};
use windows_sys::Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject};

const UNAVAILABLE: &str = "remembered_session_storage";

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

fn target(app: &AppHandle) -> Result<Vec<u16>, &'static str> {
    let name = match app.config().identifier.as_str() {
        "dev.gather.trial" => "Gather/trial/fatolholcjxpwocnpzws",
        "dev.gather.private-pilot" => "Gather/pilot/fatolholcjxpwocnpzws",
        _ => return Err(UNAVAILABLE),
    };
    Ok(wide(name))
}

fn valid(token: &[u8]) -> bool {
    (1..=2048).contains(&token.len()) && token.iter().all(u8::is_ascii_graphic)
}

struct MutexGuard(HANDLE);

impl MutexGuard {
    fn acquire() -> Result<Self, &'static str> {
        let name = wide("Local\\dev.gather.remembered-session");
        // Keep compare-and-set atomic across app windows in the Windows session.
        let handle = unsafe { CreateMutexW(null(), 0, name.as_ptr()) };
        if handle.is_null() {
            return Err(UNAVAILABLE);
        }
        match unsafe { WaitForSingleObject(handle, 1500) } {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Self(handle)),
            _ => {
                unsafe { CloseHandle(handle) };
                Err(UNAVAILABLE)
            }
        }
    }
}

impl Drop for MutexGuard {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}

fn read(target: &[u16]) -> Result<Option<String>, &'static str> {
    let mut credential = null_mut();
    // CredReadW owns the returned blob until CredFree. Copy only validated bytes.
    unsafe {
        if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) == 0 {
            return if GetLastError() == ERROR_NOT_FOUND {
                Ok(None)
            } else {
                Err(UNAVAILABLE)
            };
        }
        let item = &*credential;
        let size = item.CredentialBlobSize as usize;
        let result = if (1..=2048).contains(&size) && !item.CredentialBlob.is_null() {
            let bytes = std::slice::from_raw_parts(item.CredentialBlob, size);
            if valid(bytes) {
                String::from_utf8(bytes.to_vec()).map(Some).map_err(|_| UNAVAILABLE)
            } else {
                Err(UNAVAILABLE)
            }
        } else {
            Err(UNAVAILABLE)
        };
        CredFree(credential.cast());
        result
    }
}

#[tauri::command]
pub fn read_remembered_session(app: AppHandle) -> Result<Option<String>, &'static str> {
    read(&target(&app)?)
}

#[tauri::command]
pub fn write_remembered_session(
    app: AppHandle,
    expected: Option<String>,
    token: Option<String>,
) -> Result<bool, &'static str> {
    write(&mut target(&app)?, expected, token, Some(&app))
}

pub(crate) fn with_current_token<T>(
    app: &AppHandle,
    expected: &str,
    operation: impl FnOnce() -> Result<T, &'static str>,
) -> Result<T, &'static str> {
    let _lock = MutexGuard::acquire()?;
    if read(&target(app)?)?.as_deref() != Some(expected) {
        return Err(UNAVAILABLE);
    }
    operation()
}

fn write(
    name: &mut [u16],
    expected: Option<String>,
    token: Option<String>,
    app: Option<&AppHandle>,
) -> Result<bool, &'static str> {
    let _lock = MutexGuard::acquire()?;
    if let Some(expected) = expected.as_deref() {
        if read(name)?.as_deref() != Some(expected) {
            return Ok(false);
        }
    }
    let new_sign_in = expected.is_none();
    if let Some(token) = token {
        let mut bytes = token.into_bytes();
        if !valid(&bytes) {
            return Err(UNAVAILABLE);
        }
        if new_sign_in {
            if let Some(app) = app {
                let _ = crate::library_cache::clear(app);
            }
        }
        let mut username = wide("Gather");
        let mut credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: username.as_mut_ptr(),
            ..Default::default()
        };
        if unsafe { CredWriteW(&mut credential, 0) } == 0 {
            return Err(UNAVAILABLE);
        }
    } else {
        if unsafe { CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0
            && unsafe { GetLastError() } != ERROR_NOT_FOUND
        {
            return Err(UNAVAILABLE);
        }
        if let Some(app) = app {
            crate::library_cache::clear(app)?;
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_credential_round_trip_and_sign_out_fence() {
        let mut name = wide(&format!("Gather/test/{}", uuid::Uuid::new_v4()));
        let first = write(&mut name, None, Some("test-first".into()), None);
        let observed = read(&name);
        let rotated = write(&mut name, Some("test-first".into()), Some("test-second".into()), None);
        let latest = read(&name);
        let removed = write(&mut name, None, None, None);
        let late = write(&mut name, Some("test-second".into()), Some("test-late".into()), None);
        let remaining = read(&name);
        let _ = write(&mut name, None, None, None);

        assert_eq!(first, Ok(true));
        assert_eq!(observed, Ok(Some("test-first".into())));
        assert_eq!(rotated, Ok(true));
        assert_eq!(latest, Ok(Some("test-second".into())));
        assert_eq!(removed, Ok(true));
        assert_eq!(late, Ok(false));
        assert_eq!(remaining, Ok(None));
    }
}
