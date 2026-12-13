//! What may be streamed, by whom, and how small the recording is made. Pure, so the limits are tested here.
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub const MAX_TITLE: usize = 80;
/// A stream's pass, and so how long one broadcast may last.
pub const MAX_SECONDS: u64 = 2 * 60 * 60;
/// People watching one stream at once, besides the one streaming.
pub const MAX_VIEWERS: u32 = 100;
/// A room closes this long after the last person leaves, which ends the recording too.
pub const EMPTY_SECONDS: u32 = 60;
pub const STARTS_PER_DAY: i64 = 10;
/// Recordings one person keeps, in bytes, before they must archive some.
pub const STORAGE_CAP: i64 = 1 << 30;
/// How long a replay link works.
pub const REPLAY_SECONDS: u64 = 30 * 60;

/// "Very high compression": 540p at 24 frames a second, 500 kbit/s of picture and 48 of sound, about 4 MB a minute.
/// Placeholders until the cost per minute at the video provider is measured.
pub const WIDTH: u32 = 960;
pub const HEIGHT: u32 = 540;
pub const FRAMERATE: u32 = 24;
pub const VIDEO_KBPS: u32 = 500;
pub const AUDIO_KBPS: u32 = 48;

pub fn clean_title(title: &str) -> Result<String> {
    let title: String = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() || title.chars().count() > MAX_TITLE || title.chars().any(char::is_control) {
        return Err(Error(StatusCode::BAD_REQUEST, format!("The title is 1 to {MAX_TITLE} characters")));
    }
    Ok(title)
}

pub fn visibility(value: &str) -> Result<&'static str> {
    match value {
        "private" => Ok("private"),
        "members" => Ok("members"),
        _ => Err(bad("Visibility is private (only you) or members (any signed-in member)")),
    }
}

/// Only the owner sees a private stream; any signed-in member sees one made for members. Someone who may not gets the
/// same answer as for a stream that does not exist.
pub fn may_see(owner: Uuid, viewer: Uuid, visibility: &str) -> bool {
    owner == viewer || visibility == "members"
}

pub fn room(id: Uuid) -> String {
    format!("live-{id}")
}

/// Made of an id only, never of a title, and under `live/` in the files bucket.
pub fn file_key(id: Uuid) -> String {
    format!("live/{id}.mp4")
}

pub fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such stream".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles() {
        assert_eq!(clean_title("  My   walk \n").unwrap(), "My walk");
        assert!(clean_title("   ").is_err());
        assert!(clean_title(&"x".repeat(MAX_TITLE + 1)).is_err());
        assert!(clean_title("a\u{7}b").is_err());
    }

    #[test]
    fn who_sees() {
        let (owner, other) = (Uuid::new_v4(), Uuid::new_v4());
        assert!(may_see(owner, owner, "private"));
        assert!(!may_see(owner, other, "private"));
        assert!(may_see(owner, other, "members"));
        assert!(visibility("public").is_err());
    }

    #[test]
    fn names_are_ids_only() {
        let id = Uuid::new_v4();
        assert_eq!(file_key(id), format!("live/{id}.mp4"));
        assert_eq!(room(id), format!("live-{id}"));
    }
}
