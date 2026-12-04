// Every Windows app build is a GUI, including the packaged debug pilot.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if gather_desktop_lib::browser_capture::run_host() {
        return;
    }
    gather_desktop_lib::run()
}

