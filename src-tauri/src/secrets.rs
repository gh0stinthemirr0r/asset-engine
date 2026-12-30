//! Hugging Face access token storage backed by the OS credential vault
//! (Windows Credential Manager, macOS Keychain, Secret Service on Linux).
//! The token never touches settings.json or the logs.

use crate::error::AppResult;

const SERVICE: &str = "studio.assetengine.app";
const ACCOUNT: &str = "huggingface-token";

fn entry() -> AppResult<keyring::Entry> {
    Ok(keyring::Entry::new(SERVICE, ACCOUNT)?)
}

pub fn get_hf_token() -> Option<String> {
    if let Ok(t) = std::env::var("HF_TOKEN") {
        if !t.trim().is_empty() {
            return Some(t);
        }
    }
    entry()
        .ok()?
        .get_password()
        .ok()
        .filter(|t| !t.trim().is_empty())
}

pub fn set_hf_token(token: &str) -> AppResult<()> {
    entry()?.set_password(token.trim())?;
    Ok(())
}

pub fn clear_hf_token() -> AppResult<()> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

/// A redacted hint (`hf_…a1B2`) that is safe to show in the UI.
pub fn token_hint(token: &str) -> String {
    let t = token.trim();
    let tail: String = t.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
    let head: String = t.chars().take(3).collect();
    format!("{head}…{tail}")
}

#[cfg(test)]
mod tests {
    #[test]
    fn hint_redacts() {
        assert_eq!(super::token_hint("hf_abcdefghijklmnop1234"), "hf_…1234");
    }
}
