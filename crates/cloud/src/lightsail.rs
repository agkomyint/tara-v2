//! A small Amazon Lightsail client (JSON 1.1, SigV4). The keys belong to an IAM user that may use Lightsail in
//! one region and nothing else. Request bodies are never logged: first-boot scripts hold SSH keys.
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Clone)]
pub struct Lightsail {
    pub region: String,
    /// Where the API answers. Tests point it at a stand-in.
    pub url: String,
    pub access_key: String,
    pub secret_key: String,
}

#[derive(Debug)]
pub struct AwsError {
    pub code: String,
    pub message: String,
    /// No clear answer came back, so what was asked for may have happened.
    pub unsure: bool,
}

impl AwsError {
    pub fn not_found(&self) -> bool {
        self.code.ends_with("NotFoundException")
    }
}

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes any key length");
    m.update(data);
    m.finalize().into_bytes().to_vec()
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn sha_hex(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

/// `YYYYMMDDTHHMMSSZ` for a Unix time (UTC), without a date crate.
pub fn amz_date(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// SigV4 `Authorization` header. `headers` are lowercase names with trimmed values, sorted by name,
/// and must include `host` and `x-amz-date`.
#[allow(clippy::too_many_arguments)]
pub fn authorization(
    access_key: &str,
    secret_key: &str,
    region: &str,
    service: &str,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    payload: &[u8],
    date: &str,
) -> String {
    let canonical_headers: String = headers.iter().map(|(k, v)| format!("{k}:{v}\n")).collect();
    let signed = headers.iter().map(|(k, _)| *k).collect::<Vec<_>>().join(";");
    let request = format!("{method}\n{path}\n\n{canonical_headers}\n{signed}\n{}", sha_hex(payload));
    let day = &date[..8];
    let scope = format!("{day}/{region}/{service}/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{date}\n{scope}\n{}", sha_hex(request.as_bytes()));
    let mut key = hmac(format!("AWS4{secret_key}").as_bytes(), day.as_bytes());
    for part in [region, service, "aws4_request"] {
        key = hmac(&key, part.as_bytes());
    }
    format!(
        "AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={signed}, Signature={}",
        hex(&hmac(&key, to_sign.as_bytes()))
    )
}

impl Lightsail {
    pub async fn call(&self, client: &reqwest::Client, action: &str, body: &Value) -> Result<Value, AwsError> {
        let url = self.url.trim_end_matches('/');
        let host = url.split_once("://").map_or(url, |(_, rest)| rest);
        let payload = serde_json::to_vec(body).unwrap_or_default();
        let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let date = amz_date(secs);
        let target = format!("Lightsail_20161128.{action}");
        let content_type = "application/x-amz-json-1.1";
        let auth = authorization(
            &self.access_key,
            &self.secret_key,
            &self.region,
            "lightsail",
            "POST",
            "/",
            &[("content-type", content_type), ("host", host), ("x-amz-date", &date), ("x-amz-target", &target)],
            &payload,
            &date,
        );
        let response = client
            .post(format!("{url}/"))
            .header("content-type", content_type)
            .header("x-amz-date", &date)
            .header("x-amz-target", &target)
            .header("authorization", auth)
            .timeout(Duration::from_secs(30))
            .body(payload)
            .send()
            .await
            .map_err(|e| AwsError {
                code: "NetworkError".into(),
                message: e.without_url().to_string(),
                unsure: true,
            })?;
        let status = response.status();
        let value: Value = response.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            // An answer that cannot be read says nothing about what is there.
            return match value {
                Value::Null => Err(AwsError {
                    code: "UnreadableAnswer".into(),
                    message: "Lightsail answered with no JSON".into(),
                    unsure: true,
                }),
                value => Ok(value),
            };
        }
        let code = value.get("__type").and_then(Value::as_str).unwrap_or("UnknownError");
        Err(AwsError {
            code: code.rsplit('#').next().unwrap_or(code).to_owned(),
            message: value
                .get("message")
                .or_else(|| value.get("Message"))
                .and_then(Value::as_str)
                .unwrap_or("Lightsail request failed")
                .to_owned(),
            unsure: !status.is_client_error(),
        })
    }

    pub async fn create_instance(
        &self,
        client: &reqwest::Client,
        name: &str,
        bundle_id: &str,
        blueprint_id: &str,
        user_data: &str,
        tags: &[(&str, &str)],
    ) -> Result<(), AwsError> {
        let tags: Vec<Value> = tags.iter().map(|(k, v)| json!({"key": k, "value": v})).collect();
        self.call(
            client,
            "CreateInstances",
            &json!({
                "instanceNames": [name],
                "availabilityZone": format!("{}a", self.region),
                "blueprintId": blueprint_id,
                "bundleId": bundle_id,
                "userData": user_data,
                "ipAddressType": "ipv4",
                "tags": tags,
            }),
        )
        .await
        .map(|_| ())
    }

    pub async fn instance_action(&self, client: &reqwest::Client, action: &str, name: &str) -> Result<(), AwsError> {
        self.call(client, action, &json!({"instanceName": name})).await.map(|_| ())
    }

    /// Every instance in the region. Lightsail answers in pages.
    pub async fn instances(&self, client: &reqwest::Client) -> Result<Vec<Value>, AwsError> {
        let mut out = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let body = match &token {
                Some(token) => json!({"pageToken": token}),
                None => json!({}),
            };
            let page = self.call(client, "GetInstances", &body).await?;
            if let Some(list) = page.get("instances").and_then(Value::as_array) {
                out.extend(list.iter().cloned());
            }
            token = page.get("nextPageToken").and_then(Value::as_str).map(str::to_owned);
            if token.is_none() {
                return Ok(out);
            }
        }
    }

    pub async fn port_states(&self, client: &reqwest::Client, name: &str) -> Result<Vec<Value>, AwsError> {
        let value = self.call(client, "GetInstancePortStates", &json!({"instanceName": name})).await?;
        Ok(value.get("portStates").and_then(Value::as_array).cloned().unwrap_or_default())
    }

    /// Replaces every firewall rule of an instance.
    pub async fn put_ports(&self, client: &reqwest::Client, name: &str, ports: &[Value]) -> Result<(), AwsError> {
        self.call(client, "PutInstancePublicPorts", &json!({"instanceName": name, "portInfos": ports}))
            .await
            .map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amz_date_is_utc() {
        assert_eq!(amz_date(0), "19700101T000000Z");
        assert_eq!(amz_date(1_440_938_160), "20150830T123600Z");
        assert_eq!(amz_date(951_782_400), "20000229T000000Z");
    }

    #[test]
    fn sigv4_matches_aws_test_suite_get_vanilla() {
        let date = "20150830T123600Z";
        let auth = authorization(
            "AKIDEXAMPLE",
            "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
            "us-east-1",
            "service",
            "GET",
            "/",
            &[("host", "example.amazonaws.com"), ("x-amz-date", date)],
            b"",
            date,
        );
        assert_eq!(
            auth,
            "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"
        );
    }
}
