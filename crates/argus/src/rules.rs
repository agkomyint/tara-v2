//! What ARGUS takes: names, limits, picture types and alert states. Every check is here.
use serde::Deserialize;
use tara_db::{Result, bad};
use uuid::Uuid;

/// Open projects a person may have.
pub const MAX_PROJECTS: i64 = 50;
/// Pictures a person may add in a day. Each reading costs them credit too.
pub const PICTURES_A_DAY: i64 = 200;
pub const MAX_PICTURE: usize = 8 * 1024 * 1024;
const MAX_NAME: usize = 120;
const MAX_DESCRIPTION: usize = 2_000;
const MAX_NOTE: usize = 1_000;

fn text(value: &str, most: usize, what: &str) -> Result<String> {
    let value = value.trim();
    if value.chars().any(|c| c.is_control() && c != '\n') {
        return Err(bad(&format!("{what} has control characters")));
    }
    if value.chars().count() > most {
        return Err(bad(&format!("{what} is at most {most} characters")));
    }
    Ok(value.to_owned())
}

fn name(value: &str) -> Result<String> {
    let value = text(value, MAX_NAME, "The name")?;
    if value.is_empty() || value.contains('\n') {
        return Err(bad("A project needs a one-line name"));
    }
    Ok(value)
}

fn alert_at(value: i16) -> Result<i16> {
    if !(0..=100).contains(&value) {
        return Err(bad("alertAt is from 0 to 100"));
    }
    Ok(value)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewProject {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_alert_at")]
    pub alert_at: i16,
}

fn default_alert_at() -> i16 {
    60
}

impl NewProject {
    pub fn checked(self) -> Result<Self> {
        Ok(Self {
            name: name(&self.name)?,
            description: text(&self.description, MAX_DESCRIPTION, "The description")?,
            alert_at: alert_at(self.alert_at)?,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangeProject {
    pub project_id: Uuid,
    pub name: Option<String>,
    pub description: Option<String>,
    pub alert_at: Option<i16>,
    pub archived: Option<bool>,
}

impl ChangeProject {
    pub fn checked(self) -> Result<Self> {
        Ok(Self {
            project_id: self.project_id,
            name: self.name.as_deref().map(name).transpose()?,
            description: self.description.as_deref().map(|d| text(d, MAX_DESCRIPTION, "The description")).transpose()?,
            alert_at: self.alert_at.map(alert_at).transpose()?,
            archived: self.archived,
        })
    }
}

pub fn note(value: &str) -> Result<String> {
    text(value, MAX_NOTE, "The note")
}

/// `any`: `pending` is allowed, for looking; a review sets only `approved` or `dismissed`.
pub fn alert_status(value: &str, any: bool) -> Result<()> {
    match value {
        "approved" | "dismissed" => Ok(()),
        "pending" if any => Ok(()),
        _ => Err(bad("An alert is approved or dismissed")),
    }
}

/// A file name to show; never part of where the bytes are kept.
pub fn file_name(value: &str) -> Result<String> {
    let value: String = value.trim().chars().filter(|c| !c.is_control()).take(MAX_NAME).collect();
    Ok(if value.is_empty() { "picture".into() } else { value })
}

/// Only pictures a model reads, and only when the bytes agree with the type named.
pub fn picture_type(named: &str, body: &[u8]) -> Result<&'static str> {
    let seen = if body.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if body.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if body.len() > 12 && &body[0..4] == b"RIFF" && &body[8..12] == b"WEBP" {
        "image/webp"
    } else if body.starts_with(b"GIF87a") || body.starts_with(b"GIF89a") {
        "image/gif"
    } else {
        return Err(bad("Add a JPEG, PNG, WebP or GIF picture"));
    };
    let named = named.split(';').next().unwrap_or_default().trim();
    if !named.is_empty() && named != "application/octet-stream" && named != seen {
        return Err(bad("The picture is not the type it says"));
    }
    Ok(seen)
}

/// How bad a defect is, from how sure the model was.
pub fn severity(confidence: i16) -> &'static str {
    match confidence {
        85.. => "high",
        70..=84 => "medium",
        _ => "low",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_must_be_what_they_say() {
        assert_eq!(picture_type("image/png", b"\x89PNG\r\n\x1a\n....").unwrap(), "image/png");
        assert_eq!(picture_type("", &[0xFF, 0xD8, 0xFF, 0]).unwrap(), "image/jpeg");
        assert!(picture_type("image/jpeg", b"\x89PNG\r\n\x1a\n....").is_err());
        assert!(picture_type("image/svg+xml", b"<svg></svg>").is_err());
        assert!(picture_type("text/html", b"<html>").is_err());
    }

    #[test]
    fn names_and_states() {
        assert!(name("").is_err());
        assert!(name("two\nlines").is_err());
        assert!(alert_at(101).is_err());
        assert!(alert_status("pending", false).is_err());
        assert!(alert_status("pending", true).is_ok());
        assert_eq!(severity(90), "high");
        assert_eq!(severity(70), "medium");
        assert_eq!(severity(40), "low");
        assert_eq!(file_name("  \u{7}  ").unwrap(), "picture");
    }
}
