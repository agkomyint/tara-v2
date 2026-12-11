//! Email to new staff, through Resend. It carries only the sign-up link a person was just given, to the address that
//! was invited, never anything else. The link expires in an hour and the passkey is still needed. A failure is logged
//! without the address or the link, and the link stays available to whoever made it.
use serde_json::json;

use crate::staff::Invite;

#[derive(Clone)]
pub struct Mail {
    client: reqwest::Client,
    key: String,
    from: String,
}

impl Mail {
    /// `None` unless a key and a sender are both set.
    pub fn new(key: Option<String>, from: Option<String>, name: Option<String>) -> Option<Self> {
        let (key, from) = (key.filter(|key| !key.trim().is_empty())?, from.filter(|from| from.contains('@'))?);
        let from = match name.filter(|name| !name.trim().is_empty() && !name.contains(['<', '>', '"', '\n'])) {
            Some(name) => format!("{name} <{from}>"),
            None => from,
        };
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().ok()?;
        Some(Self {
            client,
            key: key.trim().to_string(),
            from,
        })
    }

    /// True when Resend took it.
    pub async fn invite(&self, invite: &Invite) -> bool {
        let text = format!(
            "You have been added to Tara HQ.\n\nOpen this link within {} minutes and register a passkey:\n\n{}\n\nIt works once, for you. If you did not expect this, ignore it.\n",
            invite.expires_in_minutes, invite.link
        );
        let html = format!(
            "<p>You have been added to Tara HQ.</p><p>Open this link within {} minutes and register a passkey:</p><p><a href=\"{link}\">{link}</a></p><p>It works once, for you. If you did not expect this, ignore it.</p>",
            invite.expires_in_minutes,
            link = invite.link
        );
        let sent = self
            .client
            .post("https://api.resend.com/emails")
            .bearer_auth(&self.key)
            .json(&json!({"from": self.from, "to": [invite.email], "subject": "Your Tara HQ sign-up link", "text": text, "html": html}))
            .send()
            .await;
        match sent {
            Ok(answer) if answer.status().is_success() => true,
            Ok(answer) => {
                tracing::warn!(status = %answer.status(), "the staff email was refused");
                false
            }
            Err(error) => {
                tracing::warn!(error = %error.without_url(), "the staff email could not be sent");
                false
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Mail;

    #[test]
    fn needs_a_key_and_a_sender() {
        assert!(Mail::new(None, Some("a@b.c".into()), None).is_none());
        assert!(Mail::new(Some("k".into()), None, None).is_none());
        assert!(Mail::new(Some(" ".into()), Some("a@b.c".into()), None).is_none());
        assert!(Mail::new(Some("k".into()), Some("a@b.c".into()), Some("Tara Space".into())).is_some());
    }
}
