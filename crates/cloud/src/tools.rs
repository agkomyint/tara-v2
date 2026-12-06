//! The Servers app's actions: what Tara does as tools and programs do at `/v1/apps/servers`. A chat has no
//! system prompt, so the descriptions carry the guidance. What spends money, takes a server down or opens it
//! to others needs the person's yes.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{CATALOG, NewServer, PortRule, Servers, usd};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Servers app's actions: `tara servers <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    /// Safe to run again after a crash.
    pub repeatable: bool,
    /// The person says yes first.
    pub ask_first: bool,
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

fn spec(name: &'static str, action: &'static str, description: &'static str, input_schema: Value) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema,
        repeatable: true,
        ask_first: false,
    }
}

impl Servers {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid", "description": "From list_servers."});
        let price = json!({"type": "number", "description": "The price in US dollars for one term, from list_server_plans or list_servers. The person sees it when asked."});
        vec![
            spec(
                "list_server_plans",
                "plans",
                "The server sizes, their prices per 30 days and the systems they can run.",
                object(json!({}), &[]),
            ),
            spec(
                "list_servers",
                "list",
                "List the person's servers: status, address, when each term ends. Sign in with ssh <sshUser>@<publicIp>.",
                object(json!({}), &[]),
            ),
            Spec {
                ask_first: true,
                ..spec(
                    "create_server",
                    "create",
                    "Rent a server that stays on: a Linux machine with Docker and its own public address, for sites and services that must keep running. (For trying code out, use a sandbox.) It is paid 30 days at a time from the person's credit, renews by itself, and is not refunded if deleted early. You can sign in yourself with run_on_server, so a key of the person's is optional: pass their SSH public key if they want to sign in too, never ask for a private key, and never invent one.",
                    object(
                        json!({
                            "name": {"type": "string", "maxLength": 40},
                            "plan": {"type": "string", "description": "A plan id from list_server_plans."},
                            "image": {"type": "string", "description": "An image id from list_server_plans."},
                            "sshKey": {"type": "string", "description": "The person's public key, such as ssh-ed25519 AAAA..."},
                            "priceUsd": price,
                        }),
                        &["name", "plan", "image", "priceUsd"],
                    ),
                )
            },
            Spec {
                repeatable: false,
                ask_first: true,
                ..spec(
                    "power_server",
                    "power",
                    "Start, stop or reboot a server. A stopped server still costs its term.",
                    object(
                        json!({"serverId": id, "action": {"type": "string", "enum": ["start", "stop", "reboot"]}}),
                        &["serverId", "action"],
                    ),
                )
            },
            Spec {
                repeatable: false,
                ask_first: true,
                ..spec(
                    "renew_server",
                    "renew",
                    "Pay a server's next 30 days now, in the last 7 days of its term or while it is suspended.",
                    object(json!({"serverId": id, "priceUsd": price}), &["serverId", "priceUsd"]),
                )
            },
            Spec {
                ask_first: true,
                ..spec(
                    "set_server_auto_renew",
                    "auto-renew",
                    "Turn automatic renewal on, which charges added credit every 30 days, or off. Without a paid term a server is stopped, then deleted with its disk a few days later.",
                    object(json!({"serverId": id, "enabled": {"type": "boolean"}}), &["serverId", "enabled"]),
                )
            },
            Spec {
                ask_first: true,
                ..spec(
                    "delete_server",
                    "delete",
                    "Delete a server and everything on its disk, for good. Nothing of the term is refunded.",
                    object(json!({"serverId": id}), &["serverId"]),
                )
            },
            Spec {
                repeatable: false,
                ask_first: true,
                ..spec(
                    "run_on_server",
                    "run",
                    "Run a shell command on one of the person's running servers over SSH, as its SSH user (sudo works), to set it up, deploy, read logs or check on it. Docker is installed. One command line or a script; non-interactive, so pass -y and similar. Gives the exit code and the end of stdout and stderr. Open a port with set_server_firewall before serving on it.",
                    object(
                        json!({
                            "serverId": id,
                            "command": {"type": "string", "maxLength": 64000},
                            "timeoutSeconds": {"type": "integer", "minimum": 5, "maximum": 900, "description": "Default 120."},
                        }),
                        &["serverId", "command"],
                    ),
                )
            },
            spec(
                "read_server_firewall",
                "firewall",
                "Which ports of a server are open, and to whom.",
                object(json!({"serverId": id}), &["serverId"]),
            ),
            Spec {
                ask_first: true,
                ..spec(
                    "set_server_firewall",
                    "set-firewall",
                    "Replace every firewall rule of a server. Keep port 22 open or the person cannot sign in.",
                    object(
                        json!({"serverId": id, "rules": {"type": "array", "maxItems": 30, "items": object(
                            json!({
                                "protocol": {"type": "string", "enum": ["tcp", "udp"]},
                                "fromPort": {"type": "integer", "minimum": 1, "maximum": 65535},
                                "toPort": {"type": "integer", "minimum": 1, "maximum": 65535},
                                "sources": {"type": "array", "items": {"type": "string"}, "description": "IPv4 addresses or ranges. Leave out for anyone."},
                            }),
                            &["protocol", "fromPort", "toPort"],
                        )}}),
                        &["serverId", "rules"],
                    ),
                )
            },
        ]
    }

    /// Runs one of `specs`. `once` names the request, so buying again with it buys nothing new.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "list_server_plans" => {
                let _: Nothing = parse(arguments)?;
                json!({
                    "available": self.available(),
                    "region": CATALOG.region_name,
                    "termDays": CATALOG.term_days,
                    "graceDays": CATALOG.suspend_grace_days,
                    "maxServers": CATALOG.max_per_account,
                    "plans": CATALOG.plans.iter().map(|plan| json!({
                        "id": plan.id, "vcpu": plan.vcpu, "ramGb": plan.ram_gb, "diskGb": plan.disk_gb,
                        "transferGb": plan.transfer_gb, "priceUsd": usd(plan.price),
                    })).collect::<Vec<_>>(),
                    "images": CATALOG.images,
                })
            }
            "list_servers" => {
                let _: Nothing = parse(arguments)?;
                json!({"servers": self.list(account).await?})
            }
            "create_server" => {
                let input: Create = parse(arguments)?;
                let new = NewServer {
                    name: &input.name,
                    plan: &input.plan,
                    image: &input.image,
                    ssh_key: input.ssh_key.as_deref(),
                    price_usd: input.price_usd,
                };
                json!(self.create(account, new, once).await?)
            }
            "power_server" => {
                let input: Power = parse(arguments)?;
                json!(self.power(account, input.server_id, &input.action).await?)
            }
            "renew_server" => {
                let input: Renew = parse(arguments)?;
                json!(self.renew(account, input.server_id, input.price_usd).await?)
            }
            "set_server_auto_renew" => {
                let input: AutoRenew = parse(arguments)?;
                json!(self.auto_renew(account, input.server_id, input.enabled).await?)
            }
            "delete_server" => {
                let input: One = parse(arguments)?;
                self.delete(account, input.server_id).await?;
                json!({"deleted": input.server_id})
            }
            "run_on_server" => {
                let input: Run = parse(arguments)?;
                self.exec(account, input.server_id, &input.command, input.timeout_seconds.unwrap_or(120))
                    .await?
            }
            "read_server_firewall" => {
                let input: One = parse(arguments)?;
                json!({"rules": self.firewall(account, input.server_id).await?})
            }
            "set_server_firewall" => {
                let input: Firewall = parse(arguments)?;
                self.set_firewall(account, input.server_id, &input.rules).await?;
                json!({"rules": input.rules.len()})
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    name: String,
    plan: String,
    image: String,
    #[serde(default)]
    ssh_key: Option<String>,
    price_usd: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Power {
    server_id: Uuid,
    action: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Renew {
    server_id: Uuid,
    price_usd: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AutoRenew {
    server_id: Uuid,
    enabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    server_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Firewall {
    server_id: Uuid,
    rules: Vec<PortRule>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Run {
    server_id: Uuid,
    command: String,
    timeout_seconds: Option<u64>,
}
