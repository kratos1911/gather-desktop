use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{header, Client, Response, StatusCode, Url};
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const UNAVAILABLE: &str = "bookmark_page_unavailable";
const MAX_PAGE: usize = 512 * 1024;
const MAX_ROBOTS: usize = 64 * 1024;
static CAPTURING: AtomicBool = AtomicBool::new(false);

struct Capture;
impl Drop for Capture {
    fn drop(&mut self) {
        CAPTURING.store(false, Ordering::Release);
    }
}

#[derive(Serialize)]
pub struct Snapshot {
    final_url: String,
    content_type: String,
    content_base64: String,
}

fn destination(value: &str) -> Result<Url, &'static str> {
    let url = Url::parse(value).map_err(|_| UNAVAILABLE)?;
    if value.len() > 4096
        || value.contains(['\\', '\0', '\r', '\n', '\t'])
        || url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.domain().is_some_and(|domain| {
            domain.contains('.') && !domain.ends_with('.')
                && ![".localhost", ".internal", ".local", ".home.arpa", ".onion"]
                    .iter().any(|suffix| domain.ends_with(suffix))
        })
    {
        return Err(UNAVAILABLE);
    }
    Ok(url)
}

fn public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !matches!((a, b, c),
        (0 | 10 | 127 | 224..=255, _, _)
        | (100, 64..=127, _) | (169, 254, _) | (172, 16..=31, _)
        | (192, 0, 0 | 2) | (192, 88, 99) | (192, 168, _)
        | (198, 18 | 19, _) | (198, 51, 100) | (203, 0, 113))
}

async fn pinned_client(url: &Url) -> Result<Client, &'static str> {
    let host = url.domain().ok_or(UNAVAILABLE)?;
    let mut addresses = Vec::new();
    for address in tokio::net::lookup_host((host, 443)).await.map_err(|_| UNAVAILABLE)? {
        if let IpAddr::V4(ip) = address.ip() {
            if !public_ipv4(ip) || addresses.len() >= 32 {
                return Err(UNAVAILABLE);
            }
            addresses.push(address);
        }
    }
    if addresses.is_empty() {
        return Err(UNAVAILABLE);
    }
    Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .connect_timeout(Duration::from_secs(4))
        .user_agent("Gather/1")
        .build()
        .map_err(|_| UNAVAILABLE)
}

async fn read_body(mut response: Response, limit: usize) -> Result<Vec<u8>, &'static str> {
    if response.content_length().is_some_and(|size| size > limit as u64)
        || response.headers().get(header::CONTENT_ENCODING)
            .is_some_and(|encoding| !encoding.as_bytes().eq_ignore_ascii_case(b"identity"))
    {
        return Err(UNAVAILABLE);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if body.len() + chunk.len() > limit {
            return Err(UNAVAILABLE);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

// Conservative subset: any matching Disallow takes precedence for this optional
// capture. Unknown patterns in applicable groups cause us to skip the page.
fn robots_allows(robots: &str, url: &Url) -> bool {
    let path = url.path();
    let target = url.query().map_or_else(|| path.to_owned(), |q| format!("{path}?{q}"));
    let mut applicable = false;
    let mut saw_rule = false;
    for line in robots.lines() {
        let line = line.split('#').next().unwrap_or_default();
        let Some((key, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match key.trim().to_ascii_lowercase().as_str() {
            "user-agent" => {
                if saw_rule {
                    applicable = false;
                    saw_rule = false;
                }
                applicable |= value == "*" || value.eq_ignore_ascii_case("gather");
            }
            "allow" | "disallow" => {
                saw_rule = true;
                if applicable && key.trim().eq_ignore_ascii_case("disallow") && !value.is_empty()
                    && (target.starts_with(value) || !value.is_ascii() || value.contains(['*', '$', '%'])
                        || target.contains('%'))
                {
                    return false;
                }
            }
            _ => {}
        }
    }
    true
}

fn excludes_page(value: &str) -> bool {
    value.to_ascii_lowercase().split(|c: char| c.is_whitespace() || c == ',' || c == ':')
        .any(|token| matches!(token, "noindex" | "noarchive" | "none" | "nosnippet"))
}

async fn capture(address: &str, types: &[&str], limit: usize) -> Result<Snapshot, &'static str> {
    let mut url = destination(address)?;
    let accept = types.join(", ");
    for hop in 0..=3 {
        let client = pinned_client(&url).await?;
        let mut robots = url.clone();
        robots.set_path("/robots.txt");
        robots.set_query(None);
        robots.set_fragment(None);
        let policy = client.get(robots).header(header::ACCEPT_ENCODING, "identity")
            .send().await.map_err(|_| UNAVAILABLE)?;
        match policy.status() {
            StatusCode::NOT_FOUND | StatusCode::GONE => {}
            StatusCode::OK => {
                if !policy.headers().get(header::CONTENT_TYPE).is_some_and(|value| {
                    value.to_str().unwrap_or_default().split(';').next() == Some("text/plain")
                }) {
                    return Err(UNAVAILABLE);
                }
                let bytes = read_body(policy, MAX_ROBOTS).await?;
                let rules = std::str::from_utf8(&bytes).map_err(|_| UNAVAILABLE)?;
                if !robots_allows(rules.trim_start_matches('\u{feff}'), &url) {
                    return Err(UNAVAILABLE);
                }
            }
            _ => return Err(UNAVAILABLE),
        }

        let response = client.get(url.clone())
            .header(header::ACCEPT, &accept)
            .header(header::ACCEPT_ENCODING, "identity")
            .send().await.map_err(|_| UNAVAILABLE)?;
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) && hop < 3 {
            let location = response.headers().get(header::LOCATION)
                .and_then(|value| value.to_str().ok()).ok_or(UNAVAILABLE)?;
            url = destination(url.join(location).map_err(|_| UNAVAILABLE)?.as_str())?;
            continue;
        }
        if response.status() != StatusCode::OK || response.headers().get_all("x-robots-tag").iter()
            .any(|value| value.to_str().map_or(true, excludes_page))
        {
            return Err(UNAVAILABLE);
        }
        let content_type = response.headers().get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(';').next())
            .map(|value| value.trim().to_ascii_lowercase()).ok_or(UNAVAILABLE)?;
        if !types.contains(&content_type.as_str()) {
            return Err(UNAVAILABLE);
        }
        let body = read_body(response, limit).await?;
        if body.is_empty() { return Err(UNAVAILABLE); }
        url.set_fragment(None);
        return Ok(Snapshot {
            final_url: url.into(),
            content_type,
            content_base64: STANDARD.encode(body),
        });
    }
    Err(UNAVAILABLE)
}

#[tauri::command]
pub async fn capture_bookmark_page(address: String) -> Result<Snapshot, &'static str> {
    bounded_capture(&address, &["text/html", "application/xhtml+xml", "text/plain"], MAX_PAGE).await
}

#[tauri::command]
pub async fn capture_browser_image(address: String) -> Result<Snapshot, &'static str> {
    bounded_capture(&address, &["image/png", "image/jpeg"], 1024 * 1024).await
}

async fn bounded_capture(
    address: &str,
    types: &[&str],
    limit: usize,
) -> Result<Snapshot, &'static str> {
    if CAPTURING.swap(true, Ordering::AcqRel) {
        return Err(UNAVAILABLE);
    }
    let _capture = Capture;
    tokio::time::timeout(Duration::from_secs(15), capture(address, types, limit))
        .await.map_err(|_| UNAVAILABLE)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn captures_only_supported_public_destinations_and_honors_rules() {
        for url in ["http://example.org", "https://localhost", "https://127.1",
            "https://user@example.org", "https://example.org:444", "https://local.internal"] {
            assert!(destination(url).is_err());
        }
        for ip in ["127.0.0.1", "169.254.169.254", "10.20.30.40", "100.64.1.2",
            "172.16.0.1", "192.168.2.1", "198.18.2.1", "192.0.2.1", "224.0.0.1"] {
            assert!(!public_ipv4(ip.parse().unwrap()));
        }
        let url = destination("https://example.org/articles/test").unwrap();
        assert!(robots_allows("User-agent: *\nDisallow: /private", &url));
        assert!(!robots_allows("User-agent: *\nDisallow: /articles", &url));
        assert!(!robots_allows("User-agent: Gather\nDisallow: /*", &url));
        assert!(excludes_page("Gather: noarchive, follow"));
    }
}
